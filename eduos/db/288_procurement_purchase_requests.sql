-- OPS-07a: procurement request records backed by FIN-13 financial controls.
-- Requests are immutable records. Their approval/execution/reconciliation lifecycle
-- is owned by financial_control_actions; this table never creates a second workflow.
CREATE TABLE purchase_requests (
  id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid,
  requested_by uuid NOT NULL REFERENCES users(id),
  title text NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
  vendor_name text CHECK (vendor_name IS NULL OR length(vendor_name) BETWEEN 1 AND 160),
  justification text NOT NULL CHECK (length(justification) BETWEEN 3 AND 1000),
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 1000000000000),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  financial_control_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, financial_control_id) REFERENCES financial_control_actions(district_id, id),
  UNIQUE (district_id, id),
  UNIQUE (district_id, financial_control_id)
);
CREATE INDEX purchase_requests_scope_recent ON purchase_requests(district_id, school_id, created_at DESC);
CREATE INDEX purchase_requests_requester_recent ON purchase_requests(district_id, requested_by, created_at DESC);

CREATE FUNCTION eduos_purchase_request_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $function$
DECLARE a financial_control_actions;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'purchase requests are immutable and retained' USING ERRCODE = '23514';
  END IF;
  NEW.district_id := eduos_ctx_district();
  NEW.requested_by := eduos_ctx_user();
  NEW.created_at := clock_timestamp();
  IF NEW.district_id IS NULL OR NEW.requested_by IS NULL
     OR NOT eduos_financial_control_actor_scope(NEW.district_id, NEW.school_id) THEN
    RAISE EXCEPTION 'purchase request scope denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM financial_control_actions
   WHERE district_id = NEW.district_id AND id = NEW.financial_control_id;
  IF NOT FOUND OR a.action_type <> 'purchasing'
     OR a.resource_type <> 'purchase_request' OR a.resource_id <> NEW.id
     OR a.initiated_by <> NEW.requested_by OR a.school_id IS DISTINCT FROM NEW.school_id
     OR a.amount_cents <> NEW.amount_cents OR a.currency <> NEW.currency THEN
    RAISE EXCEPTION 'purchase request must reference its matching financial control action' USING ERRCODE = '23514';
  END IF;
  IF a.terms->>'title' IS DISTINCT FROM NEW.title
     OR a.terms->>'vendorName' IS DISTINCT FROM NEW.vendor_name
     OR a.terms->>'justification' IS DISTINCT FROM NEW.justification THEN
    RAISE EXCEPTION 'purchase request terms do not match the approved control terms' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION eduos_purchase_request_guard() FROM PUBLIC;
CREATE TRIGGER purchase_requests_guard BEFORE INSERT OR UPDATE OR DELETE ON purchase_requests
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_request_guard();

ALTER TABLE purchase_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY purchase_requests_scope ON purchase_requests
  USING (eduos_is_table_owner() OR (district_id = eduos_ctx_district()
    AND eduos_financial_control_actor_scope(district_id, school_id)))
  WITH CHECK (eduos_is_table_owner() OR (district_id = eduos_ctx_district()
    AND eduos_financial_control_actor_scope(district_id, school_id)));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('purchase_requests');
  END IF;
END $$;
