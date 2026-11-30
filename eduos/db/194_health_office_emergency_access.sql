-- HO-03 (docs/HEALTH-OFFICE-ARCHITECTURE.md): emergency access ("break glass").
-- When the nurse isn't there, the people responsible for a child can open
-- the child's action cards and emergency contacts at once:
--  * who: a teacher of one of the learner's active courses; the principal or
--    VP of the learner's school; the superintendent while a SafetyOS
--    incident is open at that school;
--  * what: every active plan's action card (whether or not the family has
--    shared it with staff) and the emergency contacts. Never clinical text;
--  * how long: the district's window (default 30 minutes). It can't be
--    extended: once it ends, a new reason opens a new grant;
--  * afterwards: the school's nurses and principal/VP are told at once
--    (by the route, with no clinical words); a nurse or the principal/VP
--    reviews every grant; the family sees who opened it, when and why.
-- Definer-only, as for the rest of the Health Office.

ALTER TABLE ho_read_log DROP CONSTRAINT IF EXISTS ho_read_log_record_type_check;
ALTER TABLE ho_read_log ADD CONSTRAINT ho_read_log_record_type_check
  CHECK (record_type IN ('visit','visit_list','family_visits','care_plans','family_care_plans','card','card_list','emergency','emergency_contacts','access_grants'));

CREATE TABLE ho_access_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  role text NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 200),
  opened_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  review_note text CHECK (review_note IS NULL OR length(review_note) <= 500),
  CHECK (expires_at > opened_at AND expires_at <= opened_at + interval '2 hours'),
  CHECK ((reviewed_by IS NULL) = (reviewed_at IS NULL)),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id)
);
CREATE INDEX ho_access_grants_school ON ho_access_grants(district_id, school_id, opened_at DESC);
CREATE INDEX ho_access_grants_live ON ho_access_grants(district_id, student_id, user_id, expires_at);

-- Only the review can change a grant, once; nothing is deleted.
CREATE FUNCTION eduos_ho_access_grant_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'ho_access_grants_are_not_deleted'; END IF;
  IF (NEW.district_id, NEW.school_id, NEW.student_id, NEW.user_id, NEW.role, NEW.reason, NEW.opened_at, NEW.expires_at)
       IS DISTINCT FROM (OLD.district_id, OLD.school_id, OLD.student_id, OLD.user_id, OLD.role, OLD.reason, OLD.opened_at, OLD.expires_at)
     OR OLD.reviewed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ho_access_grants_only_take_one_review';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ho_access_grant_guard BEFORE UPDATE OR DELETE ON ho_access_grants FOR EACH ROW EXECUTE FUNCTION eduos_ho_access_grant_guard();

ALTER TABLE ho_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE ho_access_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ho_access_grants
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY definers_only ON ho_access_grants AS RESTRICTIVE FOR ALL
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());

-- Who may break the glass for a learner. Roles are tested directly: the
-- SafetyOS helpers trust the table owner, which every definer runs as.
CREATE FUNCTION eduos_ho_can_break_glass(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM students s WHERE s.id = p_student AND s.district_id = eduos_ctx_district() AND (
       (coalesce(eduos_ctx_role(), '') = 'teacher' AND EXISTS (
          SELECT 1 FROM course_enrollments e JOIN courses k ON k.id = e.course_id AND k.district_id = s.district_id
           WHERE e.student_id = s.id AND e.status = 'active' AND k.teacher_user_id = eduos_ctx_user()))
    OR (coalesce(eduos_ctx_role(), '') IN ('principal','vice_principal') AND s.school_id = eduos_ctx_school())
    OR (coalesce(eduos_ctx_role(), '') = 'superintendent' AND EXISTS (
          SELECT 1 FROM safety_incidents i WHERE i.school_id = s.school_id AND i.district_id = s.district_id
             AND i.status IN ('pending','active','reunification')))))
$$;
-- The caller's live grant for a learner, if any.
CREATE FUNCTION eduos_ho_live_grant(p_student uuid) RETURNS ho_access_grants
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT g.* FROM ho_access_grants g WHERE g.district_id = eduos_ctx_district() AND g.student_id = p_student
     AND g.user_id = eduos_ctx_user() AND g.expires_at > now() AND eduos_ho_can_break_glass(p_student)
   ORDER BY g.opened_at DESC LIMIT 1
$$;

