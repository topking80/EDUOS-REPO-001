ALTER FUNCTION eduos_school_year(date) SET search_path = public, pg_temp;
REVOKE ALL ON FUNCTION eduos_school_year(date) FROM PUBLIC;

CREATE TABLE reading_proficiency_programs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  name text NOT NULL CHECK (length(name) <= 200 AND name ~ '[^[:space:]]'),
  screener_name text NOT NULL CHECK (length(screener_name) <= 200 AND screener_name ~ '[^[:space:]]'),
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

CREATE UNIQUE INDEX reading_proficiency_programs_live_name
  ON reading_proficiency_programs (district_id, lower(name)) WHERE status <> 'retired';

CREATE TABLE reading_proficiency_bands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  program_id uuid NOT NULL,
  label text NOT NULL CHECK (length(label) <= 100 AND label ~ '[^[:space:]]'),
  min_score numeric NOT NULL,
  max_score numeric NOT NULL,
  sort_order integer NOT NULL CHECK (sort_order > 0),
  CHECK ('-Infinity'::numeric < min_score AND min_score < max_score AND max_score < 'Infinity'::numeric),
  UNIQUE (district_id, program_id, id),
  UNIQUE (program_id, sort_order),
  FOREIGN KEY (district_id, program_id) REFERENCES reading_proficiency_programs(district_id, id)
);

CREATE TABLE reading_screening_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  program_id uuid NOT NULL,
  band_id uuid NOT NULL,
  score numeric NOT NULL,
  screening_window text NOT NULL CHECK (screening_window IN ('fall', 'winter', 'spring')),
  school_year text NOT NULL,
  administered_on date NOT NULL CHECK (administered_on BETWEEN DATE '0001-01-01' AND current_date),
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  voided_by uuid REFERENCES users(id),
  voided_at timestamptz,
  void_reason text CHECK (void_reason IS NULL OR (length(void_reason) <= 500 AND void_reason ~ '[^[:space:]]')),
  CHECK (school_year = eduos_school_year(administered_on)),
  CHECK ((voided_by IS NULL) = (voided_at IS NULL)),
  CHECK ((void_reason IS NULL) = (voided_at IS NULL)),
  CHECK (voided_at >= recorded_at),
  FOREIGN KEY (district_id, school_id, student_id) REFERENCES students(district_id, school_id, id),
  FOREIGN KEY (district_id, program_id) REFERENCES reading_proficiency_programs(district_id, id),
  FOREIGN KEY (district_id, program_id, band_id) REFERENCES reading_proficiency_bands(district_id, program_id, id)
);

CREATE UNIQUE INDEX reading_screening_results_live_window
  ON reading_screening_results (student_id, program_id, school_year, screening_window) WHERE voided_at IS NULL;
CREATE INDEX reading_screening_results_student ON reading_screening_results (student_id);
CREATE INDEX reading_screening_results_program ON reading_screening_results (program_id, school_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['reading_proficiency_programs', 'reading_proficiency_bands', 'reading_screening_results'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    PERFORM eduos_close_to_chief_of_staff(t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())', t);
  END LOOP;
END $$;

CREATE POLICY scope_read ON reading_proficiency_programs AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (SELECT eduos_state_standards_access(false)));
CREATE POLICY scope_insert ON reading_proficiency_programs AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT eduos_state_standards_access(true)) AND status = 'draft' AND created_by = eduos_ctx_user());
CREATE POLICY scope_update ON reading_proficiency_programs AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (SELECT eduos_state_standards_access(true)))
  WITH CHECK ((SELECT eduos_state_standards_access(true))
    AND ((status = 'published' AND published_by = eduos_ctx_user())
      OR (status = 'retired' AND retired_by = eduos_ctx_user())));

CREATE POLICY scope_read ON reading_proficiency_bands AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR (SELECT eduos_state_standards_access(false)));
CREATE POLICY scope_insert ON reading_proficiency_bands AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT eduos_state_standards_access(true)));
CREATE POLICY scope_delete ON reading_proficiency_bands AS RESTRICTIVE FOR DELETE
  USING ((SELECT eduos_state_standards_access(true)));

