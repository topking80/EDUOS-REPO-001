-- LRN-11 family read. A linked parent or guardian reads their own child's live completed
-- milestones: the fixed code, the date and the school year. No recorder, no voided history,
-- no catalog access. The existing staff-only policies are untouched; this definer is the
-- only way a family reaches the rows. It checks the signed-in parent itself (eduos_ctx_role
-- and eduos_is_linked_student, which applies the custody rule), never the table owner. Like
-- Student History and guardian documents, it stops once the student holds their own rights.
CREATE FUNCTION eduos_readiness_family_records(p_student uuid)
RETURNS TABLE(code text, completed_on date, school_year text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.code, r.completed_on, r.school_year
    FROM student_readiness_records r
    JOIN readiness_milestones m ON m.id = r.milestone_id AND m.district_id = r.district_id
    JOIN students s ON s.id = r.student_id AND s.district_id = r.district_id
   WHERE r.student_id = p_student AND r.district_id = eduos_ctx_district()
     AND r.voided_at IS NULL AND s.records_deleted_at IS NULL
     AND eduos_ctx_role() = 'parent' AND eduos_is_linked_student(p_student)
     AND NOT eduos_student_holds_rights(p_student)
   ORDER BY r.completed_on DESC, r.id
$$;

REVOKE ALL ON FUNCTION eduos_readiness_family_records(uuid) FROM PUBLIC;
