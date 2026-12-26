-- FIN-11. Runtime writes only draft fields, status, or append-only expenses.
CREATE TABLE grant_awards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL DEFAULT eduos_ctx_district() REFERENCES districts(id),
  school_id uuid,
  grant_code text NOT NULL CHECK (length(btrim(grant_code)) BETWEEN 1 AND 80),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  grantor_name text NOT NULL CHECK (length(btrim(grantor_name)) BETWEEN 1 AND 200),
  fiscal_year text NOT NULL CHECK (fiscal_year ~ '^[0-9]{4}-[0-9]{2}$'
    AND right(fiscal_year,2)::int = (left(fiscal_year,4)::int + 1) % 100),
  awarded_cents bigint NOT NULL CHECK (awarded_cents BETWEEN 1 AND 1000000000000),
  spent_cents bigint NOT NULL DEFAULT 0 CHECK (spent_cents BETWEEN 0 AND awarded_cents),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','closed')),
  reporting_due_on date,
  notes text CHECK (length(notes) <= 2000),
  created_by uuid NOT NULL DEFAULT eduos_ctx_user() REFERENCES users(id),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  closed_by uuid REFERENCES users(id),
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id,school_id) REFERENCES schools(district_id,id),
  UNIQUE (district_id,grant_code),
  UNIQUE (district_id,id),
  CHECK (approved_by <> created_by),
  CHECK ((status = 'draft') = (approved_by IS NULL)),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK ((status = 'closed') = (closed_by IS NOT NULL)),
  CHECK ((closed_by IS NULL) = (closed_at IS NULL))
);

CREATE TABLE grant_expenditures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL DEFAULT eduos_ctx_district() REFERENCES districts(id),
  grant_id uuid NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 1000000000000),
  purpose text NOT NULL CHECK (length(btrim(purpose)) BETWEEN 1 AND 500),
  category text NOT NULL CHECK (length(btrim(category)) BETWEEN 1 AND 80),
  financial_action_id uuid,
  recorded_by uuid NOT NULL DEFAULT eduos_ctx_user() REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id,grant_id) REFERENCES grant_awards(district_id,id),
  FOREIGN KEY (district_id,financial_action_id) REFERENCES financial_control_actions(district_id,id)
);
CREATE INDEX grant_expenditures_history ON grant_expenditures(district_id,grant_id,created_at);

ALTER TABLE grant_awards ENABLE ROW LEVEL SECURITY;
ALTER TABLE grant_awards FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON grant_awards USING (eduos_is_table_owner() OR (
  district_id = eduos_ctx_district() AND eduos_school_budget_scope(district_id,school_id)
  AND ((eduos_ctx_role() = 'superintendent' AND eduos_ctx_school() IS NULL)
    OR (eduos_ctx_role() IN ('principal','vice_principal') AND school_id = eduos_ctx_school()))));
CREATE POLICY grant_draft ON grant_awards AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_ctx_membership_role() IN ('principal','superintendent'));
CREATE POLICY grant_decision ON grant_awards AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'superintendent'
    AND eduos_school_budget_is_district_finance(district_id)));

ALTER TABLE grant_expenditures ENABLE ROW LEVEL SECURITY;
ALTER TABLE grant_expenditures FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON grant_expenditures USING (
  district_id = eduos_ctx_district() AND EXISTS (
    SELECT FROM grant_awards g WHERE g.id = grant_id AND g.district_id = grant_expenditures.district_id));
CREATE POLICY grant_action_scope ON grant_expenditures AS RESTRICTIVE FOR INSERT
  WITH CHECK (financial_action_id IS NULL OR EXISTS (
    SELECT FROM financial_control_actions a JOIN grant_awards g ON g.id = grant_id
      AND g.district_id = a.district_id AND g.school_id IS NOT DISTINCT FROM a.school_id
    WHERE a.id = financial_action_id AND a.district_id = grant_expenditures.district_id));

SELECT eduos_close_to_chief_of_staff('grant_awards');
SELECT eduos_close_to_chief_of_staff('grant_expenditures');

CREATE FUNCTION eduos_grant_decision() RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  IF OLD.status = 'draft' AND NEW.status = 'active' THEN
    NEW.approved_by := eduos_ctx_user();
    NEW.approved_at := NEW.updated_at;
  ELSIF OLD.status = 'active' AND NEW.status = 'closed' THEN
    NEW.closed_by := eduos_ctx_user();
    NEW.closed_at := NEW.updated_at;
  ELSE
    RAISE EXCEPTION 'invalid grant transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER grant_decision BEFORE UPDATE OF status ON grant_awards
  FOR EACH ROW EXECUTE FUNCTION eduos_grant_decision();

-- AFTER INSERT runs only for rows accepted by RLS. The conditional update
-- serializes concurrent spending and closure without granting balance writes.
CREATE FUNCTION eduos_grant_spend() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_RELID <> 'public.grant_expenditures'::regclass THEN
    RAISE EXCEPTION 'invalid grant trigger target' USING ERRCODE = '42501';
  END IF;
  UPDATE grant_awards SET spent_cents = spent_cents + NEW.amount_cents, updated_at = clock_timestamp()
   WHERE district_id = NEW.district_id AND id = NEW.grant_id AND status = 'active'
     AND spent_cents + NEW.amount_cents <= awarded_cents;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'grant inactive or award exceeded' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER grant_spend AFTER INSERT ON grant_expenditures
  FOR EACH ROW EXECUTE FUNCTION eduos_grant_spend();
REVOKE ALL ON FUNCTION eduos_grant_decision(), eduos_grant_spend() FROM PUBLIC;
