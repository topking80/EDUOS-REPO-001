-- PHOTO-01 slice 6 (docs/PHOTO-01-PROFILE-PHOTOS-REQUIREMENTS.md): a family can withdraw its child's photo, and an
-- active emergency alert keeps the photo visible to staff.
-- Owner decisions: the family may withdraw, but not during an active emergency: the photo stays visible then, for
-- correct identification, and the withdrawal takes effect when the alert ends. A family keeps seeing its own child's
-- photo, and the school's leaders can still review it; withdrawal hides it from the places staff use (teacher roll,
-- bus run, pick-up queue).
--
-- assumed: "active emergency" means a live, non-drill district alert (db/282) that includes the learner's school.
--   An alert also lifts a place restriction (db/325) for roll, run and pickup, so staff can identify children;
--   taking a new photo (capture) stays restricted. A school's own incident is not read here yet.
--
-- Definer-only table: the runtime role has no direct grant (see runtime_grants.template.sql).
CREATE TABLE student_photo_withdrawals (
  district_id uuid NOT NULL REFERENCES districts(id),
  student_id uuid NOT NULL REFERENCES students(id),
  withdrawn_by uuid NOT NULL REFERENCES users(id),
  withdrawn_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (student_id)
);
ALTER TABLE student_photo_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_photo_withdrawals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON student_photo_withdrawals
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON student_photo_withdrawals AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('student_photo_withdrawals');
  END IF;
END $$;

-- Is a live, non-drill district alert covering this school?
CREATE FUNCTION eduos_school_emergency_active(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM district_safety_alerts a JOIN district_safety_alert_schools x ON x.alert_id = a.id
    WHERE a.district_id = eduos_ctx_district() AND a.status = 'active' AND NOT a.is_drill AND x.school_id = p_school)
$$;
REVOKE ALL ON FUNCTION eduos_school_emergency_active(uuid) FROM PUBLIC;

-- May staff in this place see this learner's photo? During an emergency, always. Otherwise the place must be open
-- and the family must not have withdrawn the photo.
CREATE FUNCTION eduos_student_photo_staff_ok(p_student uuid, p_school uuid, p_place text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_school_emergency_active(p_school)
      OR (eduos_student_photo_place_open(p_school, p_place)
          AND NOT EXISTS (SELECT 1 FROM student_photo_withdrawals w WHERE w.student_id = p_student AND w.district_id = eduos_ctx_district()))
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_staff_ok(uuid, uuid, text) FROM PUBLIC;

-- A linked guardian (not blocked by custody) withdraws or restores the photo. Returns false when the caller may not.
-- Withdrawal is accepted during an emergency too; it simply takes effect when the alert ends.
CREATE FUNCTION eduos_student_photo_withdraw(p_student uuid, p_on boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_ctx_role() <> 'parent' OR NOT eduos_is_linked_student(p_student) OR eduos_custody_blocked(p_student, eduos_ctx_user()) THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM students WHERE id = p_student AND district_id = eduos_ctx_district()) THEN RETURN false; END IF;
  IF p_on THEN
    UPDATE student_photo_withdrawals SET withdrawn_by = eduos_ctx_user(), withdrawn_at = clock_timestamp() WHERE student_id = p_student AND district_id = eduos_ctx_district();
    IF NOT FOUND THEN
      INSERT INTO student_photo_withdrawals(district_id, student_id, withdrawn_by) VALUES (eduos_ctx_district(), p_student, eduos_ctx_user());
    END IF;
  ELSE
    DELETE FROM student_photo_withdrawals WHERE student_id = p_student AND district_id = eduos_ctx_district();
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION eduos_student_photo_withdraw(uuid, boolean) FROM PUBLIC;

-- Is this learner's photo withdrawn? Only a linked guardian or the learner's own school leader may ask.
CREATE FUNCTION eduos_student_photo_withdrawn(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN (eduos_ctx_role() = 'parent' AND eduos_is_linked_student(p_student))
               OR (eduos_ctx_role() = 'principal' AND EXISTS (SELECT 1 FROM students s WHERE s.id = p_student AND s.school_id = eduos_ctx_school() AND s.district_id = eduos_ctx_district()))
         THEN EXISTS (SELECT 1 FROM student_photo_withdrawals w WHERE w.student_id = p_student AND w.district_id = eduos_ctx_district())
         ELSE NULL END
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_withdrawn(uuid) FROM PUBLIC;

-- The reader (latest copy: db/325) with the staff places going through eduos_student_photo_staff_ok.
CREATE OR REPLACE FUNCTION eduos_student_photo_reader(p_student uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())
      OR (eduos_ctx_role() = 'teacher' AND p_school = eduos_ctx_school() AND eduos_teaches_student(p_student)
          AND eduos_student_photo_staff_ok(p_student, p_school, 'roll'))
      OR (eduos_ctx_role() = 'parent' AND eduos_is_linked_student(p_student) AND NOT eduos_custody_blocked(p_student, eduos_ctx_user()))
      OR (eduos_ctx_role() = 'pupil' AND eduos_is_linked_student(p_student))
      OR (eduos_ctx_role() = 'driver' AND p_school = eduos_ctx_school() AND eduos_student_photo_staff_ok(p_student, p_school, 'run') AND EXISTS (
            SELECT 1 FROM transport_rider_assignments a
              JOIN transport_routes r ON r.id = a.route_id AND r.district_id = a.district_id
              JOIN transport_runs x ON x.route_id = r.id AND x.district_id = r.district_id
             WHERE a.student_id = p_student AND a.revoked_at IS NULL AND a.district_id = eduos_ctx_district()
               AND r.driver_user_id = eduos_ctx_user() AND x.driver_user_id = eduos_ctx_user()
               AND x.status = 'in_progress' AND x.service_date = eduos_school_today(r.school_id)))
      OR (eduos_dismissal_crew(p_school) AND eduos_student_photo_staff_ok(p_student, p_school, 'pickup') AND EXISTS (
            SELECT 1 FROM pickup_events e
             WHERE e.student_id = p_student AND e.school_id = p_school AND e.district_id = eduos_ctx_district()
               AND e.service_date = eduos_school_today(p_school)))
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_reader(uuid, uuid) FROM PUBLIC;
