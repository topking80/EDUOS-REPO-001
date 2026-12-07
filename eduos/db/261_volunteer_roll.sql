-- OPS-11 slice 5b-2: a volunteer enters the roll and drop-offs for the activity
-- they are assigned to (owner, 7 December). The volunteer stays closed to the
-- roll and movement tables (db/259); two definers are the only way in. Each
-- checks, from the caller's own role and user, a live assignment and a live,
-- unexpired certification, and repeats the school's rules because the tables'
-- guards do not run for the owner: today at the school, and a child who is on
-- the activity today. Pick-up is not here: a release is recorded at the
-- school's pick-up desk, and who may do that for a club is a separate decision.

-- The school of an activity the caller, a volunteer, is assigned to and certified for.
CREATE FUNCTION eduos_volunteer_school(p_activity uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE me uuid := eduos_ctx_user(); sch uuid;
BEGIN
  -- (Only a certified volunteer can hold an assignment, so the lookup below is a second guard for this check.)
  IF eduos_ctx_role() IS DISTINCT FROM 'volunteer' OR me IS NULL THEN
    RAISE EXCEPTION 'volunteers only' USING ERRCODE = '42501';
  END IF;
  SELECT a.school_id INTO sch FROM activity_volunteers v JOIN school_activities a ON a.id = v.activity_id AND a.district_id = v.district_id
   WHERE v.activity_id = p_activity AND v.user_id = me AND v.district_id = eduos_ctx_district() AND v.ended_at IS NULL
     AND EXISTS (SELECT 1 FROM volunteer_certifications c WHERE c.school_id = v.school_id AND c.user_id = me AND c.ended_at IS NULL
                   AND c.expires_on >= eduos_school_today(v.school_id));
  IF sch IS NULL THEN RAISE EXCEPTION 'not assigned to this activity' USING ERRCODE = '42501'; END IF;
  RETURN sch;
END $$;
REVOKE ALL ON FUNCTION eduos_volunteer_school(uuid) FROM PUBLIC;

-- The roster now uses the one check. (Replaces db/260's body; same signature.)
CREATE OR REPLACE FUNCTION eduos_volunteer_roster(p_activity uuid)
RETURNS TABLE(student_id uuid, name text, grade_level text, enrollment text, physical_on_file boolean, slips_total integer, slips_granted integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE sch uuid := eduos_volunteer_school(p_activity); kind text; today date;
BEGIN
  SELECT a.kind INTO kind FROM school_activities a WHERE a.id = p_activity AND a.district_id = eduos_ctx_district();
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

-- Mark one child on today's roll; a mark can be corrected the same day.
CREATE FUNCTION eduos_volunteer_mark(p_activity uuid, p_student uuid, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE sch uuid := eduos_volunteer_school(p_activity); today date;
BEGIN
  today := eduos_school_today(sch);
  -- (The table's own CHECK says the same; this gives a clearer error.)
  IF p_status NOT IN ('present', 'late', 'excused', 'absent') THEN RAISE EXCEPTION 'invalid status' USING ERRCODE = '22023'; END IF;
  IF NOT eduos_child_on_activity_today(p_activity, p_student, today) THEN
    RAISE EXCEPTION 'the child is not on this activity today' USING ERRCODE = '23514';
  END IF;
  UPDATE activity_day_roll SET status = p_status, marked_by = eduos_ctx_user(), marked_at = clock_timestamp()
   WHERE activity_id = p_activity AND roll_date = today AND student_id = p_student;
  IF NOT FOUND THEN
    INSERT INTO activity_day_roll(district_id, school_id, activity_id, roll_date, student_id, status, marked_by)
      VALUES (eduos_ctx_district(), sch, p_activity, today, p_student, p_status, eduos_ctx_user());
  END IF;
END $$;
REVOKE ALL ON FUNCTION eduos_volunteer_mark(uuid, uuid, text) FROM PUBLIC;

-- Record one child's drop-off today (once; a second is a unique violation).
CREATE FUNCTION eduos_volunteer_drop_off(p_activity uuid, p_student uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE sch uuid := eduos_volunteer_school(p_activity); today date;
BEGIN
  today := eduos_school_today(sch);
  IF NOT eduos_child_on_activity_today(p_activity, p_student, today) THEN
    RAISE EXCEPTION 'the child is not on this activity today' USING ERRCODE = '23514';
  END IF;
  INSERT INTO activity_movements(district_id, school_id, activity_id, movement_date, student_id, kind, recorded_by)
    VALUES (eduos_ctx_district(), sch, p_activity, today, p_student, 'drop_off', eduos_ctx_user());
END $$;
REVOKE ALL ON FUNCTION eduos_volunteer_drop_off(uuid, uuid) FROM PUBLIC;
