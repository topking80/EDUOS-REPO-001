-- Attendance: one current mark per learner per day (db/001, db/015, db/045).
--
-- attendance_events is an append-only log of observations: a correction or an
-- offline replay adds a row, and the latest observed one is the day's status
-- (POST /api/attendance, GET /api/attendance/day). Readers that counted or
-- listed raw rows counted a corrected day twice: a learner marked absent and
-- then corrected to present showed as absent on the learner's own view and on
-- every dashboard, and a records transfer to another district counted both.
--
-- attendance_current is that rule as a view: the latest observation per
-- learner and day (observed_at, then id, as the day route already orders).
-- security_invoker, so the row security on attendance_events (db/178, db/179)
-- applies to whoever reads it. Every reader of a day's status uses it; the log
-- itself stays for history, sync packages and records deletion. Sports eligibility
-- counts the current mark too, so a corrected day counts once.

CREATE VIEW attendance_current WITH (security_invoker = true) AS
  SELECT DISTINCT ON (e.district_id, e.student_id, e.event_date) e.*
    FROM attendance_events e
   ORDER BY e.district_id, e.student_id, e.event_date, e.observed_at DESC NULLS LAST, e.id DESC;

-- Sports eligibility (db/060) counts current marks. Otherwise unchanged.
CREATE OR REPLACE FUNCTION eduos_sports_eligibility_inputs(p_activity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); pol sports_eligibility_policy; since date;
BEGIN
  IF NOT eduos_can_see_eligibility(p_activity) THEN
    RAISE EXCEPTION 'eligibility is visible to the coach and athletic director only' USING ERRCODE='42501';
  END IF;
  SELECT * INTO pol FROM sports_eligibility_policy WHERE district_id=d;
  IF pol.district_id IS NULL THEN pol.min_course_percent := 60; pol.min_attendance_percent := 90; pol.window_days := 30; pol.min_records := 5; END IF;
  since := current_date - pol.window_days;
  RETURN jsonb_build_object(
    'policy', jsonb_build_object('minCoursePercent', pol.min_course_percent, 'minAttendancePercent', pol.min_attendance_percent,
                                 'windowDays', pol.window_days, 'minRecords', pol.min_records, 'set', pol.updated_by IS NOT NULL),
    'students', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'studentId', s.id, 'name', s.display_name, 'grade', s.grade_level, 'jersey', r.jersey_number,
      'attendance', (SELECT jsonb_build_object(
          'present', count(*) FILTER (WHERE e.status='present'), 'absent', count(*) FILTER (WHERE e.status='absent'),
          'tardy', count(*) FILTER (WHERE e.status='tardy'), 'excused', count(*) FILTER (WHERE e.status='excused'), 'records', count(*))
        FROM attendance_current e WHERE e.district_id=d AND e.student_id=s.id AND e.event_date >= since),
      'courses', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'courseId', c.id, 'title', c.title, 'weights', c.grade_weights,
          'work', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'category', a.category, 'points', a.points_possible::float8,
                     'dueAt', a.due_at, 'retakePolicy', a.retake_policy,
                     'submission', (SELECT jsonb_build_object('pointsEarned', x.points_earned::float8, 'score', x.score::float8, 'gradedAt', x.graded_at)
                                      FROM assignment_submissions x WHERE x.assignment_id=a.id AND x.student_id=s.id AND x.district_id=d LIMIT 1),
                     'attempts', coalesce((SELECT jsonb_agg(jsonb_build_object('status', q.status, 'total', q.total_points::float8, 'possible', q.possible_points::float8) ORDER BY q.attempt_no)
                                      FROM quiz_attempts q WHERE q.assignment_id=a.id AND q.student_id=s.id AND q.district_id=d), '[]'::jsonb)))
                   FROM assignments a WHERE a.course_id=c.id AND a.district_id=d AND a.status IN ('published','closed')), '[]'::jsonb)))
        FROM course_enrollments ce JOIN courses c ON c.id=ce.course_id AND c.district_id=d
       WHERE ce.student_id=s.id AND ce.district_id=d AND ce.status='active' AND c.status='active'), '[]'::jsonb)) ORDER BY s.display_name)
      FROM activity_roster_entries r JOIN students s ON s.id=r.student_id AND s.district_id=d
     WHERE r.activity_id=p_activity AND r.district_id=d AND r.status='active'), '[]'::jsonb));
