-- APP-15 / OPS-02: substitute eligibility, coverage shifts, and private handoffs.
-- The three tables separate the approved pool, shift lifecycle, and generic handoff notes.
-- shortcut: fixed coverage windows; upgrade when district bell schedules are modeled.
CREATE TABLE substitute_pool_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  user_id uuid NOT NULL REFERENCES users(id),
  coverage_roles text[] NOT NULL CHECK (
    cardinality(coverage_roles) > 0
    AND array_position(coverage_roles, NULL) IS NULL
    AND coverage_roles <@ ARRAY['teacher', 'aide', 'nurse', 'bus_driver', 'office_staff']::text[]
  ),
  school_ids uuid[],
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  clearance_verified boolean NOT NULL DEFAULT false,
  clearance_verified_by uuid REFERENCES users(id),
  clearance_verified_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (district_id, user_id),
  UNIQUE (district_id, id)
);

CREATE TABLE coverage_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  absent_user_id uuid NOT NULL REFERENCES users(id),
  requested_by uuid NOT NULL REFERENCES users(id),
  shift_date date NOT NULL,
  shift_window text NOT NULL CHECK (shift_window IN ('full_day', 'morning', 'afternoon', 'custom')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  role_needed text NOT NULL CHECK (role_needed IN ('teacher', 'aide', 'nurse', 'bus_driver', 'office_staff')),
  location_label text CHECK (location_label IS NULL OR length(location_label) <= 120),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'claimed', 'assigned', 'completed', 'cancelled')),
  substitute_user_id uuid REFERENCES users(id),
  claimed_at timestamptz,
  assigned_by uuid REFERENCES users(id),
  assigned_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  CHECK (status NOT IN ('claimed', 'assigned', 'completed') OR substitute_user_id IS NOT NULL),
  UNIQUE (district_id, id, school_id)
);

CREATE INDEX coverage_shifts_school_status_date ON coverage_shifts(district_id, school_id, status, shift_date);
CREATE INDEX coverage_shifts_sub_start ON coverage_shifts(district_id, substitute_user_id, starts_at);
-- A substitute can serve more than one district; overlap checks are global by user.
CREATE INDEX coverage_shifts_substitute_start_active ON coverage_shifts(substitute_user_id, starts_at)
  WHERE status IN ('claimed', 'assigned');

CREATE TABLE coverage_shift_handoffs (
  shift_id uuid PRIMARY KEY,
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  notes text NOT NULL CHECK (length(notes) BETWEEN 1 AND 2000),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, shift_id, school_id)
    REFERENCES coverage_shifts(district_id, id, school_id) ON DELETE CASCADE
);

COMMENT ON COLUMN coverage_shift_handoffs.notes IS
  'Generic handoff instructions only; must contain no student health, IEP, or discipline details.';

CREATE FUNCTION eduos_coverage_eligible(p_user uuid, p_school uuid, p_role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM substitute_pool_members p
    WHERE p.district_id = eduos_ctx_district()
      AND p.user_id = p_user
      AND p.status = 'active'
      AND p.clearance_verified
      AND p_role = ANY (p.coverage_roles)
      AND (p.school_ids IS NULL OR p_school = ANY (p.school_ids))
      AND EXISTS (
        SELECT 1
        FROM users u
        JOIN memberships m ON m.user_id = u.id
        WHERE u.id = p.user_id
          AND u.status = 'active'
          AND m.district_id = eduos_ctx_district()
          AND m.status = 'active'
          AND m.role NOT IN ('parent', 'pupil')
      )
  )
$$;
REVOKE ALL ON FUNCTION eduos_coverage_eligible(uuid, uuid, text) FROM PUBLIC;

-- The shift's current substitute may not share a school with its leads, so this
-- returns only the user ids to notify (school principals/VPs and the requester).
CREATE FUNCTION eduos_coverage_leads(p_shift uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT m.user_id
  FROM coverage_shifts s
  JOIN memberships m ON m.district_id = s.district_id AND m.school_id = s.school_id
  WHERE s.id = p_shift
    AND s.district_id = eduos_ctx_district()
    AND s.substitute_user_id = eduos_ctx_user()
    AND m.status = 'active'
    AND m.role IN ('principal', 'vice_principal')
  UNION
  SELECT s.requested_by
  FROM coverage_shifts s
  WHERE s.id = p_shift
    AND s.district_id = eduos_ctx_district()
    AND s.substitute_user_id = eduos_ctx_user()
$$;
REVOKE ALL ON FUNCTION eduos_coverage_leads(uuid) FROM PUBLIC;

ALTER TABLE substitute_pool_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE substitute_pool_members FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON substitute_pool_members
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Principals manage only pool entries scoped exactly to their school.
CREATE POLICY pool_read ON substitute_pool_members AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
    OR (eduos_ctx_role() IN ('principal', 'vice_principal')
      AND (school_ids IS NULL OR eduos_ctx_school() = ANY(school_ids)))
    OR user_id = eduos_ctx_user());
