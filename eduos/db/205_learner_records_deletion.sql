-- Learner record deletion covers every learner table (db/009 ... db/063).
--
-- The purge chain (eduos_purge_student and the functions it wraps) was last
-- extended in db/063. A learner with any record added since (an arrival
-- handoff, a room check-in, a custody restriction, a health office visit,
-- Student History, ...) couldn't be deleted at all: the final DELETE FROM
-- students hit a foreign key and the request failed. Tables with a learner
-- column but no foreign key were silently left behind.
--
-- Now:
--  * eduos_purge_rows(id, keep) deletes the learner's rows from every table
--    with a learner column (student_id, subject_student_id, learner_id,
--    family_learner_id, ps_learner_id), children first, except the tables kept.
--  * Always kept: audit logs, and health office records (health history,
--    under the district's own visit retention).
--  * Student History, time capsules and what guards them (custody
--    restrictions, rights transitions, legal holds, guardian links) are kept
--    unless the family asked for them to be deleted too.
--  * When kept records still name the learner, the learner row stays,
--    stripped to what those records need, and marked records_deleted_at.
--  * Private-school and homeschool learners are deleted the same way
--    (eduos_purge_ps_learner, eduos_purge_family_learner).

ALTER TABLE students ADD COLUMN records_deleted_at timestamptz;

-- The tables a deletion keeps. History: when the family didn't ask for it to go.
CREATE FUNCTION eduos_purge_kept_tables(p_keep_history boolean) RETURNS text[]
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT array_agg(tablename::text) FROM pg_tables WHERE schemaname = 'public' AND (
    -- Audit logs; health office records; the EDAL ledger (hash-chained: its payloads are erased, db/014, its entries stay).
    tablename IN ('audit_events', 'family_audit_events', 'private_school_audit_events', 'ho_visits', 'ho_visit_versions', 'ho_read_log',
                  'edal_entries', 'commerce_ledger_entries', 'commerce_receipts')
    OR (p_keep_history AND (tablename LIKE 'student\_history%' OR tablename LIKE 'student\_time\_capsule%' OR tablename LIKE 'history\_%'
        OR tablename IN ('transferred_records', 'student_custody_restrictions', 'student_rights_transitions', 'student_user_links'))))
$$;

-- Delete the rows that reference a set of rows (p_rows: a query over p_table),
-- deepest first, following foreign keys without ON DELETE CASCADE / SET NULL.
-- Tables in p_keep are left alone (a kept child then blocks its parent, loudly).
CREATE FUNCTION eduos_purge_descendants(p_table text, p_rows text, p_keep text[], p_depth int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE fk record; ccols text; pcols text; child_rows text;
BEGIN
  FOR fk IN SELECT c.conrelid, c.confrelid, c.conkey, c.confkey, c.conrelid::regclass::text AS child FROM pg_constraint c
             WHERE c.contype = 'f' AND c.confrelid = p_table::regclass AND c.conrelid <> c.confrelid AND c.confdeltype NOT IN ('c', 'n') LOOP
    CONTINUE WHEN fk.child = ANY (coalesce(p_keep, '{}'));
    SELECT string_agg(quote_ident(a.attname), ',' ORDER BY k.ord) INTO ccols FROM unnest(fk.conkey) WITH ORDINALITY k(n, ord) JOIN pg_attribute a ON a.attrelid = fk.conrelid AND a.attnum = k.n;
    SELECT string_agg(quote_ident(a.attname), ',' ORDER BY k.ord) INTO pcols FROM unnest(fk.confkey) WITH ORDINALITY k(n, ord) JOIN pg_attribute a ON a.attrelid = fk.confrelid AND a.attnum = k.n;
    child_rows := format('SELECT * FROM %s WHERE (%s) IN (SELECT %s FROM (%s) x)', fk.child, ccols, pcols, p_rows);
    IF p_depth < 5 THEN PERFORM eduos_purge_descendants(fk.child, child_rows, p_keep, p_depth + 1); END IF;
    EXECUTE format('DELETE FROM %s WHERE (%s) IN (SELECT %s FROM (%s) x)', fk.child, ccols, pcols, p_rows);
  END LOOP;
END $$;

-- Delete one learner's rows everywhere except p_keep, with the rows that
-- depend on them. Learner tables that reference each other go in passes.
CREATE FUNCTION eduos_purge_rows(p_id uuid, p_keep text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t record; n int; out jsonb := '{}'::jsonb; blocked text[] := '{}';
BEGIN
  PERFORM set_config('eduos.retention_purge', 'on', true);
  FOR pass IN 1..15 LOOP
    blocked := '{}';
    FOR t IN SELECT c.table_name::text AS tbl, c.column_name::text AS col FROM information_schema.columns c
               JOIN pg_tables p ON p.schemaname = 'public' AND p.tablename = c.table_name
              WHERE c.table_schema = 'public' AND c.data_type = 'uuid'
                AND c.column_name IN ('student_id', 'subject_student_id', 'learner_id', 'family_learner_id', 'ps_learner_id')
                AND c.table_name NOT IN ('students', 'family_learners', 'private_school_learners')
                AND c.table_name::text <> ALL (coalesce(p_keep, '{}'))
              ORDER BY 1, 2 LOOP
      BEGIN
        PERFORM eduos_purge_descendants(t.tbl, format('SELECT * FROM %I WHERE %I = %L', t.tbl, t.col, p_id), p_keep, 0);
        EXECUTE format('DELETE FROM %I WHERE %I = $1', t.tbl, t.col) USING p_id;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN out := out || jsonb_build_object(t.tbl, coalesce((out->>t.tbl)::int, 0) + n); END IF;
      EXCEPTION WHEN foreign_key_violation THEN blocked := blocked || t.tbl;
      END;
    END LOOP;
    EXIT WHEN cardinality(blocked) = 0;
  END LOOP;
  IF cardinality(blocked) > 0 THEN RAISE EXCEPTION 'learner rows still referenced in %', blocked USING ERRCODE = 'P0001'; END IF;
  RETURN out;
END $$;

-- The innermost purge (db/012, renamed eduos_purge_student_324 in db/013), as
-- before, except: guardian links stay when Student History is kept, and the
-- learner row is left to the outer function.
CREATE OR REPLACE FUNCTION eduos_purge_student_324(p_student uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := nullif(current_setting('app.district_id', true), '')::uuid; n int; out jsonb := '{}'::jsonb;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'app.district_id is required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM students WHERE id=p_student AND district_id=d) THEN RETURN NULL; END IF;
  PERFORM set_config('eduos.retention_purge', 'on', true);
  DELETE FROM transport_checkins WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('transport_checkins', n);
  DELETE FROM transport_rider_assignments WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('transport_assignments', n);
  DELETE FROM christie_turns WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('christie_turns', n);
  DELETE FROM christie_sessions WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('christie_sessions', n);
  DELETE FROM student_skill_mastery WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('mastery', n);
  DELETE FROM comms_reports r USING comms_messages m, comms_threads t WHERE r.message_id=m.id AND m.thread_id=t.id AND t.student_id=p_student AND t.district_id=d;
  DELETE FROM comms_message_reads r USING comms_messages m, comms_threads t WHERE r.message_id=m.id AND m.thread_id=t.id AND t.student_id=p_student AND t.district_id=d;
  DELETE FROM comms_messages m USING comms_threads t WHERE m.thread_id=t.id AND t.student_id=p_student AND t.district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('thread_messages', n);
  DELETE FROM comms_participants p USING comms_threads t WHERE p.thread_id=t.id AND t.student_id=p_student AND t.district_id=d;
  DELETE FROM comms_threads WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('threads', n);
  DELETE FROM sis_attendance_imports i USING attendance_events e
   WHERE i.attendance_event_id=e.id AND e.student_id=p_student AND e.district_id=d AND i.district_id=d;
  DELETE FROM attendance_events WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('attendance', n);
  DELETE FROM assignment_submissions WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('submissions', n);
  DELETE FROM student_case_notes WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('case_notes', n);
  DELETE FROM student_intervention_cases WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('cases', n);
  DELETE FROM family_messages WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('messages', n);
  DELETE FROM guardian_invitations WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('invitations', n);
  DELETE FROM teacher_student_rosters WHERE student_id=p_student AND district_id=d;
  DELETE FROM flow_events WHERE subject_student_id=p_student AND district_id=d;
  IF coalesce(current_setting('eduos.purge_keep_history', true), 'off') <> 'on' THEN
    DELETE FROM student_user_links WHERE student_id=p_student AND district_id=d; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('links', n);
  END IF;
  RETURN out;
END; $$;

-- The outermost purge: the chain, then every remaining learner table, then
-- the learner row (or, if kept records still name them, a stripped row).
ALTER FUNCTION eduos_purge_student(uuid) RENAME TO eduos_purge_student_pre_sweep;
CREATE FUNCTION eduos_purge_student(p_student uuid, p_with_history boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := nullif(current_setting('app.district_id', true), '')::uuid; rest jsonb; swept jsonb; gone boolean; named boolean; keep_history boolean;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'app.district_id is required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM students WHERE id = p_student AND district_id = d) THEN RETURN NULL; END IF;
  -- Student History is kept (with what guards it) only if there is some and the family didn't ask for it to go.
  keep_history := NOT p_with_history AND (EXISTS (SELECT 1 FROM student_history_entries WHERE student_id = p_student)
                                       OR EXISTS (SELECT 1 FROM student_time_capsules WHERE student_id = p_student));
  PERFORM set_config('eduos.purge_keep_history', CASE WHEN keep_history THEN 'on' ELSE 'off' END, true);
  rest := eduos_purge_student_pre_sweep(p_student);
  swept := eduos_purge_rows(p_student, eduos_purge_kept_tables(keep_history));
  named := keep_history OR EXISTS (SELECT 1 FROM ho_visits WHERE student_id = p_student);
  PERFORM set_config('eduos.retention_purge', 'on', true);
  BEGIN
    DELETE FROM students WHERE id = p_student AND district_id = d;
  EXCEPTION WHEN foreign_key_violation THEN
    -- Kept records still reference the learner. Health office and Student
    -- History records need to name them; the ledger alone doesn't.
    UPDATE students SET records_deleted_at = coalesce(records_deleted_at, now()), grade_level = NULL,
           display_name = CASE WHEN named THEN display_name ELSE 'Deleted learner' END,
           local_student_number = CASE WHEN named THEN local_student_number ELSE 'deleted-' || id END
     WHERE id = p_student AND district_id = d;
  END;
  gone := NOT EXISTS (SELECT 1 FROM students WHERE id = p_student AND district_id = d);
  PERFORM set_config('eduos.retention_purge', 'off', true);
  PERFORM set_config('eduos.purge_keep_history', 'off', true);
  RETURN coalesce(rest, '{}'::jsonb) || jsonb_build_object('other', swept, 'learner', CASE WHEN gone THEN 'deleted' ELSE 'kept_for_retained_records' END,
    'kept', jsonb_build_object('studentHistory', keep_history, 'healthOfficeVisits', (SELECT count(*)::int FROM ho_visits WHERE student_id = p_student)));
END $$;
-- The one-argument form keeps Student History (the family didn't ask).
CREATE FUNCTION eduos_purge_student(p_student uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT eduos_purge_student(p_student, false) $$;

-- Earlier graded versions (db/203) are removed with the learner.
CREATE OR REPLACE FUNCTION eduos_submission_versions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('eduos.retention_purge', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'assignment_submission_versions is append-only';
END $$;

-- A learner whose records were deleted no longer appears in the nurse's search.
CREATE OR REPLACE FUNCTION eduos_ho_find_students(p_q text) RETURNS TABLE(id uuid, display_name text, grade_level text, local_student_number text, open_visit uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.display_name, s.grade_level, s.local_student_number,
         (SELECT v.id FROM ho_visits v WHERE v.district_id = s.district_id AND v.student_id = s.id AND v.left_at IS NULL AND v.school_id = s.school_id)
    FROM students s
   WHERE coalesce(eduos_ctx_role(), '') = 'nurse' AND s.district_id = eduos_ctx_district() AND s.school_id = eduos_ctx_school()
     AND s.records_deleted_at IS NULL AND length(btrim(p_q)) >= 2
     AND (s.display_name ILIKE '%' || replace(replace(replace(btrim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' OR s.local_student_number = btrim(p_q))
   ORDER BY s.display_name LIMIT 20
$$;

-- Private school: the school's administrator or registrar deletes a learner's records.
CREATE FUNCTION eduos_purge_ps_learner(p_learner uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE swept jsonb;
BEGIN
  IF eduos_ctx_private_school() IS NULL OR NOT (eduos_ps_roles() && ARRAY['school_admin', 'registrar']) THEN
    RAISE EXCEPTION 'school_admin_or_registrar_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private_school_learners WHERE id = p_learner AND school_id = eduos_ctx_private_school()) THEN RETURN NULL; END IF;
  swept := eduos_purge_rows(p_learner, eduos_purge_kept_tables(false));
  DELETE FROM private_school_learners WHERE id = p_learner AND school_id = eduos_ctx_private_school();
  PERFORM set_config('eduos.retention_purge', 'off', true);
  RETURN swept;
END $$;

-- Homeschool: the family's owner deletes their own learner's records.
CREATE FUNCTION eduos_purge_family_learner(p_learner uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE swept jsonb;
BEGIN
  IF eduos_ctx_family() IS NULL OR coalesce(eduos_family_role(), '') <> 'owner' THEN RAISE EXCEPTION 'family_owner_only' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM family_learners WHERE id = p_learner AND family_id = eduos_ctx_family()) THEN RETURN NULL; END IF;
  swept := eduos_purge_rows(p_learner, eduos_purge_kept_tables(false));
  DELETE FROM family_learners WHERE id = p_learner AND family_id = eduos_ctx_family();
  PERFORM set_config('eduos.retention_purge', 'off', true);
  RETURN swept;
END $$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION eduos_purge_kept_tables(boolean), eduos_purge_rows(uuid, text[]), eduos_purge_descendants(text, text, text[], int), eduos_purge_student(uuid, boolean),
    eduos_purge_student_pre_sweep(uuid), eduos_purge_ps_learner(uuid), eduos_purge_family_learner(uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    REVOKE ALL ON FUNCTION eduos_purge_student_pre_sweep(uuid) FROM eduos_app;
    GRANT EXECUTE ON FUNCTION eduos_purge_student(uuid, boolean), eduos_purge_ps_learner(uuid), eduos_purge_family_learner(uuid) TO eduos_app;
  END IF;
END $$;
