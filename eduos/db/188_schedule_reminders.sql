-- Student app, Phase B reminders (docs/STUDENT-APP-EXPANSION-ROADMAP.md,
-- docs/STUDENT-DAY-PLANNER.md): when staff cancel, move or retime a class, or
-- set a no-school or changed day, within the next week, learners who turned
-- reminders on get a notification. The roadmap's condition holds:
--   * the district decides: off until the superintendent turns it on, with
--     quiet hours (default 20:00–07:00 at each school's own time);
--   * the learner decides: off until they turn it on;
--   * in quiet hours, email, SMS and push wait until quiet hours end
--     (notification_outbox.not_before). The in-app notice is there whenever
--     they next open EduOS, and it never makes a sound.
-- External channels still carry only the generic "new EduOS notification" line.
-- Numbered 188: 186 is the Chief of Staff (#257), 187 reading settings (#259).

CREATE TABLE student_reminder_settings (
  district_id uuid PRIMARY KEY REFERENCES districts(id),
  enabled boolean NOT NULL DEFAULT false,
  quiet_start time NOT NULL DEFAULT '20:00',
  quiet_end time NOT NULL DEFAULT '07:00',
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE student_reminder_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_reminder_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON student_reminder_settings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Everyone in the district may read whether reminders are offered; only the superintendent changes it.
CREATE POLICY superintendent_writes ON student_reminder_settings AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND updated_by = eduos_ctx_user()));
CREATE POLICY superintendent_updates ON student_reminder_settings AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent')
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent' AND updated_by = eduos_ctx_user()));

ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS schedule_reminders boolean NOT NULL DEFAULT false;

-- Held until quiet hours end (external channels only; NULL = send when ready).
ALTER TABLE notification_outbox ADD COLUMN IF NOT EXISTS not_before timestamptz;
DO $$
DECLARE def text; kinds text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint WHERE conrelid='notification_outbox'::regclass AND conname='notification_outbox_kind_check';
  kinds := ARRAY(SELECT DISTINCT (regexp_matches(def, '[''{,]([a-z0-9_]+)(?=[''},])', 'g'))[1]);
  IF NOT 'schedule' = ANY(kinds) THEN
    kinds := kinds || 'schedule'::text;
    ALTER TABLE notification_outbox DROP CONSTRAINT notification_outbox_kind_check;
    EXECUTE format('ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_kind_check CHECK(kind = ANY(%L::text[]))', kinds);
  END IF;
END $$;

-- Who to remind about a change at a school, and when outside channels may
-- send. Learners with an active pupil link who turned reminders on: enrolled
-- in the course (a class change) or at the school (a calendar day). Nothing
-- comes back unless the district offers reminders and the caller is staff at
-- that school or the superintendent. The definer reads the learners'
-- preferences, which their own row policy keeps from staff.
CREATE FUNCTION eduos_schedule_reminder_targets(p_school uuid, p_course uuid)
RETURNS TABLE(user_id uuid, not_before timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); s record; tz text; local_now time; wait timestamptz;
BEGIN
  IF d IS NULL OR NOT (eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() IN ('principal','teacher') AND eduos_ctx_school() = p_school)) THEN RETURN; END IF;
  SELECT * INTO s FROM student_reminder_settings WHERE district_id = d;
  IF s IS NULL OR NOT s.enabled THEN RETURN; END IF;
  SELECT timezone INTO tz FROM schools WHERE id = p_school AND district_id = d;
  IF tz IS NULL THEN RETURN; END IF;
  local_now := (now() AT TIME ZONE tz)::time;
  IF (s.quiet_start < s.quiet_end AND local_now >= s.quiet_start AND local_now < s.quiet_end)
     OR (s.quiet_start > s.quiet_end AND (local_now >= s.quiet_start OR local_now < s.quiet_end)) THEN
    -- The next time the clock at the school reads quiet_end.
    wait := ((now() AT TIME ZONE tz)::date + s.quiet_end) AT TIME ZONE tz;
    IF wait <= now() THEN wait := ((now() AT TIME ZONE tz)::date + 1 + s.quiet_end) AT TIME ZONE tz; END IF;
  END IF;
  RETURN QUERY SELECT DISTINCT l.user_id, wait
    FROM student_user_links l JOIN students st ON st.id = l.student_id AND st.district_id = l.district_id
    JOIN user_preferences p ON p.user_id = l.user_id AND p.district_id = d AND p.schedule_reminders
   WHERE l.district_id = d AND l.status = 'active' AND l.relationship = 'pupil' AND st.school_id = p_school
     AND (p_course IS NULL OR EXISTS (SELECT 1 FROM course_enrollments e WHERE e.course_id = p_course AND e.student_id = st.id AND e.status = 'active'));
END $$;
REVOKE ALL ON FUNCTION eduos_schedule_reminder_targets(uuid, uuid) FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    GRANT SELECT, INSERT, UPDATE ON student_reminder_settings TO eduos_app;
    GRANT EXECUTE ON FUNCTION eduos_schedule_reminder_targets(uuid, uuid) TO eduos_app;
  END IF;
  -- COS-01 (db/186), when present: close the new table to the chief of staff.
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('student_reminder_settings');
  END IF;
END $$;
