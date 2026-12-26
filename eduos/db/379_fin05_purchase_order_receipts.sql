-- One movement per immutable order line. Reversals carry negative quantities and values.
CREATE TABLE purchase_order_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  purchase_order_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 1 AND 100),
  quantity integer NOT NULL,
  amount_cents bigint NOT NULL,
  reversal_of uuid REFERENCES purchase_order_receipts(id),
  reason text,
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
  UNIQUE (district_id, idempotency_key),
  FOREIGN KEY (district_id, purchase_order_id) REFERENCES purchase_orders(district_id, id),
  CHECK ((reversal_of IS NULL AND quantity > 0 AND amount_cents > 0 AND reason IS NULL)
      OR (reversal_of IS NOT NULL AND quantity < 0 AND amount_cents < 0
          AND reason IS NOT NULL AND length(btrim(reason)) BETWEEN 3 AND 500))
);
CREATE INDEX purchase_order_receipts_order ON purchase_order_receipts(district_id, purchase_order_id, position);
CREATE TRIGGER purchase_order_receipts_append_only BEFORE UPDATE OR DELETE ON purchase_order_receipts
  FOR EACH ROW EXECUTE FUNCTION eduos_ho_append_only();

ALTER TABLE purchase_order_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_order_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON purchase_order_receipts
  USING (eduos_is_table_owner() OR (district_id = eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM purchase_orders o
    JOIN purchase_requests p ON p.district_id = o.district_id AND p.id = o.request_id
     WHERE o.district_id = purchase_order_receipts.district_id
       AND o.id = purchase_order_receipts.purchase_order_id
       AND eduos_financial_control_actor_scope(p.district_id, p.school_id))));
SELECT eduos_close_to_chief_of_staff('purchase_order_receipts');

CREATE FUNCTION eduos_purchase_order_receipt_record(
  p_request uuid, p_position integer, p_quantity integer, p_key text, p_original uuid, p_reason text,
  OUT receipt purchase_order_receipts, OUT replay boolean
) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d uuid := eduos_ctx_district(); u uuid := eduos_ctx_user();
  o purchase_orders; original purchase_order_receipts; item purchase_quote_line_items;
  net bigint;
BEGIN
  IF d IS NULL OR u IS NULL THEN
    RAISE EXCEPTION 'receipt identity required' USING ERRCODE='42501';
  END IF;
  IF p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 1000000
     OR p_key IS NULL OR length(p_key) NOT BETWEEN 16 AND 128
     OR (p_original IS NULL AND (p_position IS NULL OR p_position NOT BETWEEN 1 AND 100 OR p_reason IS NOT NULL))
     OR (p_original IS NOT NULL AND (p_position IS NOT NULL OR p_reason IS NULL
         OR length(regexp_replace(p_reason, '^\s+|\s+$', '', 'g')) NOT BETWEEN 3 AND 500)) THEN
    RAISE EXCEPTION 'invalid receipt' USING ERRCODE='22023';
  END IF;
  -- The aggregate after the lock needs a fresh snapshot of preceding deliveries.
  IF current_setting('transaction_isolation') IN ('repeatable read','serializable') THEN
    RAISE EXCEPTION 'receipt requires fresh snapshots' USING ERRCODE='22023';
  END IF;
  SELECT po.* INTO o FROM purchase_orders po
    JOIN purchase_requests p ON p.district_id=po.district_id AND p.id=po.request_id
    WHERE po.district_id=d AND po.request_id=p_request
      AND eduos_financial_control_actor_scope(d,p.school_id) FOR UPDATE OF po;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receipt scope denied' USING ERRCODE='42501';
  END IF;

  SELECT * INTO receipt FROM purchase_order_receipts WHERE district_id=d AND idempotency_key=p_key;
  replay := FOUND;
  IF replay THEN
    IF receipt.purchase_order_id <> o.id OR receipt.recorded_by <> u
       OR receipt.reversal_of IS DISTINCT FROM p_original OR receipt.reason IS DISTINCT FROM p_reason
       OR abs(receipt.quantity) <> p_quantity OR (p_original IS NULL AND receipt.position <> p_position) THEN
      RAISE EXCEPTION 'receipt key conflict' USING ERRCODE='23505';
    END IF;
    RETURN;
  END IF;

  IF p_original IS NOT NULL THEN
    SELECT * INTO original FROM purchase_order_receipts
      WHERE district_id=d AND purchase_order_id=o.id AND id=p_original AND reversal_of IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid reversal target' USING ERRCODE='23514';
    END IF;
    p_position := original.position;
    p_quantity := -p_quantity;
  END IF;
  SELECT * INTO item FROM purchase_quote_line_items
    WHERE district_id=d AND quote_id=o.quote_id AND position=p_position;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown order line' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(sum(quantity),0) INTO net FROM purchase_order_receipts
    WHERE district_id=d AND purchase_order_id=o.id AND position=p_position
      AND (p_original IS NULL OR id=p_original OR reversal_of=p_original);
  IF net+p_quantity NOT BETWEEN 0 AND item.quantity THEN
    RAISE EXCEPTION 'receipt quantity conflict' USING ERRCODE='23514';
  END IF;
  INSERT INTO purchase_order_receipts
    (district_id,purchase_order_id,position,quantity,amount_cents,reversal_of,reason,recorded_by,idempotency_key)
    VALUES (d,o.id,p_position,p_quantity,p_quantity*item.unit_price_cents,p_original,p_reason,u,p_key)
    RETURNING * INTO receipt;
END $$;
REVOKE ALL ON FUNCTION eduos_purchase_order_receipt_record(uuid,integer,integer,text,uuid,text) FROM PUBLIC;
