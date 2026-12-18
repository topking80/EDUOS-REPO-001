-- PHOTO-01 slice 3 (docs/PHOTO-01-PROFILE-PHOTOS-REQUIREMENTS.md): the school's named dismissal crew
-- (SRO, counselor, secretary, db/227) may see the approved photo of a learner who has a pick-up
-- event today at their school, so they can check the right child is released. Display only. Same
-- signature as db/313, so the grants are unchanged; every earlier clause is kept as it was.
CREATE OR REPLACE FUNCTION eduos_student_photo_reader(p_student uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())
      OR (eduos_ctx_role() = 'teacher' AND p_school = eduos_ctx_school() AND eduos_teaches_student(p_student))
      OR (eduos_ctx_role() = 'parent' AND eduos_is_linked_student(p_student) AND NOT eduos_custody_blocked(p_student, eduos_ctx_user()))
      OR (eduos_ctx_role() = 'pupil' AND eduos_is_linked_student(p_student))
      OR (eduos_ctx_role() = 'driver' AND p_school = eduos_ctx_school() AND EXISTS (
            SELECT 1 FROM transport_rider_assignments a
              JOIN transport_routes r ON r.id = a.route_id AND r.district_id = a.district_id
              JOIN transport_runs x ON x.route_id = r.id AND x.district_id = r.district_id
             WHERE a.student_id = p_student AND a.revoked_at IS NULL AND a.district_id = eduos_ctx_district()
               AND r.driver_user_id = eduos_ctx_user() AND x.driver_user_id = eduos_ctx_user()
               AND x.status = 'in_progress' AND x.service_date = eduos_school_today(r.school_id)))
      OR (eduos_dismissal_crew(p_school) AND EXISTS (
            SELECT 1 FROM pickup_events e
             WHERE e.student_id = p_student AND e.school_id = p_school AND e.district_id = eduos_ctx_district()
               AND e.service_date = eduos_school_today(p_school)))
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_reader(uuid, uuid) FROM PUBLIC;
