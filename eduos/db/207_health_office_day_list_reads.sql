-- IMP-03 (db/192, db/200): the nurse's day list is in each learner's read review.
--
-- Opening the day list (names and visit reasons) wrote one read-log row with
-- no learner on it, so eduos_ho_reads, which looks rows up by learner, never
-- showed it: a learner's "who read my health records" missed every day-list view.
-- Now the list also logs one row per learner it showed. The summary row stays.

CREATE OR REPLACE FUNCTION eduos_ho_day(p_day date) RETURNS TABLE(id uuid, student_id uuid, student_name text, grade_level text, arrived_at timestamptz,
    reason_category text, outcome text, left_at timestamptz, nurse_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE tz text; n integer;
BEGIN
  IF coalesce(eduos_ctx_role(), '') <> 'nurse' THEN RAISE EXCEPTION 'nurses_only' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(s.timezone, 'UTC') INTO tz FROM schools s WHERE s.id = eduos_ctx_school() AND s.district_id = eduos_ctx_district();
  RETURN QUERY SELECT v.id, v.student_id, s.display_name, s.grade_level, v.arrived_at, v.reason_category, v.outcome, v.left_at, u.display_name
    FROM ho_visits v JOIN students s ON s.id = v.student_id JOIN users u ON u.id = v.nurse_user_id
   WHERE v.district_id = eduos_ctx_district() AND v.school_id = eduos_ctx_school()
     AND ((v.arrived_at AT TIME ZONE coalesce(tz, 'UTC'))::date = p_day OR v.left_at IS NULL)
   ORDER BY v.left_at IS NULL DESC, v.arrived_at DESC;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM eduos_ho_log(eduos_ctx_school(), NULL, 'visit_list', NULL, n);
  -- One row per learner the list showed, so each learner's read review has it.
  INSERT INTO ho_read_log(district_id, school_id, user_id, role, student_id, record_type, record_id, rows_read)
  SELECT DISTINCT eduos_ctx_district(), eduos_ctx_school(), eduos_ctx_user(), 'nurse', v.student_id, 'visit_list', NULL::uuid, 1
    FROM ho_visits v
   WHERE v.district_id = eduos_ctx_district() AND v.school_id = eduos_ctx_school()
     AND ((v.arrived_at AT TIME ZONE coalesce(tz, 'UTC'))::date = p_day OR v.left_at IS NULL);
END $$;
