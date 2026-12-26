CREATE TABLE cte_programs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  title text NOT NULL CHECK (length(title) <= 200 AND title ~ '[^[:space:]]'),
  career_cluster text NOT NULL CHECK (career_cluster IN (
    'advanced_manufacturing', 'agriculture', 'arts_entertainment_design', 'construction',
    'digital_technology', 'education', 'energy_natural_resources', 'financial_services',
    'healthcare_human_services', 'hospitality_events_tourism', 'management_entrepreneurship',
    'marketing_sales', 'public_service_safety', 'supply_chain_transportation')),
  cip_code text CHECK (cip_code ~ '^[0-9]{2}\.[0-9]{4}$'),
  description text CHECK (length(description) <= 2000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid REFERENCES users(id),
  published_at timestamptz,
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  retire_reason text,
  UNIQUE (district_id, id),
  CHECK ((published_by IS NULL) = (published_at IS NULL)),
  CHECK (status <> 'published' OR published_by IS NOT NULL),
  CHECK (status <> 'draft' OR published_by IS NULL),
  CHECK (published_at >= created_at),
  CHECK (retired_at >= greatest(created_at, published_at)),
  CHECK ((status = 'retired' AND retired_by IS NOT NULL AND retired_at IS NOT NULL
      AND retire_reason IS NOT NULL AND retire_reason ~ '[^[:space:]]' AND length(retire_reason) <= 500)
    OR (status <> 'retired' AND retired_by IS NULL AND retired_at IS NULL AND retire_reason IS NULL))
);

CREATE UNIQUE INDEX cte_programs_live_title ON cte_programs (district_id, lower(title))
  WHERE status <> 'retired';

CREATE TABLE cte_program_courses (
  program_id uuid NOT NULL,
  district_id uuid NOT NULL,
  course_id uuid NOT NULL,
  sequence_position smallint NOT NULL CHECK (sequence_position BETWEEN 1 AND 8),
  course_role text NOT NULL CHECK (course_role IN ('introductory', 'concentrator', 'capstone')),
  added_by uuid NOT NULL REFERENCES users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (program_id, course_id),
  UNIQUE (program_id, sequence_position),
  FOREIGN KEY (district_id, program_id) REFERENCES cte_programs(district_id, id),
  FOREIGN KEY (district_id, course_id) REFERENCES courses(district_id, id)
);

CREATE INDEX cte_program_courses_course ON cte_program_courses (district_id, course_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cte_programs', 'cte_program_courses'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    PERFORM eduos_close_to_chief_of_staff(t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())', t);
    EXECUTE format('CREATE POLICY scope_read ON %I AS RESTRICTIVE FOR SELECT
      USING (eduos_is_table_owner() OR (SELECT eduos_state_standards_access(false)))', t);
  END LOOP;
END $$;

CREATE POLICY scope_insert ON cte_programs AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT eduos_state_standards_access(true))
    AND status = 'draft' AND created_by = eduos_ctx_user());

CREATE POLICY scope_update ON cte_programs AS RESTRICTIVE FOR UPDATE
  USING ((SELECT eduos_state_standards_access(true)))
  WITH CHECK ((status = 'published' AND published_by = eduos_ctx_user())
    OR (status = 'retired' AND retired_by = eduos_ctx_user()));

CREATE POLICY scope_insert ON cte_program_courses AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT eduos_state_standards_access(true)) AND added_by = eduos_ctx_user());

CREATE POLICY scope_delete ON cte_program_courses AS RESTRICTIVE FOR DELETE
  USING ((SELECT eduos_state_standards_access(true)));

CREATE FUNCTION eduos_cte_program_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CTE programs are retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'CTE programs start as drafts' USING ERRCODE = '23514';
    END IF;
    NEW.created_at := now();
  ELSE
    IF (to_jsonb(NEW) - ARRAY['status','published_by','published_at','retired_by','retired_at','retire_reason'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','published_by','published_at','retired_by','retired_at','retire_reason']) THEN
      RAISE EXCEPTION 'CTE program metadata is immutable' USING ERRCODE = '23514';
    END IF;

    IF OLD.status = 'draft' AND NEW.status = 'published' THEN
      -- The sequence check needs a fresh snapshot after any draft edit that held this row lock.
      IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
        RAISE EXCEPTION 'CTE publication requires read committed isolation' USING ERRCODE = '25000';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM cte_program_courses
        WHERE district_id = OLD.district_id AND program_id = OLD.id
        HAVING count(*) >= 2 AND bool_or(course_role IN ('concentrator', 'capstone'))
      ) THEN
        RAISE EXCEPTION 'CTE program requires two courses and a concentrator or capstone' USING ERRCODE = '23514';
      END IF;
      NEW.published_at := clock_timestamp();
    ELSIF OLD.status IN ('draft', 'published') AND NEW.status = 'retired'
      AND (NEW.published_by, NEW.published_at) IS NOT DISTINCT FROM (OLD.published_by, OLD.published_at) THEN
      NEW.retired_at := clock_timestamp();
    ELSE
      RAISE EXCEPTION 'invalid CTE program transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION eduos_cte_program_course_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE program_status text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'replace draft sequence rows instead of updating them' USING ERRCODE = '23514';
  END IF;

  -- Use the same parent row lock as the lifecycle update.
  IF TG_OP = 'INSERT' THEN
    SELECT status INTO program_status FROM cte_programs
      WHERE district_id = NEW.district_id AND id = NEW.program_id FOR NO KEY UPDATE;
    NEW.added_at := clock_timestamp();
  ELSE
    SELECT status INTO program_status FROM cte_programs
      WHERE district_id = OLD.district_id AND id = OLD.program_id FOR NO KEY UPDATE;
  END IF;

  IF program_status <> 'draft' THEN
    RAISE EXCEPTION 'CTE course sequences can change only in draft' USING ERRCODE = '23514';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE TRIGGER cte_program_guard BEFORE INSERT OR UPDATE OR DELETE ON cte_programs
  FOR EACH ROW EXECUTE FUNCTION eduos_cte_program_guard();

CREATE TRIGGER cte_program_course_guard BEFORE INSERT OR UPDATE OR DELETE ON cte_program_courses
  FOR EACH ROW EXECUTE FUNCTION eduos_cte_program_course_guard();

REVOKE ALL ON FUNCTION eduos_cte_program_guard(), eduos_cte_program_course_guard() FROM PUBLIC;
