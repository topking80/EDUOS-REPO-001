-- OPS-11 slice 5b-1: the volunteer's limited view (owner decisions, 7 December).
-- A volunteer sees, for an activity they are assigned to with a live
-- certification, only the learners' names, grade levels and which forms are on
-- file (never a grade, a reason, a health note or a contact). The table role is
-- closed to every table (db/259), so this one definer is the whole window. It
-- reads the caller's role and user before anything else and never trusts the
-- owner helper. Sports eligibility from grades is a later slice.
CREATE FUNCTION eduos_volunteer_roster(p_activity uuid)
RETURNS TABLE(student_id uuid, name text, grade_level text, enrollment text, physical_on_file boolean, slips_total integer, slips_granted integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me uuid := eduos_ctx_user(); sch uuid; kind text; today date;
BEGIN
  -- (A second guard: only a certified volunteer can hold an assignment below.)
  IF eduos_ctx_role() IS DISTINCT FROM 'volunteer' OR me IS NULL THEN
    RAISE EXCEPTION 'volunteers only' USING ERRCODE = '42501';
  END IF;
  SELECT a.school_id, a.kind INTO sch, kind FROM activity_volunteers v JOIN school_activities a ON a.id = v.activity_id AND a.district_id = v.district_id
   WHERE v.activity_id = p_activity AND v.user_id = me AND v.district_id = eduos_ctx_district() AND v.ended_at IS NULL
     AND EXISTS (SELECT 1 FROM volunteer_certifications c WHERE c.school_id = v.school_id AND c.user_id = me AND c.ended_at IS NULL
                   AND c.expires_on >= eduos_school_today(v.school_id));
  IF sch IS NULL THEN RAISE EXCEPTION 'not assigned to this activity' USING ERRCODE = '42501'; END IF;
  today := eduos_school_today(sch);
  RETURN QUERY
    SELECT s.id, s.display_name, s.grade_level,
           c.status,
           EXISTS (SELECT 1 FROM student_physical_clearances p WHERE p.student_id = s.id AND p.district_id = s.district_id AND p.expires_on >= today),
           (SELECT count(*)::integer FROM activity_permission_slips l WHERE l.activity_id = p_activity AND l.district_id = s.district_id),
           (SELECT count(*)::integer FROM activity_permission_slips l WHERE l.activity_id = p_activity AND l.district_id = s.district_id
              AND (SELECT g.decision FROM activity_permission_slip_signatures g WHERE g.slip_id = l.id AND g.student_id = s.id
                    ORDER BY g.signed_at DESC LIMIT 1) = 'granted')
      FROM (SELECT e.student_id, e.status FROM program_enrollments e WHERE kind = 'program' AND e.activity_id = p_activity AND e.status = 'active'
            UNION ALL
            SELECT t.student_id, t.status FROM trip_permissions t WHERE kind = 'field_trip' AND t.activity_id = p_activity) c
      JOIN students s ON s.id = c.student_id AND s.district_id = eduos_ctx_district() AND s.records_deleted_at IS NULL
     ORDER BY s.display_name LIMIT 1000;
END $$;
REVOKE ALL ON FUNCTION eduos_volunteer_roster(uuid) FROM PUBLIC;
