-- OPS-11 slice 3b: the missing-child flow for programs and field trips (owner
-- decisions, 6 and 7 December; docs/OPS-11-PROGRAMS-REQUIREMENTS.md). Detection
-- does not wait for a staff action. A job runs eduos_missing_child_due():
--   * 15 minutes after a program starts or a trip departs (school time), a child
--     who is on it today and has no present, late or excused mark gets one alert
--     (a child marked absent counts as not checked in);
--   * the child's parents and the activity's staff are told, with a neutral
--     notice (no name, nothing about why);
--   * a parent replies with_me, on_the_way or unknown_whereabouts;
--   * with no check-in and no with_me reply 15 minutes after the notice (after
--     the reply for on_the_way), or at once on unknown_whereabouts, the school's
--     principal and vice principals are told.
-- Each alert is one row per activity, day and child, and each notice is sent
-- once (the stamp and the notice are one transaction in src/missing-child.js).

CREATE TABLE activity_missing_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  alert_date date NOT NULL,
  student_id uuid NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  notified_at timestamptz,
  parent_status text CHECK (parent_status IN ('with_me', 'on_the_way', 'unknown_whereabouts')),
  parent_replied_by uuid REFERENCES users(id),
  parent_replied_at timestamptz,
  escalated_at timestamptz,
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES school_activities(district_id, school_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id),
  UNIQUE (activity_id, alert_date, student_id),
  CHECK ((parent_status IS NULL) = (parent_replied_at IS NULL)),
  CHECK ((parent_status IS NULL) = (parent_replied_by IS NULL))
);
CREATE INDEX activity_missing_alerts_student ON activity_missing_alerts(district_id, student_id);

-- A parent may change only the reply, for their own child, on the day of the alert.
CREATE FUNCTION eduos_missing_alert_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NEW.alert_date <> eduos_school_today(NEW.school_id) THEN
    RAISE EXCEPTION 'the alert is for another day' USING ERRCODE = '23514';
  END IF;
  NEW.parent_replied_by = eduos_ctx_user();
  NEW.parent_replied_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_missing_alert_guard() FROM PUBLIC;
CREATE TRIGGER activity_missing_alerts_guard BEFORE UPDATE ON activity_missing_alerts
  FOR EACH ROW EXECUTE FUNCTION eduos_missing_alert_guard();

ALTER TABLE activity_missing_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_missing_alerts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON activity_missing_alerts
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the school's leads, the activity's staff, and the child's own parents.
CREATE POLICY missing_alert_read ON activity_missing_alerts AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id) OR eduos_is_activity_staff(activity_id) OR eduos_pickup_family(student_id));
-- Only the job (the table owner) opens an alert; only a parent replies.
CREATE POLICY missing_alert_insert ON activity_missing_alerts AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner());
CREATE POLICY missing_alert_update ON activity_missing_alerts AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_pickup_family(student_id))
  WITH CHECK (eduos_is_table_owner() OR eduos_pickup_family(student_id));

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('activity_missing_alerts');
  END IF;
END $$;

