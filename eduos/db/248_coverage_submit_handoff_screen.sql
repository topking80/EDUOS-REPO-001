-- APP-15 (owner decisions, 6 December): a substitute may mark their own shift
-- done after it ends, and the school's principal, vice principal or the district
-- confirms it before it counts as completed (pay and records). Handoff notes
-- are screened: a note that names a student at the school, or carries health,
-- IEP or discipline words, is refused (the writer is told which kind to remove).
-- The status gains 'submitted'; leads can still complete a shift directly.

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = 'coverage_shifts'::regclass AND contype = 'c'
             AND (pg_get_constraintdef(oid) ILIKE '%''claimed''%''assigned''%''completed''%')
  LOOP EXECUTE format('ALTER TABLE coverage_shifts DROP CONSTRAINT %I', r.conname); END LOOP;
END $$;
ALTER TABLE coverage_shifts ADD COLUMN submitted_at timestamptz;
ALTER TABLE coverage_shifts ADD CONSTRAINT coverage_shifts_status_248_check
  CHECK (status IN ('open', 'claimed', 'assigned', 'submitted', 'completed', 'cancelled'));
ALTER TABLE coverage_shifts ADD CONSTRAINT coverage_shifts_substitute_248_check
  CHECK (status NOT IN ('claimed', 'assigned', 'submitted', 'completed') OR substitute_user_id IS NOT NULL);
ALTER TABLE coverage_shifts ADD CONSTRAINT coverage_shifts_submitted_248_check
  CHECK (status <> 'submitted' OR submitted_at IS NOT NULL);

-- The substitute may update their own shift after it ends (to submit it); the
-- transition guard below allows only that move for them.
DROP POLICY shift_update ON coverage_shifts;
CREATE POLICY shift_update ON coverage_shifts AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner()
    OR eduos_ctx_role() IN ('superintendent', 'it_admin')
    OR (eduos_ctx_role() IN ('principal', 'vice_principal') AND school_id = eduos_ctx_school())
    OR (status = 'open' AND absent_user_id <> eduos_ctx_user()
      AND eduos_coverage_eligible(eduos_ctx_user(), school_id, role_needed))
    OR (substitute_user_id = eduos_ctx_user() AND status IN ('claimed', 'assigned') AND starts_at > now())
    OR (substitute_user_id = eduos_ctx_user() AND status IN ('claimed', 'assigned') AND ends_at <= now())
    OR (status = 'open' AND (requested_by = eduos_ctx_user() OR absent_user_id = eduos_ctx_user())))
  WITH CHECK (eduos_is_table_owner()
    OR ((eduos_ctx_role() IN ('superintendent', 'it_admin')
        OR (eduos_ctx_role() IN ('principal', 'vice_principal') AND school_id = eduos_ctx_school()))
      AND (status NOT IN ('claimed', 'assigned')
        OR (substitute_user_id <> absent_user_id
          AND eduos_coverage_eligible(substitute_user_id, school_id, role_needed))))
    OR (status = 'claimed' AND substitute_user_id = eduos_ctx_user()
      AND absent_user_id <> eduos_ctx_user()
      AND eduos_coverage_eligible(eduos_ctx_user(), school_id, role_needed))
    OR (status = 'submitted' AND substitute_user_id = eduos_ctx_user())
    OR (status = 'open' AND substitute_user_id IS NULL)
    OR (status = 'cancelled' AND substitute_user_id IS NULL
      AND (requested_by = eduos_ctx_user() OR absent_user_id = eduos_ctx_user())));

