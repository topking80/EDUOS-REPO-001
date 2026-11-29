-- HO-01 (docs/HEALTH-OFFICE-ARCHITECTURE.md): Health Office settings and
-- visits. Clinical records are their own class of data:
--  * ho_settings: the district's choices. Retention must be set before any
--    visit is recorded (no default claims to meet a law).
--  * ho_visits: one row per visit (H1 clinical fields plus outcome).
--  * ho_visit_versions: every earlier version of a visit, kept on change.
--  * ho_read_log: append-only; every read of a visit's clinical fields.
-- The runtime role has NO direct access to these tables. Every read and
-- write goes through the SECURITY DEFINER functions below, which check who
-- is asking and log the read in the same statement. The tables also have
-- forced row security, as a second wall.

CREATE TABLE ho_settings (
  district_id uuid PRIMARY KEY REFERENCES districts(id),
  visit_retention_days integer CHECK (visit_retention_days IS NULL OR visit_retention_days BETWEEN 30 AND 36500),
  notify_guardians text NOT NULL DEFAULT 'every_visit' CHECK (notify_guardians IN ('every_visit','sent_home_or_emergency','none')),
  staff_sharing_needs_guardian boolean NOT NULL DEFAULT true,
  learner_sees_card boolean NOT NULL DEFAULT false,
  break_glass_minutes integer NOT NULL DEFAULT 30 CHECK (break_glass_minutes BETWEEN 5 AND 120),
  reason_categories text[] NOT NULL DEFAULT ARRAY['illness','injury','medication','scheduled_care','check_up','other']
    CHECK (cardinality(reason_categories) BETWEEN 1 AND 30
           AND array_to_string(reason_categories, ',') ~ '^[a-z][a-z0-9_]{1,39}(,[a-z][a-z0-9_]{1,39})*$'),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ho_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  nurse_user_id uuid NOT NULL REFERENCES users(id),
  arrived_at timestamptz NOT NULL DEFAULT now(),
  reason_category text NOT NULL CHECK (reason_category ~ '^[a-z][a-z0-9_]{1,39}$'),
  assessment text CHECK (assessment IS NULL OR length(assessment) <= 4000),   -- nurse-only working notes
  care_given text CHECK (care_given IS NULL OR length(care_given) <= 2000),    -- the family sees this
  family_note text CHECK (family_note IS NULL OR length(family_note) <= 1000), -- the family sees this
  outcome text CHECK (outcome IS NULL OR outcome IN ('returned_to_class','sent_home','emergency_services','other')),
  left_at timestamptz,
  guardians_notified_at timestamptz,
  return_note_sent_at timestamptz,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((outcome IS NULL) = (left_at IS NULL)),
  CHECK (left_at IS NULL OR left_at >= arrived_at),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id)
);
CREATE INDEX ho_visits_school_day ON ho_visits(district_id, school_id, arrived_at DESC);
CREATE INDEX ho_visits_student ON ho_visits(district_id, student_id, arrived_at DESC);
CREATE UNIQUE INDEX ho_visits_one_open ON ho_visits(district_id, student_id) WHERE left_at IS NULL;

CREATE TABLE ho_visit_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  visit_id uuid NOT NULL REFERENCES ho_visits(id),
  version jsonb NOT NULL,
  replaced_by uuid REFERENCES users(id),
  replaced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ho_read_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid,
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL,
  student_id uuid,
  record_type text NOT NULL CHECK (record_type IN ('visit','visit_list','family_visits')),
  record_id uuid,
  rows_read integer NOT NULL DEFAULT 1 CHECK (rows_read >= 0),
  reason text CHECK (reason IS NULL OR length(reason) <= 200),
  read_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ho_read_log_student ON ho_read_log(district_id, student_id, read_at DESC);

