-- OPS-11 slice 1: before- and after-school programs (owner decisions, 6
-- December; docs/OPS-11-PROGRAMS-REQUIREMENTS.md). A program is a school
-- activity of kind 'program' with set days, a start and end time and a
-- capacity. Enrollment is per learner, since many children in programs have no
-- pupil account: a parent asks for their own child (an active link and no
-- custody block, eduos_pickup_family), the school's principal or vice principal
-- (or the superintendent) approves or declines, and either withdraws. A full
-- program refuses approval. Nothing is deleted.

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = 'school_activities'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%kind%club%sport%'
  LOOP EXECUTE format('ALTER TABLE school_activities DROP CONSTRAINT %I', r.conname); END LOOP;
  ALTER TABLE school_activities ADD CONSTRAINT school_activities_kind_246_check CHECK (kind IN ('club', 'sport', 'program'));
END $$;

-- A program's schedule. days is a bit mask, Monday = 1 through Sunday = 64.
CREATE TABLE school_program_schedules (
  activity_id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  days smallint NOT NULL CHECK (days BETWEEN 1 AND 127),
  starts_at time NOT NULL,
  ends_at time NOT NULL,
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 1000),
  updated_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES school_activities(district_id, school_id, id),
  UNIQUE (district_id, school_id, activity_id),
  CHECK (ends_at > starts_at)
);

CREATE TABLE program_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  student_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'active', 'declined', 'withdrawn')),
  requested_by uuid NOT NULL REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES school_program_schedules(district_id, school_id, activity_id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id),
  UNIQUE (district_id, id),
  CHECK ((status = 'requested') = (decided_at IS NULL)),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
-- One open request or place per learner per program.
CREATE UNIQUE INDEX program_enrollments_open ON program_enrollments(activity_id, student_id) WHERE status IN ('requested', 'active');
CREATE INDEX program_enrollments_student ON program_enrollments(district_id, student_id);

-- The activity must be a program; the server clock is the time.
CREATE FUNCTION eduos_program_schedule_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM school_activities a WHERE a.id = NEW.activity_id
       AND a.district_id = NEW.district_id AND a.school_id = NEW.school_id AND a.kind = 'program') THEN
    RAISE EXCEPTION 'the activity must be a program' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_program_schedule_guard() FROM PUBLIC;
CREATE TRIGGER school_program_schedules_guard BEFORE INSERT OR UPDATE ON school_program_schedules
  FOR EACH ROW EXECUTE FUNCTION eduos_program_schedule_guard();

-- A request is for a learner at the program's school, while the program is
-- published. Status moves requested -> active or declined, and requested or
-- active -> withdrawn; nothing else. Approval takes one lock per program and
-- refuses a full program. The server clock is the time.
CREATE FUNCTION eduos_program_enrollment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cap integer;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM school_activities a WHERE a.id = NEW.activity_id AND a.district_id = NEW.district_id
                     AND a.school_id = NEW.school_id AND a.status = 'published') THEN
      RAISE EXCEPTION 'the program is not open' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.district_id = NEW.district_id
                     AND s.school_id = NEW.school_id AND s.records_deleted_at IS NULL) THEN
      RAISE EXCEPTION 'the learner must be at the program''s school' USING ERRCODE = '23514';
    END IF;
    NEW.requested_at = clock_timestamp();
    RETURN NEW;
  END IF;
  IF NOT ((OLD.status = 'requested' AND NEW.status IN ('active', 'declined', 'withdrawn'))
          OR (OLD.status = 'active' AND NEW.status = 'withdrawn')) THEN
    RAISE EXCEPTION 'an enrollment can''t move from % to %', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'active' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('eduos_program:' || NEW.activity_id::text, 0));
    SELECT capacity INTO cap FROM school_program_schedules WHERE activity_id = NEW.activity_id;
    IF (SELECT count(*) FROM program_enrollments WHERE activity_id = NEW.activity_id AND status = 'active') >= cap THEN
      RAISE EXCEPTION 'the program is full' USING ERRCODE = '23514';
    END IF;
  END IF;
  NEW.decided_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_program_enrollment_guard() FROM PUBLIC;
CREATE TRIGGER program_enrollments_guard BEFORE INSERT OR UPDATE ON program_enrollments
  FOR EACH ROW EXECUTE FUNCTION eduos_program_enrollment_guard();

-- A principal or vice principal at the school (their session role is
-- principal), or the superintendent.
CREATE FUNCTION eduos_program_lead(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())
$$;
REVOKE ALL ON FUNCTION eduos_program_lead(uuid) FROM PUBLIC;

ALTER TABLE school_program_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_program_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_program_schedules
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: as the activity itself (db/056): anyone at the school, and the district.
CREATE POLICY program_schedule_read ON school_program_schedules AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin') OR school_id = eduos_ctx_school());
CREATE POLICY program_schedule_insert ON school_program_schedules AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_program_lead(school_id) AND updated_by = eduos_ctx_user()));
CREATE POLICY program_schedule_update ON school_program_schedules AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id))
  WITH CHECK (eduos_is_table_owner() OR (eduos_program_lead(school_id) AND updated_by = eduos_ctx_user()));

ALTER TABLE program_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE program_enrollments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON program_enrollments
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the school's leads, the superintendent, the program's current staff,
-- and the learner's family (an active link and no custody block).
CREATE POLICY program_enrollment_read ON program_enrollments AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id)
         OR eduos_is_activity_staff(activity_id) OR eduos_pickup_family(student_id));
-- Ask: the learner's family, as themselves.
CREATE POLICY program_enrollment_insert ON program_enrollments AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_pickup_family(student_id) AND requested_by = eduos_ctx_user()));
-- Decide: the school's leads. Withdraw: the leads or the learner's family.
CREATE POLICY program_enrollment_update ON program_enrollments AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id) OR eduos_pickup_family(student_id))
  WITH CHECK (eduos_is_table_owner() OR (decided_by = eduos_ctx_user()
              AND (eduos_program_lead(school_id) OR (eduos_pickup_family(student_id) AND status = 'withdrawn'))));

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('school_program_schedules');
    PERFORM eduos_close_to_chief_of_staff('program_enrollments');
  END IF;
END $$;
