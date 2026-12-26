CREATE TABLE athletic_officials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  association_ref text NOT NULL CHECK (association_ref ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  registration_ref text NOT NULL CHECK (length(regexp_replace(registration_ref, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 1 AND 100),
  display_name text NOT NULL CHECK (length(regexp_replace(display_name, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 1 AND 200),
  activity_scope text[] NOT NULL CHECK (array_ndims(activity_scope) = 1 AND cardinality(activity_scope) BETWEEN 1 AND 100),
  certified_from date NOT NULL,
  certified_to date NOT NULL,
  certification_evidence text NOT NULL CHECK (length(regexp_replace(certification_evidence, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 3 AND 500),
  staff_user_id uuid REFERENCES users(id),
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'active',
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  retire_reason text CHECK (length(regexp_replace(retire_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 3 AND 500),
  UNIQUE (district_id, id),
  CHECK (isfinite(certified_from) AND isfinite(certified_to) AND certified_to >= certified_from),
  CHECK ((status = 'active' AND retired_by IS NULL AND retired_at IS NULL AND retire_reason IS NULL)
      OR (status = 'retired' AND retired_by IS NOT NULL AND retired_at IS NOT NULL AND retire_reason IS NOT NULL))
);

CREATE TABLE athletic_official_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  contest_id uuid NOT NULL,
  official_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('referee','umpire','judge','line','other')),
  status text NOT NULL DEFAULT 'requested',
  requested_by uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  withdrawn_by uuid REFERENCES users(id),
  withdrawn_at timestamptz,
  withdraw_reason text CHECK (length(regexp_replace(withdraw_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 3 AND 500),
  CONSTRAINT official_contest_scope_fk FOREIGN KEY (district_id, school_id, contest_id) REFERENCES school_events(district_id, school_id, id),
  CONSTRAINT official_credential_scope_fk FOREIGN KEY (district_id, official_id) REFERENCES athletic_officials(district_id, id),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK ((status = 'requested' AND approved_by IS NULL) OR (status = 'approved' AND approved_by IS NOT NULL) OR status = 'withdrawn'),
  CHECK (approved_by IS DISTINCT FROM requested_by),
  CHECK ((status = 'withdrawn') = (withdrawn_by IS NOT NULL)
     AND (status = 'withdrawn') = (withdrawn_at IS NOT NULL)
     AND (status = 'withdrawn') = (withdraw_reason IS NOT NULL))
);

CREATE INDEX athletic_official_assignments_contest ON athletic_official_assignments(district_id, contest_id);
CREATE INDEX athletic_official_assignments_booking ON athletic_official_assignments(district_id, official_id)
  WHERE status = 'approved';

ALTER TABLE athletic_officials ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_officials FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_officials');

CREATE POLICY tenant_isolation ON athletic_officials
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_official_read ON athletic_officials AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent','principal')
    OR eduos_is_athletic_director(eduos_ctx_school()));
-- District credentials follow ATH-04's superintendent-only control of district records.
CREATE POLICY athletic_official_record ON athletic_officials AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL
    AND status = 'active' AND recorded_by = eduos_ctx_user());
CREATE POLICY athletic_official_retire ON athletic_officials AS RESTRICTIVE FOR UPDATE
  USING (eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL)
  WITH CHECK (retired_by = eduos_ctx_user());

ALTER TABLE athletic_official_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE athletic_official_assignments FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('athletic_official_assignments');

CREATE POLICY tenant_isolation ON athletic_official_assignments
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY athletic_official_assignment_read ON athletic_official_assignments AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
    OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school())
    OR eduos_is_athletic_director(school_id));
CREATE POLICY athletic_official_assignment_request ON athletic_official_assignments AS RESTRICTIVE FOR INSERT
  WITH CHECK (status = 'requested' AND requested_by = eduos_ctx_user() AND eduos_is_athletic_director(school_id));
CREATE POLICY athletic_official_assignment_update ON athletic_official_assignments AS RESTRICTIVE FOR UPDATE
  USING ((eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL) OR eduos_is_athletic_director(school_id))
  WITH CHECK ((status = 'approved' AND eduos_ctx_role() = 'superintendent' AND approved_by = eduos_ctx_user())
    OR (status = 'withdrawn' AND withdrawn_by = eduos_ctx_user()));

CREATE FUNCTION eduos_official_staff_member(p_district uuid, p_user uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM memberships m WHERE m.district_id = p_district AND m.user_id = p_user
    AND m.role NOT IN ('parent','pupil') AND m.status = 'active' AND (p_school IS NULL OR m.school_id = p_school))
$$;

CREATE FUNCTION eduos_athletic_official_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.registration_ref := regexp_replace(NEW.registration_ref, '^[[:space:]]+|[[:space:]]+$', '', 'g');
    IF (SELECT count(DISTINCT activity) FROM unnest(NEW.activity_scope) AS scope(activity)
        WHERE activity ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
       <> cardinality(NEW.activity_scope) THEN
      RAISE EXCEPTION 'invalid official activity scope' USING ERRCODE = '23514', CONSTRAINT = 'official_activity_scope';
    END IF;
    IF NEW.staff_user_id IS NOT NULL AND NOT eduos_official_staff_member(NEW.district_id, NEW.staff_user_id, NULL) THEN
      RAISE EXCEPTION 'invalid official staff link' USING ERRCODE = '23514', CONSTRAINT = 'official_staff_membership';
    END IF;
    RETURN NEW;
  END IF;

  IF ROW(NEW.id, NEW.district_id, NEW.association_ref, NEW.registration_ref, NEW.display_name, NEW.activity_scope,
         NEW.certified_from, NEW.certified_to, NEW.certification_evidence, NEW.staff_user_id, NEW.recorded_by, NEW.recorded_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.district_id, OLD.association_ref, OLD.registration_ref, OLD.display_name, OLD.activity_scope,
         OLD.certified_from, OLD.certified_to, OLD.certification_evidence, OLD.staff_user_id, OLD.recorded_by, OLD.recorded_at) THEN
    RAISE EXCEPTION 'official credential is immutable' USING ERRCODE = '23514', CONSTRAINT = 'official_immutable';
  END IF;
  IF OLD.status <> 'active' OR NEW.status <> 'retired' THEN
    RAISE EXCEPTION 'invalid official transition' USING ERRCODE = '23514', CONSTRAINT = 'invalid_official_transition';
  END IF;
  NEW.retired_at := now();
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_official_contest(p_id uuid)
RETURNS TABLE (district_id uuid, school_id uuid, activity_id uuid, starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT e.district_id, e.school_id, e.activity_id, e.starts_at, e.ends_at
  FROM school_events e JOIN school_activities s ON s.id = e.activity_id
  WHERE e.id = p_id AND e.event_kind = 'sport' AND s.kind = 'sport'
    AND isfinite(e.starts_at) AND isfinite(e.ends_at)
$$;

CREATE FUNCTION eduos_official_approval_error(p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  a athletic_official_assignments%ROWTYPE;
  o athletic_officials%ROWTYPE;
  e record;
  contest_date date;
BEGIN
  SELECT * INTO a FROM athletic_official_assignments WHERE id = p_id;
  IF NOT FOUND THEN RETURN 'official_assignment_not_found'; END IF;
  SELECT * INTO e FROM eduos_official_contest(a.contest_id);
  IF NOT FOUND THEN RETURN 'official_contest_not_found'; END IF;
  SELECT * INTO o FROM athletic_officials WHERE id = a.official_id;
  IF o.status <> 'active' THEN RETURN 'official_retired'; END IF;
  IF NOT (e.activity_id::text = ANY(o.activity_scope)) THEN RETURN 'official_activity_uncertified'; END IF;
  SELECT (e.starts_at AT TIME ZONE coalesce(z.name, 'UTC'))::date INTO contest_date
    FROM schools s LEFT JOIN pg_timezone_names z ON z.name = s.timezone
    WHERE s.id = a.school_id;
  IF contest_date NOT BETWEEN o.certified_from AND o.certified_to THEN RETURN 'official_certification_outside_period'; END IF;
  IF contest_date < eduos_school_today(a.school_id) THEN RETURN 'official_contest_past'; END IF;
  -- School events identify the host only.
  IF eduos_official_staff_member(a.district_id, o.staff_user_id, a.school_id) THEN RETURN 'official_staff_conflict'; END IF;
  IF EXISTS (
    SELECT 1 FROM athletic_official_assignments b
    JOIN athletic_officials booked ON booked.id = b.official_id
    JOIN school_events scheduled ON scheduled.id = b.contest_id
    WHERE b.district_id = a.district_id AND b.status = 'approved' AND b.id <> a.id
      AND ((booked.association_ref, booked.registration_ref) = (o.association_ref, o.registration_ref)
           OR booked.staff_user_id = o.staff_user_id)
      AND scheduled.starts_at < e.ends_at AND scheduled.ends_at > e.starts_at
  ) THEN RETURN 'official_assignment_overlap'; END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION eduos_athletic_official_assignment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  issue text;
BEGIN
  IF TG_WHEN = 'BEFORE' THEN
    IF ROW(NEW.id, NEW.district_id, NEW.school_id, NEW.contest_id, NEW.official_id, NEW.role, NEW.requested_by, NEW.requested_at)
       IS DISTINCT FROM
       ROW(OLD.id, OLD.district_id, OLD.school_id, OLD.contest_id, OLD.official_id, OLD.role, OLD.requested_by, OLD.requested_at) THEN
      RAISE EXCEPTION 'assignment request is immutable' USING ERRCODE = '23514', CONSTRAINT = 'official_assignment_immutable';
    END IF;
    IF OLD.status = 'requested' AND NEW.status = 'approved' THEN
      NEW.approved_at := now();
    ELSIF OLD.status IN ('requested','approved') AND NEW.status = 'withdrawn' THEN
      IF ROW(NEW.approved_by, NEW.approved_at) IS DISTINCT FROM ROW(OLD.approved_by, OLD.approved_at) THEN
        RAISE EXCEPTION 'assignment approval is immutable' USING ERRCODE = '23514', CONSTRAINT = 'official_approval_immutable';
      END IF;
      NEW.withdrawn_at := now();
    ELSE
      RAISE EXCEPTION 'invalid assignment transition' USING ERRCODE = '23514', CONSTRAINT = 'invalid_official_assignment_transition';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM eduos_official_contest(NEW.contest_id)) THEN
      RAISE EXCEPTION 'contest not found' USING ERRCODE = '23514', CONSTRAINT = 'official_contest_not_found';
    END IF;
    RETURN NEW;
  END IF;

  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'official approval requires read committed isolation' USING ERRCODE = '25000';
  END IF;
  -- A registration or staff link can span multiple credential rows.
  PERFORM pg_advisory_xact_lock(hashtextextended('official-approval:' || NEW.district_id, 0));
  PERFORM 1 FROM athletic_officials WHERE id = NEW.official_id FOR SHARE;
  -- The new row version makes concurrent repeatable-read schedule edits retry.
  UPDATE school_events SET starts_at = starts_at WHERE id = NEW.contest_id AND district_id = NEW.district_id;
  issue := eduos_official_approval_error(NEW.id);
  IF issue = 'official_assignment_overlap' THEN
    RAISE EXCEPTION 'official assignment overlaps' USING ERRCODE = '23P01', CONSTRAINT = issue;
  ELSIF issue IS NOT NULL THEN
    RAISE EXCEPTION 'invalid official approval' USING ERRCODE = '23514', CONSTRAINT = issue;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_official_contest_schedule_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM athletic_official_assignments a
      WHERE a.district_id = OLD.district_id AND a.contest_id = OLD.id AND a.status = 'approved') THEN
    RAISE EXCEPTION 'withdraw official assignments before changing contest schedule'
      USING ERRCODE = '23514', CONSTRAINT = 'official_contest_schedule_locked';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER athletic_official_guard BEFORE INSERT OR UPDATE ON athletic_officials
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_official_guard();
CREATE TRIGGER athletic_official_assignment_update_guard BEFORE UPDATE ON athletic_official_assignments
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_official_assignment_guard();
CREATE TRIGGER athletic_official_assignment_request_guard AFTER INSERT ON athletic_official_assignments
  FOR EACH ROW EXECUTE FUNCTION eduos_athletic_official_assignment_guard();
CREATE TRIGGER athletic_official_assignment_approval_guard AFTER UPDATE ON athletic_official_assignments
  FOR EACH ROW WHEN (NEW.status = 'approved') EXECUTE FUNCTION eduos_athletic_official_assignment_guard();
CREATE TRIGGER athletic_official_contest_schedule_guard BEFORE UPDATE ON school_events
  FOR EACH ROW WHEN (ROW(NEW.starts_at, NEW.ends_at, NEW.activity_id, NEW.event_kind)
    IS DISTINCT FROM ROW(OLD.starts_at, OLD.ends_at, OLD.activity_id, OLD.event_kind))
  EXECUTE FUNCTION eduos_official_contest_schedule_guard();

REVOKE ALL ON FUNCTION eduos_athletic_official_guard(), eduos_athletic_official_assignment_guard(),
  eduos_official_contest_schedule_guard(), eduos_official_staff_member(uuid,uuid,uuid),
  eduos_official_contest(uuid), eduos_official_approval_error(uuid) FROM PUBLIC;