CREATE POLICY scope_staff ON reading_screening_results AS RESTRICTIVE
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id));
CREATE POLICY scope_insert ON reading_screening_results AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    recorded_by = eduos_ctx_user()
    AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id AND s.records_deleted_at IS NULL)
  ));
CREATE POLICY scope_update ON reading_screening_results AS RESTRICTIVE FOR UPDATE
  WITH CHECK (eduos_is_table_owner() OR voided_by = eduos_ctx_user());

CREATE FUNCTION eduos_reading_program_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Reading programs are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'Reading programs start as drafts' USING ERRCODE = '23514';
    END IF;
    NEW.created_at := clock_timestamp();
  ELSE
    IF (NEW.id, NEW.district_id, NEW.name, NEW.screener_name, NEW.grade_min, NEW.grade_max, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.district_id, OLD.name, OLD.screener_name, OLD.grade_min, OLD.grade_max, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Reading program metadata is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'published' THEN
      -- Publication must see draft changes committed while it waited for the program lock.
      IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
        RAISE EXCEPTION 'Reading program publication requires read committed isolation' USING ERRCODE = '25000';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM reading_proficiency_bands WHERE district_id = OLD.district_id AND program_id = OLD.id) THEN
        RAISE EXCEPTION 'Reading programs require at least one benchmark band' USING ERRCODE = '23514';
      END IF;
      NEW.published_at := clock_timestamp();
    ELSIF OLD.status = 'published' AND NEW.status = 'retired'
      AND (NEW.published_by, NEW.published_at) IS NOT DISTINCT FROM (OLD.published_by, OLD.published_at) THEN
      NEW.retired_at := clock_timestamp();
    ELSE
      RAISE EXCEPTION 'Invalid reading program transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- For privileged band updates and deletes, lock the program row with FOR NO KEY UPDATE first or use eduos_clear_draft_reading_bands.
CREATE FUNCTION eduos_reading_band_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE band reading_proficiency_bands; program_status text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.district_id, NEW.program_id, NEW.id)
    IS DISTINCT FROM (OLD.district_id, OLD.program_id, OLD.id) THEN
    RAISE EXCEPTION 'Reading bands cannot move between programs' USING ERRCODE = '23514';
  END IF;
  band := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT status INTO program_status FROM reading_proficiency_programs
    WHERE district_id = band.district_id AND id = band.program_id FOR NO KEY UPDATE;
  IF program_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Reading bands can change only in draft' USING ERRCODE = '23514';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
      RAISE EXCEPTION 'Reading band edits require read committed isolation' USING ERRCODE = '25000';
    END IF;
    IF EXISTS (SELECT 1 FROM reading_proficiency_bands b
      WHERE (b.district_id, b.program_id) = (band.district_id, band.program_id)
        AND (TG_OP = 'INSERT' OR b.id <> band.id)
        AND b.min_score < band.max_score AND band.min_score < b.max_score) THEN
      RAISE EXCEPTION 'Reading benchmark bands overlap' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN band;
END $$;

