-- LRN-12 records factual, staff-confirmed industry credential attainments.
-- Fixed codes only. No exam scores, pass rates, rankings, readiness or employability scores,
-- predictions, profiling, career matching or steering, recommendations, or student roll-ups.

CREATE TABLE workforce_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  credential_code text NOT NULL CHECK (credential_code IN (
    'osha_10_general_industry',
    'osha_10_construction',
    'cpr_first_aid_aed',
    'certified_nursing_assistant',
    'pharmacy_technician',
    'emergency_medical_responder',
    'comptia_a_plus',
    'comptia_it_fundamentals',
    'cisco_ccst',
    'microsoft_office_specialist',
    'nccer_core',
    'aws_welding_certification',
    'nims_machining_level_1',
    'ase_entry_level',
    'servsafe_food_handler',
    'servsafe_manager',
    'adobe_certified_professional'
  )),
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

CREATE UNIQUE INDEX workforce_credentials_live_code
  ON workforce_credentials (district_id, credential_code) WHERE status <> 'retired';

CREATE TABLE student_credential_attainments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  credential_id uuid NOT NULL,
  school_year text NOT NULL,
  earned_on date NOT NULL CHECK (earned_on BETWEEN DATE '0001-01-01' AND (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date),
  expires_on date CHECK (expires_on > earned_on AND expires_on <= DATE '9999-12-31'),
  verification_code text NOT NULL CHECK (verification_code IN (
    'certificate_viewed', 'issuer_portal_verified', 'issuer_report_received'
  )),
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  voided_by uuid REFERENCES users(id),
  voided_at timestamptz,
  void_reason_code text CHECK (void_reason_code IN (
    'duplicate', 'incorrect_record', 'entered_in_error', 'wrong_student',
    'wrong_credential', 'duplicate_record', 'issuer_revoked'
  )),
  CHECK (school_year = eduos_school_year(earned_on)),
  CHECK ((voided_by IS NULL) = (voided_at IS NULL)),
  CHECK ((void_reason_code IS NULL) = (voided_at IS NULL)),
  CHECK (voided_at >= recorded_at),
  FOREIGN KEY (district_id, school_id, student_id) REFERENCES students(district_id, school_id, id),
  FOREIGN KEY (district_id, credential_id) REFERENCES workforce_credentials(district_id, id)
);

CREATE UNIQUE INDEX student_credential_attainments_live_attainment
  ON student_credential_attainments (student_id, credential_id) WHERE voided_at IS NULL;
CREATE INDEX student_credential_attainments_student ON student_credential_attainments (student_id);
CREATE INDEX student_credential_attainments_credential ON student_credential_attainments (credential_id, school_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['workforce_credentials', 'student_credential_attainments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    PERFORM eduos_close_to_chief_of_staff(t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())', t);
  END LOOP;
END $$;

CREATE POLICY scope_read ON workforce_credentials AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (SELECT eduos_state_standards_access(false)));
CREATE POLICY scope_insert ON workforce_credentials AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT eduos_state_standards_access(true)) AND status = 'draft' AND created_by = eduos_ctx_user());
CREATE POLICY scope_update ON workforce_credentials AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (SELECT eduos_state_standards_access(true)))
  WITH CHECK ((SELECT eduos_state_standards_access(true))
    AND ((status = 'published' AND published_by = eduos_ctx_user())
      OR (status = 'retired' AND retired_by = eduos_ctx_user())));

CREATE POLICY scope_staff ON student_credential_attainments AS RESTRICTIVE
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id));
CREATE POLICY scope_insert ON student_credential_attainments AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    recorded_by = eduos_ctx_user()
    AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id AND s.records_deleted_at IS NULL)
  ));
CREATE POLICY scope_update ON student_credential_attainments AS RESTRICTIVE FOR UPDATE
  WITH CHECK (eduos_is_table_owner() OR voided_by = eduos_ctx_user());