-- A visit is edited only while it is open or within a day of check-out; the
-- earlier version is kept. The read log is append-only.
CREATE FUNCTION eduos_ho_visit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT eduos_is_table_owner() THEN RAISE EXCEPTION 'ho_visits_are_not_deleted'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.left_at IS NOT NULL AND OLD.left_at < now() - interval '24 hours' AND NOT eduos_is_table_owner() THEN
      RAISE EXCEPTION 'ho_visit_locked_after_24_hours';
    END IF;
    -- Keep the earlier version whenever what the visit says changes.
    IF (OLD.reason_category, OLD.assessment, OLD.care_given, OLD.family_note, OLD.outcome)
         IS DISTINCT FROM (NEW.reason_category, NEW.assessment, NEW.care_given, NEW.family_note, NEW.outcome) THEN
      INSERT INTO ho_visit_versions(district_id, visit_id, version, replaced_by)
        VALUES (OLD.district_id, OLD.id, to_jsonb(OLD) - 'district_id', NEW.updated_by);
    END IF;
    NEW.updated_at := now();
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER ho_visit_guard BEFORE UPDATE OR DELETE ON ho_visits FOR EACH ROW EXECUTE FUNCTION eduos_ho_visit_guard();
CREATE FUNCTION eduos_ho_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER ho_read_log_append_only BEFORE UPDATE OR DELETE ON ho_read_log FOR EACH ROW EXECUTE FUNCTION eduos_ho_append_only();
CREATE TRIGGER ho_visit_versions_append_only BEFORE UPDATE OR DELETE ON ho_visit_versions FOR EACH ROW EXECUTE FUNCTION eduos_ho_append_only();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['ho_settings','ho_visits','ho_visit_versions','ho_read_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
      WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district())$p$, t);
    -- Second wall: only the table owner (the definers below) reaches these rows.
    EXECUTE format($p$CREATE POLICY definers_only ON %I AS RESTRICTIVE FOR ALL
      USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())$p$, t);
  END LOOP;
END $$;