CREATE OR REPLACE FUNCTION eduos_coverage_shift_transition()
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
           NEW.completed_at, NEW.cancelled_at, NEW.cancelled_by, NEW.submitted_at)
       IS DISTINCT FROM
       ROW(OLD.substitute_user_id, OLD.claimed_at, OLD.assigned_by, OLD.assigned_at,
           OLD.completed_at, OLD.cancelled_at, OLD.cancelled_by, OLD.submitted_at) THEN
      RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- A submission time belongs only to a submitted or confirmed shift.
  IF NEW.submitted_at IS NOT NULL AND NEW.status NOT IN ('submitted', 'completed') THEN
    RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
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
    ELSIF NEW.status = 'submitted' THEN
      -- The substitute marks the shift done after it ends; a lead confirms it.
      IF actor IS DISTINCT FROM OLD.substitute_user_id OR OLD.ends_at > now() OR NEW.submitted_at IS NULL
        OR NEW.substitute_user_id IS DISTINCT FROM OLD.substitute_user_id
        OR NEW.claimed_at IS DISTINCT FROM OLD.claimed_at
        OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by
        OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at
        OR NEW.completed_at IS NOT NULL OR NEW.cancelled_at IS NOT NULL OR NEW.cancelled_by IS NOT NULL THEN
        RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.status = 'completed' THEN
      IF actor_role IS NULL OR actor_role NOT IN ('superintendent', 'it_admin', 'principal', 'vice_principal')
        OR NEW.submitted_at IS NOT NULL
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
  ELSIF OLD.status = 'submitted' THEN
    IF NEW.status <> 'completed'
      OR actor_role IS NULL OR actor_role NOT IN ('superintendent', 'it_admin', 'principal', 'vice_principal')
      OR NEW.substitute_user_id IS DISTINCT FROM OLD.substitute_user_id
      OR NEW.claimed_at IS DISTINCT FROM OLD.claimed_at
      OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by
      OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at
      OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
      OR NEW.cancelled_at IS NOT NULL OR NEW.cancelled_by IS NOT NULL
      OR NEW.completed_at IS NULL THEN
      RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'invalid coverage transition' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_coverage_shift_transition() FROM PUBLIC;

-- Which kind of sensitive content a handoff note carries, or null. One list
-- for the route (which tells the writer what to remove) and the trigger (which
-- refuses direct SQL). A student's name is matched by whole words of three
-- letters or more; it reads students as the owner, so only the caller's own
-- school (or a district role) can ask.
CREATE FUNCTION eduos_coverage_note_issue(p_school uuid, p_notes text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_notes ~* '\m(medic\w*|allerg\w*|diabet\w*|insulin|asthma\w*|inhaler|epipen|seizure\w*|epilep\w*|adhd|autis\w*|anxiety|depress\w*|diagnos\w*|prescri\w*|disabilit\w*|therap\w*|health plan)\M' THEN RETURN 'health'; END IF;
  IF p_notes ~* '\m(ieps?|504|individuali[sz]ed education|special education|sped|accommodations?)\M' THEN RETURN 'iep'; END IF;
  IF p_notes ~* '\m(disciplin\w*|suspen\w*|detention|expel\w*|expulsion|referrals?|misbehav\w*|behaviou?r (plan|intervention|contract|incident|report))\M' THEN RETURN 'discipline'; END IF;
  IF (eduos_ctx_role() IN ('superintendent', 'it_admin') OR p_school = eduos_ctx_school()) AND EXISTS (
       SELECT 1 FROM students s, regexp_split_to_table(s.display_name, '\s+') AS t
        WHERE s.district_id = eduos_ctx_district() AND s.school_id = p_school AND s.records_deleted_at IS NULL
          AND length(t) >= 3
          AND p_notes ~* ('\m' || regexp_replace(t, '([]$^*+?(){}|.\\[])', '\\\1', 'g') || '\M')) THEN
    RETURN 'student_name';
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION eduos_coverage_note_issue(uuid, text) FROM PUBLIC;

CREATE FUNCTION eduos_coverage_handoff_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE issue text;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  issue := eduos_coverage_note_issue(NEW.school_id, NEW.notes);
  IF issue IS NOT NULL THEN
    RAISE EXCEPTION 'a handoff note can''t include a student name or health, IEP or discipline details (%)', issue USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_coverage_handoff_guard() FROM PUBLIC;
CREATE TRIGGER coverage_handoff_guard BEFORE INSERT ON coverage_shift_handoffs
  FOR EACH ROW EXECUTE FUNCTION eduos_coverage_handoff_guard();
