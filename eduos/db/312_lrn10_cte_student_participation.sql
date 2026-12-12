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
CREATE FUNCTION eduos_cte_participant_targets() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE program_status text;
BEGIN
  -- A purge can mark the student deleted while retaining the row.
  PERFORM 1 FROM students
    WHERE district_id = NEW.district_id AND id = NEW.student_id AND records_deleted_at IS NULL
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CTE participation requires a live student' USING ERRCODE = '23503';
  END IF;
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

REVOKE ALL ON FUNCTION eduos_cte_participant_guard(), eduos_cte_participant_targets(),
  eduos_cte_courses_completed(uuid) FROM PUBLIC;

CREATE TRIGGER cte_participant_guard BEFORE INSERT OR UPDATE OR DELETE ON cte_program_participants
  FOR EACH ROW EXECUTE FUNCTION eduos_cte_participant_guard();
CREATE TRIGGER cte_participant_targets AFTER INSERT ON cte_program_participants
  FOR EACH ROW EXECUTE FUNCTION eduos_cte_participant_targets();

CREATE OR REPLACE FUNCTION eduos_purge_student(p_student uuid, p_with_history boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := nullif(current_setting('app.district_id', true), '')::uuid; rest jsonb; swept jsonb; gone boolean; named boolean; keep_history boolean;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'app.district_id is required'; END IF;
  -- Lock before sweeping so a concurrent participation start cannot escape deletion.
  PERFORM 1 FROM students WHERE id = p_student AND district_id = d FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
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