-- ---------- who may do what ----------
-- A nurse at the learner's school (the school selected for this session).
CREATE FUNCTION eduos_ho_nurse_of(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(eduos_ctx_role(), '') = 'nurse' AND EXISTS (
    SELECT 1 FROM students s WHERE s.id = p_student AND s.district_id = eduos_ctx_district() AND s.school_id = eduos_ctx_school())
$$;
-- A parent or guardian with an active link and no active custody restriction.
CREATE FUNCTION eduos_ho_guardian_of(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(eduos_ctx_role(), '') = 'parent' AND EXISTS (
    SELECT 1 FROM student_user_links l WHERE l.student_id = p_student AND l.district_id = eduos_ctx_district()
       AND l.user_id = eduos_ctx_user() AND l.status = 'active' AND l.relationship IN ('parent','guardian'))
  AND NOT EXISTS (
    SELECT 1 FROM student_custody_restrictions r WHERE r.student_id = p_student AND r.district_id = eduos_ctx_district()
       AND r.restricted_user_id = eduos_ctx_user() AND r.lifted_at IS NULL AND (r.ends_on IS NULL OR r.ends_on >= current_date))
$$;
CREATE FUNCTION eduos_ho_log(p_school uuid, p_student uuid, p_type text, p_record uuid, p_rows integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO ho_read_log(district_id, school_id, user_id, role, student_id, record_type, record_id, rows_read)
  VALUES (eduos_ctx_district(), p_school, eduos_ctx_user(), coalesce(eduos_ctx_role(), ''), p_student, p_type, p_record, p_rows)
$$;

-- ---------- settings ----------
CREATE FUNCTION eduos_ho_settings() RETURNS SETOF ho_settings
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT * FROM ho_settings WHERE district_id = eduos_ctx_district()
   AND coalesce(eduos_ctx_role(), '') IN ('superintendent','nurse','principal','vice_principal')
$$;
CREATE FUNCTION eduos_ho_save_settings(p_retention integer, p_notify text, p_categories text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF coalesce(eduos_ctx_role(), '') <> 'superintendent' THEN RAISE EXCEPTION 'superintendent_only' USING ERRCODE = '42501'; END IF;
  INSERT INTO ho_settings(district_id, visit_retention_days, notify_guardians, reason_categories, updated_by)
    VALUES (eduos_ctx_district(), p_retention, p_notify, p_categories, eduos_ctx_user())
  ON CONFLICT (district_id) DO UPDATE SET visit_retention_days = EXCLUDED.visit_retention_days, notify_guardians = EXCLUDED.notify_guardians,
    reason_categories = EXCLUDED.reason_categories, updated_by = EXCLUDED.updated_by, updated_at = now();
END $$;

-- ---------- the nurse ----------
-- Learners at the nurse's school, by name or student number.
CREATE FUNCTION eduos_ho_find_students(p_q text) RETURNS TABLE(id uuid, display_name text, grade_level text, local_student_number text, open_visit uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.display_name, s.grade_level, s.local_student_number,
         (SELECT v.id FROM ho_visits v WHERE v.district_id = s.district_id AND v.student_id = s.id AND v.left_at IS NULL)
    FROM students s
   WHERE coalesce(eduos_ctx_role(), '') = 'nurse' AND s.district_id = eduos_ctx_district() AND s.school_id = eduos_ctx_school()
     AND length(btrim(p_q)) >= 2
     AND (s.display_name ILIKE '%' || replace(replace(replace(btrim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' OR s.local_student_number = btrim(p_q))
   ORDER BY s.display_name LIMIT 20
$$;

CREATE FUNCTION eduos_ho_check_in(p_student uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE st ho_settings; v uuid;
BEGIN
  IF NOT eduos_ho_nurse_of(p_student) THEN RAISE EXCEPTION 'not_your_school' USING ERRCODE = '42501'; END IF;
  SELECT * INTO st FROM ho_settings WHERE district_id = eduos_ctx_district();
  IF st.visit_retention_days IS NULL THEN RAISE EXCEPTION 'retention_not_set' USING ERRCODE = 'P0001'; END IF;
  IF NOT p_reason = ANY(st.reason_categories) THEN RAISE EXCEPTION 'reason_not_in_district_list' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO ho_visits(district_id, school_id, student_id, nurse_user_id, reason_category, updated_by)
    VALUES (eduos_ctx_district(), eduos_ctx_school(), p_student, eduos_ctx_user(), p_reason, eduos_ctx_user()) RETURNING id INTO v;
  RETURN v;
END $$;

-- The nurse's notes while the visit is open (or within a day of check-out).
CREATE FUNCTION eduos_ho_update_visit(p_visit uuid, p_reason text, p_assessment text, p_care text, p_family_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v ho_visits; cats text[];
BEGIN
  SELECT * INTO v FROM ho_visits WHERE id = p_visit AND district_id = eduos_ctx_district() FOR UPDATE;
  IF v.id IS NULL OR NOT eduos_ho_nurse_of(v.student_id) THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  -- The definers run as the table owner, so the trigger's lock doesn't apply here: check it.
  IF v.left_at IS NOT NULL AND v.left_at < now() - interval '24 hours' THEN RAISE EXCEPTION 'visit_locked_after_24_hours' USING ERRCODE = 'P0001'; END IF;
  SELECT reason_categories INTO cats FROM ho_settings WHERE district_id = eduos_ctx_district();
  IF p_reason IS NOT NULL AND NOT p_reason = ANY(cats) THEN RAISE EXCEPTION 'reason_not_in_district_list' USING ERRCODE = 'P0001'; END IF;
  UPDATE ho_visits SET reason_category = coalesce(p_reason, reason_category), assessment = p_assessment, care_given = p_care,
         family_note = p_family_note, updated_by = eduos_ctx_user() WHERE id = p_visit;
END $$;

CREATE FUNCTION eduos_ho_check_out(p_visit uuid, p_outcome text) RETURNS TABLE(student_id uuid, school_id uuid, outcome text, left_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v ho_visits;
BEGIN
  SELECT * INTO v FROM ho_visits h WHERE h.id = p_visit AND h.district_id = eduos_ctx_district() FOR UPDATE;
  IF v.id IS NULL OR NOT eduos_ho_nurse_of(v.student_id) THEN RAISE EXCEPTION 'visit_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v.left_at IS NOT NULL THEN RAISE EXCEPTION 'already_checked_out' USING ERRCODE = 'P0001'; END IF;
  RETURN QUERY UPDATE ho_visits h SET outcome = p_outcome, left_at = now(), updated_by = eduos_ctx_user() WHERE h.id = p_visit
    RETURNING h.student_id, h.school_id, h.outcome, h.left_at;
END $$;

-- The nurse's day: who came, why (category), and how it ended. One log row per list.
CREATE FUNCTION eduos_ho_day(p_day date) RETURNS TABLE(id uuid, student_id uuid, student_name text, grade_level text, arrived_at timestamptz,
    reason_category text, outcome text, left_at timestamptz, nurse_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE tz text; n integer;
BEGIN
  IF coalesce(eduos_ctx_role(), '') <> 'nurse' THEN RAISE EXCEPTION 'nurses_only' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(s.timezone, 'UTC') INTO tz FROM schools s WHERE s.id = eduos_ctx_school() AND s.district_id = eduos_ctx_district();
  RETURN QUERY SELECT v.id, v.student_id, s.display_name, s.grade_level, v.arrived_at, v.reason_category, v.outcome, v.left_at, u.display_name
    FROM ho_visits v JOIN students s ON s.id = v.student_id JOIN users u ON u.id = v.nurse_user_id
   WHERE v.district_id = eduos_ctx_district() AND v.school_id = eduos_ctx_school() AND s.school_id = eduos_ctx_school()
     AND ((v.arrived_at AT TIME ZONE coalesce(tz, 'UTC'))::date = p_day OR v.left_at IS NULL)
   ORDER BY v.left_at IS NULL DESC, v.arrived_at DESC;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM eduos_ho_log(eduos_ctx_school(), NULL, 'visit_list', NULL, n);
END $$;

-- One visit in full, for a nurse at the learner's school. Logged.
CREATE FUNCTION eduos_ho_visit(p_visit uuid) RETURNS TABLE(id uuid, student_id uuid, student_name text, school_id uuid, arrived_at timestamptz,
    reason_category text, assessment text, care_given text, family_note text, outcome text, left_at timestamptz,
    guardians_notified_at timestamptz, return_note_sent_at timestamptz, nurse_name text, updated_at timestamptz, versions integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE sid uuid; sch uuid;
BEGIN
  SELECT v.student_id, v.school_id INTO sid, sch FROM ho_visits v WHERE v.id = p_visit AND v.district_id = eduos_ctx_district();
  IF sid IS NULL OR NOT eduos_ho_nurse_of(sid) THEN RETURN; END IF;
  PERFORM eduos_ho_log(sch, sid, 'visit', p_visit, 1);
  RETURN QUERY SELECT v.id, v.student_id, s.display_name, v.school_id, v.arrived_at, v.reason_category, v.assessment, v.care_given, v.family_note,
      v.outcome, v.left_at, v.guardians_notified_at, v.return_note_sent_at, u.display_name, v.updated_at,
      (SELECT count(*)::int FROM ho_visit_versions x WHERE x.visit_id = v.id)
    FROM ho_visits v JOIN students s ON s.id = v.student_id JOIN users u ON u.id = v.nurse_user_id WHERE v.id = p_visit;
END $$;

-- ---------- families ----------
-- A guardian's view of their own child's visits: no nurse working notes. Logged.
CREATE FUNCTION eduos_ho_family_visits(p_student uuid) RETURNS TABLE(id uuid, arrived_at timestamptz, reason_category text, care_given text,
    family_note text, outcome text, left_at timestamptz, nurse_name text, school_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF NOT eduos_ho_guardian_of(p_student) THEN RETURN; END IF;
  RETURN QUERY SELECT v.id, v.arrived_at, v.reason_category, v.care_given, v.family_note, v.outcome, v.left_at, u.display_name, k.name
    FROM ho_visits v JOIN users u ON u.id = v.nurse_user_id JOIN schools k ON k.id = v.school_id
   WHERE v.district_id = eduos_ctx_district() AND v.student_id = p_student ORDER BY v.arrived_at DESC LIMIT 100;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM eduos_ho_log(NULL, p_student, 'family_visits', NULL, n);
END $$;

-- ---------- the status signal (H3): where, never why ----------
-- Learners of a course I run who are in the health office now.
CREATE FUNCTION eduos_ho_course_status(p_course uuid) RETURNS TABLE(student_id uuid, student_name text, since timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.display_name, v.arrived_at FROM ho_visits v
    JOIN students s ON s.id = v.student_id
    JOIN course_enrollments e ON e.student_id = v.student_id AND e.course_id = p_course AND e.status = 'active'
   WHERE v.district_id = eduos_ctx_district() AND v.left_at IS NULL AND eduos_can_manage_course(p_course)
     AND coalesce(eduos_ctx_role(), '') <> 'superintendent'
   ORDER BY s.display_name
$$;
-- Who to tell about a visit: the teacher of the class the learner is in now
-- (school time, today's changes applied), and guardians per the district's choice.
CREATE FUNCTION eduos_ho_visit_targets(p_visit uuid)
RETURNS TABLE(student_name text, school_id uuid, outcome text, current_teachers uuid[], guardians uuid[], notify text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v ho_visits; tz text; local_now timestamp;
BEGIN
  SELECT * INTO v FROM ho_visits h WHERE h.id = p_visit AND h.district_id = eduos_ctx_district();
  IF v.id IS NULL OR NOT eduos_ho_nurse_of(v.student_id) THEN RETURN; END IF;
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
                          AND r.restricted_user_id = l.user_id AND r.lifted_at IS NULL AND (r.ends_on IS NULL OR r.ends_on >= current_date))),
      '{}'::uuid[]),
    coalesce((SELECT st.notify_guardians FROM ho_settings st WHERE st.district_id = v.district_id), 'every_visit');
END $$;
CREATE FUNCTION eduos_ho_mark_notified(p_visit uuid, p_guardians boolean, p_return_note boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE ho_visits SET guardians_notified_at = CASE WHEN p_guardians THEN now() ELSE guardians_notified_at END,
         return_note_sent_at = CASE WHEN p_return_note THEN now() ELSE return_note_sent_at END, updated_by = eduos_ctx_user()
   WHERE id = p_visit AND district_id = eduos_ctx_district() AND eduos_ho_nurse_of(student_id)
$$;

-- ---------- review ----------
-- Who read a learner's health records, and when (never what). For the
-- school's nurses and principal or VP.
CREATE FUNCTION eduos_ho_reads(p_student uuid) RETURNS TABLE(user_name text, role text, record_type text, rows_read integer, read_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.display_name, r.role, r.record_type, r.rows_read, r.read_at FROM ho_read_log r JOIN users u ON u.id = r.user_id
   WHERE r.district_id = eduos_ctx_district() AND r.student_id = p_student
     AND coalesce(eduos_ctx_role(), '') IN ('nurse','principal','vice_principal')
     AND EXISTS (SELECT 1 FROM students s WHERE s.id = p_student AND s.district_id = eduos_ctx_district() AND s.school_id = eduos_ctx_school())
   ORDER BY r.read_at DESC LIMIT 200
$$;

REVOKE ALL ON FUNCTION eduos_ho_visit_guard(), eduos_ho_append_only(), eduos_ho_nurse_of(uuid), eduos_ho_guardian_of(uuid),
  eduos_ho_log(uuid, uuid, text, uuid, integer), eduos_ho_settings(), eduos_ho_save_settings(integer, text, text[]), eduos_ho_find_students(text),
  eduos_ho_check_in(uuid, text), eduos_ho_update_visit(uuid, text, text, text, text), eduos_ho_check_out(uuid, text), eduos_ho_day(date),
  eduos_ho_visit(uuid), eduos_ho_family_visits(uuid), eduos_ho_course_status(uuid), eduos_ho_visit_targets(uuid),
  eduos_ho_mark_notified(uuid, boolean, boolean), eduos_ho_reads(uuid) FROM PUBLIC;

-- Health notifications carry no clinical words (the route writes the text).
DO $$
DECLARE def text; kinds text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint WHERE conrelid='notification_outbox'::regclass AND conname='notification_outbox_kind_check';
  kinds := ARRAY(SELECT DISTINCT (regexp_matches(def, '[''{,]([a-z0-9_]+)(?=[''},])', 'g'))[1]);
  IF NOT 'health' = ANY(kinds) THEN
    kinds := kinds || 'health'::text;
    ALTER TABLE notification_outbox DROP CONSTRAINT notification_outbox_kind_check;
    EXECUTE format('ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_kind_check CHECK(kind = ANY(%L::text[]))', kinds);
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    -- No table grants: the definers are the only way in.
    REVOKE ALL ON ho_settings, ho_visits, ho_visit_versions, ho_read_log FROM eduos_app;
    GRANT EXECUTE ON FUNCTION eduos_ho_nurse_of(uuid), eduos_ho_guardian_of(uuid), eduos_ho_settings(), eduos_ho_save_settings(integer, text, text[]),
      eduos_ho_find_students(text), eduos_ho_check_in(uuid, text), eduos_ho_update_visit(uuid, text, text, text, text), eduos_ho_check_out(uuid, text),
      eduos_ho_day(date), eduos_ho_visit(uuid), eduos_ho_family_visits(uuid), eduos_ho_course_status(uuid), eduos_ho_visit_targets(uuid),
      eduos_ho_mark_notified(uuid, boolean, boolean), eduos_ho_reads(uuid) TO eduos_app;
  END IF;
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('ho_settings');
    PERFORM eduos_close_to_chief_of_staff('ho_visits');
    PERFORM eduos_close_to_chief_of_staff('ho_visit_versions');
    PERFORM eduos_close_to_chief_of_staff('ho_read_log');
  END IF;
END $$;
