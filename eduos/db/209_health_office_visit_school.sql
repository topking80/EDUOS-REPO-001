-- HO-01 follow-up (db/192, db/203, docs/HEALTH-OFFICE-ARCHITECTURE.md): a visit
-- belongs to the school where it happened.
--
-- 192 checked a nurse's access to a visit against the learner's CURRENT
-- school. When a learner moved school, the new school's nurse could read,
-- edit and check out the old school's visits (nurse working notes included),
-- and the nurse who recorded them lost them. Health records move between
-- schools only through the transfer approval (HO-07), so:
--  * reading, editing, checking out and notifying on a visit need a nurse at
--    the visit's own school (eduos_ho_nurse_at);
--  * checking in and the learner search still need the learner's current
--    school (eduos_ho_nurse_of), and the search shows an open visit only
--    when it is at this school;
--  * the day list shows this school's visits even for learners who have
--    since moved, so an open visit can still be checked out where it began.

CREATE FUNCTION eduos_ho_nurse_at(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(eduos_ctx_role(), '') = 'nurse' AND p_school IS NOT NULL AND p_school = eduos_ctx_school()
$$;

CREATE OR REPLACE FUNCTION eduos_ho_find_students(p_q text) RETURNS TABLE(id uuid, display_name text, grade_level text, local_student_number text, open_visit uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.display_name, s.grade_level, s.local_student_number,
         (SELECT v.id FROM ho_visits v WHERE v.district_id = s.district_id AND v.student_id = s.id AND v.left_at IS NULL AND v.school_id = s.school_id)
    FROM students s
   WHERE coalesce(eduos_ctx_role(), '') = 'nurse' AND s.district_id = eduos_ctx_district() AND s.school_id = eduos_ctx_school() AND s.records_deleted_at IS NULL
     AND length(btrim(p_q)) >= 2
     AND (s.display_name ILIKE '%' || replace(replace(replace(btrim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' OR s.local_student_number = btrim(p_q))
   ORDER BY s.display_name LIMIT 20
$$;

CREATE OR REPLACE FUNCTION eduos_ho_update_visit(p_visit uuid, p_reason text, p_assessment text, p_care text, p_family_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v ho_visits; cats text[];
BEGIN
  SELECT * INTO v FROM ho_visits WHERE id = p_visit AND district_id = eduos_ctx_district() FOR UPDATE;
  IF v.id IS NULL OR NOT eduos_ho_nurse_at(v.school_id) THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  -- The definers run as the table owner, so the trigger's lock doesn't apply here: check it.
  IF v.left_at IS NOT NULL AND v.left_at < now() - interval '24 hours' THEN RAISE EXCEPTION 'visit_locked_after_24_hours' USING ERRCODE = 'P0001'; END IF;
  SELECT reason_categories INTO cats FROM ho_settings WHERE district_id = eduos_ctx_district();
  IF p_reason IS NOT NULL AND NOT p_reason = ANY(cats) THEN RAISE EXCEPTION 'reason_not_in_district_list' USING ERRCODE = 'P0001'; END IF;
  UPDATE ho_visits SET reason_category = coalesce(p_reason, reason_category), assessment = p_assessment, care_given = p_care,
         family_note = p_family_note, updated_by = eduos_ctx_user() WHERE id = p_visit;
END $$;

CREATE OR REPLACE FUNCTION eduos_ho_check_out(p_visit uuid, p_outcome text) RETURNS TABLE(student_id uuid, school_id uuid, outcome text, left_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v ho_visits;
BEGIN
  SELECT * INTO v FROM ho_visits h WHERE h.id = p_visit AND h.district_id = eduos_ctx_district() FOR UPDATE;
  IF v.id IS NULL OR NOT eduos_ho_nurse_at(v.school_id) THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v.left_at IS NOT NULL THEN RAISE EXCEPTION 'already_checked_out' USING ERRCODE = 'P0001'; END IF;
  RETURN QUERY UPDATE ho_visits h SET outcome = p_outcome, left_at = now(), updated_by = eduos_ctx_user() WHERE h.id = p_visit
    RETURNING h.student_id, h.school_id, h.outcome, h.left_at;
END $$;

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
END $$;

CREATE OR REPLACE FUNCTION eduos_ho_visit(p_visit uuid) RETURNS TABLE(id uuid, student_id uuid, student_name text, school_id uuid, arrived_at timestamptz,
    reason_category text, assessment text, care_given text, family_note text, outcome text, left_at timestamptz,
    guardians_notified_at timestamptz, return_note_sent_at timestamptz, nurse_name text, updated_at timestamptz, versions integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE sid uuid; sch uuid;
BEGIN
  SELECT v.student_id, v.school_id INTO sid, sch FROM ho_visits v WHERE v.id = p_visit AND v.district_id = eduos_ctx_district();
  IF sid IS NULL OR NOT eduos_ho_nurse_at(sch) THEN RETURN; END IF;
  PERFORM eduos_ho_log(sch, sid, 'visit', p_visit, 1);
  RETURN QUERY SELECT v.id, v.student_id, s.display_name, v.school_id, v.arrived_at, v.reason_category, v.assessment, v.care_given, v.family_note,
      v.outcome, v.left_at, v.guardians_notified_at, v.return_note_sent_at, u.display_name, v.updated_at,
      (SELECT count(*)::int FROM ho_visit_versions x WHERE x.visit_id = v.id)
    FROM ho_visits v JOIN students s ON s.id = v.student_id JOIN users u ON u.id = v.nurse_user_id WHERE v.id = p_visit;
END $$;

CREATE OR REPLACE FUNCTION eduos_ho_visit_targets(p_visit uuid)
RETURNS TABLE(student_name text, school_id uuid, outcome text, current_teachers uuid[], guardians uuid[], notify text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v ho_visits; tz text; local_now timestamp;
BEGIN
  SELECT * INTO v FROM ho_visits h WHERE h.id = p_visit AND h.district_id = eduos_ctx_district();
  IF v.id IS NULL OR NOT eduos_ho_nurse_at(v.school_id) THEN RETURN; END IF;
  SELECT coalesce(s.timezone, 'UTC') INTO tz FROM schools s WHERE s.id = v.school_id;
  local_now := now() AT TIME ZONE tz;
  RETURN QUERY SELECT
    (SELECT s.display_name FROM students s WHERE s.id = v.student_id), v.school_id, v.outcome,
    coalesce((SELECT array_agg(DISTINCT k.teacher_user_id) FROM course_enrollments e
        JOIN courses k ON k.id = e.course_id AND k.district_id = v.district_id
        JOIN course_meetings m ON m.course_id = k.id AND m.district_id = v.district_id AND m.ended_at IS NULL
        LEFT JOIN course_meeting_changes c ON c.course_id = k.id AND c.district_id = v.district_id AND c.day = local_now::date AND c.withdrawn_at IS NULL
       WHERE e.student_id = v.student_id AND e.status = 'active' AND k.teacher_user_id IS NOT NULL
         AND extract(isodow FROM local_now)::smallint = ANY(m.weekdays)
         AND local_now::date >= m.effective_from AND (m.effective_until IS NULL OR local_now::date <= m.effective_until)
         AND coalesce(c.kind, '') <> 'cancelled'
         AND local_now::time BETWEEN coalesce(CASE WHEN c.kind = 'retimed' THEN c.starts END, m.starts) AND coalesce(CASE WHEN c.kind = 'retimed' THEN c.ends END, m.ends)),
      '{}'::uuid[]),
    coalesce((SELECT array_agg(l.user_id) FROM student_user_links l
       WHERE l.student_id = v.student_id AND l.district_id = v.district_id AND l.status = 'active' AND l.relationship IN ('parent','guardian')
         AND NOT EXISTS (SELECT 1 FROM student_custody_restrictions r WHERE r.student_id = v.student_id AND r.district_id = v.district_id
                          AND r.restricted_user_id = l.user_id AND r.lifted_at IS NULL AND eduos_custody_in_force(r.school_id, r.ends_on))),
      '{}'::uuid[]),
    coalesce((SELECT st.notify_guardians FROM ho_settings st WHERE st.district_id = v.district_id), 'every_visit');
END $$;

CREATE OR REPLACE FUNCTION eduos_ho_mark_notified(p_visit uuid, p_guardians boolean, p_return_note boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE ho_visits SET guardians_notified_at = CASE WHEN p_guardians THEN now() ELSE guardians_notified_at END,
         return_note_sent_at = CASE WHEN p_return_note THEN now() ELSE return_note_sent_at END, updated_by = eduos_ctx_user()
   WHERE id = p_visit AND district_id = eduos_ctx_district() AND eduos_ho_nurse_at(school_id)
$$;

-- Only the definers above call it; the runtime role never needs it.
REVOKE ALL ON FUNCTION eduos_ho_nurse_at(uuid) FROM PUBLIC;
