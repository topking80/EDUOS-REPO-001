-- LRN-06 slice 1 (docs/LRN-06-DIFFERENTIATED-INSTRUCTION-REQUIREMENTS.md):
-- course groups and assignment versions.
--
-- A course's teacher puts enrolled learners into groups they name, by hand
-- (nothing in EduOS suggests or sorts learners), and gives an assignment one
-- version per group. A version can change the instructions, the due date and
-- the quiz questions; points and category stay the base assignment's.
--
--  * course_groups: staff only. The course's teacher makes, renames, archives
--    and (at course end) deletes them; the assignment managers in the course
--    (its teacher, co-teachers) and the school's principal or vice principal
--    (who runs as principal) read them. Learners and families never read a
--    group, its name or its id.
--  * course_group_members: one group per learner per course (the primary key),
--    and only a learner actively enrolled in the course.
--  * assignment_versions: per assignment and group. NULL instructions or due
--    date mean the base assignment's. Only the assignment's managers read and
--    write the rows; learners and families get their own version's values
--    through eduos_learner_version_of, never the table.
--  * quiz_items.assignment_version_id: a version's own questions. A version
--    with none uses the base questions.
--  * assignment_submissions / quiz_attempts.assignment_version_id: the version
--    the work was made on, stamped by a trigger (the caller can't choose it).
--    A submission keeps it until it is resubmitted; an attempt keeps it for
--    good. Unsubmitted work follows the learner to their current group.
--
-- Archiving a group removes its members (they go back to the base assignment)
-- and keeps its versions for the work recorded on them. Deleting a course's
-- groups at course end deletes the memberships and leaves the versions with no
-- group, still attached to the work made on them. A learner's memberships are
-- deleted with their records by eduos_purge_rows (it sweeps student_id tables).

CREATE TABLE course_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  course_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (district_id, id),
  UNIQUE (course_id, id),
  FOREIGN KEY (district_id, course_id) REFERENCES courses(district_id, id)
);
CREATE UNIQUE INDEX course_groups_active_name ON course_groups(course_id, lower(btrim(name))) WHERE archived_at IS NULL;

CREATE TABLE course_group_members (
  course_id uuid NOT NULL,
  student_id uuid NOT NULL,
  group_id uuid NOT NULL,
  district_id uuid NOT NULL REFERENCES districts(id),
  added_by uuid NOT NULL REFERENCES users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, student_id),
  FOREIGN KEY (course_id, group_id) REFERENCES course_groups(course_id, id) ON DELETE CASCADE,
  FOREIGN KEY (course_id, student_id) REFERENCES course_enrollments(course_id, student_id) ON DELETE CASCADE,
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id)
);
CREATE INDEX course_group_members_group ON course_group_members(group_id);

CREATE TABLE assignment_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  assignment_id uuid NOT NULL,
  group_id uuid,
  instructions text CHECK (instructions IS NULL OR length(instructions) <= 10000),
  due_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (district_id, id),
  UNIQUE (assignment_id, id),
  UNIQUE (assignment_id, group_id),
  FOREIGN KEY (district_id, assignment_id) REFERENCES assignments(district_id, id) ON DELETE CASCADE,
  FOREIGN KEY (district_id, group_id) REFERENCES course_groups(district_id, id) ON DELETE SET NULL (group_id)
);
CREATE INDEX assignment_versions_group ON assignment_versions(group_id) WHERE group_id IS NOT NULL;

-- A version's own questions share the quiz tables; seq is unique per version.
ALTER TABLE quiz_items ADD COLUMN assignment_version_id uuid,
  ADD CONSTRAINT quiz_items_version_fk FOREIGN KEY (assignment_id, assignment_version_id) REFERENCES assignment_versions(assignment_id, id);
ALTER TABLE quiz_items DROP CONSTRAINT quiz_items_assignment_id_seq_key;
CREATE UNIQUE INDEX quiz_items_assignment_version_seq ON quiz_items(assignment_id, assignment_version_id, seq) NULLS NOT DISTINCT;
CREATE INDEX quiz_items_version ON quiz_items(assignment_version_id) WHERE assignment_version_id IS NOT NULL;
ALTER TABLE assignment_submissions ADD COLUMN assignment_version_id uuid,
  ADD CONSTRAINT assignment_submissions_version_fk FOREIGN KEY (assignment_id, assignment_version_id) REFERENCES assignment_versions(assignment_id, id);
