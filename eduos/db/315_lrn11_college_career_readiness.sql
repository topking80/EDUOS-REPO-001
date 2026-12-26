-- LRN-11 records confirmed, school-administered milestone completions.
-- No readiness scores, test scores, indexes, percentages, completion ratios, rankings, on-track
-- or at-risk labels, predictions, aptitude or interest profiling, career matching or steering,
-- recommendations, behavioral data, student notes, or per-student roll-ups are supported.

CREATE TABLE readiness_milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  code text NOT NULL CHECK (code IN (
    'graduation_plan_meeting',
    'dual_enrollment_course_completed',
    'advanced_course_completed',
    'college_application_submitted',
    'college_visit_completed',
    'fafsa_completed',
    'scholarship_application_submitted',
    'college_entrance_exam_taken',
    'career_fair_attended',
    'job_shadow_completed'
  )),
  grade_min text NOT NULL CHECK ((eduos_grade_rank(grade_min) BETWEEN -1 AND 12) IS TRUE),
  grade_max text NOT NULL CHECK ((eduos_grade_rank(grade_max) BETWEEN -1 AND 12) IS TRUE),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_by uuid REFERENCES users(id),
  published_at timestamptz,
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  UNIQUE (district_id, id),
  CHECK (eduos_grade_rank(grade_min) <= eduos_grade_rank(grade_max)),
  CHECK ((status <> 'draft') = (published_by IS NOT NULL)),
  CHECK ((published_by IS NULL) = (published_at IS NULL)),
  CHECK ((status = 'retired') = (retired_by IS NOT NULL)),
  CHECK ((retired_by IS NULL) = (retired_at IS NULL)),
  CHECK (published_at >= created_at),
  CHECK (retired_at >= published_at)
);

CREATE UNIQUE INDEX readiness_milestones_live_code
  ON readiness_milestones (district_id, code) WHERE status <> 'retired';

CREATE TABLE student_readiness_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  milestone_id uuid NOT NULL,
  school_year text NOT NULL,
  completed_on date NOT NULL CHECK (completed_on BETWEEN DATE '0001-01-01' AND current_date),
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  voided_by uuid REFERENCES users(id),
  voided_at timestamptz,
  void_reason text CHECK (void_reason IN ('duplicate', 'incorrect_record')),
  CHECK (school_year = eduos_school_year(completed_on)),
  CHECK ((voided_by IS NULL) = (voided_at IS NULL)),
  CHECK ((void_reason IS NULL) = (voided_at IS NULL)),
  CHECK (voided_at >= recorded_at),
  FOREIGN KEY (district_id, school_id, student_id) REFERENCES students(district_id, school_id, id),
  FOREIGN KEY (district_id, milestone_id) REFERENCES readiness_milestones(district_id, id)
);

CREATE UNIQUE INDEX student_readiness_records_live_completion
  ON student_readiness_records (student_id, milestone_id) WHERE voided_at IS NULL;
CREATE INDEX student_readiness_records_student ON student_readiness_records (student_id);
CREATE INDEX student_readiness_records_milestone ON student_readiness_records (milestone_id, school_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['readiness_milestones', 'student_readiness_records'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    PERFORM eduos_close_to_chief_of_staff(t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())', t);
  END LOOP;
END $$;

CREATE POLICY scope_read ON readiness_milestones AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (SELECT eduos_state_standards_access(false)));
CREATE POLICY scope_insert ON readiness_milestones AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT eduos_state_standards_access(true)) AND status = 'draft' AND created_by = eduos_ctx_user());
CREATE POLICY scope_update ON readiness_milestones AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (SELECT eduos_state_standards_access(true)))
  WITH CHECK ((SELECT eduos_state_standards_access(true))
    AND ((status = 'published' AND published_by = eduos_ctx_user())
      OR (status = 'retired' AND retired_by = eduos_ctx_user())));

CREATE POLICY scope_staff ON student_readiness_records AS RESTRICTIVE
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id));
CREATE POLICY scope_insert ON student_readiness_records AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    recorded_by = eduos_ctx_user()
    AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id AND s.records_deleted_at IS NULL)
  ));
CREATE POLICY scope_update ON student_readiness_records AS RESTRICTIVE FOR UPDATE
  WITH CHECK (eduos_is_table_owner() OR voided_by = eduos_ctx_user());

