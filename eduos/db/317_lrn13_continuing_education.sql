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

CREATE FUNCTION eduos_continuing_education_target(p_staff uuid, p_require_active boolean DEFAULT true) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT (eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
      OR eduos_continuing_education_manager())
    AND CASE p_require_active
      WHEN true THEN EXISTS (
        SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.district_id = eduos_ctx_district() AND m.user_id = p_staff
          AND m.status = 'active' AND u.status = 'active'
          AND m.role NOT IN ('parent', 'pupil', 'coach', 'volunteer', 'chief_of_staff')
          AND (eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
            OR eduos_access_reviewer(m))
      )
      WHEN false THEN EXISTS (
        SELECT 1 FROM staff_continuing_education_completions c
        WHERE c.district_id = eduos_ctx_district() AND c.staff_user_id = p_staff
      )
      ELSE false
    END
    AND (eduos_ctx_role() <> 'it_admin' OR NOT EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.district_id = eduos_ctx_district() AND m.user_id = p_staff
        AND m.role IN ('superintendent', 'it_admin')
    ))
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
  USING (eduos_is_table_owner() OR ((SELECT eduos_continuing_education_manager())
    AND eduos_continuing_education_target(staff_user_id, false)))
  WITH CHECK (eduos_is_table_owner() OR (
    (SELECT eduos_continuing_education_manager()) AND voided_by = eduos_ctx_user()));

-- Take the activity or existing completion lock first, then memberships by ID
-- and users by ID. EDEN purge takes the same membership and user order.
-- Separate statements in this volatile function refresh authorization after lock waits.
CREATE FUNCTION eduos_continuing_education_lock_staff(p_district uuid, p_actor uuid, p_staff uuid,
  p_require_active boolean DEFAULT true) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE privileged boolean := eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user);
DECLARE requester uuid := CASE WHEN NOT privileged THEN p_actor END;
BEGIN
  IF NOT privileged AND (p_district IS DISTINCT FROM eduos_ctx_district()
      OR p_actor IS DISTINCT FROM eduos_ctx_user() OR eduos_continuing_education_manager() IS NOT TRUE) THEN
    RAISE EXCEPTION 'Continuing education write is outside the caller scope' USING ERRCODE = '42501';
  END IF;
  IF (p_staff IS NOT NULL OR p_require_active IS DISTINCT FROM true)
    AND (p_district IS DISTINCT FROM eduos_ctx_district()
      OR eduos_continuing_education_target(p_staff, p_require_active) IS NOT TRUE) THEN
    IF p_require_active THEN
      RAISE EXCEPTION 'Completion requires active staff in scope' USING ERRCODE = '23503';
    END IF;
    RAISE EXCEPTION 'Completion void is outside the caller scope' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM memberships m
    WHERE m.district_id = p_district AND (m.user_id = p_staff OR (
      m.user_id = requester AND m.role = eduos_ctx_membership_role()
      AND m.school_id IS NOT DISTINCT FROM eduos_ctx_school()))
    ORDER BY m.id FOR SHARE OF m;
  -- A membership can disappear while the membership locks are being acquired.
  PERFORM 1 FROM users u
    WHERE u.id = requester OR (u.id = p_staff AND eduos_continuing_education_target(p_staff, p_require_active))
    ORDER BY u.id FOR SHARE OF u;
  IF NOT privileged AND eduos_continuing_education_manager() IS NOT TRUE THEN
    RAISE EXCEPTION 'Continuing education requester is no longer authorized' USING ERRCODE = '42501';
  END IF;
  IF (p_staff IS NOT NULL OR p_require_active IS DISTINCT FROM true)
    AND eduos_continuing_education_target(p_staff, p_require_active) IS NOT TRUE THEN
    IF p_require_active THEN
      RAISE EXCEPTION 'Completion requires active staff in scope' USING ERRCODE = '23503';
    END IF;
    RAISE EXCEPTION 'Completion void is outside the caller scope' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE FUNCTION eduos_continuing_education_activity_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Continuing education activities are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'Continuing education activities start as drafts' USING ERRCODE = '23514';
    END IF;
    PERFORM eduos_continuing_education_lock_staff(NEW.district_id, NEW.created_by, NULL);
    NEW.created_at := clock_timestamp();
  ELSE
    IF (to_jsonb(NEW) - ARRAY['status','published_by','published_at','retired_by','retired_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','published_by','published_at','retired_by','retired_at']) THEN
      RAISE EXCEPTION 'Continuing education activity metadata is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'published' THEN
      PERFORM eduos_continuing_education_lock_staff(NEW.district_id, NEW.published_by, NULL);
      NEW.published_at := clock_timestamp();
    ELSIF OLD.status = 'published' AND NEW.status = 'retired'
      AND (NEW.published_by, NEW.published_at) IS NOT DISTINCT FROM (OLD.published_by, OLD.published_at) THEN
      PERFORM eduos_continuing_education_lock_staff(NEW.district_id, NEW.retired_by, NULL);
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
    IF NEW.district_id IS DISTINCT FROM eduos_ctx_district() THEN
      RAISE EXCEPTION 'Completion requires matching district context' USING ERRCODE = '42501';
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
    PERFORM eduos_continuing_education_lock_staff(NEW.district_id, NEW.voided_by, NEW.staff_user_id, false);
    NEW.voided_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;

