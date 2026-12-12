-- FED-09: national service accounting, with no district database access.
SET search_path = master_control, pg_temp;

CREATE TABLE service_catalog (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' AND length(key) <= 64),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 1000),
  billing_unit text NOT NULL CHECK (billing_unit IN ('flat','per_student')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  retired_at timestamptz,
  retire_reason text CHECK (length(btrim(retire_reason)) BETWEEN 3 AND 500),
  CHECK ((status = 'retired') = (retired_at IS NOT NULL) AND (retired_at IS NULL) = (retire_reason IS NULL))
);

CREATE TABLE service_entitlements (
  id text PRIMARY KEY CHECK (id ~ '^ent-[0-9a-f]{16}$'),
  district_node_id text NOT NULL REFERENCES nodes(id),
  service_key text NOT NULL REFERENCES service_catalog(key),
  effective_from date NOT NULL CHECK (isfinite(effective_from)),
  effective_to date CHECK (effective_to <= DATE '9999-12-31' AND isfinite(effective_to)),
  granted_by text NOT NULL REFERENCES operators(principal_id),
  revoked_by text REFERENCES operators(principal_id),
  revoked_at timestamptz,
  revoke_reason text CHECK (length(btrim(revoke_reason)) BETWEEN 3 AND 500),
  CHECK (effective_to >= effective_from OR (revoked_at IS NOT NULL AND effective_to = effective_from - 1)),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL) = (revoke_reason IS NULL))
);
CREATE INDEX service_entitlements_service ON service_entitlements(service_key, district_node_id);
CREATE INDEX service_entitlements_district ON service_entitlements(district_node_id, effective_from, id);

