-- OPS-07e: immutable purchase-order issuance from an approved FIN-13 request and captured quote.
CREATE TABLE purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  request_id uuid NOT NULL,
  quote_id uuid NOT NULL,
  financial_control_id uuid NOT NULL,
  vendor_id uuid NOT NULL,
  order_number text NOT NULL,
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total_cents bigint NOT NULL CHECK (total_cents BETWEEN 1 AND 1000000000000),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
  issued_by uuid NOT NULL REFERENCES users(id),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, request_id) REFERENCES purchase_requests(district_id,id),
  FOREIGN KEY (district_id, quote_id) REFERENCES purchase_quotes(district_id,id),
  FOREIGN KEY (district_id, financial_control_id) REFERENCES financial_control_actions(district_id,id),
  FOREIGN KEY (district_id, request_id, vendor_id) REFERENCES purchase_request_vendor_links(district_id,request_id,vendor_id),
  UNIQUE (district_id,id),
  UNIQUE (district_id,request_id),
  UNIQUE (district_id,quote_id),
  UNIQUE (district_id,order_number),
  UNIQUE (district_id,idempotency_key),
  CHECK (order_number ~ '^PO-[A-F0-9]{12}$')
);
CREATE INDEX purchase_orders_scope_recent ON purchase_orders(district_id,issued_at DESC);

CREATE FUNCTION eduos_purchase_order_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
DECLARE p purchase_requests; q purchase_quotes; a financial_control_actions;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'purchase orders are immutable and retained' USING ERRCODE='23514';
  END IF;
  NEW.district_id := eduos_ctx_district();
  NEW.issued_by := eduos_ctx_user();
  NEW.issued_at := clock_timestamp();
  NEW.order_number := 'PO-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,12));
  SELECT * INTO p FROM purchase_requests
    WHERE district_id=NEW.district_id AND id=NEW.request_id;
  SELECT * INTO q FROM purchase_quotes
    WHERE district_id=NEW.district_id AND id=NEW.quote_id AND request_id=NEW.request_id;
  SELECT * INTO a FROM financial_control_actions
    WHERE district_id=NEW.district_id AND id=NEW.financial_control_id FOR UPDATE;
  IF p.id IS NULL OR q.id IS NULL OR a.id IS NULL
     OR NOT eduos_financial_control_actor_scope(NEW.district_id,p.school_id) THEN
    RAISE EXCEPTION 'approved scoped request and captured quote required' USING ERRCODE='42501';
  END IF;
  IF a.action_type <> 'purchasing' OR a.resource_type <> 'purchase_request'
     OR a.resource_id <> p.id OR a.status <> 'approved'
     OR p.financial_control_id <> a.id
     OR q.vendor_id <> NEW.vendor_id
     OR q.currency <> NEW.currency OR q.total_cents <> NEW.total_cents
     OR p.amount_cents <> NEW.total_cents OR p.currency <> NEW.currency
     OR NOT EXISTS (SELECT 1 FROM purchase_request_vendor_links l
       WHERE l.district_id=NEW.district_id AND l.request_id=p.id AND l.vendor_id=NEW.vendor_id) THEN
    RAISE EXCEPTION 'purchase order must match approved request and immutable quote' USING ERRCODE='23514';
  END IF;
  IF NEW.idempotency_key IS NULL OR length(NEW.idempotency_key) NOT BETWEEN 16 AND 128 THEN
    RAISE EXCEPTION 'valid purchase-order idempotency key required' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION eduos_purchase_order_guard() FROM PUBLIC;
CREATE TRIGGER purchase_orders_guard BEFORE INSERT OR UPDATE OR DELETE ON purchase_orders
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_order_guard();

ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY purchase_orders_scope ON purchase_orders
  USING (eduos_is_table_owner() OR (district_id=eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM purchase_requests p WHERE p.district_id=purchase_orders.district_id
      AND p.id=purchase_orders.request_id
      AND eduos_financial_control_actor_scope(p.district_id,p.school_id))))
  WITH CHECK (eduos_is_table_owner() OR (district_id=eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM purchase_requests p WHERE p.district_id=purchase_orders.district_id
      AND p.id=purchase_orders.request_id
      AND eduos_financial_control_actor_scope(p.district_id,p.school_id))));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('purchase_orders');
  END IF;
END $$;
