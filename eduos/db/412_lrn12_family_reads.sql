-- LRN-12 reads for the learner and the family. A linked parent or guardian, or the learner
-- themselves, reads the live workforce credentials recorded for the learner: the fixed code,
-- the dates and the school year. No recorder, no verification detail, no voided history, no
-- catalog access. The staff-only table policies are untouched; this definer is the only way in.
-- It checks the signed-in user itself (eduos_ctx_role and eduos_is_linked_student, which applies
-- the custody rule), never the table owner. As for Student History, a parent's view stops once
-- the student holds their own rights; the learner's own view does not.
CREATE FUNCTION eduos_workforce_family_records(p_student uuid)
RETURNS TABLE(credential_code text, earned_on date, expires_on date, school_year text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.credential_code, a.earned_on, a.expires_on, a.school_year
    FROM student_credential_attainments a
    JOIN workforce_credentials c ON c.id = a.credential_id AND c.district_id = a.district_id
    JOIN students s ON s.id = a.student_id AND s.district_id = a.district_id
   WHERE a.student_id = p_student AND a.district_id = eduos_ctx_district()
     AND a.voided_at IS NULL AND s.records_deleted_at IS NULL
     AND eduos_is_linked_student(p_student)
     AND (eduos_ctx_role() = 'pupil' OR (eduos_ctx_role() = 'parent' AND NOT eduos_student_holds_rights(p_student)))
   ORDER BY a.earned_on DESC, a.id
$$;

REVOKE ALL ON FUNCTION eduos_workforce_family_records(uuid) FROM PUBLIC;
