-- IMP-06 (db/014, db/196): co-teachers on an assignment.
--
-- Since db/196 only those who manage an assignment grade it: its creator, the
-- course teacher, a school leader or the superintendent. A colleague who
-- co-teaches a standalone assignment couldn't grade it.
--
-- Now the assignment's owner (eduos_owns_assignment: the same people as
-- before) may name co-teachers: active teachers at the assignment's school.
-- A co-teacher manages the assignment (grades, edits, records tool scores)
-- but doesn't add or remove co-teachers.

CREATE TABLE assignment_co_teachers (
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  assignment_id uuid NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  added_by uuid NOT NULL REFERENCES users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (assignment_id, user_id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE INDEX assignment_co_teachers_user ON assignment_co_teachers(district_id, user_id);

-- The owners: who managed it before co-teachers existed.
CREATE FUNCTION eduos_owns_assignment(p_assignment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_owner_session() OR EXISTS(SELECT 1 FROM assignments a WHERE a.id=p_assignment AND a.district_id=eduos_ctx_district() AND (
    eduos_ctx_role()='superintendent'
    OR (eduos_ctx_role()='principal' AND a.school_id=eduos_ctx_school())
    OR (eduos_ctx_role()='teacher' AND a.school_id=eduos_ctx_school() AND (a.created_by=eduos_ctx_user() OR (a.course_id IS NOT NULL AND eduos_can_manage_course(a.course_id))))))
$$;
-- Who manages it: the owners, and its co-teachers (teachers at its school).
CREATE OR REPLACE FUNCTION eduos_can_manage_assignment(p_assignment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_owns_assignment(p_assignment) OR (eduos_ctx_role()='teacher' AND EXISTS(
    SELECT 1 FROM assignment_co_teachers t JOIN assignments a ON a.id=t.assignment_id
      JOIN memberships m ON m.user_id=t.user_id AND m.district_id=t.district_id AND m.school_id=t.school_id
     WHERE t.assignment_id=p_assignment AND t.user_id=eduos_ctx_user() AND t.district_id=eduos_ctx_district()
       AND a.school_id=eduos_ctx_school() AND m.role='teacher' AND m.status='active'))
$$;

ALTER TABLE assignment_co_teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignment_co_teachers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assignment_co_teachers AS RESTRICTIVE FOR ALL
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY tenant_scope ON assignment_co_teachers
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: those who manage the assignment. Add and remove: its owners only.
CREATE POLICY scope_read ON assignment_co_teachers AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_can_manage_assignment(assignment_id));
CREATE POLICY scope_insert ON assignment_co_teachers AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_owns_assignment(assignment_id) AND added_by = eduos_ctx_user()
    AND EXISTS (SELECT 1 FROM assignments a JOIN memberships m ON m.user_id=assignment_co_teachers.user_id
      WHERE a.id=assignment_co_teachers.assignment_id AND a.district_id=assignment_co_teachers.district_id AND a.school_id=assignment_co_teachers.school_id
        AND m.district_id=assignment_co_teachers.district_id AND m.school_id=assignment_co_teachers.school_id AND m.role='teacher' AND m.status='active')));
CREATE POLICY scope_delete ON assignment_co_teachers AS RESTRICTIVE FOR DELETE
  USING (eduos_is_table_owner() OR eduos_owns_assignment(assignment_id));

DO $$ BEGIN
  REVOKE ALL ON FUNCTION eduos_owns_assignment(uuid) FROM PUBLIC;
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('assignment_co_teachers');
  END IF;
END $$;