CREATE FUNCTION eduos_workforce_credential_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Workforce credentials are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'Workforce credentials start as drafts' USING ERRCODE = '23514';
    END IF;
    NEW.created_at := clock_timestamp();
  ELSE
    IF (NEW.id, NEW.district_id, NEW.credential_code, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.district_id, OLD.credential_code, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Workforce credential metadata is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'published' THEN
      NEW.published_at := clock_timestamp();
    ELSIF OLD.status = 'published' AND NEW.status = 'retired'
      AND (NEW.published_by, NEW.published_at) IS NOT DISTINCT FROM (OLD.published_by, OLD.published_at) THEN
      NEW.retired_at := clock_timestamp();
    ELSE
      RAISE EXCEPTION 'Invalid workforce credential transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_workforce_credential_attainment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF eduos_is_table_owner() AND current_setting('eduos.retention_purge', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Credential attainments are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.voided_by IS NOT NULL OR NEW.voided_at IS NOT NULL OR NEW.void_reason_code IS NOT NULL THEN
      RAISE EXCEPTION 'New credential attainments start unvoided' USING ERRCODE = '23514';
    END IF;
    NEW.school_year := eduos_school_year(NEW.earned_on);
    NEW.recorded_at := clock_timestamp();
  ELSE
    IF (to_jsonb(NEW) - ARRAY['voided_by','voided_at','void_reason_code'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voided_by','voided_at','void_reason_code']) THEN
      RAISE EXCEPTION 'Recorded attainment fields are immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.voided_at IS NOT NULL OR NEW.voided_by IS NULL OR NEW.void_reason_code IS NULL THEN
      RAISE EXCEPTION 'A credential attainment may be voided once with a correction code' USING ERRCODE = '23514';
    END IF;
    NEW.voided_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;

-- When multiple rows need locks, lock the credential first, then the live student, then the record.
-- Purge locks the student before the db/203 sweep deletes its attainments.
-- The definer takes share locks without expanding runtime UPDATE grants.
CREATE FUNCTION eduos_workforce_credential_attainment_targets() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  caller name := coalesce(nullif(current_setting('role'), 'none'), session_user::text);
  credential_status text;
BEGIN
  IF TG_RELID <> 'public.student_credential_attainments'::regclass THEN
    RAISE EXCEPTION 'Attainment target checks require the credential attainments table' USING ERRCODE = '42501';
  END IF;
  IF caller <> current_user AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = caller AND rolsuper)
    AND (NEW.district_id IS DISTINCT FROM eduos_ctx_district()
      OR NEW.recorded_by IS DISTINCT FROM eduos_ctx_user()
      OR NOT eduos_intervention_manager(NEW.school_id)) THEN
    RAISE EXCEPTION 'Credential attainment is outside the caller scope' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM students
    WHERE (district_id, school_id, id) = (NEW.district_id, NEW.school_id, NEW.student_id)
      AND records_deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credential attainments require a live student' USING ERRCODE = '23503';
  END IF;
  SELECT status INTO credential_status FROM workforce_credentials
    WHERE district_id = NEW.district_id AND id = NEW.credential_id FOR SHARE;
  IF credential_status IS DISTINCT FROM 'published' THEN
    RAISE EXCEPTION 'Credential attainments require a published credential' USING ERRCODE = '23514';
  END IF;
  PERFORM 1 FROM students
    WHERE (district_id, school_id, id) = (NEW.district_id, NEW.school_id, NEW.student_id)
      AND records_deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credential attainments require a live student' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION eduos_workforce_credential_guard(), eduos_workforce_credential_attainment_guard(),
  eduos_workforce_credential_attainment_targets() FROM PUBLIC;

CREATE TRIGGER workforce_credential_guard BEFORE INSERT OR UPDATE OR DELETE ON workforce_credentials
  FOR EACH ROW EXECUTE FUNCTION eduos_workforce_credential_guard();
CREATE TRIGGER workforce_credential_attainment_guard BEFORE INSERT OR UPDATE OR DELETE ON student_credential_attainments
  FOR EACH ROW EXECUTE FUNCTION eduos_workforce_credential_attainment_guard();
CREATE TRIGGER workforce_credential_attainment_targets BEFORE INSERT ON student_credential_attainments
  FOR EACH ROW EXECUTE FUNCTION eduos_workforce_credential_attainment_targets();

-- Both purge overloads use this entry point.
CREATE OR REPLACE FUNCTION eduos_purge_student(p_student uuid, p_with_history boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := nullif(current_setting('app.district_id', true), '')::uuid; rest jsonb; swept jsonb; gone boolean; named boolean; keep_history boolean;
BEGIN
  IF NOT eduos_state_standards_access(true) THEN
    RAISE EXCEPTION 'superintendent_required' USING ERRCODE = '42501';
  END IF;
  -- A hold from one signing key cannot be cleared by a different key whose revocation status is unknown here.
  IF eduos_history_on_hold(d, p_student) OR EXISTS (
    SELECT 1 FROM (
      SELECT DISTINCT ON (key_fingerprint) bundle
      FROM district_policy_bundles
      WHERE district_id = d
        AND bundle->>'effective_from' <= to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD')
      ORDER BY key_fingerprint, version DESC
    ) effective
    CROSS JOIN LATERAL jsonb_array_elements(effective.bundle->'policies') AS policy
    WHERE policy->>'id' = 'records.legal_hold' AND policy->'value' IS DISTINCT FROM 'false'::jsonb
  ) THEN
    RAISE EXCEPTION 'legal_hold' USING ERRCODE = '23514';
  END IF;
  -- Lock before sweeping so a concurrent participation start cannot escape deletion.
  PERFORM 1 FROM students WHERE id = p_student AND district_id = d FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF eduos_history_on_hold(d, p_student) THEN
    RAISE EXCEPTION 'legal_hold' USING ERRCODE = '23514';
  END IF;
  -- Student History is kept (with what guards it) only if there is some and the family didn't ask for it to go.
  keep_history := NOT p_with_history AND (EXISTS (SELECT 1 FROM student_history_entries WHERE student_id = p_student)
                                       OR EXISTS (SELECT 1 FROM student_time_capsules WHERE student_id = p_student));
  PERFORM set_config('eduos.purge_keep_history', CASE WHEN keep_history THEN 'on' ELSE 'off' END, true);
  rest := eduos_purge_student_pre_sweep(p_student);
  swept := eduos_purge_rows(p_student, eduos_purge_kept_tables(keep_history));
  named := keep_history OR EXISTS (SELECT 1 FROM ho_visits WHERE student_id = p_student);
  PERFORM set_config('eduos.retention_purge', 'on', true);
  BEGIN
    DELETE FROM students WHERE id = p_student AND district_id = d;
  EXCEPTION WHEN foreign_key_violation THEN
    -- Kept records still reference the learner. Health office and Student
    -- History records need to name them; the ledger alone doesn't.
    UPDATE students SET records_deleted_at = coalesce(records_deleted_at, now()), grade_level = NULL,
           display_name = CASE WHEN named THEN display_name ELSE 'Deleted learner' END,
           local_student_number = CASE WHEN named THEN local_student_number ELSE 'deleted-' || id END
     WHERE id = p_student AND district_id = d;
  END;
  gone := NOT EXISTS (SELECT 1 FROM students WHERE id = p_student AND district_id = d);
  PERFORM set_config('eduos.retention_purge', 'off', true);
  PERFORM set_config('eduos.purge_keep_history', 'off', true);
  RETURN coalesce(rest, '{}'::jsonb) || jsonb_build_object('other', swept, 'learner', CASE WHEN gone THEN 'deleted' ELSE 'kept_for_retained_records' END,
    'kept', jsonb_build_object('studentHistory', keep_history, 'healthOfficeVisits', (SELECT count(*)::int FROM ho_visits WHERE student_id = p_student)));
END $$;
REVOKE ALL ON FUNCTION eduos_purge_student(uuid, boolean) FROM PUBLIC;
