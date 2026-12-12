CREATE TABLE support_plan_measures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  name text NOT NULL CHECK (name ~ '[^[:space:]]' AND length(name) <= 120),
  unit text NOT NULL CHECK (unit ~ '[^[:space:]]' AND length(unit) <= 40),
  baseline numeric NOT NULL CHECK (baseline BETWEEN -1000000000 AND 1000000000),
  target numeric NOT NULL CHECK (target BETWEEN -1000000000 AND 1000000000),
  direction text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  active_slot smallint NOT NULL CHECK (active_slot BETWEEN 1 AND 5),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_by uuid REFERENCES users(id),
  retired_at timestamptz,
  retire_reason text,
  CHECK ((direction = 'increase' AND target > baseline) OR (direction = 'decrease' AND target < baseline)),
  CHECK (
    (status = 'active' AND retired_by IS NULL AND retired_at IS NULL AND retire_reason IS NULL)
    OR (status = 'retired' AND retired_by IS NOT NULL AND retired_at IS NOT NULL
      AND retired_at >= created_at AND retire_reason IS NOT NULL
      AND retire_reason ~ '[^[:space:]]' AND length(retire_reason) <= 500)
  ),
  FOREIGN KEY (district_id, school_id, student_id, plan_id)
    REFERENCES student_support_plans(district_id, school_id, student_id, id) ON DELETE CASCADE,
  UNIQUE (district_id, school_id, student_id, plan_id, id)
);
-- A stale transaction snapshot cannot allocate a sixth active measure.
CREATE UNIQUE INDEX support_plan_measures_active_slots ON support_plan_measures(plan_id, active_slot)
  WHERE status = 'active';
CREATE INDEX support_plan_measures_plan ON support_plan_measures(plan_id);

CREATE TABLE support_plan_progress_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  measure_id uuid NOT NULL,
  observed_on date NOT NULL,
  value numeric NOT NULL CHECK (value BETWEEN -1000000000 AND 1000000000),
  note text CHECK (note IS NULL OR note ~ '[^[:space:]]' AND length(note) <= 500),
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, school_id, student_id, plan_id, measure_id)
    REFERENCES support_plan_measures(district_id, school_id, student_id, plan_id, id) ON DELETE CASCADE,
  UNIQUE (measure_id, observed_on)
);
CREATE INDEX support_plan_progress_points_plan_date ON support_plan_progress_points(plan_id, observed_on);
COMMENT ON COLUMN support_plan_progress_points.note IS
  'Record only the minimum detail needed to explain an observation. Do not include diagnoses.';

CREATE FUNCTION eduos_intervention_progress_access(p_school uuid, p_lead uuid, p_team uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_intervention_manager(p_school) OR (
    p_school = eduos_ctx_school()
    AND EXISTS (
      SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.user_id = eduos_ctx_user() AND u.status = 'active'
        AND m.district_id = eduos_ctx_district() AND m.school_id = p_school
        AND m.role = eduos_ctx_membership_role() AND m.status = 'active'
        AND m.role NOT IN ('parent', 'pupil', 'chief_of_staff', 'volunteer')
    )
    AND (p_lead = eduos_ctx_user() OR eduos_intervention_team_member(p_team, eduos_ctx_user()))
  )
$$;
REVOKE ALL ON FUNCTION eduos_intervention_progress_access(uuid, uuid, uuid) FROM PUBLIC;

CREATE FUNCTION eduos_intervention_measure_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'measure must start active' USING ERRCODE = '23514';
    END IF;
    NEW.created_at := now();
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.plan_id::text, 310));
    SELECT slot INTO NEW.active_slot FROM generate_series(1, 5) AS slots(slot)
    WHERE NOT EXISTS (
      SELECT 1 FROM support_plan_measures m
      WHERE m.plan_id = NEW.plan_id AND m.status = 'active' AND m.active_slot = slot
    )
    ORDER BY slot LIMIT 1;
    IF NEW.active_slot IS NULL THEN
      RAISE EXCEPTION 'measure limit reached' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF ROW(NEW.id, NEW.district_id, NEW.school_id, NEW.student_id, NEW.plan_id, NEW.name,
           NEW.unit, NEW.baseline, NEW.target, NEW.direction, NEW.created_by, NEW.created_at, NEW.active_slot)
      IS DISTINCT FROM
       ROW(OLD.id, OLD.district_id, OLD.school_id, OLD.student_id, OLD.plan_id, OLD.name,
           OLD.unit, OLD.baseline, OLD.target, OLD.direction, OLD.created_by, OLD.created_at, OLD.active_slot) THEN
      RAISE EXCEPTION 'immutable measure fields' USING ERRCODE = '23514';
    END IF;
    IF OLD.status <> 'active' OR NEW.status IS DISTINCT FROM 'retired' THEN
      RAISE EXCEPTION 'invalid measure transition' USING ERRCODE = '23514';
    END IF;
    NEW.retired_at := now();
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_intervention_measure_transition() FROM PUBLIC;