-- Check scope before locking the catalog row. Offboarding keeps the history.
CREATE FUNCTION eduos_continuing_education_completion_targets() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE activity continuing_education_activities;
DECLARE privileged boolean := eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user);
BEGIN
  IF NOT privileged AND (
      NEW.district_id IS DISTINCT FROM eduos_ctx_district() OR NEW.recorded_by IS DISTINCT FROM eduos_ctx_user()
      OR eduos_continuing_education_manager() IS NOT TRUE) THEN
    RAISE EXCEPTION 'Completion is outside the caller scope' USING ERRCODE = '42501';
  END IF;
  IF NEW.recorded_by = NEW.staff_user_id THEN
    RAISE EXCEPTION 'Staff cannot record their own completions' USING ERRCODE = '23514';
  END IF;
  IF eduos_continuing_education_target(NEW.staff_user_id) IS NOT TRUE THEN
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
  PERFORM eduos_continuing_education_lock_staff(NEW.district_id, NEW.recorded_by, NEW.staff_user_id);
  NEW.credit_type := activity.credit_type;
  NEW.credit_amount := activity.credit_amount;
  NEW.recorded_at := clock_timestamp();
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION eduos_continuing_education_staff(), eduos_continuing_education_manager(),
  eduos_continuing_education_target(uuid, boolean),
  eduos_continuing_education_lock_staff(uuid, uuid, uuid, boolean),
  eduos_continuing_education_activity_guard(),
  eduos_continuing_education_completion_guard(), eduos_continuing_education_completion_targets() FROM PUBLIC;

CREATE TRIGGER continuing_education_activity_guard BEFORE INSERT OR UPDATE OR DELETE ON continuing_education_activities
  FOR EACH ROW EXECUTE FUNCTION eduos_continuing_education_activity_guard();
CREATE TRIGGER continuing_education_completion_guard BEFORE INSERT OR UPDATE OR DELETE ON staff_continuing_education_completions
  FOR EACH ROW EXECUTE FUNCTION eduos_continuing_education_completion_guard();
CREATE TRIGGER continuing_education_completion_targets BEFORE INSERT ON staff_continuing_education_completions
  FOR EACH ROW EXECUTE FUNCTION eduos_continuing_education_completion_targets();

