-- HO-02 (docs/HEALTH-OFFICE-ARCHITECTURE.md): care plans and action cards.
--  * A care plan has clinical text (H1: the school's nurses and the
--    learner's guardians) and an action card (H2: what to do, written for a
--    non-clinician).
--  * Staff see a card only when the plan is active and, if the district
--    requires it (the default), a guardian has approved sharing it. Changing
--    what the card says clears that approval.
--  * Card readers: teachers of the learner's active courses; the principal
--    and VP of the learner's school; the superintendent while a SafetyOS
--    incident is open at that school; guardians; the learner when the
--    district allows; the school's nurses.
--  * Every read of a plan or card is logged. As with visits, the runtime
--    role has no table access: definers only.

ALTER TABLE ho_read_log DROP CONSTRAINT IF EXISTS ho_read_log_record_type_check;
ALTER TABLE ho_read_log ADD CONSTRAINT ho_read_log_record_type_check
  CHECK (record_type IN ('visit','visit_list','family_visits','care_plans','family_care_plans','card','card_list'));

CREATE TABLE ho_care_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  plan_type text NOT NULL CHECK (plan_type IN ('allergy','asthma','diabetes','seizure','cardiac','other')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','retired')),
  clinical_text text CHECK (clinical_text IS NULL OR length(clinical_text) <= 4000),           -- H1
  condition_name text NOT NULL CHECK (length(btrim(condition_name)) BETWEEN 2 AND 80),          -- H2: the plain name
  what_to_do text NOT NULL CHECK (length(btrim(what_to_do)) BETWEEN 5 AND 1500),               -- H2
  medicine_location text CHECK (medicine_location IS NULL OR length(medicine_location) <= 200), -- H2
  who_to_call text CHECK (who_to_call IS NULL OR length(who_to_call) <= 200),                 -- H2
  review_by date,
  guardian_approved_by uuid REFERENCES users(id),
  guardian_approved_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((guardian_approved_by IS NULL) = (guardian_approved_at IS NULL)),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id)
);
CREATE INDEX ho_care_plans_student ON ho_care_plans(district_id, student_id) WHERE status <> 'retired';

CREATE TABLE ho_care_plan_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  care_plan_id uuid NOT NULL REFERENCES ho_care_plans(id),
  version jsonb NOT NULL,
  replaced_by uuid REFERENCES users(id),
  replaced_at timestamptz NOT NULL DEFAULT now()
);

-- Plans aren't deleted; each change keeps the earlier version; changing what
-- the card says clears the guardian's approval, so staff never see a card
-- the family hasn't seen.
CREATE FUNCTION eduos_ho_care_plan_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT eduos_is_table_owner() THEN RAISE EXCEPTION 'ho_care_plans_are_not_deleted'; END IF;
    RETURN OLD;
  END IF;
  IF (OLD.condition_name, OLD.what_to_do, OLD.medicine_location, OLD.who_to_call)
       IS DISTINCT FROM (NEW.condition_name, NEW.what_to_do, NEW.medicine_location, NEW.who_to_call)
     AND NEW.guardian_approved_at IS NOT DISTINCT FROM OLD.guardian_approved_at THEN
    NEW.guardian_approved_by := NULL; NEW.guardian_approved_at := NULL;
  END IF;
  IF (OLD.plan_type, OLD.status, OLD.clinical_text, OLD.condition_name, OLD.what_to_do, OLD.medicine_location, OLD.who_to_call, OLD.review_by)
       IS DISTINCT FROM (NEW.plan_type, NEW.status, NEW.clinical_text, NEW.condition_name, NEW.what_to_do, NEW.medicine_location, NEW.who_to_call, NEW.review_by) THEN
    INSERT INTO ho_care_plan_versions(district_id, care_plan_id, version, replaced_by) VALUES (OLD.district_id, OLD.id, to_jsonb(OLD) - 'district_id', NEW.updated_by);
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER ho_care_plan_guard BEFORE UPDATE OR DELETE ON ho_care_plans FOR EACH ROW EXECUTE FUNCTION eduos_ho_care_plan_guard();
CREATE TRIGGER ho_care_plan_versions_append_only BEFORE UPDATE OR DELETE ON ho_care_plan_versions FOR EACH ROW EXECUTE FUNCTION eduos_ho_append_only();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['ho_care_plans','ho_care_plan_versions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
      WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district())$p$, t);
    EXECUTE format($p$CREATE POLICY definers_only ON %I AS RESTRICTIVE FOR ALL
      USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner())$p$, t);
  END LOOP;
END $$;

