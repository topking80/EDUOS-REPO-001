-- LRN-06 follow-ups (docs/LRN-06-DIFFERENTIATED-INSTRUCTION-REQUIREMENTS.md).
--
-- The gradebook read each learner's own version's due date with one call of
-- eduos_learner_version_of per learner per assignment. This returns the same
-- due dates for a whole course in one set-based query: per published or closed
-- assignment of the course (what the gradebook lists) and listed learner, the
-- due date of the version a submission was made on (classwork already
-- submitted) or of the learner's active group's version, only where that
-- version sets its own due date. The same checks as
-- eduos_learner_version_of decide who gets a row: the learner and their family,
-- the assignment's managers, and staff who teach the learner.
CREATE FUNCTION eduos_course_version_dues(p_course uuid, p_students uuid[])
RETURNS TABLE(assignment_id uuid, student_id uuid, due_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  -- The access checks run once per assignment and once per learner, not per pair.
  WITH a AS MATERIALIZED (SELECT a.id, a.kind, a.school_id, eduos_can_manage_assignment(a.id) AS manages FROM assignments a
                           WHERE a.course_id = p_course AND a.district_id = eduos_ctx_district() AND a.status IN ('published', 'closed')
                             AND EXISTS (SELECT 1 FROM assignment_versions v WHERE v.assignment_id = a.id AND v.due_at IS NOT NULL)),
       s AS MATERIALIZED (SELECT x.id, eduos_is_linked_student(x.id) AS linked FROM (SELECT DISTINCT unnest(p_students) AS id) x),
       staff AS MATERIALIZED (SELECT sc.school_id, s.id AS student_id, eduos_learning_staff(sc.school_id, s.id) AS teaches
                                FROM (SELECT DISTINCT a.school_id FROM a) sc CROSS JOIN s),
       cur AS MATERIALIZED (SELECT m.student_id, m.group_id FROM course_group_members m
                              JOIN course_groups g ON g.id = m.group_id AND g.archived_at IS NULL
                              JOIN course_enrollments e ON e.course_id = m.course_id AND e.student_id = m.student_id AND e.status = 'active'
                             WHERE m.course_id = p_course AND m.student_id = ANY(p_students))
  SELECT a.id, s.id, v.due_at
    FROM a CROSS JOIN s
    JOIN staff ON staff.school_id = a.school_id AND staff.student_id = s.id
    LEFT JOIN assignment_submissions sub ON a.kind = 'work' AND sub.assignment_id = a.id AND sub.student_id = s.id
    LEFT JOIN cur ON cur.student_id = s.id
    LEFT JOIN assignment_versions cv ON cv.assignment_id = a.id AND cv.group_id = cur.group_id
    JOIN assignment_versions v ON v.id = CASE WHEN sub.assignment_id IS NOT NULL THEN sub.assignment_version_id ELSE cv.id END AND v.due_at IS NOT NULL
   WHERE s.linked OR a.manages OR staff.teaches
$$;
REVOKE ALL ON FUNCTION eduos_course_version_dues(uuid, uuid[]) FROM PUBLIC;