-- Open emergency access, or return the one already open (it is never extended).
CREATE FUNCTION eduos_ho_open_emergency(p_student uuid, p_reason text)
RETURNS TABLE(grant_id uuid, expires_at timestamptz, newly_opened boolean, school_id uuid, student_name text, opener_name text, tell uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g ho_access_grants; mins integer; sch uuid;
BEGIN
  IF NOT eduos_ho_can_break_glass(p_student) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  g := eduos_ho_live_grant(p_student);
  SELECT s.school_id INTO sch FROM students s WHERE s.id = p_student;
  IF g.id IS NULL THEN
    SELECT coalesce((SELECT st.break_glass_minutes FROM ho_settings st WHERE st.district_id = eduos_ctx_district()), 30) INTO mins;
    INSERT INTO ho_access_grants(district_id, school_id, student_id, user_id, role, reason, expires_at)
      VALUES (eduos_ctx_district(), sch, p_student, eduos_ctx_user(), coalesce(eduos_ctx_role(), ''), btrim(p_reason), now() + make_interval(mins => mins))
      RETURNING * INTO g;
    RETURN QUERY SELECT g.id, g.expires_at, true, sch, (SELECT s.display_name FROM students s WHERE s.id = p_student),
      (SELECT u.display_name FROM users u WHERE u.id = eduos_ctx_user()),
      coalesce((SELECT array_agg(DISTINCT m.user_id) FROM memberships m
         WHERE m.district_id = eduos_ctx_district() AND m.school_id = sch AND m.role IN ('nurse','principal','vice_principal')
           AND m.user_id <> eduos_ctx_user()), '{}'::uuid[]);
  ELSE
    RETURN QUERY SELECT g.id, g.expires_at, false, sch, NULL::text, NULL::text, '{}'::uuid[];
  END IF;
END $$;

-- With a live grant: every active plan's action card (shared or not). Never clinical text. Logged with the grant's reason.
CREATE FUNCTION eduos_ho_emergency_cards(p_student uuid)
RETURNS TABLE(id uuid, student_id uuid, student_name text, plan_type text, condition_name text, what_to_do text, medicine_location text, who_to_call text, updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g ho_access_grants; n integer;
BEGIN
  g := eduos_ho_live_grant(p_student);
  IF g.id IS NULL THEN RAISE EXCEPTION 'no_emergency_access' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT p.id, p.student_id, s.display_name, p.plan_type, p.condition_name, p.what_to_do, p.medicine_location, p.who_to_call, p.updated_at
    FROM ho_care_plans p JOIN students s ON s.id = p.student_id
   WHERE p.district_id = eduos_ctx_district() AND p.student_id = p_student AND p.status = 'active' ORDER BY p.created_at;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO ho_read_log(district_id, school_id, user_id, role, student_id, record_type, record_id, rows_read, reason)
    VALUES (eduos_ctx_district(), g.school_id, eduos_ctx_user(), coalesce(eduos_ctx_role(), ''), p_student, 'emergency', g.id, n, left(g.reason, 200));
END $$;
-- With a live grant: who to call. The learner's guardians (custody restrictions
-- applied) with their verified phone, and approved pick-up adults.
CREATE FUNCTION eduos_ho_emergency_contacts(p_student uuid) RETURNS TABLE(name text, relationship text, phone text, kind text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g ho_access_grants; n integer;
BEGIN
  g := eduos_ho_live_grant(p_student);
  IF g.id IS NULL THEN RAISE EXCEPTION 'no_emergency_access' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
    SELECT u.display_name, l.relationship, CASE WHEN up.phone_verified_at IS NOT NULL THEN up.phone_e164 END, 'guardian'::text
      FROM student_user_links l JOIN users u ON u.id = l.user_id LEFT JOIN user_preferences up ON up.user_id = l.user_id AND up.district_id = l.district_id
     WHERE l.student_id = p_student AND l.district_id = eduos_ctx_district() AND l.status = 'active' AND l.relationship IN ('parent','guardian')
       AND NOT EXISTS (SELECT 1 FROM student_custody_restrictions r WHERE r.student_id = p_student AND r.district_id = eduos_ctx_district()
                        AND r.restricted_user_id = l.user_id AND r.lifted_at IS NULL AND (r.ends_on IS NULL OR r.ends_on >= current_date))
    UNION ALL
    SELECT a.full_name, a.relationship, NULL::text, 'pickup'::text FROM pickup_adults a
     WHERE a.student_id = p_student AND a.district_id = eduos_ctx_district() AND a.status = 'approved' AND a.user_id IS NULL
    ORDER BY 4, 1;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO ho_read_log(district_id, school_id, user_id, role, student_id, record_type, record_id, rows_read, reason)
    VALUES (eduos_ctx_district(), g.school_id, eduos_ctx_user(), coalesce(eduos_ctx_role(), ''), p_student, 'emergency_contacts', g.id, n, left(g.reason, 200));
END $$;

-- The review queue: the school's grants, newest first, with how often the opener used it in 30 days.
CREATE FUNCTION eduos_ho_access_grants(p_pending boolean)
RETURNS TABLE(id uuid, student_id uuid, student_name text, user_name text, role text, reason text, opened_at timestamptz, expires_at timestamptz,
    reviewed_by text, reviewed_at timestamptz, review_note text, opener_uses_30d integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF coalesce(eduos_ctx_role(), '') NOT IN ('nurse','principal','vice_principal') THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT g.id, g.student_id, s.display_name, u.display_name, g.role, g.reason, g.opened_at, g.expires_at, r.display_name, g.reviewed_at, g.review_note,
      (SELECT count(*)::int FROM ho_access_grants x WHERE x.district_id = g.district_id AND x.user_id = g.user_id AND x.opened_at > now() - interval '30 days')
    FROM ho_access_grants g JOIN students s ON s.id = g.student_id JOIN users u ON u.id = g.user_id LEFT JOIN users r ON r.id = g.reviewed_by
   WHERE g.district_id = eduos_ctx_district() AND g.school_id = eduos_ctx_school() AND (NOT p_pending OR g.reviewed_at IS NULL)
   ORDER BY g.opened_at DESC LIMIT 200;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM eduos_ho_log(eduos_ctx_school(), NULL, 'access_grants', NULL, n);
END $$;
CREATE FUNCTION eduos_ho_review_grant(p_grant uuid, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g ho_access_grants;
BEGIN
  IF coalesce(eduos_ctx_role(), '') NOT IN ('nurse','principal','vice_principal') THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  SELECT * INTO g FROM ho_access_grants x WHERE x.id = p_grant AND x.district_id = eduos_ctx_district() AND x.school_id = eduos_ctx_school() FOR UPDATE;
  IF g.id IS NULL THEN RAISE EXCEPTION 'grant_not_found' USING ERRCODE = 'P0002'; END IF;
  IF g.reviewed_at IS NOT NULL THEN RAISE EXCEPTION 'already_reviewed' USING ERRCODE = 'P0001'; END IF;
  IF g.user_id = eduos_ctx_user() THEN RAISE EXCEPTION 'someone_else_reviews_your_own' USING ERRCODE = 'P0001'; END IF;
  UPDATE ho_access_grants x SET reviewed_by = eduos_ctx_user(), reviewed_at = now(), review_note = nullif(btrim(p_note), '') WHERE x.id = p_grant;
END $$;
-- The family sees who opened emergency access to their child, when and why.
CREATE FUNCTION eduos_ho_family_access(p_student uuid) RETURNS TABLE(user_name text, role text, reason text, opened_at timestamptz, reviewed boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.display_name, g.role, g.reason, g.opened_at, g.reviewed_at IS NOT NULL
    FROM ho_access_grants g JOIN users u ON u.id = g.user_id
   WHERE g.district_id = eduos_ctx_district() AND g.student_id = p_student AND eduos_ho_guardian_of(p_student)
   ORDER BY g.opened_at DESC LIMIT 50
$$;

REVOKE ALL ON FUNCTION eduos_ho_access_grant_guard(), eduos_ho_can_break_glass(uuid), eduos_ho_live_grant(uuid), eduos_ho_open_emergency(uuid, text),
  eduos_ho_emergency_cards(uuid), eduos_ho_emergency_contacts(uuid), eduos_ho_access_grants(boolean), eduos_ho_review_grant(uuid, text),
  eduos_ho_family_access(uuid) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    REVOKE ALL ON ho_access_grants FROM eduos_app;
    GRANT EXECUTE ON FUNCTION eduos_ho_can_break_glass(uuid), eduos_ho_open_emergency(uuid, text), eduos_ho_emergency_cards(uuid),
      eduos_ho_emergency_contacts(uuid), eduos_ho_access_grants(boolean), eduos_ho_review_grant(uuid, text), eduos_ho_family_access(uuid) TO eduos_app;
  END IF;
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('ho_access_grants');
  END IF;
END $$;