CREATE FUNCTION eduos_reading_result_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF eduos_is_table_owner() AND current_setting('eduos.retention_purge', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Reading results are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.band_id IS NOT NULL OR NEW.voided_by IS NOT NULL OR NEW.voided_at IS NOT NULL OR NEW.void_reason IS NOT NULL THEN
      RAISE EXCEPTION 'New reading results require a derived band and start unvoided' USING ERRCODE = '23514';
    END IF;
    NEW.school_year := coalesce(NEW.school_year, eduos_school_year(NEW.administered_on));
    NEW.recorded_at := clock_timestamp();
  ELSE
    IF (to_jsonb(NEW) - ARRAY['voided_by','voided_at','void_reason'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voided_by','voided_at','void_reason']) THEN
      RAISE EXCEPTION 'Recorded screening fields are immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.voided_at IS NOT NULL OR NEW.voided_by IS NULL OR NEW.void_reason IS NULL THEN
      RAISE EXCEPTION 'A reading result may be voided once with a reason' USING ERRCODE = '23514';
    END IF;
    NEW.voided_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;

-- Lock the program before deriving the band or taking its foreign-key lock.
CREATE FUNCTION eduos_reading_result_targets() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  caller name := coalesce(nullif(current_setting('role'), 'none'), session_user::text);
  student_grade integer;
  program reading_proficiency_programs;
BEGIN
  IF TG_RELID <> 'public.reading_screening_results'::regclass THEN
    RAISE EXCEPTION 'Reading result target checks require the screening results table' USING ERRCODE = '42501';
  END IF;
  IF caller <> current_user AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = caller AND rolsuper)
    AND (NEW.district_id IS DISTINCT FROM eduos_ctx_district()
      OR NEW.recorded_by IS DISTINCT FROM eduos_ctx_user()
      OR NOT eduos_intervention_manager(NEW.school_id)) THEN
    RAISE EXCEPTION 'Reading result is outside the caller scope' USING ERRCODE = '42501';
  END IF;
  SELECT eduos_grade_rank(grade_level) INTO student_grade FROM students
    WHERE (district_id, school_id, id) = (NEW.district_id, NEW.school_id, NEW.student_id)
      AND records_deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reading results require a live student' USING ERRCODE = '23503';
  END IF;
  SELECT * INTO program FROM reading_proficiency_programs
    WHERE district_id = NEW.district_id AND id = NEW.program_id FOR SHARE;
  IF program.status IS DISTINCT FROM 'published' THEN
    RAISE EXCEPTION 'Reading results require a published program' USING ERRCODE = '23514';
  END IF;
  IF (student_grade BETWEEN eduos_grade_rank(program.grade_min) AND eduos_grade_rank(program.grade_max)) IS NOT TRUE THEN
    RAISE EXCEPTION 'Student grade is outside the reading program grade band' USING ERRCODE = '23514';
  END IF;
  SELECT id INTO NEW.band_id FROM reading_proficiency_bands
    WHERE district_id = NEW.district_id AND program_id = NEW.program_id
      AND min_score <= NEW.score AND NEW.score < max_score;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Score is outside the benchmark bands' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- A definer keeps direct band DELETE unavailable to the runtime role.
CREATE FUNCTION eduos_clear_draft_reading_bands(p_program uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE program reading_proficiency_programs;
BEGIN
  IF NOT eduos_state_standards_access(true) THEN
    RAISE EXCEPTION 'Reading bands require district curriculum access' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO program FROM reading_proficiency_programs
    WHERE district_id = eduos_ctx_district() AND id = p_program FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF program.status <> 'draft' OR clock_timestamp() < program.created_at THEN
    RAISE EXCEPTION 'Reading band replacement requires a draft with a valid creation time' USING ERRCODE = '23514';
  END IF;
  DELETE FROM reading_proficiency_bands WHERE district_id = program.district_id AND program_id = program.id;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION eduos_reading_program_guard(), eduos_reading_band_guard(),
  eduos_reading_result_guard(), eduos_reading_result_targets(), eduos_clear_draft_reading_bands(uuid) FROM PUBLIC;

CREATE TRIGGER reading_program_guard BEFORE INSERT OR UPDATE OR DELETE ON reading_proficiency_programs
  FOR EACH ROW EXECUTE FUNCTION eduos_reading_program_guard();
CREATE TRIGGER reading_band_guard BEFORE INSERT OR UPDATE OR DELETE ON reading_proficiency_bands
  FOR EACH ROW EXECUTE FUNCTION eduos_reading_band_guard();
CREATE TRIGGER reading_result_guard BEFORE INSERT OR UPDATE OR DELETE ON reading_screening_results
  FOR EACH ROW EXECUTE FUNCTION eduos_reading_result_guard();
CREATE TRIGGER reading_result_targets BEFORE INSERT ON reading_screening_results
  FOR EACH ROW EXECUTE FUNCTION eduos_reading_result_targets();