END; $$;

-- The chief of staff's overview (db/186) and a district records transfer
-- (db/169) count current marks, not every observation. Otherwise unchanged.
CREATE OR REPLACE FUNCTION eduos_cos_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); out jsonb;
BEGIN
  IF NOT eduos_cos_office() OR d IS NULL THEN RETURN NULL; END IF;
  WITH sc AS (SELECT id, name, eduos_school_today(id) AS today FROM schools WHERE district_id = d AND status = 'active'),
  att AS (
    SELECT s.school_id, ae.status, count(*)::int AS n FROM attendance_current ae
      JOIN students s ON s.id = ae.student_id AND s.district_id = ae.district_id
      JOIN sc ON sc.id = s.school_id
     WHERE ae.district_id = d AND ae.event_date = sc.today GROUP BY 1, 2),
  waiting AS (
    SELECT school_id, kind, count(*)::int AS n, max(now() - created_at) AS oldest FROM (
      SELECT school_id, 'access_request' AS kind, created_at FROM access_requests WHERE district_id = d AND status = 'pending'
      UNION ALL SELECT school_id, 'app_request', created_at FROM app_requests WHERE district_id = d AND status = 'pending'
      UNION ALL SELECT school_id, 'enrollment_review', created_at FROM enrollment_applications WHERE district_id = d AND status = 'review'
      UNION ALL SELECT school_id, 'coverage_request', created_at FROM substitute_coverage_requests WHERE district_id = d AND status = 'pending' AND ends_at >= now()
    ) w GROUP BY 1, 2)
  SELECT jsonb_build_object(
    'generatedAt', now(),
    'schools', coalesce(jsonb_agg(jsonb_build_object(
      'schoolId', sc.id, 'name', sc.name, 'day', sc.today,
      'attendance', jsonb_build_object(
        'marked', (SELECT CASE WHEN sum(n) >= 5 THEN sum(n)::int END FROM att WHERE att.school_id = sc.id),
        'present', (SELECT CASE WHEN n >= 5 THEN n END FROM att WHERE att.school_id = sc.id AND att.status = 'present'),
        'absent', (SELECT CASE WHEN n >= 5 THEN n END FROM att WHERE att.school_id = sc.id AND att.status = 'absent'),
        'tardy', (SELECT CASE WHEN n >= 5 THEN n END FROM att WHERE att.school_id = sc.id AND att.status = 'tardy')),
      'activeSafetyIncidents', (SELECT count(*)::int FROM safety_incidents i WHERE i.district_id = d AND i.school_id = sc.id AND i.status IN ('pending','active','reunification')),
      'openServiceWork', (SELECT count(*)::int FROM school_service_work w WHERE w.district_id = d AND w.school_id = sc.id AND w.status IN ('open','in_progress')),
      'coverageNeeded', (SELECT count(*)::int FROM substitute_coverage_requests c WHERE c.district_id = d AND c.school_id = sc.id AND c.status IN ('pending','approved') AND c.ends_at >= now()),
      'waiting', coalesce((SELECT jsonb_object_agg(kind, jsonb_build_object('count', n, 'oldestDays', floor(extract(epoch FROM oldest) / 86400)::int))
                             FROM waiting WHERE waiting.school_id = sc.id), '{}'::jsonb)
    ) ORDER BY sc.name), '[]'::jsonb),
    'district', jsonb_build_object('waiting', coalesce((SELECT jsonb_object_agg(kind, jsonb_build_object('count', n, 'oldestDays', floor(extract(epoch FROM oldest) / 86400)::int))
                             FROM waiting WHERE waiting.school_id IS NULL), '{}'::jsonb)))
    INTO out FROM sc;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION eduos_transfer_prepare(p_learner uuid, p_purpose text, p_sections text[], p_note text, p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE fam uuid := eduos_ctx_family(); sch uuid := eduos_ctx_private_school(); dis uuid := eduos_ctx_district(); v_kind text; label text; prov text; learner jsonb; items jsonb := '[]'::jsonb;
  snap jsonb; tid uuid; allowed text[]; st text; s record;
BEGIN
  IF p_sections IS NULL OR cardinality(p_sections) = 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'choose_what_to_send'); END IF;
  IF fam IS NOT NULL THEN
    v_kind := 'homeschool_family'; allowed := ARRAY['courses','attendance','work'];
    IF eduos_family_authority(p_learner) IS DISTINCT FROM 'full' THEN RETURN jsonb_build_object('ok', false, 'error', 'full_authority_required'); END IF;
    SELECT jsonb_build_object('displayName', l.display_name, 'gradeBand', l.grade_band) INTO learner FROM family_learners l WHERE l.id = p_learner AND l.family_id = fam;
    IF learner IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'learner_not_found'); END IF;
    SELECT display_name INTO label FROM homeschool_families WHERE id = fam;
    prov := 'Entered by the ' || label || ' homeschool family. Not verified by EduOS or any agency.';
    IF p_token_hash IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'token_required'); END IF;
    st := 'ready';
  ELSIF sch IS NOT NULL THEN
    v_kind := 'private_school'; allowed := ARRAY['enrollment','report_cards','attendance'];
    IF NOT eduos_ps_has(ARRAY['school_admin','registrar']) THEN RETURN jsonb_build_object('ok', false, 'error', 'registrar_or_admin_only'); END IF;
    IF NOT eduos_ps_active() THEN RETURN jsonb_build_object('ok', false, 'error', 'school_not_verified'); END IF;
    SELECT jsonb_build_object('displayName', l.display_name, 'gradeLevel', l.grade_level) INTO learner FROM private_school_learners l WHERE l.id = p_learner AND l.school_id = sch;
    IF learner IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'learner_not_found'); END IF;
    SELECT display_name, 'Issued by ' || display_name || ' (' || legal_name || '), a private school verified by the platform on ' || to_char(verified_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')
      || '. Not an accreditation or a government record.' INTO label, prov FROM private_schools WHERE id = sch;
    st := 'awaiting_release';
  ELSIF dis IS NOT NULL THEN
    v_kind := 'district'; allowed := ARRAY['enrollment','final_grades','attendance'];
    IF NOT eduos_district_records_office(p_learner) THEN RETURN jsonb_build_object('ok', false, 'error', 'records_office_only'); END IF;
    IF NOT eduos_district_transfers_on(dis) THEN RETURN jsonb_build_object('ok', false, 'error', 'district_transfers_off'); END IF;
    SELECT jsonb_build_object('displayName', stu.display_name, 'gradeLevel', stu.grade_level), scl.name || ', ' || dd.name,
        'Issued by ' || scl.name || ' in ' || dd.name || ', a school district on EduOS. Not a certified transcript; ask the district for one.'
      INTO learner, label, prov FROM students stu JOIN schools scl ON scl.id = stu.school_id JOIN districts dd ON dd.id = stu.district_id WHERE stu.id = p_learner AND stu.district_id = dis;
    st := 'awaiting_release';
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'no_context');
  END IF;
  IF NOT (p_sections <@ allowed) THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_sections', 'allowed', to_jsonb(allowed)); END IF;
  IF p_purpose IS NULL OR p_purpose NOT IN ('enrollment','records_request','return_to_homeschool','other') THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_purpose'); END IF;

  IF v_kind = 'homeschool_family' THEN
    IF 'courses' = ANY(p_sections) THEN
      FOR s IN SELECT * FROM family_courses WHERE family_id = fam AND learner_id = p_learner AND status <> 'archived' ORDER BY school_year, title LOOP
        items := items || jsonb_build_object('kind', 'course', 'title', s.title || ' (' || s.school_year || ')', 'detail', jsonb_strip_nulls(jsonb_build_object('subject', s.subject,
          'schoolYear', s.school_year, 'status', s.status, 'finalGrade', s.final_grade, 'credits', s.credits, 'completedOn', s.completed_on)));
      END LOOP;
    END IF;
    IF 'attendance' = ANY(p_sections) THEN
      FOR s IN SELECT eduos_school_year(day) AS sy, count(DISTINCT day) FILTER (WHERE kind <> 'absent' AND minutes > 0) AS days, count(DISTINCT day) FILTER (WHERE kind = 'absent') AS absent,
          coalesce(sum(minutes), 0) AS minutes FROM family_attendance WHERE family_id = fam AND learner_id = p_learner AND voided_at IS NULL GROUP BY 1 ORDER BY 1 LOOP
        items := items || jsonb_build_object('kind', 'attendance_year', 'title', 'Attendance ' || s.sy, 'detail', jsonb_build_object('schoolYear', s.sy, 'instructionalDays', s.days,
          'absentDays', s.absent, 'minutes', s.minutes));
      END LOOP;
    END IF;
    IF 'work' = ANY(p_sections) THEN
      FOR s IN SELECT * FROM family_work WHERE family_id = fam AND learner_id = p_learner AND voided_at IS NULL ORDER BY done_on, title LIMIT 500 LOOP
        items := items || jsonb_build_object('kind', 'work', 'title', s.title, 'detail', jsonb_strip_nulls(jsonb_build_object('kind', s.kind, 'doneOn', s.done_on, 'score', s.score,
          'maxScore', s.max_score, 'gradeLabel', s.grade_label, 'provenance', s.provenance, 'source', s.source)));
      END LOOP;
    END IF;
  ELSIF v_kind = 'private_school' THEN
    IF 'enrollment' = ANY(p_sections) THEN
      SELECT jsonb_build_object('kind', 'enrollment', 'title', 'Enrollment at ' || label, 'detail', jsonb_strip_nulls(jsonb_build_object('enrolledOn', enrolled_on, 'withdrawnOn', withdrawn_on,
        'gradeLevel', grade_level, 'status', enrollment_status))) INTO snap FROM private_school_learners WHERE id = p_learner;
      items := items || snap;
    END IF;
    IF 'report_cards' = ANY(p_sections) THEN
      FOR s IN SELECT c.* FROM ps_report_cards c WHERE c.school_id = sch AND c.learner_id = p_learner AND c.status = 'published' ORDER BY c.school_year, c.term LOOP
        items := items || jsonb_build_object('kind', 'report_card', 'title', 'Report card ' || s.school_year || ' ' || s.term, 'detail', jsonb_strip_nulls(jsonb_build_object(
          'schoolYear', s.school_year, 'term', s.term, 'comment', s.comment, 'publishedOn', (s.published_at AT TIME ZONE 'UTC')::date,
          'lines', (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('class', k.name, 'grade', x.grade, 'comment', x.comment)) ORDER BY k.name), '[]')
                      FROM ps_report_card_lines x JOIN ps_classes k ON k.id = x.class_id WHERE x.report_card_id = s.id))));
      END LOOP;
    END IF;
    IF 'attendance' = ANY(p_sections) THEN
      FOR s IN SELECT eduos_school_year(day) AS sy, count(*) FILTER (WHERE status = 'present') AS present, count(*) FILTER (WHERE status = 'tardy') AS tardy,
          count(*) FILTER (WHERE status = 'absent') AS absent, count(*) FILTER (WHERE status = 'excused') AS excused
          FROM ps_attendance WHERE school_id = sch AND learner_id = p_learner AND voided_at IS NULL GROUP BY 1 ORDER BY 1 LOOP
        items := items || jsonb_build_object('kind', 'attendance_year', 'title', 'Attendance ' || s.sy, 'detail', jsonb_build_object('schoolYear', s.sy, 'present', s.present,
          'tardy', s.tardy, 'absent', s.absent, 'excused', s.excused, 'unit', 'class or daily marks'));
      END LOOP;
    END IF;
  ELSE
    IF 'enrollment' = ANY(p_sections) THEN
      SELECT jsonb_build_object('kind', 'enrollment', 'title', 'Enrollment at ' || label, 'detail', jsonb_strip_nulls(jsonb_build_object('gradeLevel', stu.grade_level, 'school', scl.name,
        'enrolledSince', (stu.created_at AT TIME ZONE 'UTC')::date))) INTO snap FROM students stu JOIN schools scl ON scl.id = stu.school_id WHERE stu.id = p_learner;
      items := items || snap;
    END IF;
    IF 'final_grades' = ANY(p_sections) THEN
      -- The current posted grade per course (a corrected grade replaces the one it supersedes).
      FOR s IN SELECT k.title, k.subject, k.term, g.letter, g.percent, (g.posted_at AT TIME ZONE 'UTC')::date AS posted_on
          FROM course_final_grades g JOIN courses k ON k.id = g.course_id
         WHERE g.student_id = p_learner AND g.district_id = dis AND NOT EXISTS (SELECT 1 FROM course_final_grades n WHERE n.supersedes = g.id)
         ORDER BY g.posted_at, k.title LOOP
        items := items || jsonb_build_object('kind', 'final_grade', 'title', s.title || ' (' || s.term || ')', 'detail', jsonb_build_object('subject', s.subject, 'term', s.term,
          'letter', s.letter, 'percent', s.percent, 'postedOn', s.posted_on));
      END LOOP;
    END IF;
    IF 'attendance' = ANY(p_sections) THEN
      FOR s IN SELECT sy, jsonb_object_agg(status, n) AS counts FROM (SELECT eduos_school_year(event_date) AS sy, status, count(*) AS n
          FROM attendance_current WHERE district_id = dis AND student_id = p_learner GROUP BY 1, 2) a GROUP BY sy ORDER BY sy LOOP
        items := items || jsonb_build_object('kind', 'attendance_year', 'title', 'Attendance ' || s.sy, 'detail', jsonb_build_object('schoolYear', s.sy, 'counts', s.counts));
      END LOOP;
    END IF;
  END IF;

  snap := jsonb_build_object('learner', learner, 'source', jsonb_build_object('kind', v_kind, 'name', label), 'provenance', prov, 'purpose', p_purpose,
    'sections', to_jsonb(p_sections), 'items', items, 'preparedAt', now());
  INSERT INTO learner_transfers(source_kind, source_tenant, source_learner, source_label, purpose, note, sections, snapshot, sha256, status, prepared_by,
      released_by, released_at, token_hash, expires_at)
    VALUES (v_kind, coalesce(fam, sch, dis), p_learner, label, p_purpose, nullif(btrim(p_note), ''), p_sections, snap, encode(sha256(convert_to(snap::text, 'UTF8')), 'hex'), st, eduos_ctx_user(),
      CASE WHEN st = 'ready' THEN eduos_ctx_user() END, CASE WHEN st = 'ready' THEN now() END, CASE WHEN st = 'ready' THEN p_token_hash END, CASE WHEN st = 'ready' THEN now() + interval '14 days' END)
    RETURNING id INTO tid;
  PERFORM eduos_transfer_audit('prepare', tid, array_to_string(p_sections, ',') || ';items=' || jsonb_array_length(items) || ';purpose=' || p_purpose);
  RETURN jsonb_build_object('ok', true, 'id', tid, 'status', st, 'items', jsonb_array_length(items));
END $$;