ALTER TABLE quiz_attempts ADD COLUMN assignment_version_id uuid,
  ADD CONSTRAINT quiz_attempts_version_fk FOREIGN KEY (assignment_id, assignment_version_id) REFERENCES assignment_versions(assignment_id, id);

-- ---------------------------------------------------------------------------
-- Who may do what. None of these call a helper that trusts the table owner:
-- eduos_can_manage_assignment and eduos_learning_staff test the session.
-- ---------------------------------------------------------------------------
-- The course's own teacher (at the course's school): makes groups and places learners.
CREATE FUNCTION eduos_course_group_teacher(p_course uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(eduos_ctx_role(), '') = 'teacher' AND EXISTS (SELECT 1 FROM courses c WHERE c.id = p_course AND c.district_id = eduos_ctx_district()
    AND c.school_id = eduos_ctx_school() AND c.teacher_user_id = eduos_ctx_user())
$$;
-- Staff who read the course's groups: its teacher, teachers who manage one of
-- its assignments (co-teachers, db/208), and the school's principal or vice principal.
CREATE FUNCTION eduos_course_group_reader(p_course uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_course_group_teacher(p_course)
    OR (coalesce(eduos_ctx_role(), '') = 'principal' AND EXISTS (SELECT 1 FROM courses c WHERE c.id = p_course AND c.district_id = eduos_ctx_district() AND c.school_id = eduos_ctx_school()))
    OR (coalesce(eduos_ctx_role(), '') = 'teacher' AND EXISTS (SELECT 1 FROM assignments a WHERE a.course_id = p_course AND a.district_id = eduos_ctx_district()
          AND a.school_id = eduos_ctx_school() AND eduos_can_manage_assignment(a.id)))
$$;
-- A member row the course's teacher may add: the group is an active group of
-- the course, and the learner is actively enrolled in it.
CREATE FUNCTION eduos_course_group_member_ok(p_course uuid, p_group uuid, p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_course_group_teacher(p_course)
     AND EXISTS (SELECT 1 FROM course_groups g WHERE g.id = p_group AND g.course_id = p_course AND g.district_id = eduos_ctx_district() AND g.archived_at IS NULL)
     AND EXISTS (SELECT 1 FROM course_enrollments e WHERE e.course_id = p_course AND e.student_id = p_student AND e.district_id = eduos_ctx_district() AND e.status = 'active')
$$;
-- For the assignment's managers: the version's group is an active group of the assignment's course.
CREATE FUNCTION eduos_assignment_version_group_ok(p_assignment uuid, p_group uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_can_manage_assignment(p_assignment) AND EXISTS (SELECT 1 FROM assignments a JOIN course_groups g ON g.course_id = a.course_id
    WHERE a.id = p_assignment AND g.id = p_group AND a.district_id = eduos_ctx_district() AND g.archived_at IS NULL)
$$;

-- Internal (never granted): the learner's version of an assignment now, from
-- their active group in its course; NULL is the base assignment.
CREATE FUNCTION eduos_assignment_current_version(p_assignment uuid, p_student uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT v.id FROM assignment_versions v JOIN assignments a ON a.id = v.assignment_id
    JOIN course_group_members m ON m.group_id = v.group_id AND m.course_id = a.course_id AND m.student_id = p_student
    JOIN course_groups g ON g.id = m.group_id AND g.archived_at IS NULL
    JOIN course_enrollments e ON e.course_id = m.course_id AND e.student_id = p_student AND e.status = 'active'
   WHERE v.assignment_id = p_assignment
$$;
-- Internal (never granted): the version whose questions a version uses (its own, or NULL for the base questions).
CREATE FUNCTION eduos_quiz_items_of(p_version uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p_version IS NOT NULL AND EXISTS (SELECT 1 FROM quiz_items i WHERE i.assignment_version_id = p_version) THEN p_version END
$$;
-- The questions an attempt uses (its version's own, or NULL for the base
-- questions), for anyone who can see the attempt.
CREATE FUNCTION eduos_attempt_item_version(p_attempt uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_quiz_items_of(a.assignment_version_id) FROM quiz_attempts a
   WHERE a.id = p_attempt AND a.district_id = eduos_ctx_district() AND eduos_can_see_learning(a.school_id, a.student_id)
$$;

-- What a learner (or their family, or staff who teach them) sees of the
-- learner's own version: its instructions and due date (NULL where the version
-- keeps the base assignment's) and the version whose quiz questions it uses
-- (NULL: the base questions). No row: the base assignment. Work already
-- submitted stays on the version it was submitted on; p_new_work asks for the
-- version new work (a submission or resubmission, a new attempt) would take.
CREATE FUNCTION eduos_learner_version_of(p_assignment uuid, p_student uuid, p_new_work boolean)
RETURNS TABLE(instructions text, due_at timestamptz, items_version uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT v.instructions, v.due_at, eduos_quiz_items_of(v.id) FROM assignments a
    JOIN assignment_versions v ON v.id = CASE
      WHEN NOT p_new_work AND a.kind = 'work' AND EXISTS (SELECT 1 FROM assignment_submissions s WHERE s.assignment_id = a.id AND s.student_id = p_student)
        THEN (SELECT s.assignment_version_id FROM assignment_submissions s WHERE s.assignment_id = a.id AND s.student_id = p_student)
      ELSE eduos_assignment_current_version(a.id, p_student) END
   WHERE a.id = p_assignment AND a.district_id = eduos_ctx_district()
     AND (eduos_is_linked_student(p_student) OR eduos_can_manage_assignment(a.id) OR eduos_learning_staff(a.school_id, p_student))
$$;

-- Quiz questions a learner or family may read: those of the linked learner's
-- current version, or of a version one of their attempts was made on.
CREATE FUNCTION eduos_quiz_item_visible(p_assignment uuid, p_item_version uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(eduos_ctx_role(), '') NOT IN ('pupil', 'parent') OR EXISTS (
    SELECT 1 FROM student_user_links l
     WHERE l.user_id = eduos_ctx_user() AND l.district_id = eduos_ctx_district() AND l.status = 'active' AND eduos_is_linked_student(l.student_id)
       AND (eduos_quiz_items_of(eduos_assignment_current_version(p_assignment, l.student_id)) IS NOT DISTINCT FROM p_item_version
         OR EXISTS (SELECT 1 FROM quiz_attempts q WHERE q.assignment_id = p_assignment AND q.student_id = l.student_id
                     AND eduos_quiz_items_of(q.assignment_version_id) IS NOT DISTINCT FROM p_item_version)))
$$;

-- Whether work was recorded on a version (then it can't be removed and its questions can't change).
CREATE FUNCTION eduos_assignment_version_has_work(p_version uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM assignment_versions v WHERE v.id = p_version AND v.district_id = eduos_ctx_district() AND eduos_can_manage_assignment(v.assignment_id))
     AND (EXISTS (SELECT 1 FROM quiz_attempts q WHERE q.assignment_version_id = p_version)
       OR EXISTS (SELECT 1 FROM assignment_submissions s WHERE s.assignment_version_id = p_version))
$$;

-- Remove a version's own questions (p_items_only) or the whole version, for its
-- managers, when no work was recorded on it. The runtime role can't delete quiz
-- rows itself (they are kept once a quiz has been taken).
CREATE FUNCTION eduos_assignment_version_remove(p_version uuid, p_items_only boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v record;
BEGIN
  SELECT x.id, x.assignment_id INTO v FROM assignment_versions x WHERE x.id = p_version AND x.district_id = eduos_ctx_district() FOR UPDATE;
  IF v.id IS NULL OR NOT eduos_can_manage_assignment(v.assignment_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM quiz_attempts q WHERE q.assignment_version_id = p_version)
     OR EXISTS (SELECT 1 FROM assignment_submissions s WHERE s.assignment_version_id = p_version) THEN
    RAISE EXCEPTION 'version_has_work' USING ERRCODE = '55006';
  END IF;
  DELETE FROM quiz_item_keys k USING quiz_items i WHERE k.item_id = i.id AND i.assignment_version_id = p_version;
  DELETE FROM quiz_items WHERE assignment_version_id = p_version;
  IF NOT p_items_only THEN DELETE FROM assignment_versions WHERE id = p_version; END IF;
  RETURN true;
END $$;

-- Stamp the version work is made on. A submission takes the learner's current
-- version when it is made or resubmitted and keeps it otherwise (grading); an
-- attempt keeps the version it was started on.
CREATE FUNCTION eduos_assignment_version_stamp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (TG_TABLE_NAME = 'quiz_attempts' OR NEW.submitted_at IS NOT DISTINCT FROM OLD.submitted_at) THEN
    NEW.assignment_version_id := OLD.assignment_version_id;
  ELSE
    NEW.assignment_version_id := eduos_assignment_current_version(NEW.assignment_id, NEW.student_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assignment_submissions_version_stamp BEFORE INSERT OR UPDATE ON assignment_submissions
  FOR EACH ROW EXECUTE FUNCTION eduos_assignment_version_stamp();
CREATE TRIGGER quiz_attempts_version_stamp BEFORE INSERT OR UPDATE ON quiz_attempts
  FOR EACH ROW EXECUTE FUNCTION eduos_assignment_version_stamp();

-- Answer keys and automatic scores cover only the attempt's own questions.
CREATE OR REPLACE FUNCTION eduos_quiz_keys(p_attempt uuid) RETURNS TABLE(item_id uuid, answer_key jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT k.item_id, k.answer_key FROM quiz_attempts a JOIN quiz_items i ON i.assignment_id=a.assignment_id JOIN quiz_item_keys k ON k.item_id=i.id
   WHERE a.id=p_attempt AND a.district_id=eduos_ctx_district() AND a.status <> 'in_progress'
     AND i.assignment_version_id IS NOT DISTINCT FROM eduos_quiz_items_of(a.assignment_version_id)
     AND ((eduos_ctx_role()='pupil' AND a.user_id=eduos_ctx_user()) OR eduos_learning_staff(a.school_id, a.student_id))
$$;
CREATE OR REPLACE FUNCTION eduos_quiz_record_auto(p_attempt uuid, p_scores jsonb, p_possible numeric) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a record; pending int; auto numeric; items_of uuid;
BEGIN
  SELECT * INTO a FROM quiz_attempts x WHERE x.id=p_attempt AND x.district_id=eduos_ctx_district() FOR UPDATE;
  IF a IS NULL OR a.status <> 'needs_review' OR a.auto_points IS NOT NULL THEN RETURN NULL; END IF;
  IF NOT ((eduos_ctx_role()='pupil' AND a.user_id=eduos_ctx_user()) OR eduos_learning_staff(a.school_id, a.student_id)) THEN RETURN NULL; END IF;
  items_of := eduos_quiz_items_of(a.assignment_version_id);
  INSERT INTO quiz_responses(attempt_id,item_id,district_id,response)
    SELECT p_attempt, (x->>'itemId')::uuid, a.district_id, '' FROM jsonb_array_elements(p_scores) x
    WHERE EXISTS(SELECT 1 FROM quiz_items i WHERE i.id=(x->>'itemId')::uuid AND i.assignment_id=a.assignment_id
                   AND i.assignment_version_id IS NOT DISTINCT FROM items_of)
    ON CONFLICT DO NOTHING;
  UPDATE quiz_responses r SET auto_correct=(x->>'correct')::boolean,
      auto_points=CASE WHEN x->>'correct' IS NULL THEN NULL ELSE least(greatest((x->>'points')::numeric, 0), i.points) END
    FROM jsonb_array_elements(p_scores) x, quiz_items i
   WHERE r.attempt_id=p_attempt AND r.item_id=(x->>'itemId')::uuid AND i.id=r.item_id AND i.assignment_id=a.assignment_id
     AND i.assignment_version_id IS NOT DISTINCT FROM items_of;
  SELECT count(*) FILTER (WHERE r.auto_correct IS NULL), coalesce(sum(r.auto_points), 0) INTO pending, auto
    FROM quiz_responses r WHERE r.attempt_id=p_attempt;
  UPDATE quiz_attempts SET auto_points=auto, possible_points=p_possible,
      total_points=CASE WHEN pending=0 THEN auto END, status=CASE WHEN pending=0 THEN 'scored' ELSE 'needs_review' END
   WHERE quiz_attempts.id=p_attempt;
  RETURN CASE WHEN pending=0 THEN 'scored' ELSE 'needs_review' END;
END; $$;

-- ---------------------------------------------------------------------------
-- Row security.
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['course_groups', 'course_group_members', 'assignment_versions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I AS RESTRICTIVE FOR ALL
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district()) WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district())$p$, t);
    EXECUTE format($p$CREATE POLICY tenant_scope ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district()) WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district())$p$, t);
  END LOOP;
END $$;

CREATE POLICY scope_read ON course_groups AS RESTRICTIVE FOR SELECT USING (eduos_is_table_owner() OR eduos_course_group_reader(course_id));
CREATE POLICY scope_insert ON course_groups AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_course_group_teacher(course_id) AND created_by = eduos_ctx_user() AND archived_at IS NULL));
CREATE POLICY scope_update ON course_groups AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_course_group_teacher(course_id)) WITH CHECK (eduos_is_table_owner() OR eduos_course_group_teacher(course_id));
CREATE POLICY scope_delete ON course_groups AS RESTRICTIVE FOR DELETE USING (eduos_is_table_owner() OR eduos_course_group_teacher(course_id));

CREATE POLICY scope_read ON course_group_members AS RESTRICTIVE FOR SELECT USING (eduos_is_table_owner() OR eduos_course_group_reader(course_id));
CREATE POLICY scope_insert ON course_group_members AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_course_group_teacher(course_id) AND added_by = eduos_ctx_user()
    AND eduos_course_group_member_ok(course_id, group_id, student_id)));
CREATE POLICY scope_update ON course_group_members AS RESTRICTIVE FOR UPDATE USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
CREATE POLICY scope_delete ON course_group_members AS RESTRICTIVE FOR DELETE USING (eduos_is_table_owner() OR eduos_course_group_teacher(course_id));

CREATE POLICY scope_read ON assignment_versions AS RESTRICTIVE FOR SELECT USING (eduos_is_table_owner() OR eduos_can_manage_assignment(assignment_id));
CREATE POLICY scope_insert ON assignment_versions AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_can_manage_assignment(assignment_id) AND created_by = eduos_ctx_user()
    AND eduos_assignment_version_group_ok(assignment_id, group_id)));
CREATE POLICY scope_update ON assignment_versions AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_can_manage_assignment(assignment_id)) WITH CHECK (eduos_is_table_owner() OR eduos_can_manage_assignment(assignment_id));
CREATE POLICY scope_delete ON assignment_versions AS RESTRICTIVE FOR DELETE USING (eduos_is_table_owner());

-- Learners and families read only their own version's questions (or the base
-- questions when their version has none).
CREATE POLICY version_scope ON quiz_items AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_quiz_item_visible(assignment_id, assignment_version_id));

DO $$ BEGIN
  REVOKE ALL ON FUNCTION eduos_course_group_teacher(uuid), eduos_course_group_reader(uuid), eduos_course_group_member_ok(uuid, uuid, uuid),
    eduos_assignment_version_group_ok(uuid, uuid), eduos_assignment_current_version(uuid, uuid), eduos_quiz_items_of(uuid), eduos_attempt_item_version(uuid),
    eduos_learner_version_of(uuid, uuid, boolean), eduos_quiz_item_visible(uuid, uuid), eduos_assignment_version_has_work(uuid),
    eduos_assignment_version_remove(uuid, boolean), eduos_assignment_version_stamp() FROM PUBLIC;
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('course_groups');
    PERFORM eduos_close_to_chief_of_staff('course_group_members');
    PERFORM eduos_close_to_chief_of_staff('assignment_versions');
  END IF;
END $$;
