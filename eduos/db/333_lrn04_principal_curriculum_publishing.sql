-- LRN-04: a principal may also return, publish and retire curriculum units for courses at their own school.
CREATE FUNCTION eduos_curriculum_publisher(p_course uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  -- Definer runs as the table owner, so check the live membership, never eduos_is_table_owner().
  SELECT eduos_state_standards_access(true) OR (eduos_ctx_role() = 'principal' AND EXISTS (
    SELECT 1 FROM courses c
    JOIN memberships m ON m.user_id = eduos_ctx_user() AND m.district_id = c.district_id
      AND m.school_id = c.school_id AND m.role = 'principal' AND m.status = 'active'
    JOIN users u ON u.id = m.user_id AND u.status = 'active'
    WHERE c.id = p_course AND c.district_id = eduos_ctx_district() AND c.school_id = eduos_ctx_school()))
$$;
REVOKE ALL ON FUNCTION eduos_curriculum_publisher(uuid) FROM PUBLIC;

DROP POLICY scope_update ON curriculum_units;
CREATE POLICY scope_update ON curriculum_units AS RESTRICTIVE FOR UPDATE
  USING (eduos_curriculum_publisher(course_id)
    OR (authored_by = eduos_ctx_user() AND status IN ('draft','submitted') AND eduos_can_manage_course(course_id)))
  WITH CHECK ((status IN ('draft','submitted') AND (authored_by = eduos_ctx_user() OR returned_by = eduos_ctx_user()))
    OR (status = 'published' AND published_by = eduos_ctx_user() AND eduos_curriculum_publisher(course_id))
    OR (status = 'retired' AND retired_by = eduos_ctx_user() AND eduos_curriculum_publisher(course_id)));