-- Pool changes need an explicit district or single-school administrator scope.
CREATE POLICY pool_insert ON substitute_pool_members AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    (eduos_ctx_role() IN ('superintendent', 'it_admin')
      OR (eduos_ctx_role() IN ('principal', 'vice_principal') AND school_ids = ARRAY[eduos_ctx_school()]))
    AND EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.user_id = substitute_pool_members.user_id
        AND m.district_id = substitute_pool_members.district_id
        AND m.status = 'active' AND m.role NOT IN ('parent', 'pupil')
        AND (eduos_ctx_role() NOT IN ('principal', 'vice_principal') OR m.school_id = eduos_ctx_school())
    )
  ));
-- Both the old and new row must remain inside a principal's school.
CREATE POLICY pool_update ON substitute_pool_members AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
    OR (eduos_ctx_role() IN ('principal', 'vice_principal') AND school_ids = ARRAY[eduos_ctx_school()]))
  WITH CHECK (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
    OR (eduos_ctx_role() IN ('principal', 'vice_principal')
      AND school_ids = ARRAY[eduos_ctx_school()]
      AND (status = 'inactive' OR EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.user_id = substitute_pool_members.user_id
          AND m.district_id = substitute_pool_members.district_id
          AND m.school_id = eduos_ctx_school()
          AND m.status = 'active' AND m.role NOT IN ('parent', 'pupil')
      ))));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('substitute_pool_members');
  END IF;
END $$;

ALTER TABLE coverage_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE coverage_shifts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON coverage_shifts
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY shift_read ON coverage_shifts AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner()
    OR eduos_ctx_role() IN ('superintendent', 'it_admin')
    OR (eduos_ctx_role() IN ('principal', 'vice_principal') AND school_id = eduos_ctx_school())
    OR absent_user_id = eduos_ctx_user()
    OR requested_by = eduos_ctx_user()
    OR substitute_user_id = eduos_ctx_user()
    OR (status = 'open' AND ends_at > now()
      AND eduos_coverage_eligible(eduos_ctx_user(), school_id, role_needed)
      AND absent_user_id <> eduos_ctx_user()));
-- The database enforces the same requester and active-staff constraints as the API.
-- A district/school lead may request for another staff member, but cannot forge
-- the requester or create a shift for a parent, pupil, inactive user, or other school.
CREATE POLICY shift_insert ON coverage_shifts AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    requested_by = eduos_ctx_user()
    AND status = 'open'
    AND substitute_user_id IS NULL
    AND EXISTS (
      SELECT 1
      FROM users u
      JOIN memberships m ON m.user_id = u.id
      WHERE u.id = absent_user_id
        AND u.status = 'active'
        AND m.district_id = coverage_shifts.district_id
        AND m.school_id = coverage_shifts.school_id
        AND m.status = 'active'
        AND m.role NOT IN ('parent', 'pupil')
    )
    AND (
      eduos_ctx_role() IN ('superintendent', 'it_admin')
      OR (eduos_ctx_role() IN ('principal', 'vice_principal')
        AND school_id = eduos_ctx_school())
      OR (eduos_ctx_role() IN ('teacher', 'driver', 'sro', 'librarian', 'counselor',
          'nurse', 'maintenance', 'lunch_staff', 'coach', 'school_secretary')
        AND absent_user_id = eduos_ctx_user()
        AND school_id = eduos_ctx_school())
    )
  ));
