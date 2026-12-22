-- ATH-07 slice 1 (docs/ATH-07-PHYSICAL-CLEARANCE-REQUIREMENTS.md, owner's
-- answers 22 December 2026): the latest physical clearance counts in sports
-- eligibility.
-- * sports_eligibility_policy (db/060, superintendent-only writes, forced RLS)
--   gains the physical rule (block, warn or off; block for new districts, Q3;
--   warn for districts already on EduOS at this upgrade) and how
--   long a physical lasts in days (365 to start, Q2; the 800-day cap matches
--   student_physical_clearances' CHECK). The length fills in the expiry when a
--   recorder gives none; recorded expiries are never changed.
-- * eduos_sports_eligibility_inputs() also returns each athlete's latest
--   clearance dates (db/152, db/154; dates only, never a condition) and the
--   school's today, so "expiring within 30 days" uses the school's calendar.
-- No new table, no grant change (the function keeps its db/060 grant).

-- Owner, 22 December 2026 ("Start on warn"): districts already on EduOS start on
-- warn until their superintendent switches to block; new districts block. The
-- column is added with 'warn' so existing rows get it, then new rows get 'block'.
ALTER TABLE sports_eligibility_policy
  ADD COLUMN physical_rule text NOT NULL DEFAULT 'warn' CHECK (physical_rule IN ('block','warn','off')),
  ADD COLUMN physical_days integer NOT NULL DEFAULT 365 CHECK (physical_days BETWEEN 30 AND 800);
ALTER TABLE sports_eligibility_policy ALTER COLUMN physical_rule SET DEFAULT 'block';
-- A district with no policy row yet uses this starting rule: 'warn' for those
-- that existed at this upgrade, 'block' for districts made after it.
ALTER TABLE districts ADD COLUMN physical_rule_start text NOT NULL DEFAULT 'warn' CHECK (physical_rule_start IN ('block','warn'));
ALTER TABLE districts ALTER COLUMN physical_rule_start SET DEFAULT 'block';

CREATE OR REPLACE FUNCTION eduos_sports_eligibility_inputs(p_activity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); pol sports_eligibility_policy; since date;
BEGIN
  IF NOT eduos_can_see_eligibility(p_activity) THEN
    RAISE EXCEPTION 'eligibility is visible to the coach and athletic director only' USING ERRCODE='42501';
  END IF;
  SELECT * INTO pol FROM sports_eligibility_policy WHERE district_id=d;
  IF pol.district_id IS NULL THEN
    pol.min_course_percent := 60; pol.min_attendance_percent := 90; pol.window_days := 30; pol.min_records := 5;
    pol.physical_days := 365;
    SELECT physical_rule_start INTO pol.physical_rule FROM districts WHERE id=d;
  END IF;
  since := current_date - pol.window_days;
  RETURN jsonb_build_object(
    'policy', jsonb_build_object('minCoursePercent', pol.min_course_percent, 'minAttendancePercent', pol.min_attendance_percent,
                                 'windowDays', pol.window_days, 'minRecords', pol.min_records, 'set', pol.updated_by IS NOT NULL,
                                 'physicalRule', pol.physical_rule, 'physicalDays', pol.physical_days),
    'today', eduos_school_today(eduos_activity_school(p_activity)),
    'students', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'studentId', s.id, 'name', s.display_name, 'grade', s.grade_level, 'jersey', r.jersey_number,
      'physical', (SELECT jsonb_build_object('clearedOn', p.cleared_on, 'expiresOn', p.expires_on)
        FROM student_physical_clearances p WHERE p.district_id=d AND p.student_id=s.id ORDER BY p.recorded_at DESC, p.id DESC LIMIT 1),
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