CREATE FUNCTION eduos_readiness_milestone_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Readiness milestones are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'Readiness milestones start as drafts' USING ERRCODE = '23514';
    END IF;
    NEW.created_at := clock_timestamp();
  ELSE
    IF (NEW.id, NEW.district_id, NEW.code, NEW.grade_min, NEW.grade_max, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.district_id, OLD.code, OLD.grade_min, OLD.grade_max, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Readiness milestone metadata is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'published' THEN
      NEW.published_at := clock_timestamp();
    ELSIF OLD.status = 'published' AND NEW.status = 'retired'
      AND (NEW.published_by, NEW.published_at) IS NOT DISTINCT FROM (OLD.published_by, OLD.published_at) THEN
      NEW.retired_at := clock_timestamp();
    ELSE
      RAISE EXCEPTION 'Invalid readiness milestone transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_readiness_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF eduos_is_table_owner() AND current_setting('eduos.retention_purge', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Readiness records are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.voided_by IS NOT NULL OR NEW.voided_at IS NOT NULL OR NEW.void_reason IS NOT NULL THEN
      RAISE EXCEPTION 'New readiness records start unvoided' USING ERRCODE = '23514';
    END IF;
    NEW.school_year := eduos_school_year(NEW.completed_on);
    NEW.recorded_at := clock_timestamp();
  ELSE
    IF (to_jsonb(NEW) - ARRAY['voided_by','voided_at','void_reason'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voided_by','voided_at','void_reason']) THEN
      RAISE EXCEPTION 'Recorded completion fields are immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.voided_at IS NOT NULL OR NEW.voided_by IS NULL OR NEW.void_reason IS NULL THEN
      RAISE EXCEPTION 'A readiness record may be voided once with a correction code' USING ERRCODE = '23514';
    END IF;
    NEW.voided_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;

-- When multiple rows need locks, lock the milestone first, then the live student, then the record.
-- Purge needs only the student and record. The definer can lock rows without expanding runtime UPDATE grants.
CREATE FUNCTION eduos_readiness_record_targets() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  caller name := coalesce(nullif(current_setting('role'), 'none'), session_user::text);
  student_grade integer;
  milestone readiness_milestones;
BEGIN
  IF TG_RELID <> 'public.student_readiness_records'::regclass THEN
    RAISE EXCEPTION 'Readiness record target checks require the readiness records table' USING ERRCODE = '42501';
  END IF;
  IF caller <> current_user AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = caller AND rolsuper)
    AND (NEW.district_id IS DISTINCT FROM eduos_ctx_district()
      OR NEW.recorded_by IS DISTINCT FROM eduos_ctx_user()
      OR NOT eduos_intervention_manager(NEW.school_id)) THEN
    RAISE EXCEPTION 'Readiness record is outside the caller scope' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO milestone FROM readiness_milestones
    WHERE district_id = NEW.district_id AND id = NEW.milestone_id FOR SHARE;
  IF milestone.status IS DISTINCT FROM 'published' THEN
    RAISE EXCEPTION 'Readiness records require a published milestone' USING ERRCODE = '23514';
  END IF;
  SELECT eduos_grade_rank(grade_level) INTO student_grade FROM students
    WHERE (district_id, school_id, id) = (NEW.district_id, NEW.school_id, NEW.student_id)
      AND records_deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Readiness records require a live student' USING ERRCODE = '23503';
  END IF;
  IF (student_grade BETWEEN eduos_grade_rank(milestone.grade_min) AND eduos_grade_rank(milestone.grade_max)) IS NOT TRUE THEN
    RAISE EXCEPTION 'Student grade is outside the readiness milestone grade band' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION eduos_readiness_milestone_guard(), eduos_readiness_record_guard(),
  eduos_readiness_record_targets() FROM PUBLIC;

CREATE TRIGGER readiness_milestone_guard BEFORE INSERT OR UPDATE OR DELETE ON readiness_milestones
  FOR EACH ROW EXECUTE FUNCTION eduos_readiness_milestone_guard();
CREATE TRIGGER readiness_record_guard BEFORE INSERT OR UPDATE OR DELETE ON student_readiness_records
  FOR EACH ROW EXECUTE FUNCTION eduos_readiness_record_guard();
CREATE TRIGGER readiness_record_targets BEFORE INSERT ON student_readiness_records
  FOR EACH ROW EXECUTE FUNCTION eduos_readiness_record_targets();