CREATE POLICY shift_update ON coverage_shifts AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner()
    OR eduos_ctx_role() IN ('superintendent', 'it_admin')
    OR (eduos_ctx_role() IN ('principal', 'vice_principal') AND school_id = eduos_ctx_school())
    OR (status = 'open' AND absent_user_id <> eduos_ctx_user()
      AND eduos_coverage_eligible(eduos_ctx_user(), school_id, role_needed))
    OR (substitute_user_id = eduos_ctx_user() AND status IN ('claimed', 'assigned') AND starts_at > now())
    OR (status = 'open' AND (requested_by = eduos_ctx_user() OR absent_user_id = eduos_ctx_user())))
  -- Leads may change any shift in scope, but a held shift always names an eligible
  -- substitute other than the absent person, even through direct runtime SQL.
  WITH CHECK (eduos_is_table_owner()
    OR ((eduos_ctx_role() IN ('superintendent', 'it_admin')
        OR (eduos_ctx_role() IN ('principal', 'vice_principal') AND school_id = eduos_ctx_school()))
      AND (status NOT IN ('claimed', 'assigned')
        OR (substitute_user_id <> absent_user_id
          AND eduos_coverage_eligible(substitute_user_id, school_id, role_needed))))
    OR (status = 'claimed' AND substitute_user_id = eduos_ctx_user()
      AND absent_user_id <> eduos_ctx_user()
      AND eduos_coverage_eligible(eduos_ctx_user(), school_id, role_needed))
    OR (status = 'open' AND substitute_user_id IS NULL)
    OR (status = 'cancelled' AND substitute_user_id IS NULL
      AND (requested_by = eduos_ctx_user() OR absent_user_id = eduos_ctx_user())));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('coverage_shifts');
  END IF;
END $$;

ALTER TABLE coverage_shift_handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE coverage_shift_handoffs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON coverage_shift_handoffs
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY handoff_read ON coverage_shift_handoffs AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR EXISTS (
    SELECT 1 FROM coverage_shifts s WHERE s.id = shift_id
      AND (s.substitute_user_id = eduos_ctx_user() OR s.requested_by = eduos_ctx_user()
        OR s.absent_user_id = eduos_ctx_user() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
        OR (eduos_ctx_role() IN ('principal', 'vice_principal') AND s.school_id = eduos_ctx_school()))));
-- Handoff creation follows shift visibility and binds the row to that shift's tenant and school.
CREATE POLICY handoff_insert ON coverage_shift_handoffs AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR EXISTS (
    SELECT 1 FROM coverage_shifts s WHERE s.id = shift_id
      AND s.district_id = coverage_shift_handoffs.district_id
      AND s.school_id = coverage_shift_handoffs.school_id
      AND s.id = coverage_shift_handoffs.shift_id
      AND (s.requested_by = eduos_ctx_user()
        OR eduos_ctx_role() IN ('superintendent', 'it_admin')
        OR (eduos_ctx_role() IN ('principal', 'vice_principal') AND s.school_id = eduos_ctx_school()))));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('coverage_shift_handoffs');
  END IF;
END $$;

CREATE FUNCTION eduos_coverage_no_overlap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.substitute_user_id IS NOT NULL AND NEW.status IN ('claimed', 'assigned') THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('coverage-sub:' || NEW.substitute_user_id::text, 0));
    IF EXISTS (
      SELECT 1 FROM coverage_shifts s
      WHERE s.id <> NEW.id
        AND s.substitute_user_id = NEW.substitute_user_id AND s.status IN ('claimed', 'assigned')
        AND s.starts_at < NEW.ends_at AND NEW.starts_at < s.ends_at
    ) THEN
      RAISE EXCEPTION 'coverage overlap' USING ERRCODE = '23P01';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_coverage_no_overlap() FROM PUBLIC;
CREATE TRIGGER coverage_no_overlap BEFORE INSERT OR UPDATE ON coverage_shifts
  FOR EACH ROW EXECUTE FUNCTION eduos_coverage_no_overlap();

CREATE FUNCTION eduos_coverage_shift_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor uuid := eduos_ctx_user();
  actor_role text := eduos_ctx_role();
