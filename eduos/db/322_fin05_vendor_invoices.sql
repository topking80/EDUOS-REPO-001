-- FIN-05 slice 1: accounts-payable vendor invoices against issued purchase orders.
-- An invoice is an immutable record; its approve/execute/reconcile lifecycle is
-- the FIN-13 vendor_payment action created with it, never a second workflow. The
-- guarded function locks the purchase order so invoices cannot exceed its total.
CREATE TABLE purchase_order_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  purchase_order_id uuid NOT NULL,
  invoice_number text NOT NULL CHECK (length(invoice_number) BETWEEN 1 AND 160),
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 1000000000000),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  received_by uuid NOT NULL REFERENCES users(id),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  financial_control_id uuid NOT NULL,
  FOREIGN KEY (district_id, purchase_order_id) REFERENCES purchase_orders(district_id, id),
  FOREIGN KEY (district_id, financial_control_id) REFERENCES financial_control_actions(district_id, id),
  UNIQUE (district_id, id),
  UNIQUE (district_id, purchase_order_id, invoice_number),
  UNIQUE (district_id, financial_control_id)
);
CREATE INDEX purchase_order_invoices_order
  ON purchase_order_invoices(district_id, purchase_order_id, received_at DESC);

-- Invoiced total is the sum of invoices whose FIN-13 action is still live.
-- Rejected and cancelled actions free their amount; approved, executed and
-- reconciled invoices keep counting against the purchase-order ceiling. The
-- district filter and the table policies both constrain the read, so the helper
-- is safe as the runtime role and inside the definer (which runs as the owner).
CREATE FUNCTION eduos_purchase_order_invoiced(p_purchase_order uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(i.amount_cents), 0)::bigint
    FROM purchase_order_invoices i
    JOIN financial_control_actions a
      ON a.district_id = i.district_id AND a.id = i.financial_control_id
   WHERE i.district_id = eduos_ctx_district()
     AND i.purchase_order_id = p_purchase_order
     AND a.status NOT IN ('rejected','cancelled')
$$;

CREATE FUNCTION eduos_purchase_order_invoice_record(
  p_request uuid, p_invoice_number text, p_amount_cents bigint, p_idempotency_key text
) RETURNS purchase_order_invoices LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user();
  o purchase_orders; p purchase_requests; a financial_control_actions;
  invnum text := nullif(btrim(p_invoice_number), '');
  invoice_id uuid := gen_random_uuid(); committed bigint; inv purchase_order_invoices;
BEGIN
  IF d IS NULL OR u IS NULL OR p_request IS NULL OR invnum IS NULL OR length(invnum) > 160
     OR p_amount_cents IS NULL OR p_amount_cents < 1 OR p_amount_cents > 1000000000000
     OR p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 16 AND 128 THEN
    RAISE EXCEPTION 'invalid purchase order invoice' USING ERRCODE='22023';
  END IF;
  -- Lock the purchase order first; every invoice insert takes this same lock, so
  -- the live invoice total cannot race past the order total.
  SELECT * INTO o FROM purchase_orders
   WHERE district_id = d AND request_id = p_request FOR UPDATE;
  IF o.id IS NULL THEN
    RAISE EXCEPTION 'purchase order not found' USING ERRCODE='42501';
  END IF;
  SELECT * INTO p FROM purchase_requests WHERE district_id = d AND id = o.request_id;
  IF p.id IS NULL OR NOT eduos_financial_control_actor_scope(d, p.school_id) THEN
    RAISE EXCEPTION 'purchase order invoice scope denied' USING ERRCODE='42501';
  END IF;
  committed := eduos_purchase_order_invoiced(o.id);
  IF p_amount_cents > (o.total_cents - committed) THEN
    RAISE EXCEPTION 'invoice exceeds the purchase order total' USING ERRCODE='23514';
  END IF;
  INSERT INTO financial_control_actions
    (district_id, school_id, action_type, resource_type, resource_id, amount_cents, currency,
     terms, idempotency_key, initiated_by)
  VALUES
    (d, p.school_id, 'vendor_payment', 'purchase_order_invoice', invoice_id, p_amount_cents,
     o.currency, jsonb_build_object('invoiceNumber', invnum, 'purchaseOrderId', o.id,
       'orderNumber', o.order_number, 'requestId', p.id, 'vendorId', o.vendor_id),
     p_idempotency_key, u)
  RETURNING * INTO a;
  PERFORM eduos_financial_control_event(d, a.id, u, 'submitted',
    jsonb_build_object('actionType', 'vendor_payment', 'resourceType', 'purchase_order_invoice'));
  INSERT INTO purchase_order_invoices
    (id, district_id, purchase_order_id, invoice_number, amount_cents, currency,
     received_by, received_at, financial_control_id)
  VALUES
    (invoice_id, d, o.id, invnum, p_amount_cents, o.currency, u, clock_timestamp(), a.id)
  RETURNING * INTO inv;
  RETURN inv;
