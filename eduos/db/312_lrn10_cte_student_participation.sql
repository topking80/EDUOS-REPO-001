CREATE TABLE cte_program_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  program_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'withdrawn')),
  started_on date NOT NULL CHECK (started_on BETWEEN DATE '0001-01-01' AND current_date),
  started_by uuid NOT NULL REFERENCES users(id),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_by uuid REFERENCES users(id),
  ended_at timestamptz,
  end_reason text CHECK (end_reason IS NULL OR (end_reason ~ '[^[:space:]]' AND length(end_reason) <= 500)),
  CHECK ((status = 'active') = (ended_at IS NULL)),
  CHECK ((ended_by IS NULL) = (ended_at IS NULL)),
  CHECK (ended_at >= started_at),
  CHECK (status <> 'withdrawn' OR end_reason IS NOT NULL),
  CHECK (status <> 'active' OR end_reason IS NULL),
  FOREIGN KEY (district_id, program_id) REFERENCES cte_programs(district_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id),
  FOREIGN KEY (district_id, school_id, student_id) REFERENCES students(district_id, school_id, id)
);

CREATE UNIQUE INDEX cte_program_participants_active ON cte_program_participants (program_id, student_id)
  WHERE status = 'active';
CREATE INDEX cte_program_participants_program ON cte_program_participants (program_id, school_id);
CREATE INDEX cte_program_participants_student ON cte_program_participants (student_id);

ALTER TABLE cte_program_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE cte_program_participants FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('cte_program_participants');

CREATE POLICY tenant_isolation ON cte_program_participants
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY scope_staff ON cte_program_participants AS RESTRICTIVE
  USING (eduos_is_table_owner() OR eduos_intervention_manager(school_id));
CREATE POLICY scope_insert ON cte_program_participants AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    started_by = eduos_ctx_user()
    AND EXISTS (SELECT 1 FROM students s WHERE s.id = student_id AND s.records_deleted_at IS NULL)
  ));
CREATE POLICY scope_update ON cte_program_participants AS RESTRICTIVE FOR UPDATE
  WITH CHECK (eduos_is_table_owner() OR ended_by = eduos_ctx_user());

CREATE FUNCTION eduos_cte_participant_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF eduos_is_table_owner() AND current_setting('eduos.retention_purge', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'CTE participation is retained' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'active' THEN
      RAISE EXCEPTION 'CTE participation must start active' USING ERRCODE = '23514';
    END IF;
    NEW.started_at := clock_timestamp();
  ELSE
    IF (NEW.id, NEW.district_id, NEW.school_id, NEW.student_id, NEW.program_id, NEW.started_on, NEW.started_by, NEW.started_at)
      IS DISTINCT FROM
       (OLD.id, OLD.district_id, OLD.school_id, OLD.student_id, OLD.program_id, OLD.started_on, OLD.started_by, OLD.started_at) THEN
      RAISE EXCEPTION 'CTE participation start fields are immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status <> 'active' OR NEW.status NOT IN ('completed', 'withdrawn') THEN
      RAISE EXCEPTION 'invalid CTE participation transition' USING ERRCODE = '23514';
    END IF;
    NEW.ended_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;

-- A locking read also uses the UPDATE policy. The owner may lock without changing the write check.
ALTER POLICY scope_update ON cte_programs
  USING (eduos_is_table_owner() OR (SELECT eduos_state_standards_access(true)));

-- Lock after RLS authorization. The locking read needs privileges beyond catalog SELECT.
CREATE FUNCTION eduos_cte_participant_published() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE program_status text;
BEGIN
  SELECT status INTO program_status FROM cte_programs
    WHERE district_id = NEW.district_id AND id = NEW.program_id FOR SHARE;
  IF program_status IS DISTINCT FROM 'published' THEN
    RAISE EXCEPTION 'CTE participation requires a published program' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

-- Grade policies do not cover all intervention managers or courses at other schools.
CREATE FUNCTION eduos_cte_courses_completed(p_participant uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (
    SELECT count(*)::integer
    FROM cte_program_courses c
    WHERE (c.district_id, c.program_id) = (p.district_id, p.program_id)
      AND EXISTS (
        SELECT 1 FROM course_final_grades g
        WHERE (g.district_id, g.course_id, g.student_id) = (c.district_id, c.course_id, p.student_id)
      )
  )
  FROM cte_program_participants p
  WHERE p.id = p_participant AND p.district_id = eduos_ctx_district()
    AND eduos_intervention_manager(p.school_id)
$$;

REVOKE ALL ON FUNCTION eduos_cte_participant_guard(), eduos_cte_participant_published(),
  eduos_cte_courses_completed(uuid) FROM PUBLIC;

CREATE TRIGGER cte_participant_guard BEFORE INSERT OR UPDATE OR DELETE ON cte_program_participants
  FOR EACH ROW EXECUTE FUNCTION eduos_cte_participant_guard();
CREATE TRIGGER cte_participant_published AFTER INSERT ON cte_program_participants
  FOR EACH ROW EXECUTE FUNCTION eduos_cte_participant_published();
