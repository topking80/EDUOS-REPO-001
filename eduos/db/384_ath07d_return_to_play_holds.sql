-- ATH-07D. Return-to-play holds (slice 4 of docs/ATH-07-PHYSICAL-CLEARANCE-REQUIREMENTS.md;
-- the owner's answers to Q1 and Q3 to Q6, 22 December 2026).
-- * A hold keeps a reason category (injury, concussion, illness, removed by coach), who
--   placed and lifted it, and when. No notes, findings or diagnoses (section 5).
-- * Only the nurse and the athletic trainer at the athlete's school (the slice 3 scope,
--   eduos_physical_form_school) place a full hold and lift any hold. A coach may only mark
--   an athlete on their own team "removed from play" (Q1).
-- * Concussion steps follow the district's list (five graduated steps until the
--   superintendent changes it), at most one a day, recorded by the nurse or trainer (Q4).
-- * Lifting stores a scanned clinician's note whose credential is on the district's list
--   (MD, DO, NP, PA to start). "AT" (athletic trainer) never clears a concussion (Q6).
-- * An open hold feeds eligibility only as a flag; the rosters other districts and the
--   state association receive still carry only `eligible` (Q3, Q5).
-- * Lifted holds, their steps and notes are kept for the district's physical form
--   retention period, counted from the lift. Open holds are never purged.
ALTER TABLE ho_settings
  ADD COLUMN concussion_steps text[] CHECK (concussion_steps IS NULL OR (cardinality(concussion_steps) BETWEEN 1 AND 10
    AND array_position(concussion_steps, NULL) IS NULL
    AND array_to_string(concussion_steps, E'\n') ~ '^[^\n\r\t]{1,80}(\n[^\n\r\t]{1,80})*$')),
  ADD COLUMN clearance_credentials text[] CHECK (clearance_credentials IS NULL OR (cardinality(clearance_credentials) BETWEEN 1 AND 12
    AND array_position(clearance_credentials, NULL) IS NULL
    AND array_to_string(clearance_credentials, ',') ~ '^[A-Z]{2,8}(,[A-Z]{2,8})*$'));
ALTER TABLE ho_read_log DROP CONSTRAINT IF EXISTS ho_read_log_record_type_check;
ALTER TABLE ho_read_log ADD CONSTRAINT ho_read_log_record_type_check
  CHECK (record_type IN ('visit','visit_list','family_visits','care_plans','family_care_plans','card','card_list','emergency','emergency_contacts','access_grants',
    'travel_card_list','travel_card_send','travel_cards','travel_card_follow_ups','home_athlete_cards','physical_form','rtp_hold','rtp_steps','rtp_note'));

CREATE TABLE ho_rtp_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  FOREIGN KEY (district_id,school_id) REFERENCES schools(district_id,id),
  FOREIGN KEY (district_id,student_id) REFERENCES students(district_id,id),
  reason text NOT NULL CHECK (reason IN ('injury','concussion','illness','removed_by_coach')),
  placed_by uuid NOT NULL REFERENCES users(id),
  placed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lifted_by uuid REFERENCES users(id),
  lifted_at timestamptz,
  CHECK ((lifted_by IS NULL) = (lifted_at IS NULL) AND (lifted_at IS NULL OR lifted_at >= placed_at))
);
-- One open hold per reason, so two people marking at once leave one row.
CREATE UNIQUE INDEX ho_rtp_holds_open ON ho_rtp_holds(district_id,student_id,reason) WHERE lifted_at IS NULL;
CREATE INDEX ho_rtp_holds_student ON ho_rtp_holds(district_id,student_id,placed_at DESC);

CREATE TABLE ho_rtp_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  hold_id uuid NOT NULL REFERENCES ho_rtp_holds(id) ON DELETE CASCADE,
  step_no smallint NOT NULL CHECK (step_no BETWEEN 1 AND 10),
  step_name text NOT NULL CHECK (length(step_name) BETWEEN 1 AND 80),
  done_on date NOT NULL,
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (hold_id,step_no),
  UNIQUE (hold_id,done_on)
);

CREATE TABLE ho_rtp_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  FOREIGN KEY (district_id,school_id) REFERENCES schools(district_id,id),
  FOREIGN KEY (district_id,student_id) REFERENCES students(district_id,id),
  hold_id uuid NOT NULL UNIQUE REFERENCES ho_rtp_holds(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES users(id),
  scanned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf','image/png','image/jpeg')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  credential text NOT NULL CHECK (credential ~ '^[A-Z]{2,8}$')
);