-- The job's due list, across districts (as db/139's donation job): opens the
-- alerts that are due at p_now, then lists the notices and escalations to send.
-- It is a definer, so it never trusts the caller's context: it sets each
-- district's own.
CREATE FUNCTION eduos_missing_child_due(p_now timestamptz, p_limit integer DEFAULT 200)
RETURNS TABLE(district_id uuid, alert_id uuid, stage text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid; a record; s record; prior text := current_setting('app.district_id', true); prior_role text := current_setting('app.role', true); n integer := 0; lim integer := greatest(1, least(p_limit, 1000));
BEGIN
  -- Older tables (db/051) are scoped to a school or a district role: the job reads as the district.
  PERFORM set_config('app.role', 'superintendent', true);
  FOR d IN SELECT id FROM public.districts ORDER BY id LOOP
    PERFORM set_config('app.district_id', d::text, true);
    FOR a IN
      SELECT x.id, x.school_id, x.kind,
             (p_now AT TIME ZONE coalesce((SELECT z.name FROM pg_timezone_names z WHERE z.name = sc.timezone), 'UTC')) AS local_now,
             coalesce(p.starts_at, t.departs_at) AS starts, coalesce(p.ends_at, t.returns_at) AS ends
        FROM public.school_activities x JOIN public.schools sc ON sc.id = x.school_id
        LEFT JOIN public.school_program_schedules p ON p.activity_id = x.id AND x.kind = 'program'
        LEFT JOIN public.field_trips t ON t.activity_id = x.id AND x.kind = 'field_trip' AND t.status = 'approved'
       WHERE x.district_id = d AND x.kind IN ('program', 'field_trip') AND x.status <> 'archived' LOOP
      CONTINUE WHEN a.starts IS NULL;
      CONTINUE WHEN NOT ((a.local_now - a.local_now::date) >= (a.starts - time '00:00') + interval '15 minutes'
                         AND (a.local_now - a.local_now::date) < (a.ends - time '00:00'));
      INSERT INTO public.activity_missing_alerts(district_id, school_id, activity_id, alert_date, student_id)
        SELECT d, a.school_id, a.id, a.local_now::date, c.student_id
          FROM (SELECT e.student_id FROM public.program_enrollments e WHERE e.activity_id = a.id AND e.status = 'active'
                UNION SELECT tp.student_id FROM public.trip_permissions tp WHERE tp.activity_id = a.id AND tp.status = 'granted') c
         WHERE public.eduos_child_on_activity_today(a.id, c.student_id, a.local_now::date)
           AND NOT EXISTS (SELECT 1 FROM public.activity_day_roll r WHERE r.activity_id = a.id AND r.roll_date = a.local_now::date
                             AND r.student_id = c.student_id AND r.status IN ('present', 'late', 'excused'))
        ON CONFLICT DO NOTHING;
    END LOOP;
    FOR s IN
      SELECT m.id, CASE WHEN m.notified_at IS NULL THEN 'notify' ELSE 'escalate' END AS stage
        FROM public.activity_missing_alerts m JOIN public.schools sc ON sc.id = m.school_id
       WHERE m.district_id = d AND m.escalated_at IS NULL
         AND m.alert_date = (p_now AT TIME ZONE coalesce((SELECT z.name FROM pg_timezone_names z WHERE z.name = sc.timezone), 'UTC'))::date
         AND NOT EXISTS (SELECT 1 FROM public.activity_day_roll r WHERE r.activity_id = m.activity_id AND r.roll_date = m.alert_date
                           AND r.student_id = m.student_id AND r.status IN ('present', 'late', 'excused'))
         AND (m.notified_at IS NULL
              OR (m.parent_status IS DISTINCT FROM 'with_me'
                  AND (m.parent_status = 'unknown_whereabouts'
                       OR coalesce(CASE WHEN m.parent_status = 'on_the_way' THEN m.parent_replied_at END, m.notified_at) + interval '15 minutes' <= p_now)))
       ORDER BY m.opened_at, m.id LIMIT lim - n LOOP
      district_id := d; alert_id := s.id; stage := s.stage;
      n := n + 1;
      RETURN NEXT;
    END LOOP;
    EXIT WHEN n >= lim;
  END LOOP;
  PERFORM set_config('app.district_id', coalesce(prior, ''), true);
  PERFORM set_config('app.role', coalesce(prior_role, ''), true);
END $$;

-- Stamp one notice (once) and return who to tell: the child's parents (no
-- custody restriction) and the activity's staff; or, at escalation, the
-- school's principal and vice principals. Nobody is returned a second time.
CREATE FUNCTION eduos_missing_child_stage(p_district uuid, p_alert uuid, p_stage text)
RETURNS TABLE(school_id uuid, user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prior text := current_setting('app.district_id', true); prior_role text := current_setting('app.role', true); m public.activity_missing_alerts;
BEGIN
  IF p_stage NOT IN ('notify', 'escalate') THEN RAISE EXCEPTION 'invalid_stage' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('app.district_id', p_district::text, true);
  PERFORM set_config('app.role', 'superintendent', true);
  IF p_stage = 'notify' THEN
    UPDATE public.activity_missing_alerts SET notified_at = clock_timestamp()
     WHERE id = p_alert AND district_id = p_district AND notified_at IS NULL RETURNING * INTO m;
  ELSE
    UPDATE public.activity_missing_alerts SET escalated_at = clock_timestamp()
     WHERE id = p_alert AND district_id = p_district AND notified_at IS NOT NULL AND escalated_at IS NULL RETURNING * INTO m;
  END IF;
  IF m.id IS NOT NULL THEN
    IF p_stage = 'notify' THEN
      RETURN QUERY SELECT m.school_id, u.uid FROM (
        SELECT l.user_id AS uid FROM public.student_user_links l
         WHERE l.student_id = m.student_id AND l.district_id = p_district AND l.status = 'active'
           AND l.relationship IN ('parent', 'guardian') AND NOT public.eduos_custody_blocked(m.student_id, l.user_id)
        UNION SELECT st.user_id FROM public.activity_staff st WHERE st.activity_id = m.activity_id AND st.district_id = p_district) u;
    ELSE
      RETURN QUERY SELECT m.school_id, ms.user_id FROM public.memberships ms
        WHERE ms.district_id = p_district AND ms.school_id = m.school_id AND ms.role IN ('principal', 'vice_principal') AND ms.status = 'active';
    END IF;
  END IF;
  PERFORM set_config('app.district_id', coalesce(prior, ''), true);
  PERFORM set_config('app.role', coalesce(prior_role, ''), true);
END $$;
REVOKE ALL ON FUNCTION eduos_missing_child_due(timestamptz, integer), eduos_missing_child_stage(uuid, uuid, text) FROM PUBLIC;
