-- APP-08 / OPS-14: digest counts for open referrals and active support plans,
-- student_support notifications, and strictly ordered support plan sessions.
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
      UNION ALL SELECT school_id, 'coverage_shift', created_at FROM coverage_shifts WHERE district_id = d AND status = 'open' AND ends_at > now()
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
      'coverageNeeded', (SELECT count(*)::int FROM substitute_coverage_requests c WHERE c.district_id = d AND c.school_id = sc.id AND c.status IN ('pending','approved') AND c.ends_at >= now()) +
        (SELECT count(*)::int FROM coverage_shifts cs WHERE cs.district_id = d AND cs.school_id = sc.id AND cs.status = 'open' AND cs.ends_at > now()),
      'openReferrals', (SELECT count(*)::int FROM student_referrals r WHERE r.district_id = d AND r.school_id = sc.id AND r.status IN ('open','triaged','assigned','in_progress')),
      'activeSupportPlans', (SELECT count(*)::int FROM student_support_plans p WHERE p.district_id = d AND p.school_id = sc.id AND p.status = 'active'),
      'waiting', coalesce((SELECT jsonb_object_agg(kind, jsonb_build_object('count', n, 'oldestDays', floor(extract(epoch FROM oldest) / 86400)::int))
                             FROM waiting WHERE waiting.school_id = sc.id), '{}'::jsonb)
    ) ORDER BY sc.name), '[]'::jsonb),
    'district', jsonb_build_object('waiting', coalesce((SELECT jsonb_object_agg(kind, jsonb_build_object('count', n, 'oldestDays', floor(extract(epoch FROM oldest) / 86400)::int))
                             FROM waiting WHERE waiting.school_id IS NULL), '{}'::jsonb)))
    INTO out FROM sc;
  RETURN out;
END $$;
REVOKE ALL ON FUNCTION eduos_cos_overview() FROM PUBLIC;

-- Keep legacy rows while enforcing the end-after-start rule on new sessions.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'support_plan_sessions'::regclass
      AND conname = 'support_plan_sessions_ended_after_start'
  ) THEN
    ALTER TABLE support_plan_sessions
      ADD CONSTRAINT support_plan_sessions_ended_after_start
      CHECK (ended_at IS NULL OR ended_at > started_at) NOT VALID;
  END IF;
END
$$;

DO $$
DECLARE def text; kinds text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def
  FROM pg_constraint
  WHERE conrelid = 'notification_outbox'::regclass
    AND conname = 'notification_outbox_kind_check';
  kinds := ARRAY(SELECT DISTINCT (regexp_matches(def, '[''{,]([a-z0-9_]+)(?=[''},])', 'g'))[1]);
  IF NOT 'student_support' = ANY(kinds) THEN
    kinds := kinds || 'student_support'::text;
    ALTER TABLE notification_outbox DROP CONSTRAINT notification_outbox_kind_check;
    EXECUTE format('ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_kind_check CHECK (kind = ANY(%L::text[]))', kinds);
  END IF;
END
$$;
