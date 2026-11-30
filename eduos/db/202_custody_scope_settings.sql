-- How far a custody restriction reaches: a district choice, which a school
-- may override for itself (db/118, db/201).
--
-- A custody restriction (court order or disputed guardianship) always keeps
-- the restricted guardian out of Student History and capsules, the Health
-- Office and pick-up. Two further reaches are the district's choice:
--   parent_app     the rest of the parent app: the child disappears from that
--                  guardian's family views (children, summary, attendance,
--                  assignments, library, clubs, permission slips, photo
--                  consent, messages about the child), as if the link had ended;
--   safety_alerts  emergency and reunification notices for the child's school.
-- Both default to off (no change from before). The district's choice is the
-- minimum: a school may extend a restriction further for itself (true), never
-- less than the district (a school row holds true or null, "follow the district").
--
-- Also (independent of the setting): a family thread about a learner is open
-- to a parent participant only while they may see that learner, so a parent
-- whose link ended no longer reads, writes or hears about those messages.

CREATE TABLE custody_scope_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid,                -- NULL: the district's choice
  parent_app boolean,            -- on a school row: true (also at this school) or NULL (follow the district)
  safety_alerts boolean,
  updated_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (school_id IS NOT NULL OR (parent_app IS NOT NULL AND safety_alerts IS NOT NULL)),
  CHECK (school_id IS NULL OR (parent_app IS NOT FALSE AND safety_alerts IS NOT FALSE)),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE UNIQUE INDEX custody_scope_one_per_level ON custody_scope_settings(district_id, coalesce(school_id, '00000000-0000-0000-0000-000000000000'::uuid));
ALTER TABLE custody_scope_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE custody_scope_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON custody_scope_settings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Only the definers below read or write it.
CREATE POLICY definers_only ON custody_scope_settings AS RESTRICTIVE FOR ALL
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());

-- Does a custody restriction reach p_what ('parent_app' | 'safety_alerts') at
-- p_school? Yes where the district says so, or where the school adds it.
CREATE FUNCTION eduos_custody_scope(p_school uuid, p_what text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT CASE p_what WHEN 'parent_app' THEN c.parent_app WHEN 'safety_alerts' THEN c.safety_alerts END
                     FROM custody_scope_settings c WHERE c.district_id = eduos_ctx_district() AND c.school_id IS NULL), false)
      OR coalesce((SELECT CASE p_what WHEN 'parent_app' THEN c.parent_app WHEN 'safety_alerts' THEN c.safety_alerts END
                     FROM custody_scope_settings c WHERE c.district_id = eduos_ctx_district() AND c.school_id = p_school), false)
$$;

