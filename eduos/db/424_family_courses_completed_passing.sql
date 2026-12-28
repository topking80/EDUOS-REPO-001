-- LRN-10 family read: "coursesCompleted" counted a program course as soon as any final grade was posted,
-- so an F, or an old grade that a correction replaced, counted as a finished course (owner decision,
-- 28 December 2026: A, B, C and D pass; F fails; an incomplete is not a posted final grade at all).
-- It now counts a course only when its current final grade, the one no later correction replaced,
-- is A to D. A school-by-school passing letter is a separate item: no such setting exists yet.
-- The function is replaced with the same name and argument, so its grant stays as it is.
CREATE OR REPLACE FUNCTION eduos_family_learning_records(p_student uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'reading', (SELECT coalesce(jsonb_agg(jsonb_build_object('program', p.name, 'screener', p.screener_name, 'window', r.screening_window,
        'schoolYear', r.school_year, 'on', r.administered_on, 'band', b.label) ORDER BY r.administered_on DESC, r.id), '[]')
      FROM reading_screening_results r
      JOIN reading_proficiency_programs p ON (p.district_id, p.id) = (r.district_id, r.program_id)
      JOIN reading_proficiency_bands b ON (b.district_id, b.program_id, b.id) = (r.district_id, r.program_id, r.band_id)
      WHERE r.student_id = s.id AND r.district_id = s.district_id AND r.voided_at IS NULL),
    'careerPrograms', (SELECT coalesce(jsonb_agg(jsonb_build_object('title', p.title, 'cluster', p.career_cluster, 'status', c.status,
        'startedOn', c.started_on, 'coursesCompleted', (SELECT count(*) FROM cte_program_courses x WHERE (x.district_id, x.program_id) = (c.district_id, c.program_id)
          AND EXISTS (SELECT 1 FROM course_final_grades g WHERE (g.district_id, g.course_id, g.student_id) = (x.district_id, x.course_id, c.student_id)
            AND g.letter ~ '^[A-D]' AND NOT EXISTS (SELECT 1 FROM course_final_grades n WHERE n.district_id = g.district_id AND n.supersedes = g.id))))
        ORDER BY c.started_on DESC, c.id), '[]')
      FROM cte_program_participants c JOIN cte_programs p ON (p.district_id, p.id) = (c.district_id, c.program_id)
      WHERE c.student_id = s.id AND c.district_id = s.district_id),
    'readiness', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', m.code, 'schoolYear', r.school_year, 'on', r.completed_on) ORDER BY r.completed_on DESC, r.id), '[]')
      FROM student_readiness_records r JOIN readiness_milestones m ON (m.district_id, m.id) = (r.district_id, r.milestone_id)
      WHERE r.student_id = s.id AND r.district_id = s.district_id AND r.voided_at IS NULL),
    'industryCredentials', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', w.credential_code, 'schoolYear', a.school_year, 'on', a.earned_on, 'expiresOn', a.expires_on)
        ORDER BY a.earned_on DESC, a.id), '[]')
      FROM student_credential_attainments a JOIN workforce_credentials w ON (w.district_id, w.id) = (a.district_id, a.credential_id)
      WHERE a.student_id = s.id AND a.district_id = s.district_id AND a.voided_at IS NULL))
  FROM students s
  WHERE s.id = p_student AND s.district_id = eduos_ctx_district() AND s.records_deleted_at IS NULL
    AND eduos_ctx_role() IN ('parent', 'pupil') AND eduos_is_linked_student(s.id)
    AND NOT (eduos_ctx_role() = 'parent' AND eduos_student_holds_rights(s.id))
$$;
REVOKE ALL ON FUNCTION eduos_family_learning_records(uuid) FROM PUBLIC;