CREATE TABLE cost_allocations (
  id text PRIMARY KEY CHECK (id ~ '^ca-[0-9a-f]{16}$'),
  service_key text NOT NULL REFERENCES service_catalog(key),
  period_start date NOT NULL CHECK (isfinite(period_start)),
  period_end date NOT NULL CHECK (period_end >= period_start AND period_end < (now() AT TIME ZONE 'UTC')::date),
  total_cents bigint NOT NULL CHECK (total_cents > 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  basis text NOT NULL CHECK (basis IN ('equal','per_student')),
  student_counts jsonb CHECK ((basis = 'per_student') = (student_counts IS NOT NULL) AND
    (student_counts IS NULL OR jsonb_typeof(student_counts) = 'object')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','void')),
  recorded_by text NOT NULL REFERENCES operators(principal_id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  approved_by text REFERENCES operators(principal_id) CHECK (approved_by <> recorded_by),
  approved_at timestamptz,
  voided_by text REFERENCES operators(principal_id),
  voided_at timestamptz,
  void_reason text CHECK (length(btrim(void_reason)) BETWEEN 3 AND 500),
  CHECK ((approved_at IS NULL) = (approved_by IS NULL)),
  CHECK (status <> 'approved' OR approved_at IS NOT NULL),
  CHECK (status <> 'draft' OR approved_at IS NULL),
  CHECK ((status = 'void') = (voided_at IS NOT NULL) AND (voided_at IS NULL) = (voided_by IS NULL)
    AND (voided_at IS NULL) = (void_reason IS NULL))
);
CREATE UNIQUE INDEX cost_allocations_live_period ON cost_allocations(service_key, period_start, period_end) WHERE status <> 'void';

CREATE TABLE cost_allocation_lines (
  allocation_id text NOT NULL REFERENCES cost_allocations(id),
  district_node_id text NOT NULL REFERENCES nodes(id),
  weight bigint NOT NULL CHECK (weight >= 0),
  share_cents bigint NOT NULL CHECK (share_cents >= 0),
  PRIMARY KEY (allocation_id, district_node_id)
);

CREATE FUNCTION service_platform_operator() RETURNS boolean LANGUAGE sql STABLE
SET search_path = master_control, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM role_assignments a
    JOIN nodes n ON n.id = a.node_id
    JOIN operators o ON o.principal_id = a.principal_id
    JOIN identity_providers p ON p.id = o.idp_id AND p.scope_node_id = n.id
    CROSS JOIN (SELECT (now() AT TIME ZONE 'UTC')::date AS today) d
    WHERE a.principal_id = current_setting('mc.principal_id', true)
      AND n.kind = 'platform' AND o.status = 'active' AND p.status = 'active'
      AND a.role_id = 'platform-operator' AND a.status = 'active'
      AND a.effective_from <= d.today AND (a.effective_to IS NULL OR a.effective_to >= d.today)
      AND (a.revoked_on IS NULL OR a.revoked_on > d.today)
      AND (a.suspended_on IS NULL OR a.suspended_on > d.today)
      AND n.status = 'active' AND n.effective_from <= d.today AND (n.effective_to IS NULL OR n.effective_to >= d.today)
      AND (n.revoked_on IS NULL OR n.revoked_on > d.today)
      AND (n.suspended_on IS NULL OR n.suspended_on > d.today)
  )
$$;
REVOKE ALL ON FUNCTION service_platform_operator() FROM PUBLIC;

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['service_catalog','service_entitlements','cost_allocations','cost_allocation_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('CREATE POLICY platform_only ON %I AS RESTRICTIVE USING ((SELECT service_platform_operator()))', relation);
    EXECUTE format('CREATE POLICY platform_read ON %I FOR SELECT USING (true)', relation);
  END LOOP;
END $$;

CREATE POLICY catalog_insert ON service_catalog FOR INSERT WITH CHECK (status = 'active');
CREATE POLICY catalog_retire ON service_catalog FOR UPDATE USING (status = 'active') WITH CHECK (status = 'retired');
CREATE POLICY catalog_serialize_grants ON service_catalog FOR UPDATE USING (status = 'active') WITH CHECK (
  status = 'active' AND current_user = pg_get_userbyid(
    (SELECT relowner FROM pg_class WHERE oid = 'master_control.service_catalog'::regclass)));

CREATE POLICY entitlement_insert ON service_entitlements FOR INSERT WITH CHECK (
  granted_by = current_setting('mc.principal_id', true) AND revoked_at IS NULL);
CREATE POLICY entitlement_revoke ON service_entitlements FOR UPDATE USING (revoked_at IS NULL) WITH CHECK (
  revoked_by = current_setting('mc.principal_id', true) AND revoked_at IS NOT NULL);

CREATE POLICY allocation_insert ON cost_allocations FOR INSERT WITH CHECK (
  recorded_by = current_setting('mc.principal_id', true) AND status = 'draft');
CREATE POLICY allocation_transition ON cost_allocations FOR UPDATE USING (status <> 'void') WITH CHECK (
  (status = 'approved' AND approved_by = current_setting('mc.principal_id', true)) OR
  (status = 'void' AND voided_by = current_setting('mc.principal_id', true)));

-- Only the allocation's definer trigger has permission to insert lines.
CREATE POLICY allocation_line_insert ON cost_allocation_lines FOR INSERT WITH CHECK (true);

CREATE FUNCTION service_entitlement_lifecycle() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = master_control, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM nodes WHERE id = NEW.district_node_id AND kind = 'district') THEN
      RAISE EXCEPTION 'district_required' USING ERRCODE = '23514';
    END IF;
    IF NEW.effective_to < NEW.effective_from OR NEW.effective_to > DATE '9999-12-31' THEN
      RAISE EXCEPTION 'invalid_entitlement_dates' USING ERRCODE = '23514';
    END IF;
    -- Write the service row to serialize grants and retirement, including under repeatable read.
    UPDATE service_catalog SET status = status WHERE key = NEW.service_key AND status = 'active';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'active_service_required' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM service_entitlements
      WHERE service_key = NEW.service_key AND district_node_id = NEW.district_node_id
        AND daterange(effective_from, effective_to + 1, '[)') && daterange(NEW.effective_from, NEW.effective_to + 1, '[)')) THEN
      RAISE EXCEPTION 'entitlement_overlap' USING ERRCODE = '23P01';
    END IF;
  ELSE
    NEW.revoked_at := now();
    NEW.effective_to := LEAST(OLD.effective_to, GREATEST(OLD.effective_from, (now() AT TIME ZONE 'UTC')::date) - 1);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION service_entitlement_lifecycle() FROM PUBLIC;
CREATE TRIGGER service_entitlement_lifecycle BEFORE INSERT OR UPDATE ON service_entitlements
  FOR EACH ROW EXECUTE FUNCTION service_entitlement_lifecycle();

CREATE FUNCTION cost_allocation_transition() RETURNS trigger LANGUAGE plpgsql
SET search_path = master_control, pg_temp AS $$
BEGIN
  IF NEW.status = 'approved' AND OLD.status = 'draft' THEN
    NEW.approved_at := now();
  ELSIF NEW.status = 'void' AND OLD.status IN ('draft','approved') THEN
    NEW.approved_by := OLD.approved_by;
    NEW.approved_at := OLD.approved_at;
    NEW.voided_at := now();
  ELSE
    RAISE EXCEPTION 'invalid_allocation_transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION cost_allocation_transition() FROM PUBLIC;
CREATE TRIGGER cost_allocation_transition BEFORE UPDATE ON cost_allocations
  FOR EACH ROW EXECUTE FUNCTION cost_allocation_transition();

CREATE FUNCTION build_cost_allocation_lines() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = master_control, pg_temp AS $$
DECLARE
  districts text[];
  allocated numeric;
BEGIN
  SELECT array_agg(DISTINCT district_node_id) INTO districts
    FROM service_entitlements
    WHERE service_key = NEW.service_key
      AND daterange(effective_from, effective_to + 1, '[)') && daterange(NEW.period_start, NEW.period_end, '[]');
  IF districts IS NULL THEN
    RAISE EXCEPTION 'no_entitled_districts' USING ERRCODE = '23514';
  END IF;
  IF NEW.basis = 'per_student' THEN
    IF cardinality(districts) <> (SELECT count(*) FROM jsonb_object_keys(NEW.student_counts))
      OR NOT (NEW.student_counts ?& districts)
      OR EXISTS (SELECT 1 FROM jsonb_each_text(NEW.student_counts) c
        WHERE c.value IS NULL OR c.value !~ '^(0|[1-9][0-9]{0,18})$')
      OR NOT EXISTS (SELECT 1 FROM jsonb_each_text(NEW.student_counts) c WHERE c.value <> '0') THEN
      RAISE EXCEPTION 'invalid_student_counts' USING ERRCODE = '23514';
    END IF;
  END IF;

  WITH weights AS (
    SELECT district, CASE WHEN NEW.basis = 'equal' THEN 1 ELSE (NEW.student_counts->>district)::bigint END AS weight
    FROM unnest(districts) AS d(district)
  ), quotas AS (
    SELECT district, weight, NEW.total_cents::numeric * weight AS numerator, sum(weight) OVER () AS denominator
    FROM weights
  ), shares AS (
    SELECT district, weight, div(numerator, denominator) AS cents,
      row_number() OVER (ORDER BY mod(numerator, denominator) DESC, district COLLATE "C") AS rank
    FROM quotas
  ), inserted AS (
    INSERT INTO cost_allocation_lines(allocation_id, district_node_id, weight, share_cents)
    SELECT NEW.id, district, weight,
      cents + CASE WHEN rank <= NEW.total_cents - sum(cents) OVER () THEN 1 ELSE 0 END
    FROM shares RETURNING share_cents
  )
  SELECT sum(share_cents) INTO allocated FROM inserted;
  IF allocated IS DISTINCT FROM NEW.total_cents THEN
    RAISE EXCEPTION 'allocation_sum_mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION build_cost_allocation_lines() FROM PUBLIC;
CREATE TRIGGER build_cost_allocation_lines AFTER INSERT ON cost_allocations
  FOR EACH ROW EXECUTE FUNCTION build_cost_allocation_lines();