END $$;

CREATE FUNCTION eduos_purchase_order_invoice_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE o purchase_orders; p purchase_requests; a financial_control_actions;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'purchase order invoices are immutable and retained' USING ERRCODE='23514';
  END IF;
  NEW.district_id := eduos_ctx_district();
  NEW.received_by := eduos_ctx_user();
  NEW.received_at := clock_timestamp();
  NEW.invoice_number := nullif(btrim(NEW.invoice_number), '');
  IF NEW.district_id IS NULL OR NEW.received_by IS NULL THEN
    RAISE EXCEPTION 'purchase order invoice identity required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO o FROM purchase_orders
   WHERE district_id = NEW.district_id AND id = NEW.purchase_order_id;
  SELECT * INTO p FROM purchase_requests
   WHERE district_id = NEW.district_id AND id = o.request_id;
  SELECT * INTO a FROM financial_control_actions
   WHERE district_id = NEW.district_id AND id = NEW.financial_control_id;
  IF o.id IS NULL OR p.id IS NULL OR a.id IS NULL
     OR NOT eduos_financial_control_actor_scope(NEW.district_id, p.school_id) THEN
    RAISE EXCEPTION 'purchase order invoice scope denied' USING ERRCODE='42501';
  END IF;
  IF a.action_type <> 'vendor_payment' OR a.resource_type <> 'purchase_order_invoice'
     OR a.resource_id <> NEW.id OR a.initiated_by <> NEW.received_by
     OR a.school_id IS DISTINCT FROM p.school_id OR a.status <> 'submitted'
     OR a.amount_cents <> NEW.amount_cents OR a.currency <> NEW.currency
     OR a.terms->>'invoiceNumber' IS DISTINCT FROM NEW.invoice_number
     OR a.terms->>'purchaseOrderId' IS DISTINCT FROM NEW.purchase_order_id::text
     OR NEW.currency <> o.currency THEN
    RAISE EXCEPTION 'purchase order invoice must match its submitted vendor-payment action' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_purchase_order_invoice_guard() FROM PUBLIC;
CREATE TRIGGER purchase_order_invoices_guard
  BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_invoices
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_order_invoice_guard();

ALTER TABLE purchase_order_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_order_invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON purchase_order_invoices
  USING (eduos_is_table_owner() OR (district_id = eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM purchase_orders o
    JOIN purchase_requests p ON p.district_id = o.district_id AND p.id = o.request_id
     WHERE o.district_id = purchase_order_invoices.district_id
       AND o.id = purchase_order_invoices.purchase_order_id
       AND eduos_financial_control_actor_scope(p.district_id, p.school_id))))
  WITH CHECK (eduos_is_table_owner() OR (district_id = eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM purchase_orders o
    JOIN purchase_requests p ON p.district_id = o.district_id AND p.id = o.request_id
     WHERE o.district_id = purchase_order_invoices.district_id
       AND o.id = purchase_order_invoices.purchase_order_id
       AND eduos_financial_control_actor_scope(p.district_id, p.school_id))));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('purchase_order_invoices');
  END IF;
END $$;

REVOKE ALL ON FUNCTION eduos_purchase_order_invoiced(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_purchase_order_invoice_record(uuid,text,bigint,text) FROM PUBLIC;
