-- LRN-13 records factual, manager-confirmed continuing education for adult staff.
-- Fixed codes only. No student data, free text, scores, rankings, ratings, or predictions.

CREATE TABLE continuing_education_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  topic_code text NOT NULL CHECK (topic_code IN (
    'literacy_instruction', 'mathematics_instruction', 'science_instruction', 'special_education',
    'english_learner_support', 'instructional_technology', 'classroom_management', 'assessment_literacy',
    'student_safety_and_wellbeing', 'mandated_reporter_training', 'family_engagement',
    'school_leadership', 'content_knowledge'
  )),
  credit_type text NOT NULL CHECK (credit_type IN ('contact_hours', 'ceu', 'graduate_credit')),
  credit_amount numeric NOT NULL CHECK (credit_amount > 0 AND credit_amount <= 60 AND scale(credit_amount) <= 2),
  delivery_code text NOT NULL CHECK (delivery_code IN ('in_person', 'online_live', 'online_self_paced', 'blended')),
  provider_code text NOT NULL CHECK (provider_code IN ('district', 'state_education_agency', 'accredited_university', 'approved_provider')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_by uuid REFERENCES users(id),
  published_at timestamptz,
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  UNIQUE (district_id, id),
  CHECK ((status <> 'draft') = (published_by IS NOT NULL)),
  CHECK ((published_by IS NULL) = (published_at IS NULL)),
  CHECK ((status = 'retired') = (retired_by IS NOT NULL)),
  CHECK ((retired_by IS NULL) = (retired_at IS NULL)),
  CHECK (published_at >= created_at),
  CHECK (retired_at >= published_at)
);

CREATE TABLE staff_continuing_education_completions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  staff_user_id uuid NOT NULL REFERENCES users(id),
  activity_id uuid NOT NULL,
  completed_on date NOT NULL CHECK (completed_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  credit_type text NOT NULL CHECK (credit_type IN ('contact_hours', 'ceu', 'graduate_credit')),
  credit_amount numeric NOT NULL CHECK (credit_amount > 0 AND credit_amount <= 60 AND scale(credit_amount) <= 2),
  verification_code text NOT NULL CHECK (verification_code IN (
    'certificate_viewed', 'provider_report_received', 'attendance_roster_verified'
  )),
  school_year text NOT NULL CHECK (school_year = eduos_school_year(completed_on)),
  recorded_by uuid NOT NULL REFERENCES users(id) CHECK (recorded_by <> staff_user_id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  voided_by uuid REFERENCES users(id),
  voided_at timestamptz,
  void_reason_code text CHECK (void_reason_code IN (
    'entered_in_error', 'wrong_staff_member', 'wrong_activity', 'duplicate_record', 'provider_revoked'
  )),
  CHECK ((voided_by IS NULL) = (voided_at IS NULL)),
  CHECK ((void_reason_code IS NULL) = (voided_at IS NULL)),
  CHECK (voided_at >= recorded_at),
  FOREIGN KEY (district_id, activity_id) REFERENCES continuing_education_activities(district_id, id)
);

CREATE UNIQUE INDEX continuing_education_live_completion
  ON staff_continuing_education_completions (staff_user_id, activity_id) WHERE voided_at IS NULL;
CREATE INDEX continuing_education_staff ON staff_continuing_education_completions (district_id, staff_user_id);
CREATE INDEX continuing_education_activity ON staff_continuing_education_completions (district_id, activity_id, school_year);

CREATE FUNCTION eduos_continuing_education_staff() RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT eduos_ctx_role() = CASE WHEN eduos_ctx_membership_role() = 'vice_principal' THEN 'principal'
    ELSE eduos_ctx_membership_role() END
    AND EXISTS (
      SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.district_id = eduos_ctx_district() AND m.user_id = eduos_ctx_user()
        AND m.role = eduos_ctx_membership_role() AND m.school_id IS NOT DISTINCT FROM eduos_ctx_school()
        AND m.status = 'active' AND u.status = 'active'
        AND m.role NOT IN ('parent', 'pupil', 'coach', 'volunteer', 'chief_of_staff')
    )
$$;

CREATE FUNCTION eduos_continuing_education_manager() RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT eduos_checklist_lead(NULL) AND eduos_continuing_education_staff()
$$;

CREATE FUNCTION eduos_continuing_education_target(p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.district_id = eduos_ctx_district() AND m.user_id = p_staff
      AND m.status = 'active' AND u.status = 'active' AND m.role NOT IN ('volunteer', 'chief_of_staff')
      AND eduos_access_reviewer(m)
  )
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['continuing_education_activities', 'staff_continuing_education_completions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    PERFORM eduos_close_to_chief_of_staff(t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())', t);
  END LOOP;
END $$;

CREATE POLICY scope_read ON continuing_education_activities AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (SELECT eduos_continuing_education_staff()));
CREATE POLICY scope_insert ON continuing_education_activities AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    (SELECT eduos_continuing_education_manager()) AND status = 'draft' AND created_by = eduos_ctx_user()));
CREATE POLICY scope_update ON continuing_education_activities AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (SELECT eduos_continuing_education_manager()))
  WITH CHECK (eduos_is_table_owner() OR (
    (SELECT eduos_continuing_education_manager())
    AND ((status = 'published' AND published_by = eduos_ctx_user())
      OR (status = 'retired' AND retired_by = eduos_ctx_user()))));

CREATE POLICY scope_read ON staff_continuing_education_completions AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR ((SELECT eduos_continuing_education_staff())
    AND (staff_user_id = eduos_ctx_user() OR (SELECT eduos_continuing_education_manager()))));