-- ---------- who reads a card ----------
-- Staff who see a learner's shared cards (not guardians, learners or nurses: those have their own paths).
CREATE FUNCTION eduos_ho_card_staff_of(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM students s WHERE s.id = p_student AND s.district_id = eduos_ctx_district() AND (
       -- a teacher of one of the learner's active courses
       (coalesce(eduos_ctx_role(), '') = 'teacher' AND EXISTS (
          SELECT 1 FROM course_enrollments e JOIN courses k ON k.id = e.course_id AND k.district_id = s.district_id
           WHERE e.student_id = s.id AND e.status = 'active' AND k.teacher_user_id = eduos_ctx_user()))
       -- the principal or vice principal of the learner's school
    OR (coalesce(eduos_ctx_role(), '') IN ('principal','vice_principal') AND s.school_id = eduos_ctx_school())
       -- the superintendent, as incident lead, while a SafetyOS incident is open at that school.
       -- (Not eduos_safety_incident_lead(): it trusts the table owner, which every definer runs as.)
    OR (coalesce(eduos_ctx_role(), '') = 'superintendent' AND EXISTS (
          SELECT 1 FROM safety_incidents i WHERE i.school_id = s.school_id AND i.district_id = s.district_id
             AND i.status IN ('pending','active','reunification')))))
$$;
-- The plan is shareable with staff: active, and approved by a guardian if the district requires it.
CREATE FUNCTION eduos_ho_card_shareable(p ho_care_plans) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.status = 'active' AND (p.guardian_approved_at IS NOT NULL
    OR NOT coalesce((SELECT st.staff_sharing_needs_guardian FROM ho_settings st WHERE st.district_id = p.district_id), true))
$$;

-- ---------- the nurse ----------
CREATE FUNCTION eduos_ho_care_plans(p_student uuid) RETURNS SETOF ho_care_plans
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF NOT eduos_ho_nurse_of(p_student) THEN RETURN; END IF;
  RETURN QUERY SELECT * FROM ho_care_plans p WHERE p.district_id = eduos_ctx_district() AND p.student_id = p_student
    ORDER BY p.status = 'retired', p.created_at DESC;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM eduos_ho_log(eduos_ctx_school(), p_student, 'care_plans', NULL, n);
END $$;
CREATE FUNCTION eduos_ho_save_care_plan(p_plan uuid, p_student uuid, p_type text, p_clinical text, p_condition text, p_what text,
    p_medicine text, p_call text, p_review date) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE pl ho_care_plans; new_id uuid;
BEGIN
  IF p_plan IS NULL THEN
    IF NOT eduos_ho_nurse_of(p_student) THEN RAISE EXCEPTION 'not_your_school' USING ERRCODE = '42501'; END IF;
    IF (SELECT visit_retention_days FROM ho_settings WHERE district_id = eduos_ctx_district()) IS NULL THEN
      RAISE EXCEPTION 'retention_not_set' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO ho_care_plans(district_id, school_id, student_id, plan_type, clinical_text, condition_name, what_to_do, medicine_location, who_to_call, review_by, created_by, updated_by)
      VALUES (eduos_ctx_district(), eduos_ctx_school(), p_student, p_type, p_clinical, p_condition, p_what, p_medicine, p_call, p_review, eduos_ctx_user(), eduos_ctx_user())
      RETURNING ho_care_plans.id INTO new_id;
    RETURN new_id;
  END IF;
  SELECT * INTO pl FROM ho_care_plans WHERE ho_care_plans.id = p_plan AND district_id = eduos_ctx_district() FOR UPDATE;
  IF pl.id IS NULL OR NOT eduos_ho_nurse_of(pl.student_id) THEN RAISE EXCEPTION 'care_plan_not_found' USING ERRCODE = 'P0002'; END IF;
  IF pl.status = 'retired' THEN RAISE EXCEPTION 'care_plan_retired' USING ERRCODE = 'P0001'; END IF;
  UPDATE ho_care_plans SET plan_type = p_type, clinical_text = p_clinical, condition_name = p_condition, what_to_do = p_what,
         medicine_location = p_medicine, who_to_call = p_call, review_by = p_review, updated_by = eduos_ctx_user() WHERE ho_care_plans.id = p_plan;
  RETURN p_plan;
