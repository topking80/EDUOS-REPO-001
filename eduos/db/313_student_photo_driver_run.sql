-- PHOTO-01 slice 2 (docs/PHOTO-01-PROFILE-PHOTOS-REQUIREMENTS.md): the assigned bus driver sees a rider's
-- approved photo only while that route's run is in progress today at the driver's school. The photo is shown to a
-- person and never matched; nothing here stores or reads image content. Same signature as db/280, so the grants are unchanged.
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
$$;
REVOKE ALL ON FUNCTION eduos_student_photo_reader(uuid, uuid) FROM PUBLIC;