CREATE POLICY scope_insert ON staff_continuing_education_completions AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    (SELECT eduos_continuing_education_manager()) AND recorded_by = eduos_ctx_user()
    AND eduos_continuing_education_target(staff_user_id)));
CREATE POLICY scope_update ON staff_continuing_education_completions AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (SELECT eduos_continuing_education_manager()))
  WITH CHECK (eduos_is_table_owner() OR (
    (SELECT eduos_continuing_education_manager()) AND voided_by = eduos_ctx_user()));

CREATE FUNCTION eduos_continuing_education_activity_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Continuing education activities are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'Continuing education activities start as drafts' USING ERRCODE = '23514';
    END IF;
    NEW.created_at := clock_timestamp();
  ELSE
    IF (to_jsonb(NEW) - ARRAY['status','published_by','published_at','retired_by','retired_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','published_by','published_at','retired_by','retired_at']) THEN
      RAISE EXCEPTION 'Continuing education activity metadata is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'published' THEN
      NEW.published_at := clock_timestamp();
    ELSIF OLD.status = 'published' AND NEW.status = 'retired'
      AND (NEW.published_by, NEW.published_at) IS NOT DISTINCT FROM (OLD.published_by, OLD.published_at) THEN
      NEW.retired_at := clock_timestamp();
    ELSE
      RAISE EXCEPTION 'Invalid continuing education activity transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_continuing_education_completion_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Staff continuing education completions are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.voided_by IS NOT NULL OR NEW.voided_at IS NOT NULL OR NEW.void_reason_code IS NOT NULL THEN
      RAISE EXCEPTION 'New completions start unvoided' USING ERRCODE = '23514';
    END IF;
    IF NEW.completed_on > eduos_district_today(NEW.district_id) THEN
      RAISE EXCEPTION 'Completion date cannot be in the future' USING ERRCODE = '23514';
    END IF;
    NEW.school_year := eduos_school_year(NEW.completed_on);
  ELSE
    IF (to_jsonb(NEW) - ARRAY['voided_by','voided_at','void_reason_code'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voided_by','voided_at','void_reason_code']) THEN
      RAISE EXCEPTION 'Recorded completion fields are immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.voided_at IS NOT NULL OR NEW.voided_by IS NULL OR NEW.void_reason_code IS NULL THEN
      RAISE EXCEPTION 'A completion may be voided once with a correction code' USING ERRCODE = '23514';
    END IF;
    NEW.voided_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;

-- Check scope without locks first. When multiple rows need locks, take the
-- activity FOR SHARE, then the staff membership and user, then the completion.
-- Retirement and void take only their own row lock. Offboarding keeps the history.
CREATE FUNCTION eduos_continuing_education_completion_targets() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE activity continuing_education_activities;
DECLARE privileged boolean := eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user);
BEGIN
  IF NOT privileged AND (
      NEW.district_id IS DISTINCT FROM eduos_ctx_district() OR NEW.recorded_by IS DISTINCT FROM eduos_ctx_user()
      OR NOT eduos_continuing_education_manager()) THEN
    RAISE EXCEPTION 'Completion is outside the caller scope' USING ERRCODE = '42501';
  END IF;
  IF NEW.recorded_by = NEW.staff_user_id THEN
    RAISE EXCEPTION 'Staff cannot record their own completions' USING ERRCODE = '23514';
  END IF;
  PERFORM 1 FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.district_id = NEW.district_id AND m.user_id = NEW.staff_user_id
      AND m.status = 'active' AND u.status = 'active'
      AND m.role NOT IN ('parent', 'pupil', 'coach', 'volunteer', 'chief_of_staff')
      AND (privileged OR eduos_access_reviewer(m));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Completion requires active staff in scope' USING ERRCODE = '23503';
  END IF;
  SELECT * INTO activity FROM continuing_education_activities
    WHERE district_id = NEW.district_id AND id = NEW.activity_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Completion activity not found' USING ERRCODE = '23503';
  END IF;
  IF activity.status <> 'published' THEN
    RAISE EXCEPTION 'Completion requires a published activity' USING ERRCODE = '23514';
  END IF;
  PERFORM 1 FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.district_id = NEW.district_id AND m.user_id = NEW.staff_user_id
      AND m.status = 'active' AND u.status = 'active'
      AND m.role NOT IN ('parent', 'pupil', 'coach', 'volunteer', 'chief_of_staff')
      AND (privileged OR eduos_access_reviewer(m))
    FOR SHARE OF m, u;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Completion requires active staff in scope' USING ERRCODE = '23503';
  END IF;
  NEW.credit_type := activity.credit_type;
  NEW.credit_amount := activity.credit_amount;
  NEW.recorded_at := clock_timestamp();
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION eduos_continuing_education_staff(), eduos_continuing_education_manager(),
  eduos_continuing_education_target(uuid), eduos_continuing_education_activity_guard(),
  eduos_continuing_education_completion_guard(), eduos_continuing_education_completion_targets() FROM PUBLIC;

CREATE TRIGGER continuing_education_activity_guard BEFORE INSERT OR UPDATE OR DELETE ON continuing_education_activities
  FOR EACH ROW EXECUTE FUNCTION eduos_continuing_education_activity_guard();
CREATE TRIGGER continuing_education_completion_guard BEFORE INSERT OR UPDATE OR DELETE ON staff_continuing_education_completions
  FOR EACH ROW EXECUTE FUNCTION eduos_continuing_education_completion_guard();
CREATE TRIGGER continuing_education_completion_targets BEFORE INSERT ON staff_continuing_education_completions
  FOR EACH ROW EXECUTE FUNCTION eduos_continuing_education_completion_targets();
