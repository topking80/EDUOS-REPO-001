-- APP-02: parent-teacher appointments (docs/APP-02-APPOINTMENTS-REQUIREMENTS.md; owner, 31 December 2026). A
-- teacher offers times and a guardian books one for a child on that teacher's roster. The runtime role has no
-- grant on either table: every read and write goes through the functions below, which check the caller's role.
-- Additive: two new tables, seven functions and one more notification kind.

CREATE TABLE appointment_times (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  teacher_user_id uuid NOT NULL REFERENCES users(id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  place text NOT NULL CHECK (length(btrim(place)) BETWEEN 1 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '4 hours'),
  UNIQUE (district_id, id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE INDEX appointment_times_teacher ON appointment_times(district_id, teacher_user_id, starts_at);

CREATE TABLE appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  time_id uuid NOT NULL,
  student_id uuid NOT NULL,
  guardian_user_id uuid NOT NULL REFERENCES users(id),
  booked_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES users(id), -- NULL with cancelled_at set: the booking had stopped qualifying
  CHECK (cancelled_by IS NULL OR cancelled_at IS NOT NULL),
  FOREIGN KEY (district_id, time_id) REFERENCES appointment_times(district_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id)
);
CREATE UNIQUE INDEX appointments_one_active ON appointments(district_id, time_id) WHERE cancelled_at IS NULL;
CREATE INDEX appointments_guardian ON appointments(district_id, guardian_user_id) WHERE cancelled_at IS NULL;

ALTER TABLE appointment_times ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointment_times FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON appointment_times
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON appointment_times AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON appointments
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY owner_only ON appointments AS RESTRICTIVE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff(t) FROM unnest(ARRAY['appointment_times','appointments']) t;

-- Whether this guardian may meet this teacher about this child, now. Any custody restriction in force blocks it,
-- whether or not the school extends restrictions to the parent app. A booking that stops passing this reads as
-- cancelled. Called only by the functions below.
-- shortcut: such a booking comes back if the link or roster is restored before someone else takes the time;
-- cancel it with triggers on those tables if that ever matters.
CREATE FUNCTION eduos_appointment_ok(p_student uuid, p_guardian uuid, p_teacher uuid, p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM students s
     JOIN student_user_links l ON l.district_id = s.district_id AND l.student_id = s.id AND l.user_id = p_guardian
       AND l.status = 'active' AND l.relationship IN ('parent','guardian')
     JOIN memberships g ON g.district_id = s.district_id AND g.user_id = p_guardian AND g.role = 'parent' AND g.status = 'active'
     JOIN teacher_student_rosters r ON r.district_id = s.district_id AND r.student_id = s.id
       AND r.teacher_user_id = p_teacher AND r.school_id = s.school_id
     JOIN memberships t ON t.district_id = s.district_id AND t.user_id = p_teacher AND t.role = 'teacher'
       AND t.school_id = s.school_id AND t.status = 'active'
    WHERE s.id = p_student AND s.district_id = eduos_ctx_district() AND s.school_id = p_school)
    AND NOT eduos_custody_blocked(p_student, p_guardian)
$$;

-- A teacher offers one of their own times, given as the school's local date and time. A time the clock skips is
-- refused, and a time that happens twice takes the first one.
CREATE FUNCTION eduos_appointment_offer(p_day date, p_start time, p_end time, p_place text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE tz text; s timestamptz; e timestamptz; new_id uuid;
BEGIN
  IF eduos_ctx_role() <> 'teacher' THEN RAISE EXCEPTION 'teachers only' USING ERRCODE = '42501'; END IF;
  SELECT eduos_zone_or_utc(timezone) INTO tz FROM schools WHERE id = eduos_ctx_school() AND district_id = eduos_ctx_district();
  IF tz IS NULL THEN RAISE EXCEPTION 'teachers only' USING ERRCODE = '42501'; END IF;
  s := (p_day + p_start) AT TIME ZONE tz;
  e := (p_day + p_end) AT TIME ZONE tz;
  IF (s AT TIME ZONE tz) <> (p_day + p_start) OR (e AT TIME ZONE tz) <> (p_day + p_end) THEN
    RAISE EXCEPTION 'time_skipped' USING ERRCODE = 'AP001';
  END IF;
  IF ((s - interval '1 hour') AT TIME ZONE tz) = (p_day + p_start) THEN s := s - interval '1 hour'; END IF;
  IF ((e - interval '1 hour') AT TIME ZONE tz) = (p_day + p_end) THEN e := e - interval '1 hour'; END IF;
  IF e <= s OR e - s > interval '4 hours' THEN RAISE EXCEPTION 'time_length' USING ERRCODE = 'AP001'; END IF;
  IF s <= now() THEN RAISE EXCEPTION 'time_past' USING ERRCODE = 'AP001'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('appointment-teacher:' || eduos_ctx_user()::text, 0));
  IF EXISTS (SELECT 1 FROM appointment_times x WHERE x.district_id = eduos_ctx_district() AND x.teacher_user_id = eduos_ctx_user()
      AND x.withdrawn_at IS NULL AND x.starts_at < e AND x.ends_at > s) THEN
    RAISE EXCEPTION 'time_overlaps' USING ERRCODE = 'AP001';
  END IF;
  INSERT INTO appointment_times(district_id, school_id, teacher_user_id, starts_at, ends_at, place)
  VALUES (eduos_ctx_district(), eduos_ctx_school(), eduos_ctx_user(), s, e, btrim(p_place)) RETURNING id INTO new_id;
  RETURN new_id;
END $$;

-- The teacher takes a time back. A booking on it is cancelled; the answer names the guardian to tell.
CREATE FUNCTION eduos_appointment_withdraw(p_time uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t appointment_times; b appointments; tell uuid;
BEGIN
  IF eduos_ctx_role() <> 'teacher' THEN RAISE EXCEPTION 'teachers only' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM appointment_times x WHERE x.id = p_time AND x.district_id = eduos_ctx_district()
     AND x.teacher_user_id = eduos_ctx_user() AND x.school_id = eduos_ctx_school() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'time_not_found' USING ERRCODE = 'AP001'; END IF;
  IF t.withdrawn_at IS NULL THEN
    IF t.starts_at <= now() THEN RAISE EXCEPTION 'time_not_open' USING ERRCODE = 'AP001'; END IF;
    UPDATE appointment_times SET withdrawn_at = now() WHERE id = t.id;
    UPDATE appointments SET cancelled_at = now(), cancelled_by = eduos_ctx_user()
     WHERE district_id = t.district_id AND time_id = t.id AND cancelled_at IS NULL RETURNING * INTO b;
    IF b.id IS NOT NULL AND eduos_appointment_ok(b.student_id, b.guardian_user_id, t.teacher_user_id, t.school_id) THEN
      tell := b.guardian_user_id;
    END IF;
  END IF;
  RETURN jsonb_build_object('schoolId', t.school_id, 'tell', tell);
END $$;

-- The times a guardian could book for this child: no other family's booking is shown, only that a time is gone.
CREATE FUNCTION eduos_appointment_open_times(p_student uuid)
RETURNS TABLE(id uuid, teacher_user_id uuid, teacher_name text, starts_at timestamptz, ends_at timestamptz, place text, timezone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.teacher_user_id, u.display_name, t.starts_at, t.ends_at, t.place, eduos_zone_or_utc(sc.timezone)
    FROM appointment_times t
    JOIN students s ON s.id = p_student AND s.district_id = t.district_id AND s.school_id = t.school_id
    JOIN users u ON u.id = t.teacher_user_id
    JOIN schools sc ON sc.id = t.school_id
   WHERE eduos_ctx_role() = 'parent' AND t.district_id = eduos_ctx_district() AND t.withdrawn_at IS NULL AND t.starts_at > now()
     AND eduos_appointment_ok(p_student, eduos_ctx_user(), t.teacher_user_id, t.school_id)
     AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.district_id = t.district_id AND a.time_id = t.id AND a.cancelled_at IS NULL
           AND eduos_appointment_ok(a.student_id, a.guardian_user_id, t.teacher_user_id, t.school_id))
   ORDER BY t.starts_at LIMIT 200
$$;

CREATE FUNCTION eduos_appointment_book(p_time uuid, p_student uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t appointment_times; a appointments; new_id uuid;
BEGIN
  IF eduos_ctx_role() <> 'parent' THEN RAISE EXCEPTION 'guardians only' USING ERRCODE = '42501'; END IF;
  -- One booking at a time per guardian, so two requests can't take two overlapping times.
  PERFORM pg_advisory_xact_lock(hashtextextended('appointment-guardian:' || eduos_ctx_user()::text, 0));
  SELECT * INTO t FROM appointment_times x WHERE x.id = p_time AND x.district_id = eduos_ctx_district() FOR UPDATE;
  IF NOT FOUND OR NOT eduos_appointment_ok(p_student, eduos_ctx_user(), t.teacher_user_id, t.school_id) THEN
    RAISE EXCEPTION 'time_not_found' USING ERRCODE = 'AP001';
  END IF;
  SELECT * INTO a FROM appointments x WHERE x.district_id = t.district_id AND x.time_id = t.id AND x.cancelled_at IS NULL;
  -- The same request sent again after a lost reply.
  IF a.id IS NOT NULL AND a.guardian_user_id = eduos_ctx_user() AND a.student_id = p_student THEN
    RETURN jsonb_build_object('id', a.id, 'teacherId', t.teacher_user_id, 'schoolId', t.school_id, 'created', false);
  END IF;
  IF t.withdrawn_at IS NOT NULL OR t.starts_at <= now() THEN RAISE EXCEPTION 'time_not_open' USING ERRCODE = 'AP001'; END IF;
  IF a.id IS NOT NULL THEN
    IF eduos_appointment_ok(a.student_id, a.guardian_user_id, t.teacher_user_id, t.school_id) THEN
      RAISE EXCEPTION 'time_taken' USING ERRCODE = 'AP001';
    END IF;
    UPDATE appointments SET cancelled_at = now() WHERE id = a.id;
  END IF;
  IF EXISTS (SELECT 1 FROM appointments x JOIN appointment_times o ON o.district_id = x.district_id AND o.id = x.time_id
      WHERE x.district_id = t.district_id AND x.guardian_user_id = eduos_ctx_user() AND x.cancelled_at IS NULL
        AND o.starts_at < t.ends_at AND o.ends_at > t.starts_at
        AND eduos_appointment_ok(x.student_id, x.guardian_user_id, o.teacher_user_id, o.school_id)) THEN
    RAISE EXCEPTION 'guardian_busy' USING ERRCODE = 'AP001';
  END IF;
  INSERT INTO appointments(district_id, time_id, student_id, guardian_user_id)
  VALUES (t.district_id, t.id, p_student, eduos_ctx_user()) RETURNING id INTO new_id;
  RETURN jsonb_build_object('id', new_id, 'teacherId', t.teacher_user_id, 'schoolId', t.school_id, 'created', true);
END $$;

-- The booking guardian, the teacher or the school's principal or vice principal cancels.
CREATE FUNCTION eduos_appointment_cancel(p_booking uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a appointments; t appointment_times; stands boolean; tell uuid[] := '{}';
BEGIN
  SELECT * INTO a FROM appointments x WHERE x.id = p_booking AND x.district_id = eduos_ctx_district() FOR UPDATE;
  IF a.id IS NOT NULL THEN
    SELECT * INTO t FROM appointment_times x WHERE x.district_id = a.district_id AND x.id = a.time_id;
    stands := eduos_appointment_ok(a.student_id, a.guardian_user_id, t.teacher_user_id, t.school_id);
  END IF;
  IF a.id IS NULL OR NOT coalesce(CASE eduos_ctx_role()
       WHEN 'parent' THEN a.guardian_user_id = eduos_ctx_user() AND stands
       WHEN 'teacher' THEN t.teacher_user_id = eduos_ctx_user() AND t.school_id = eduos_ctx_school()
       WHEN 'principal' THEN t.school_id = eduos_ctx_school()
       ELSE false END, false) THEN
    RAISE EXCEPTION 'appointment_not_found' USING ERRCODE = 'AP001';
  END IF;
  IF a.cancelled_at IS NULL THEN
    IF t.starts_at <= now() THEN RAISE EXCEPTION 'time_not_open' USING ERRCODE = 'AP001'; END IF;
    UPDATE appointments SET cancelled_at = now(), cancelled_by = eduos_ctx_user() WHERE id = a.id;
    IF stands THEN
      SELECT coalesce(array_agg(u), '{}') INTO tell FROM unnest(ARRAY[t.teacher_user_id, a.guardian_user_id]) u
       WHERE u <> eduos_ctx_user();
    END IF;
  END IF;
  RETURN jsonb_build_object('schoolId', t.school_id, 'tell', to_jsonb(tell));
END $$;

-- What the caller may see from yesterday on: a guardian their own bookings, a teacher their own times, a
-- principal or vice principal the bookings at their school.
-- shortcut: the first 500 rows; page it when a school outgrows that.
CREATE FUNCTION eduos_appointment_list()
RETURNS TABLE(time_id uuid, booking_id uuid, status text, starts_at timestamptz, ends_at timestamptz, place text, timezone text,
  school_name text, teacher_user_id uuid, teacher_name text, student_id uuid, student_name text, guardian_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH recent AS (
    SELECT t.* FROM appointment_times t WHERE t.district_id = eduos_ctx_district() AND t.starts_at > now() - interval '1 day'
      AND CASE eduos_ctx_role() WHEN 'teacher' THEN t.teacher_user_id = eduos_ctx_user() AND t.school_id = eduos_ctx_school()
            WHEN 'principal' THEN t.school_id = eduos_ctx_school() WHEN 'parent' THEN true ELSE false END
  ), booked AS (
    SELECT a.*, (a.cancelled_at IS NULL AND eduos_appointment_ok(a.student_id, a.guardian_user_id, t.teacher_user_id, t.school_id)) AS stands
      FROM recent t JOIN appointments a ON a.district_id = t.district_id AND a.time_id = t.id
     WHERE eduos_ctx_role() <> 'parent' OR (a.guardian_user_id = eduos_ctx_user() AND eduos_is_linked_guardian(a.student_id))
  ), seen AS (
    SELECT b.time_id, b.id AS booking_id, CASE WHEN b.stands THEN 'booked' ELSE 'cancelled' END AS status, b.student_id, b.guardian_user_id
      FROM booked b
    UNION ALL
    -- A teacher's own times that nobody holds.
    SELECT t.id, NULL, CASE WHEN t.withdrawn_at IS NULL THEN 'open' ELSE 'withdrawn' END, NULL, NULL
      FROM recent t WHERE eduos_ctx_role() = 'teacher' AND NOT EXISTS (SELECT 1 FROM booked b WHERE b.time_id = t.id AND b.stands)
  )
  SELECT t.id, x.booking_id, x.status, t.starts_at, t.ends_at, t.place, eduos_zone_or_utc(sc.timezone), sc.name,
         t.teacher_user_id, tu.display_name, x.student_id, s.display_name, gu.display_name
    FROM seen x
    JOIN recent t ON t.id = x.time_id
    JOIN schools sc ON sc.id = t.school_id
    JOIN users tu ON tu.id = t.teacher_user_id
    LEFT JOIN students s ON s.id = x.student_id
    LEFT JOIN users gu ON gu.id = x.guardian_user_id
   ORDER BY t.starts_at, x.booking_id NULLS LAST LIMIT 500
$$;

REVOKE ALL ON FUNCTION eduos_appointment_ok(uuid, uuid, uuid, uuid), eduos_appointment_offer(date, time, time, text),
  eduos_appointment_withdraw(uuid), eduos_appointment_open_times(uuid), eduos_appointment_book(uuid, uuid),
  eduos_appointment_cancel(uuid), eduos_appointment_list() FROM PUBLIC;

-- "Appointment booked" and "Appointment cancelled" (kind 'appointment'), as 415 added 'visitor'.
DO $$
DECLARE def text; kinds text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
   WHERE conrelid = 'notification_outbox'::regclass AND conname = 'notification_outbox_kind_check';
  kinds := ARRAY(SELECT DISTINCT (regexp_matches(def, '[''{,]([a-z0-9_]+)(?=[''},])', 'g'))[1]);
  IF NOT 'appointment' = ANY(kinds) THEN
    kinds := kinds || 'appointment'::text;
    ALTER TABLE notification_outbox DROP CONSTRAINT notification_outbox_kind_check;
    EXECUTE format('ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_kind_check CHECK (kind = ANY(%L::text[]))', kinds);
  END IF;
END $$;
