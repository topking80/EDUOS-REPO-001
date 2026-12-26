-- FIN-04 slice 1: encumber an approved school budget line when a purchase
-- request is linked to it. The link is one per request and immutable; the
-- guarded function checks the initiator, the submitted FIN-13 action, the
-- approved same-school budget line and the remaining amount under a row lock
-- so concurrent links cannot overspend. FIN-13 remains the only approval,
-- execution and reconciliation lifecycle.

CREATE TABLE purchase_request_budget_lines (
  request_id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  budget_line_id uuid NOT NULL REFERENCES school_budget_lines(id),
  linked_by uuid NOT NULL REFERENCES users(id),
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, request_id) REFERENCES purchase_requests(district_id, id),
  UNIQUE (district_id, request_id)
);
CREATE INDEX purchase_request_budget_lines_line
  ON purchase_request_budget_lines(district_id, budget_line_id, linked_at DESC);

-- Committed is the sum of linked requests whose FIN-13 action is still live.
-- Rejected and cancelled actions free their amount. The district filter and the
-- table policies both constrain the read, so the helper is safe as the runtime
-- role and inside the definer (which runs as the table owner).
CREATE FUNCTION eduos_purchase_budget_committed(p_budget_line uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(p.amount_cents), 0)::bigint
    FROM purchase_request_budget_lines l
    JOIN purchase_requests p ON p.district_id = l.district_id AND p.id = l.request_id
    JOIN financial_control_actions a ON a.district_id = p.district_id AND a.id = p.financial_control_id
   WHERE l.district_id = eduos_ctx_district() AND l.budget_line_id = p_budget_line
     AND a.status NOT IN ('rejected','cancelled')
$$;

CREATE FUNCTION eduos_purchase_budget_link(p_request uuid, p_budget_line uuid)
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
     OR a.resource_id <> p.id OR a.initiated_by IS DISTINCT FROM u OR a.status <> 'submitted'
     OR NOT eduos_school_budget_scope(d, b.school_id)
     OR NOT eduos_financial_control_actor_scope(d, p.school_id) THEN
    RAISE EXCEPTION 'purchase budget link denied' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM purchase_request_budget_lines
              WHERE district_id = d AND request_id = p.id) THEN
    RAISE EXCEPTION 'purchase request already linked to a budget line' USING ERRCODE = '23514';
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

CREATE FUNCTION eduos_purchase_budget_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'purchase budget links are immutable and retained' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER purchase_request_budget_lines_guard
  BEFORE UPDATE OR DELETE ON purchase_request_budget_lines
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_budget_line_guard();

ALTER TABLE purchase_request_budget_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_request_budget_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON purchase_request_budget_lines
  USING (eduos_is_table_owner() OR (district_id = eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM purchase_requests p
     WHERE p.district_id = purchase_request_budget_lines.district_id
       AND p.id = purchase_request_budget_lines.request_id
       AND eduos_financial_control_actor_scope(p.district_id, p.school_id))))
  WITH CHECK (eduos_is_table_owner() OR (district_id = eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM purchase_requests p
     WHERE p.district_id = purchase_request_budget_lines.district_id
       AND p.id = purchase_request_budget_lines.request_id
       AND eduos_financial_control_actor_scope(p.district_id, p.school_id))));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('purchase_request_budget_lines');
  END IF;
END $$;

REVOKE ALL ON FUNCTION eduos_purchase_budget_committed(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_purchase_budget_link(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION eduos_purchase_budget_line_guard() FROM PUBLIC;