-- A note opens through slice 3's one-minute, one-use links.
ALTER TABLE ho_physical_links ALTER COLUMN form_id DROP NOT NULL,
  ADD COLUMN note_id uuid REFERENCES ho_rtp_notes(id) ON DELETE CASCADE,
  ADD CHECK (num_nonnulls(form_id,note_id) = 1);
CREATE INDEX ho_physical_links_note ON ho_physical_links(note_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ho_rtp_holds','ho_rtp_steps','ho_rtp_notes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner() OR district_id=eduos_ctx_district())', t);
    EXECUTE format('CREATE POLICY definers_only ON %I AS RESTRICTIVE FOR ALL USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END $$;

-- Steps never change. A hold changes once, when it is lifted, and only with its note stored.
CREATE FUNCTION eduos_rtp_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'ho_rtp_holds' THEN
    IF OLD.lifted_at IS NULL AND NEW.lifted_at IS NOT NULL
       AND (NEW.id,NEW.district_id,NEW.school_id,NEW.student_id,NEW.reason,NEW.placed_by,NEW.placed_at)
         = (OLD.id,OLD.district_id,OLD.school_id,OLD.student_id,OLD.reason,OLD.placed_by,OLD.placed_at)
       AND EXISTS (SELECT FROM ho_rtp_notes n WHERE n.hold_id = NEW.id) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'append_only' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER ho_rtp_holds_guard BEFORE UPDATE ON ho_rtp_holds FOR EACH ROW EXECUTE FUNCTION eduos_rtp_guard();
CREATE TRIGGER ho_rtp_steps_guard BEFORE UPDATE ON ho_rtp_steps FOR EACH ROW EXECUTE FUNCTION eduos_rtp_guard();

-- The district's rules, with the starting values while the superintendent has set none.
CREATE FUNCTION eduos_rtp_rules() RETURNS TABLE(steps text[], credentials text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(s.concussion_steps, ARRAY['Light aerobic activity','Moderate activity','Heavy non-contact activity',
      'Full-contact practice','Return to competition']),
    coalesce(s.clearance_credentials, ARRAY['MD','DO','NP','PA'])
  FROM (SELECT) one LEFT JOIN ho_settings s ON s.district_id = eduos_ctx_district()
$$;

CREATE FUNCTION eduos_rtp_save_rules(p_steps text[], p_credentials text[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_ctx_role() <> 'superintendent' OR p_steps IS NULL OR p_credentials IS NULL THEN
    RAISE EXCEPTION 'superintendent_required' USING ERRCODE = '42501';
  END IF;
  UPDATE ho_settings SET concussion_steps = p_steps, clearance_credentials = p_credentials, updated_by = eduos_ctx_user(), updated_at = now()
    WHERE district_id = eduos_ctx_district();
  IF NOT FOUND THEN
    INSERT INTO ho_settings(district_id,concussion_steps,clearance_credentials,updated_by)
      VALUES (eduos_ctx_district(),p_steps,p_credentials,eduos_ctx_user());
  END IF;
END $$;

-- A coach of one of the athlete's active sports teams.
CREATE FUNCTION eduos_rtp_coach_of(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT FROM activity_roster_entries r JOIN school_activities a
      ON a.id=r.activity_id AND a.district_id=r.district_id AND a.school_id=r.school_id
    WHERE r.district_id=eduos_ctx_district() AND r.student_id=p_student AND r.status='active'
      AND a.kind='sport' AND eduos_is_activity_staff(a.id, ARRAY['coach']))
$$;

CREATE FUNCTION eduos_rtp_place(p_student uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE school uuid; hold uuid;
BEGIN
  IF p_reason = 'removed_by_coach' THEN
    IF eduos_rtp_coach_of(p_student) THEN
      SELECT s.school_id INTO school FROM students s WHERE s.district_id=eduos_ctx_district() AND s.id=p_student;
    END IF;
  ELSIF p_reason IN ('injury','concussion','illness') THEN
    school := eduos_physical_form_school(p_student,false);
  END IF;
  IF school IS NULL THEN RETURN NULL; END IF;
  INSERT INTO ho_rtp_holds(district_id,school_id,student_id,reason,placed_by)
    VALUES (eduos_ctx_district(),school,p_student,p_reason,eduos_ctx_user()) RETURNING id INTO hold;
  RETURN hold;
END $$;

-- The nurse's and trainer's full view, logged.
CREATE FUNCTION eduos_rtp_holds(p_student uuid)
RETURNS TABLE(id uuid, reason text, placed_at timestamptz, placed_by text, lifted_at timestamptz, lifted_by text, credential text, steps jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE school uuid := eduos_physical_form_school(p_student,false); cnt integer;
BEGIN
  IF school IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT h.id,h.reason,h.placed_at,pu.display_name,h.lifted_at,lu.display_name,nt.credential,
      coalesce((SELECT jsonb_agg(jsonb_build_object('stepNo',x.step_no,'name',x.step_name,'doneOn',x.done_on) ORDER BY x.step_no)
        FROM ho_rtp_steps x WHERE x.hold_id=h.id),'[]'::jsonb)
    FROM ho_rtp_holds h JOIN users pu ON pu.id=h.placed_by LEFT JOIN users lu ON lu.id=h.lifted_by
      LEFT JOIN ho_rtp_notes nt ON nt.hold_id=h.id
    WHERE h.district_id=eduos_ctx_district() AND h.student_id=p_student
    ORDER BY h.lifted_at IS NULL DESC, h.placed_at DESC LIMIT 50;
  GET DIAGNOSTICS cnt = ROW_COUNT;
  PERFORM eduos_ho_log(school,p_student,'rtp_hold',NULL,cnt);
END $$;

-- A guardian's view of open holds: the day and the district's step list, never the reason.
CREATE FUNCTION eduos_rtp_family(p_student uuid) RETURNS TABLE(placed_on date, steps jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE school uuid; cnt integer; list text[];
BEGIN
  SELECT s.school_id INTO school FROM students s WHERE s.district_id=eduos_ctx_district() AND s.id=p_student AND eduos_ho_guardian_of(s.id);
  IF school IS NULL THEN RETURN; END IF;
  SELECT r.steps INTO list FROM eduos_rtp_rules() r;
  RETURN QUERY SELECT (h.placed_at AT TIME ZONE eduos_zone_or_utc(sc.timezone))::date,
      CASE WHEN h.reason='concussion' THEN (SELECT jsonb_agg(jsonb_build_object('name',coalesce(x.step_name,l.name),'doneOn',x.done_on) ORDER BY l.no)
        FROM unnest(list) WITH ORDINALITY l(name,no) LEFT JOIN ho_rtp_steps x ON x.hold_id=h.id AND x.step_no=l.no)
      ELSE '[]'::jsonb END
    FROM ho_rtp_holds h JOIN schools sc ON sc.id=h.school_id AND sc.district_id=h.district_id
    WHERE h.district_id=eduos_ctx_district() AND h.student_id=p_student AND h.lifted_at IS NULL ORDER BY h.placed_at;
  GET DIAGNOSTICS cnt = ROW_COUNT;
  IF cnt > 0 THEN PERFORM eduos_ho_log(school,p_student,'rtp_steps',NULL,cnt); END IF;
END $$;

-- Cleared or not, for anyone who may see the athlete's physical status (NULL for anyone else).
-- A guardian also needs the Health Office guardian check, which any custody restriction ends.
CREATE FUNCTION eduos_rtp_held(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT FROM ho_rtp_holds h WHERE h.district_id=s.district_id AND h.student_id=s.id AND h.lifted_at IS NULL)
  FROM students s WHERE s.district_id=eduos_ctx_district() AND s.id=p_student
    AND eduos_can_read_physical(s.school_id,p_student) AND (eduos_ctx_role()<>'parent' OR eduos_ho_guardian_of(p_student))
$$;

CREATE FUNCTION eduos_rtp_step(p_hold uuid, p_done date) RETURNS TABLE(recorded_step integer, steps_total integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE h ho_rtp_holds; list text[]; done integer; last date;
BEGIN
  SELECT * INTO h FROM ho_rtp_holds x WHERE x.id=p_hold AND x.district_id=eduos_ctx_district() AND x.lifted_at IS NULL
    AND x.reason='concussion' AND eduos_physical_form_school(x.student_id,false) IS NOT NULL FOR UPDATE;
  IF h.id IS NULL THEN RETURN; END IF;
  SELECT r.steps INTO list FROM eduos_rtp_rules() r;
  SELECT count(*), max(x.done_on) INTO done, last FROM ho_rtp_steps x WHERE x.hold_id=h.id;
  IF done >= cardinality(list) THEN RAISE EXCEPTION 'steps_complete'; END IF;
  IF p_done IS NULL OR p_done > eduos_school_today(h.school_id)
     OR p_done < (h.placed_at AT TIME ZONE eduos_zone_or_utc((SELECT s.timezone FROM schools s WHERE s.id=h.school_id)))::date
    THEN RAISE EXCEPTION 'invalid_step_date'; END IF;
  IF p_done <= last THEN RAISE EXCEPTION 'one_step_a_day'; END IF;
  INSERT INTO ho_rtp_steps(district_id,hold_id,step_no,step_name,done_on,recorded_by)
    VALUES (h.district_id,h.id,done+1,list[done+1],p_done,eduos_ctx_user());
  RETURN QUERY SELECT done+1, cardinality(list);
END $$;

-- Without a file (mime NULL) this only checks, so the route refuses before it reads or scans an upload.
CREATE FUNCTION eduos_rtp_lift(p_hold uuid, p_credential text, mime text, bytes integer, digest text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE h ho_rtp_holds; rules record; note uuid;
BEGIN
  SELECT * INTO h FROM ho_rtp_holds x WHERE x.id=p_hold AND x.district_id=eduos_ctx_district() AND x.lifted_at IS NULL
    AND eduos_physical_form_school(x.student_id,false) IS NOT NULL FOR UPDATE;
  IF h.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO rules FROM eduos_rtp_rules();
  IF NOT EXISTS (SELECT FROM ho_settings WHERE district_id=h.district_id AND physical_form_retention_days IS NOT NULL)
    THEN RAISE EXCEPTION 'retention_not_set'; END IF;
  IF h.reason='concussion' AND p_credential='AT' THEN RAISE EXCEPTION 'trainer_cannot_clear_concussion'; END IF;
  IF p_credential IS NULL OR NOT p_credential = ANY(rules.credentials) THEN RAISE EXCEPTION 'credential_not_allowed'; END IF;
  IF h.reason='concussion' AND (SELECT count(*) FROM ho_rtp_steps x WHERE x.hold_id=h.id) < cardinality(rules.steps)
    THEN RAISE EXCEPTION 'steps_incomplete'; END IF;
  IF mime IS NULL THEN RETURN h.id; END IF;
  INSERT INTO ho_rtp_notes(district_id,school_id,student_id,hold_id,uploaded_by,mime_type,size_bytes,sha256,credential)
    VALUES (h.district_id,h.school_id,h.student_id,h.id,eduos_ctx_user(),mime,bytes,digest,p_credential) RETURNING id INTO note;
  UPDATE ho_rtp_holds x SET lifted_by=eduos_ctx_user(), lifted_at=clock_timestamp() WHERE x.id=h.id;
  RETURN note;
END $$;

CREATE FUNCTION eduos_rtp_note_link(p_hold uuid, digest text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO ho_physical_links(token_hash,district_id,note_id,user_id)
    SELECT digest,n.district_id,n.id,eduos_ctx_user() FROM ho_rtp_notes n
    WHERE n.hold_id=p_hold AND n.district_id=eduos_ctx_district() AND eduos_physical_form_school(n.student_id,false) IS NOT NULL
    RETURNING note_id
$$;

CREATE FUNCTION eduos_open_rtp_note(digest text)
RETURNS TABLE(id uuid, mime_type text, size_bytes integer, sha256 text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n ho_rtp_notes;
BEGIN
  DELETE FROM ho_physical_links l USING ho_rtp_notes x
    WHERE l.token_hash=digest AND l.user_id=eduos_ctx_user() AND l.expires_at>clock_timestamp()
      AND l.district_id=eduos_ctx_district() AND x.district_id=l.district_id AND x.id=l.note_id
      AND eduos_physical_form_school(x.student_id,false) IS NOT NULL
    RETURNING x.* INTO n;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM eduos_ho_log(n.school_id,n.student_id,'rtp_note',n.id,1);
  RETURN QUERY SELECT n.id,n.mime_type,n.size_bytes,n.sha256;
END $$;

-- Who hears about a change: guardians without a custody restriction, and the athlete's
-- coaches other than the caller. Only the nurse or trainer, or the coach who placed the hold.
CREATE FUNCTION eduos_rtp_notice_targets(p_hold uuid)
RETURNS TABLE(student_name text, school_id uuid, guardians uuid[], coaches uuid[], held boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.display_name, h.school_id,
    coalesce((SELECT array_agg(DISTINCT l.user_id) FROM student_user_links l
      WHERE l.district_id=h.district_id AND l.student_id=h.student_id AND l.status='active'
        AND l.relationship IN ('parent','guardian') AND NOT eduos_custody_blocked(h.student_id,l.user_id)),'{}'::uuid[]),
    coalesce((SELECT array_agg(DISTINCT st.user_id) FROM activity_roster_entries r
      JOIN school_activities a ON a.id=r.activity_id AND a.district_id=r.district_id AND a.kind='sport'
      JOIN activity_staff st ON st.activity_id=a.id AND st.district_id=a.district_id AND st.staff_role='coach' AND st.ended_at IS NULL
      WHERE r.district_id=h.district_id AND r.student_id=h.student_id AND r.status='active' AND st.user_id<>eduos_ctx_user()),'{}'::uuid[]),
    EXISTS (SELECT FROM ho_rtp_holds o WHERE o.district_id=h.district_id AND o.student_id=h.student_id AND o.lifted_at IS NULL)
  FROM ho_rtp_holds h JOIN students s ON s.id=h.student_id AND s.district_id=h.district_id
  WHERE h.id=p_hold AND h.district_id=eduos_ctx_district()
    AND (eduos_physical_form_school(h.student_id,false) IS NOT NULL OR (h.placed_by=eduos_ctx_user() AND eduos_rtp_coach_of(h.student_id)))
$$;

CREATE FUNCTION eduos_retention_feature_rtp_holds(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); n integer;
BEGIN
  IF eduos_ctx_role() <> '' OR d IS NULL THEN RAISE EXCEPTION 'retention_only' USING ERRCODE='42501'; END IF;
  -- Also protect direct calls during a hold, as in db/316 and db/373.
  IF EXISTS (
    SELECT 1 FROM (
      SELECT DISTINCT ON (key_fingerprint) bundle
      FROM district_policy_bundles
      WHERE district_id = d
        AND bundle->>'effective_from' <= to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD')
      ORDER BY key_fingerprint, version DESC
    ) effective
    CROSS JOIN LATERAL jsonb_array_elements(effective.bundle->'policies') AS policy
    WHERE policy->>'id' = 'records.legal_hold' AND policy->'value' IS DISTINCT FROM 'false'::jsonb
  ) THEN RETURN jsonb_build_object('ho_rtp_holds',0); END IF;
  -- Deleting a hold removes its steps, note and links; the note's file is queued for deletion.
  WITH expired AS (
    DELETE FROM ho_rtp_holds h USING ho_settings s
      WHERE h.district_id=d AND s.district_id=d AND h.lifted_at IS NOT NULL AND NOT eduos_history_on_hold(d,h.student_id)
        AND h.lifted_at < now()-make_interval(days=>s.physical_form_retention_days)
      RETURNING h.id
  ), files AS (
    INSERT INTO storage_deletions(district_id,storage_key,reason)
      SELECT d,'health/'||d||'/rtp-notes/'||nt.id,'learner_records_deleted' FROM ho_rtp_notes nt JOIN expired e ON e.id=nt.hold_id
      RETURNING 1
  )
  SELECT count(*) INTO n FROM expired;
  RETURN jsonb_build_object('ho_rtp_holds',n);
END $$;

-- db/364's eligibility inputs, unchanged but for each athlete's open-hold flag (no reason, date or detail).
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
      'held', EXISTS (SELECT FROM ho_rtp_holds h WHERE h.district_id=d AND h.student_id=s.id AND h.lifted_at IS NULL),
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

REVOKE ALL ON FUNCTION eduos_rtp_guard(), eduos_rtp_rules(), eduos_rtp_save_rules(text[],text[]), eduos_rtp_coach_of(uuid),
  eduos_rtp_place(uuid,text), eduos_rtp_holds(uuid), eduos_rtp_family(uuid), eduos_rtp_held(uuid), eduos_rtp_step(uuid,date),
  eduos_rtp_lift(uuid,text,text,integer,text), eduos_rtp_note_link(uuid,text), eduos_open_rtp_note(text),
  eduos_rtp_notice_targets(uuid), eduos_retention_feature_rtp_holds(jsonb) FROM PUBLIC;