-- The settings the caller manages: the district's and, for a school lead, their school's.
CREATE FUNCTION eduos_custody_scope_settings()
RETURNS TABLE(level text, school_id uuid, parent_app boolean, safety_alerts boolean, updated_at timestamptz, updated_by_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN c.school_id IS NULL THEN 'district' ELSE 'school' END, c.school_id, c.parent_app, c.safety_alerts, c.updated_at, u.display_name
    FROM custody_scope_settings c JOIN users u ON u.id = c.updated_by
   WHERE c.district_id = eduos_ctx_district() AND coalesce(eduos_ctx_role(), '') IN ('superintendent', 'principal')
     AND (c.school_id IS NULL OR (eduos_ctx_role() = 'principal' AND c.school_id = eduos_ctx_school())
          OR (eduos_ctx_role() = 'superintendent'))
$$;

-- District level: the superintendent. School level: the school's principal or
-- vice principal (or the superintendent): true adds the reach at that school,
-- NULL follows the district; a school can't set less than the district.
CREATE FUNCTION eduos_save_custody_scope(p_school uuid, p_parent_app boolean, p_safety_alerts boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_school IS NULL THEN
    IF coalesce(eduos_ctx_role(), '') <> 'superintendent' THEN RAISE EXCEPTION 'superintendent_only' USING ERRCODE = '42501'; END IF;
    IF p_parent_app IS NULL OR p_safety_alerts IS NULL THEN RAISE EXCEPTION 'district_choice_required' USING ERRCODE = 'P0001'; END IF;
  ELSIF NOT (eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())) THEN
    RAISE EXCEPTION 'school_leaders_only' USING ERRCODE = '42501';
  ELSIF NOT EXISTS (SELECT 1 FROM schools WHERE id = p_school AND district_id = eduos_ctx_district()) THEN
    RAISE EXCEPTION 'school_not_found' USING ERRCODE = 'P0002';
  ELSIF p_parent_app IS FALSE OR p_safety_alerts IS FALSE THEN
    RAISE EXCEPTION 'schools_can_only_add' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO custody_scope_settings(district_id, school_id, parent_app, safety_alerts, updated_by)
    VALUES (eduos_ctx_district(), p_school, p_parent_app, p_safety_alerts, eduos_ctx_user())
  ON CONFLICT (district_id, coalesce(school_id, '00000000-0000-0000-0000-000000000000'::uuid))
    DO UPDATE SET parent_app = EXCLUDED.parent_app, safety_alerts = EXCLUDED.safety_alerts, updated_by = EXCLUDED.updated_by, updated_at = now();
END $$;

-- A parent or guardian who may see this learner in the parent app: an active
-- link, and no custody restriction where the school's choice extends it there.
CREATE FUNCTION eduos_family_member_ok(p_student uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM student_user_links l WHERE l.student_id = p_student AND l.district_id = eduos_ctx_district()
                   AND l.user_id = p_user AND l.status = 'active' AND l.relationship IN ('parent','guardian'))
     AND NOT (eduos_custody_blocked(p_student, p_user)
              AND eduos_custody_scope((SELECT s.school_id FROM students s WHERE s.id = p_student AND s.district_id = eduos_ctx_district()), 'parent_app'))
$$;

-- The rule every family read goes through (students, attendance, pick-up,
-- slips, ...): a custody-restricted parent stops being "linked" where the
-- school's choice extends the restriction to the parent app.
CREATE OR REPLACE FUNCTION eduos_is_linked_student(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM student_user_links l
    WHERE l.student_id=p_student AND l.district_id=eduos_ctx_district() AND l.user_id=eduos_ctx_user() AND l.status='active'
      AND ((eduos_ctx_role()='parent' AND l.relationship IN ('parent','guardian'))
        OR (eduos_ctx_role()='pupil' AND l.relationship='pupil')))
    AND NOT (eduos_ctx_role()='parent' AND eduos_custody_blocked(p_student, eduos_ctx_user())
             AND eduos_custody_scope((SELECT s.school_id FROM students s WHERE s.id=p_student AND s.district_id=eduos_ctx_district()), 'parent_app'))
$$;

-- Emergency notices to families leave out a custody-restricted guardian where the school's choice says so.
CREATE OR REPLACE FUNCTION eduos_safety_recipients(p_incident uuid, p_audience text) RETURNS TABLE(user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH i AS (SELECT id, school_id FROM safety_incidents WHERE id=p_incident AND district_id=eduos_ctx_district()
               AND (eduos_ctx_role()='superintendent' OR (eduos_ctx_role() IN ('principal','vice_principal','teacher','sro') AND school_id=eduos_ctx_school())))
  SELECT DISTINCT m.user_id FROM memberships m JOIN i ON m.school_id=i.school_id JOIN users u ON u.id=m.user_id AND u.status='active'
   WHERE p_audience='staff' AND m.district_id=eduos_ctx_district() AND m.status='active' AND m.role IN ('principal','vice_principal','teacher','driver','sro')
  UNION
  SELECT DISTINCT l.user_id FROM student_user_links l JOIN students s ON s.id=l.student_id AND s.district_id=l.district_id
    JOIN i ON s.school_id=i.school_id JOIN users u ON u.id=l.user_id AND u.status='active'
   WHERE p_audience='families' AND l.district_id=eduos_ctx_district() AND l.status='active' AND l.relationship IN ('parent','guardian')
     AND NOT (eduos_custody_blocked(s.id, l.user_id) AND eduos_custody_scope(s.school_id, 'safety_alerts'))
$$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION eduos_custody_scope(uuid, text), eduos_custody_scope_settings(), eduos_save_custody_scope(uuid, boolean, boolean),
    eduos_family_member_ok(uuid, uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    REVOKE ALL ON custody_scope_settings FROM eduos_app;
    GRANT EXECUTE ON FUNCTION eduos_custody_scope(uuid, text), eduos_custody_scope_settings(), eduos_save_custody_scope(uuid, boolean, boolean),
      eduos_family_member_ok(uuid, uuid) TO eduos_app;
  END IF;
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('custody_scope_settings');
  END IF;
END $$;