-- Keep EDEN purge in the same lock order as continuing education writes.
CREATE OR REPLACE FUNCTION eduos_decn_purge(p_failover uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); h decn_hosting; sid uuid; c jsonb := '{}'::jsonb; n int; kept int := 0; deleted int := 0; r record;
BEGIN
  PERFORM eduos_eden_agent_only();
  SELECT * INTO h FROM decn_hosting WHERE failover_id=p_failover AND district_id=d FOR UPDATE;
  IF h.failover_id IS NULL THEN RAISE EXCEPTION 'not hosting this failover'; END IF;
  IF h.status = 'purged' THEN RETURN h.purge_counts; END IF;
  -- Sessions of hosted staff end first.
  UPDATE sessions SET revoked_at=now() WHERE revoked_at IS NULL AND school_id=h.hosted_school_id AND district_id=d;
  GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('sessions_revoked', n);
  n := 0;
  FOR sid IN SELECT row_id::uuid FROM decn_hosted_rows WHERE failover_id=p_failover AND table_name='students' LOOP
    PERFORM eduos_purge_student_body(sid, false); n := n + 1;
  END LOOP;
  c := c || jsonb_build_object('students', n);
  PERFORM set_config('eduos.retention_purge', 'on', true);
  DELETE FROM pickup_events WHERE district_id=d AND school_id=h.hosted_school_id;
  DELETE FROM safety_rollcall_entries WHERE district_id=d AND school_id=h.hosted_school_id;
  DELETE FROM safety_events WHERE district_id=d AND school_id=h.hosted_school_id; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('safety_events', n);
  DELETE FROM safety_incidents WHERE district_id=d AND school_id=h.hosted_school_id; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('incidents', n);
  DELETE FROM transport_checkins WHERE district_id=d AND school_id=h.hosted_school_id;
  DELETE FROM transport_runs WHERE district_id=d AND school_id=h.hosted_school_id; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('transport_runs', n);
  DELETE FROM transport_rider_assignments WHERE id IN (SELECT row_id::uuid FROM decn_hosted_rows WHERE failover_id=p_failover AND table_name='transport_rider_assignments');
  DELETE FROM transport_stops WHERE id IN (SELECT row_id::uuid FROM decn_hosted_rows WHERE failover_id=p_failover AND table_name='transport_stops');
  DELETE FROM transport_routes WHERE id IN (SELECT row_id::uuid FROM decn_hosted_rows WHERE failover_id=p_failover AND table_name='transport_routes');
  GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('transport_routes', n);
  DELETE FROM notification_outbox WHERE district_id=d AND school_id=h.hosted_school_id;
  DELETE FROM flow_events WHERE district_id=d AND school_id=h.hosted_school_id AND occurred_at >= h.activated_at;
  -- Lock both hosted membership sets together before deleting or disabling either.
  PERFORM 1 FROM memberships m WHERE m.id IN (
    SELECT row_id::uuid FROM decn_hosted_rows WHERE failover_id=p_failover
      AND table_name IN ('memberships','memberships_reenabled')
  ) ORDER BY m.id FOR UPDATE;
  DELETE FROM memberships WHERE id IN (SELECT row_id::uuid FROM decn_hosted_rows WHERE failover_id=p_failover AND table_name='memberships');
  GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('memberships', n);
  UPDATE memberships SET status='disabled' WHERE id IN (SELECT row_id::uuid FROM decn_hosted_rows WHERE failover_id=p_failover AND table_name='memberships_reenabled');
  -- Staff accounts created for hosting: deleted, or disabled when this node's
  -- own audit trail references them (audit rows are never deleted).
  FOR r IN SELECT row_id FROM decn_hosted_rows WHERE failover_id=p_failover AND table_name='district_users' LOOP
    BEGIN DELETE FROM district_users WHERE district_id=d AND user_id=r.row_id::uuid; EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  END LOOP;
  FOR r IN SELECT row_id FROM decn_hosted_rows WHERE failover_id=p_failover AND table_name='users' ORDER BY row_id::uuid LOOP
    BEGIN DELETE FROM users WHERE id=r.row_id::uuid; deleted := deleted + 1;
    EXCEPTION WHEN foreign_key_violation THEN UPDATE users SET status='disabled' WHERE id=r.row_id::uuid; kept := kept + 1; END;
  END LOOP;
  c := c || jsonb_build_object('staff_accounts_deleted', deleted, 'staff_accounts_disabled_for_audit', kept);
  PERFORM set_config('eduos.retention_purge', 'off', true);
  c := c || jsonb_build_object('remaining_students', (SELECT count(*) FROM students WHERE district_id=d AND school_id=h.hosted_school_id),
                               'remaining_memberships', (SELECT count(*) FROM memberships WHERE district_id=d AND school_id=h.hosted_school_id AND status='active'),
                               'remaining_pickup_adults', (SELECT count(*) FROM pickup_adults WHERE district_id=d AND school_id=h.hosted_school_id));
  DELETE FROM decn_hosted_rows WHERE failover_id=p_failover;
  UPDATE decn_hosting SET status='purged', purged_at=now(), purge_counts=c WHERE failover_id=p_failover;
  RETURN c;
END; $$;
REVOKE ALL ON FUNCTION eduos_decn_purge(uuid) FROM PUBLIC;
