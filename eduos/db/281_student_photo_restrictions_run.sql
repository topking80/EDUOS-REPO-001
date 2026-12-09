-- PHOTO-01 slice 2 (docs/PHOTO-01-PROFILE-PHOTOS-REQUIREMENTS.md, section 9): the assigned driver sees an
-- approved student photo on their active run, and the district and each school can restrict where
-- photos show. Where the two disagree the stricter rule wins: a surface is shown only when neither the
-- district's row nor the school's row restricts it.
--
-- DISPLAY ONLY. Nothing here compares, searches or identifies a face.
--
-- A restriction hides the photo on that screen for the people who work from it (teachers on the roll,
-- the driver on the run). It never hides the photo from the school's leaders or the family: they
-- manage it. Both readers below keep testing roles with eduos_ctx_role(), never a helper that trusts
-- the owner (the owner is true inside a definer).
--
-- shortcut: two screens (roll, run). Pickup and dismissal, adults' own photos, withdrawal and the
-- missing-photo notice come in later slices; the restriction on taking a photo comes with them.

CREATE TABLE student_photo_restrictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid,                       -- null: the district's own rule, for every school
  restrict_roll boolean NOT NULL DEFAULT false,
  restrict_run boolean NOT NULL DEFAULT false,
  set_by uuid NOT NULL REFERENCES users(id),
  set_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE UNIQUE INDEX student_photo_restrictions_district ON student_photo_restrictions(district_id) WHERE school_id IS NULL;
CREATE UNIQUE INDEX student_photo_restrictions_school ON student_photo_restrictions(district_id, school_id) WHERE school_id IS NOT NULL;
ALTER TABLE student_photo_restrictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_photo_restrictions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON student_photo_restrictions
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Only the functions below (running as the owner) read or write rows.
CREATE POLICY owner_only ON student_photo_restrictions AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('student_photo_restrictions');
  END IF;
END $$;

-- May a photo show on this screen at this school? False when the district's rule or the school's rule restricts it.
CREATE FUNCTION eduos_student_photo_surface_ok(p_school uuid, p_surface text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM student_photo_restrictions r
    WHERE r.district_id = eduos_ctx_district() AND (r.school_id IS NULL OR r.school_id = p_school)
      AND CASE p_surface WHEN 'roll' THEN r.restrict_roll WHEN 'run' THEN r.restrict_run ELSE true END)
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_surface_ok(uuid, text) FROM PUBLIC;

-- Who may see a student's photo: the school's leaders, the student's teachers (unless the roll is
-- restricted), the driver of an in-progress run today that the student rides (unless the run is
-- restricted; the run's driver must also be the route's assigned driver), the linked guardian (unless a custody restriction applies) and the student.
CREATE OR REPLACE FUNCTION eduos_student_photo_reader(p_student uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())
      OR (eduos_ctx_role() = 'teacher' AND p_school = eduos_ctx_school() AND eduos_teaches_student(p_student)
          AND eduos_student_photo_surface_ok(p_school, 'roll'))
      OR (eduos_ctx_role() = 'driver' AND p_school = eduos_ctx_school() AND eduos_student_photo_surface_ok(p_school, 'run')
          AND EXISTS (SELECT 1 FROM transport_runs x JOIN transport_rider_assignments a ON a.route_id = x.route_id AND a.district_id = x.district_id
                       JOIN transport_routes r ON r.id = x.route_id AND r.district_id = x.district_id AND r.driver_user_id = eduos_ctx_user()
                       WHERE x.district_id = eduos_ctx_district() AND x.school_id = p_school AND x.driver_user_id = eduos_ctx_user()
                         AND x.status = 'in_progress' AND x.service_date = eduos_school_today(x.school_id)
                         AND a.student_id = p_student AND a.revoked_at IS NULL))
      OR (eduos_ctx_role() = 'parent' AND eduos_is_linked_student(p_student) AND NOT eduos_custody_blocked(p_student, eduos_ctx_user()))
      OR (eduos_ctx_role() = 'pupil' AND eduos_is_linked_student(p_student))
$$;

-- Set the district's rule (superintendent, p_school null) or the caller's own school's rule (principal).
CREATE FUNCTION eduos_student_photo_restrict(p_school uuid, p_roll boolean, p_run boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF NOT ((eduos_ctx_role() = 'superintendent' AND p_school IS NULL)
       OR (eduos_ctx_role() = 'principal' AND p_school IS NOT NULL AND p_school = eduos_ctx_school())) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  -- Two first saves at once would both miss the UPDATE and collide on the unique index; one waits for the other.
  PERFORM pg_advisory_xact_lock(hashtextextended('student-photo-restrict:' || eduos_ctx_district()::text || ':' || coalesce(p_school::text, ''), 0));
  UPDATE student_photo_restrictions SET restrict_roll = p_roll, restrict_run = p_run, set_by = eduos_ctx_user(), set_at = clock_timestamp()
   WHERE district_id = eduos_ctx_district() AND school_id IS NOT DISTINCT FROM p_school;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    INSERT INTO student_photo_restrictions(district_id, school_id, restrict_roll, restrict_run, set_by)
      VALUES (eduos_ctx_district(), p_school, p_roll, p_run, eduos_ctx_user());
  END IF;
  RETURN jsonb_build_object('roll', p_roll, 'run', p_run);
END $$;

-- The rules the caller may read: the district's (superintendent, principal) and the principal's school's.
CREATE FUNCTION eduos_student_photo_restrictions() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN eduos_ctx_role() IN ('superintendent', 'principal') THEN jsonb_build_object(
    'district', (SELECT jsonb_build_object('roll', r.restrict_roll, 'run', r.restrict_run) FROM student_photo_restrictions r
                  WHERE r.district_id = eduos_ctx_district() AND r.school_id IS NULL),
    'school', CASE WHEN eduos_ctx_role() = 'principal' THEN (SELECT jsonb_build_object('roll', r.restrict_roll, 'run', r.restrict_run)
                  FROM student_photo_restrictions r WHERE r.district_id = eduos_ctx_district() AND r.school_id = eduos_ctx_school()) END)
  END
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_restrict(uuid, boolean, boolean), eduos_student_photo_restrictions() FROM PUBLIC;