CREATE FUNCTION eduos_intervention_point_timestamp() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  NEW.recorded_at := now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_intervention_point_timestamp() FROM PUBLIC;

-- Run after RLS so only authorized inserts can take row locks under the owner role.
CREATE FUNCTION eduos_intervention_progress_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  plan student_support_plans%ROWTYPE;
  measure_status text;
BEGIN
  SELECT * INTO plan FROM student_support_plans WHERE id = NEW.plan_id FOR NO KEY UPDATE;
  IF NOT eduos_owner_session()
    AND (plan.district_id = eduos_ctx_district()
      AND eduos_intervention_progress_access(plan.school_id, plan.lead_user_id, plan.team_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'progress plan access changed' USING ERRCODE = '42501';
  END IF;
  IF plan.status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'plan not active' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'support_plan_progress_points' THEN
    SELECT status INTO measure_status
    FROM support_plan_measures WHERE id = NEW.measure_id FOR SHARE;
    IF measure_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'measure not active' USING ERRCODE = '23514';
    END IF;
    IF NEW.observed_on < plan.start_date OR NEW.observed_on > current_date THEN
      RAISE EXCEPTION 'observation date outside plan window' USING ERRCODE = '23514';
    END IF;
    -- Give a concurrent plan edit with an older snapshot a row-version conflict.
    UPDATE student_support_plans SET updated_at = now() WHERE id = plan.id;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION eduos_intervention_progress_insert() FROM PUBLIC;

CREATE FUNCTION eduos_intervention_plan_start_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM support_plan_progress_points
    WHERE plan_id = NEW.id AND observed_on < NEW.start_date
  ) THEN
    RAISE EXCEPTION 'plan start date cannot follow the first observation'
      USING ERRCODE = '23514', CONSTRAINT = 'plan_start_after_first_observation';
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION eduos_intervention_plan_start_guard() FROM PUBLIC;

CREATE TRIGGER student_support_plans_progress_start AFTER UPDATE OF start_date ON student_support_plans
  FOR EACH ROW WHEN (NEW.start_date > OLD.start_date)
  EXECUTE FUNCTION eduos_intervention_plan_start_guard();
CREATE TRIGGER support_plan_measures_transition BEFORE INSERT OR UPDATE ON support_plan_measures
  FOR EACH ROW EXECUTE FUNCTION eduos_intervention_measure_transition();
CREATE TRIGGER support_plan_progress_points_timestamp BEFORE INSERT ON support_plan_progress_points
  FOR EACH ROW EXECUTE FUNCTION eduos_intervention_point_timestamp();
CREATE TRIGGER support_plan_measures_lifecycle AFTER INSERT ON support_plan_measures
  FOR EACH ROW EXECUTE FUNCTION eduos_intervention_progress_insert();
CREATE TRIGGER support_plan_progress_points_lifecycle AFTER INSERT ON support_plan_progress_points
  FOR EACH ROW EXECUTE FUNCTION eduos_intervention_progress_insert();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['support_plan_measures', 'support_plan_progress_points'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I
      USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
      WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district())', t);
    EXECUTE format('CREATE POLICY progress_plan_scope ON %I AS RESTRICTIVE USING (
      eduos_is_table_owner() OR EXISTS (
        SELECT 1 FROM student_support_plans p
        WHERE (p.district_id, p.school_id, p.student_id, p.id) =
          (%1$I.district_id, %1$I.school_id, %1$I.student_id, %1$I.plan_id)
          AND eduos_intervention_progress_access(p.school_id, p.lead_user_id, p.team_id)
      )
    )', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END
$$;

CREATE POLICY measures_insert ON support_plan_measures AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    created_by = eduos_ctx_user() AND status = 'active'
    AND EXISTS (
      SELECT 1 FROM student_support_plans p WHERE p.id = plan_id AND p.status = 'active'
    )
  ));
CREATE POLICY measures_retire ON support_plan_measures AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR status = 'active')
  WITH CHECK (eduos_is_table_owner() OR (status = 'retired' AND retired_by = eduos_ctx_user()));
CREATE POLICY progress_points_insert ON support_plan_progress_points AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (
    recorded_by = eduos_ctx_user()
    AND EXISTS (
      SELECT 1 FROM support_plan_measures m JOIN student_support_plans p ON p.id = m.plan_id
      WHERE m.id = measure_id AND m.plan_id = support_plan_progress_points.plan_id
        AND m.status = 'active' AND p.status = 'active'
        AND observed_on BETWEEN p.start_date AND current_date
    )
  ));