END $$;
-- The learner a plan belongs to, for a nurse at their school (null otherwise).
CREATE FUNCTION eduos_ho_care_plan_student(p_plan uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.student_id FROM ho_care_plans p WHERE p.id = p_plan AND p.district_id = eduos_ctx_district() AND eduos_ho_nurse_of(p.student_id)
$$;
-- draft -> active -> retired. Returns the learner's guardians to tell (when sharing needs their approval) on activation.
CREATE FUNCTION eduos_ho_care_plan_status(p_plan uuid, p_status text) RETURNS TABLE(student_name text, school_id uuid, guardians uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE pl ho_care_plans;
BEGIN
  SELECT * INTO pl FROM ho_care_plans p WHERE p.id = p_plan AND p.district_id = eduos_ctx_district() FOR UPDATE;
  IF pl.id IS NULL OR NOT eduos_ho_nurse_of(pl.student_id) THEN RAISE EXCEPTION 'care_plan_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT ((pl.status = 'draft' AND p_status = 'active') OR (pl.status IN ('draft','active') AND p_status = 'retired')) THEN
    RAISE EXCEPTION 'not_a_valid_change' USING ERRCODE = 'P0001'; END IF;
  UPDATE ho_care_plans p SET status = p_status, updated_by = eduos_ctx_user() WHERE p.id = p_plan;
  RETURN QUERY SELECT s.display_name, pl.school_id,
    CASE WHEN p_status = 'active' AND pl.guardian_approved_at IS NULL THEN
      coalesce((SELECT array_agg(l.user_id) FROM student_user_links l
         WHERE l.student_id = pl.student_id AND l.district_id = pl.district_id AND l.status = 'active' AND l.relationship IN ('parent','guardian')
           AND NOT EXISTS (SELECT 1 FROM student_custody_restrictions r WHERE r.student_id = pl.student_id AND r.district_id = pl.district_id
                            AND r.restricted_user_id = l.user_id AND r.lifted_at IS NULL AND (r.ends_on IS NULL OR r.ends_on >= current_date))), '{}'::uuid[])
    ELSE '{}'::uuid[] END
    FROM students s WHERE s.id = pl.student_id;
END $$;

-- ---------- families ----------
CREATE FUNCTION eduos_ho_family_care_plans(p_student uuid) RETURNS TABLE(id uuid, plan_type text, status text, clinical_text text, condition_name text,
    what_to_do text, medicine_location text, who_to_call text, review_by date, approved boolean, approved_by text, approved_at timestamptz, updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF NOT eduos_ho_guardian_of(p_student) THEN RETURN; END IF;
  RETURN QUERY SELECT p.id, p.plan_type, p.status, p.clinical_text, p.condition_name, p.what_to_do, p.medicine_location, p.who_to_call, p.review_by,
      p.guardian_approved_at IS NOT NULL, u.display_name, p.guardian_approved_at, p.updated_at
    FROM ho_care_plans p LEFT JOIN users u ON u.id = p.guardian_approved_by
   WHERE p.district_id = eduos_ctx_district() AND p.student_id = p_student AND p.status = 'active' ORDER BY p.created_at;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM eduos_ho_log(NULL, p_student, 'family_care_plans', NULL, n);
END $$;
-- A guardian approves sharing the card with staff, or withdraws it.
CREATE FUNCTION eduos_ho_care_plan_sharing(p_plan uuid, p_share boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE pl ho_care_plans;
BEGIN
  SELECT * INTO pl FROM ho_care_plans p WHERE p.id = p_plan AND p.district_id = eduos_ctx_district() FOR UPDATE;
  IF pl.id IS NULL OR pl.status <> 'active' OR NOT eduos_ho_guardian_of(pl.student_id) THEN RAISE EXCEPTION 'care_plan_not_found' USING ERRCODE = 'P0002'; END IF;
  UPDATE ho_care_plans p SET guardian_approved_by = CASE WHEN p_share THEN eduos_ctx_user() END,
         guardian_approved_at = CASE WHEN p_share THEN now() END, updated_by = eduos_ctx_user() WHERE p.id = p_plan;
END $$;

-- ---------- action cards (H2) ----------
-- The H2 columns only. Staff get shareable cards; guardians and the learner (if allowed) get active ones; nurses all active ones.
CREATE FUNCTION eduos_ho_cards(p_students uuid[], p_list boolean)
RETURNS TABLE(id uuid, student_id uuid, student_name text, plan_type text, condition_name text, what_to_do text, medicine_location text, who_to_call text, updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer; me_student uuid; learner_ok boolean;
BEGIN
  SELECT l.student_id INTO me_student FROM student_user_links l WHERE l.user_id = eduos_ctx_user() AND l.district_id = eduos_ctx_district()
     AND l.relationship = 'pupil' AND l.status = 'active' AND coalesce(eduos_ctx_role(), '') = 'pupil' LIMIT 1;
  learner_ok := coalesce((SELECT st.learner_sees_card FROM ho_settings st WHERE st.district_id = eduos_ctx_district()), false);
  RETURN QUERY SELECT p.id, p.student_id, s.display_name, p.plan_type, p.condition_name, p.what_to_do, p.medicine_location, p.who_to_call, p.updated_at
    FROM ho_care_plans p JOIN students s ON s.id = p.student_id
   WHERE p.district_id = eduos_ctx_district() AND p.student_id = ANY(p_students) AND p.status = 'active'
     AND ((eduos_ho_card_staff_of(p.student_id) AND eduos_ho_card_shareable(p))
       OR eduos_ho_nurse_of(p.student_id)
       OR eduos_ho_guardian_of(p.student_id)
       OR (learner_ok AND me_student = p.student_id))
   ORDER BY s.display_name, p.created_at;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 OR NOT p_list THEN
    PERFORM eduos_ho_log((SELECT s.school_id FROM students s WHERE s.id = p_students[1]), CASE WHEN p_list THEN NULL ELSE p_students[1] END,
      CASE WHEN p_list THEN 'card_list' ELSE 'card' END, NULL, n);
  END IF;
END $$;
-- Learner ids for a course I teach or run; for my school (principal/VP anytime, incident leads during an open incident); for me (learner).
CREATE FUNCTION eduos_ho_course_students(p_course uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(e.student_id), '{}') FROM course_enrollments e
   WHERE e.course_id = p_course AND e.status = 'active' AND eduos_can_manage_course(p_course) AND coalesce(eduos_ctx_role(), '') <> 'superintendent'
$$;
CREATE FUNCTION eduos_ho_school_students() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(s.id), '{}') FROM students s
   WHERE s.district_id = eduos_ctx_district()
     AND ((coalesce(eduos_ctx_role(), '') IN ('principal','vice_principal','nurse') AND s.school_id = eduos_ctx_school())
       -- the superintendent: learners at any school with an open SafetyOS incident
       OR (coalesce(eduos_ctx_role(), '') = 'superintendent' AND EXISTS (SELECT 1 FROM safety_incidents i WHERE i.school_id = s.school_id
             AND i.district_id = s.district_id AND i.status IN ('pending','active','reunification'))))
$$;
CREATE FUNCTION eduos_ho_my_student() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.student_id FROM student_user_links l WHERE l.user_id = eduos_ctx_user() AND l.district_id = eduos_ctx_district()
     AND l.relationship = 'pupil' AND l.status = 'active' AND coalesce(eduos_ctx_role(), '') = 'pupil' LIMIT 1
$$;
-- The district's card settings (superintendent).
CREATE FUNCTION eduos_ho_save_card_settings(p_needs_guardian boolean, p_learner_sees boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF coalesce(eduos_ctx_role(), '') <> 'superintendent' THEN RAISE EXCEPTION 'superintendent_only' USING ERRCODE = '42501'; END IF;
  UPDATE ho_settings SET staff_sharing_needs_guardian = p_needs_guardian, learner_sees_card = p_learner_sees, updated_by = eduos_ctx_user(), updated_at = now()
   WHERE district_id = eduos_ctx_district();
  IF NOT FOUND THEN RAISE EXCEPTION 'retention_not_set' USING ERRCODE = 'P0001'; END IF;
END $$;

REVOKE ALL ON FUNCTION eduos_ho_care_plan_guard(), eduos_ho_card_staff_of(uuid), eduos_ho_card_shareable(ho_care_plans), eduos_ho_care_plans(uuid),
  eduos_ho_save_care_plan(uuid, uuid, text, text, text, text, text, text, date), eduos_ho_care_plan_status(uuid, text), eduos_ho_family_care_plans(uuid),
  eduos_ho_care_plan_sharing(uuid, boolean), eduos_ho_cards(uuid[], boolean), eduos_ho_course_students(uuid), eduos_ho_school_students(),
  eduos_ho_my_student(), eduos_ho_save_card_settings(boolean, boolean), eduos_ho_care_plan_student(uuid) FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    REVOKE ALL ON ho_care_plans, ho_care_plan_versions FROM eduos_app;
    GRANT EXECUTE ON FUNCTION eduos_ho_care_plans(uuid), eduos_ho_save_care_plan(uuid, uuid, text, text, text, text, text, text, date),
      eduos_ho_care_plan_status(uuid, text), eduos_ho_family_care_plans(uuid), eduos_ho_care_plan_sharing(uuid, boolean), eduos_ho_cards(uuid[], boolean),
      eduos_ho_course_students(uuid), eduos_ho_school_students(), eduos_ho_my_student(), eduos_ho_save_card_settings(boolean, boolean), eduos_ho_care_plan_student(uuid) TO eduos_app;
  END IF;
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('ho_care_plans');
    PERFORM eduos_close_to_chief_of_staff('ho_care_plan_versions');
  END IF;
END $$;
