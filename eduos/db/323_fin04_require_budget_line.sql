-- FIN-04 slice 2: a school-level purchase request must carry its approved
-- budget line before a purchase order can be issued for it.
--
-- Legacy and unlinked handling:
--   * District-level requests (school_id IS NULL) stay exempt. They cannot link
--     to a school budget line at all -- eduos_purchase_budget_link refuses a
--     request with no school -- so requiring a link would make every district
--     purchase order impossible rather than better controlled.
--   * Purchase orders already issued are untouched. The guard only runs on
--     INSERT and orders are immutable, so no existing row is re-checked.
--   * A school request approved before this migration but never linked is not
--     stranded: eduos_purchase_budget_link is replaced to accept a 'submitted'
--     or 'approved' FIN-13 action for as long as no purchase order exists yet
--     for that request, so the initiator can link it and then issue the order.

CREATE OR REPLACE FUNCTION eduos_purchase_order_guard() RETURNS trigger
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
  -- The action row is already locked FOR UPDATE, and eduos_purchase_budget_link
  -- takes the same lock before it inserts, so a link cannot appear and an order
  -- cannot slip in between this check and the insert.
  IF p.school_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM purchase_request_budget_lines l
       WHERE l.district_id=NEW.district_id AND l.request_id=p.id) THEN
    RAISE EXCEPTION 'school purchase order requires a budget line' USING ERRCODE='23514';
  END IF;
  IF NEW.idempotency_key IS NULL OR length(NEW.idempotency_key) NOT BETWEEN 16 AND 128 THEN
    RAISE EXCEPTION 'valid purchase-order idempotency key required' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION eduos_purchase_order_guard() FROM PUBLIC;

-- Legacy catch-up: a request approved before this migration may still be linked,
-- for as long as it has no purchase order. The lock order is unchanged (line,
-- then request and action) and every condition is rechecked under those locks;
-- the committed amount still counts approved, executed and reconciled actions.
CREATE OR REPLACE FUNCTION eduos_purchase_budget_link(p_request uuid, p_budget_line uuid)
RETURNS purchase_request_budget_lines LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user();
  p purchase_requests; a financial_control_actions; l school_budget_lines; b school_budgets;
  committed bigint; link purchase_request_budget_lines;
BEGIN
  IF d IS NULL OR u IS NULL OR p_request IS NULL OR p_budget_line IS NULL THEN
    RAISE EXCEPTION 'purchase budget link scope denied' USING ERRCODE = '42501';
  END IF;
  -- Deterministic lock order: the budget line first, then the request and its
  -- action. Recheck every scope and lifecycle condition after the locks. The
  -- budget is read without a lock because an approved budget and its lines are
  -- immutable, and FIN-02 edits take the budget lock before the line lock.
  SELECT * INTO l FROM school_budget_lines
   WHERE district_id = d AND id = p_budget_line FOR UPDATE;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'budget line not found' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM school_budgets
   WHERE district_id = d AND id = l.budget_id;
  SELECT * INTO p FROM purchase_requests
   WHERE district_id = d AND id = p_request FOR UPDATE;
  IF p.id IS NULL THEN
    RAISE EXCEPTION 'purchase request not found' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM financial_control_actions
   WHERE district_id = d AND id = p.financial_control_id FOR UPDATE;

  IF b.id IS NULL OR b.status <> 'approved'
     OR p.school_id IS NULL OR b.school_id IS DISTINCT FROM p.school_id
     OR p.requested_by IS DISTINCT FROM u
     OR a.id IS NULL OR a.action_type <> 'purchasing' OR a.resource_type <> 'purchase_request'
     OR a.resource_id <> p.id OR a.initiated_by IS DISTINCT FROM u
     OR a.status NOT IN ('submitted','approved')
     OR NOT eduos_school_budget_scope(d, b.school_id)
     OR NOT eduos_financial_control_actor_scope(d, p.school_id) THEN
    RAISE EXCEPTION 'purchase budget link denied' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM purchase_request_budget_lines
              WHERE district_id = d AND request_id = p.id) THEN
    RAISE EXCEPTION 'purchase request already linked to a budget line' USING ERRCODE = '23514';
  END IF;
  -- The purchase-order guard locks this same action row before it inserts, so
  -- holding the lock proves no order exists for the request.
  IF EXISTS (SELECT 1 FROM purchase_orders
              WHERE district_id = d AND request_id = p.id) THEN
    RAISE EXCEPTION 'purchase order already issued for this request' USING ERRCODE = '23514';
  END IF;
  committed := eduos_purchase_budget_committed(l.id);
  IF p.amount_cents > (l.amount_cents - committed) THEN
    RAISE EXCEPTION 'purchase exceeds the remaining budget line' USING ERRCODE = '23514';
  END IF;
  INSERT INTO purchase_request_budget_lines(district_id, request_id, budget_line_id, linked_by, linked_at)
  VALUES (d, p.id, l.id, u, clock_timestamp())
  RETURNING * INTO link;
  RETURN link;
END $$;

REVOKE ALL ON FUNCTION eduos_purchase_budget_link(uuid, uuid) FROM PUBLIC;