BEGIN
  IF NEW.status = OLD.status THEN
    IF ROW(NEW.substitute_user_id, NEW.claimed_at, NEW.assigned_by, NEW.assigned_at,
           NEW.completed_at, NEW.cancelled_at, NEW.cancelled_by)
       IS DISTINCT FROM
       ROW(OLD.substitute_user_id, OLD.claimed_at, OLD.assigned_by, OLD.assigned_at,
           OLD.completed_at, OLD.cancelled_at, OLD.cancelled_by) THEN
      RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'open' THEN
    IF NEW.status = 'claimed' THEN
      IF NEW.substitute_user_id IS DISTINCT FROM actor
        OR NEW.absent_user_id = actor
        OR NEW.claimed_at IS NULL
        OR NEW.assigned_by IS NOT NULL OR NEW.assigned_at IS NOT NULL
        OR NEW.completed_at IS NOT NULL OR NEW.cancelled_at IS NOT NULL OR NEW.cancelled_by IS NOT NULL
        OR NOT eduos_coverage_eligible(actor, NEW.school_id, NEW.role_needed) THEN
        RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.status = 'assigned' THEN
      IF actor_role IS NULL OR actor_role NOT IN ('superintendent', 'it_admin', 'principal', 'vice_principal')
        OR NEW.assigned_by IS DISTINCT FROM actor OR NEW.assigned_at IS NULL
        OR NEW.substitute_user_id IS NULL OR NEW.substitute_user_id = NEW.absent_user_id
        OR NEW.claimed_at IS NOT NULL
        OR NEW.completed_at IS NOT NULL OR NEW.cancelled_at IS NOT NULL OR NEW.cancelled_by IS NOT NULL
        OR NOT eduos_coverage_eligible(NEW.substitute_user_id, NEW.school_id, NEW.role_needed) THEN
        RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.status = 'cancelled' THEN
      IF ((actor_role IS NULL OR actor_role NOT IN ('superintendent', 'it_admin', 'principal', 'vice_principal'))
          AND actor IS DISTINCT FROM OLD.requested_by AND actor IS DISTINCT FROM OLD.absent_user_id)
        OR NEW.substitute_user_id IS NOT NULL OR NEW.claimed_at IS NOT NULL
        OR NEW.assigned_by IS NOT NULL OR NEW.assigned_at IS NOT NULL
        OR NEW.completed_at IS NOT NULL OR NEW.cancelled_at IS NULL
        OR NEW.cancelled_by IS DISTINCT FROM actor THEN
        RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
      END IF;
    ELSE
      RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
    END IF;
  ELSIF OLD.status IN ('claimed', 'assigned') THEN
    IF NEW.status = 'open' THEN
      IF actor IS DISTINCT FROM OLD.substitute_user_id OR OLD.starts_at <= now()
        OR NEW.substitute_user_id IS NOT NULL OR NEW.claimed_at IS NOT NULL
        OR NEW.assigned_by IS NOT NULL OR NEW.assigned_at IS NOT NULL
        OR NEW.completed_at IS NOT NULL OR NEW.cancelled_at IS NOT NULL OR NEW.cancelled_by IS NOT NULL THEN
        RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.status = 'cancelled' THEN
      IF actor_role IS NULL OR actor_role NOT IN ('superintendent', 'it_admin', 'principal', 'vice_principal')
        OR NEW.substitute_user_id IS DISTINCT FROM OLD.substitute_user_id
        OR NEW.claimed_at IS DISTINCT FROM OLD.claimed_at
        OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by
        OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at
        OR NEW.completed_at IS NOT NULL OR NEW.cancelled_at IS NULL
        OR NEW.cancelled_by IS DISTINCT FROM actor THEN
        RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.status = 'completed' THEN
      IF actor_role IS NULL OR actor_role NOT IN ('superintendent', 'it_admin', 'principal', 'vice_principal')
        OR NEW.substitute_user_id IS DISTINCT FROM OLD.substitute_user_id
        OR NEW.claimed_at IS DISTINCT FROM OLD.claimed_at
        OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by
        OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at
        OR NEW.cancelled_at IS NOT NULL OR NEW.cancelled_by IS NOT NULL
        OR OLD.ends_at > now() OR NEW.completed_at IS NULL THEN
        RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
      END IF;
    ELSE
      RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_coverage_shift_transition() FROM PUBLIC;
CREATE TRIGGER coverage_shift_transition BEFORE UPDATE ON coverage_shifts
  FOR EACH ROW EXECUTE FUNCTION eduos_coverage_shift_transition();

DO $$
DECLARE
  def text;
  kinds text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def
  FROM pg_constraint
  WHERE conrelid = 'notification_outbox'::regclass
    AND conname = 'notification_outbox_kind_check';
  kinds := ARRAY(SELECT DISTINCT (regexp_matches(def, '[''{,]([a-z0-9_]+)(?=[''},])', 'g'))[1]);
  IF NOT 'coverage' = ANY(kinds) THEN
    kinds := kinds || 'coverage'::text;
    ALTER TABLE notification_outbox DROP CONSTRAINT notification_outbox_kind_check;
    EXECUTE format('ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_kind_check CHECK (kind = ANY(%L::text[]))', kinds);
  END IF;
END
$$;
