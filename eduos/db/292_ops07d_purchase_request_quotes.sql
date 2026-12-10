-- OPS-07d: append-only vendor quote and line-item capture for submitted requests.
CREATE TABLE purchase_request_quotes (
  id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  request_id uuid NOT NULL,
  vendor_id uuid NOT NULL,
  quote_reference text CHECK (quote_reference IS NULL OR length(btrim(quote_reference)) BETWEEN 1 AND 120),
  quote_total_cents bigint NOT NULL CHECK (quote_total_cents BETWEEN 1 AND 1000000000000),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id,request_id) REFERENCES purchase_requests(district_id,id),
  FOREIGN KEY (district_id,vendor_id) REFERENCES procurement_vendors(district_id,id),
  UNIQUE (district_id,request_id),
  UNIQUE (district_id,id)
);
CREATE TABLE purchase_request_quote_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_id uuid NOT NULL REFERENCES purchase_request_quotes(id),
  line_number integer NOT NULL CHECK (line_number BETWEEN 1 AND 100),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 240),
  quantity_milli bigint NOT NULL CHECK (quantity_milli BETWEEN 1 AND 1000000000),
  unit_price_cents bigint NOT NULL CHECK (unit_price_cents BETWEEN 1 AND 1000000000000),
  line_total_cents bigint NOT NULL CHECK (line_total_cents BETWEEN 1 AND 1000000000000),
  CHECK (line_total_cents = round(quantity_milli::numeric * unit_price_cents::numeric / 1000)::bigint),
  UNIQUE (quote_id,line_number)
);
CREATE INDEX purchase_request_quotes_vendor ON purchase_request_quotes(district_id,vendor_id,created_at DESC);
CREATE FUNCTION eduos_purchase_request_quote_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE p purchase_requests; a financial_control_actions; v procurement_vendors;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'purchase quotes are append-only' USING ERRCODE='23514'; END IF;
  NEW.district_id:=eduos_ctx_district(); NEW.created_by:=eduos_ctx_user(); NEW.created_at:=clock_timestamp();
  SELECT * INTO p FROM purchase_requests WHERE district_id=NEW.district_id AND id=NEW.request_id;
  SELECT * INTO a FROM financial_control_actions WHERE district_id=NEW.district_id AND id=p.financial_control_id;
  SELECT * INTO v FROM procurement_vendors WHERE district_id=NEW.district_id AND id=NEW.vendor_id;
  IF p.id IS NULL OR a.id IS NULL OR a.status<>'submitted'
    OR v.id IS NULL OR v.status<>'active'
    OR NOT EXISTS (SELECT 1 FROM purchase_request_vendor_links l
      WHERE l.district_id=NEW.district_id AND l.request_id=p.id AND l.vendor_id=NEW.vendor_id)
    OR NEW.quote_total_cents<>p.amount_cents OR NEW.currency<>p.currency
    OR NEW.created_by IS DISTINCT FROM eduos_ctx_user()
    OR NOT eduos_financial_control_actor_scope(NEW.district_id,p.school_id) THEN
    RAISE EXCEPTION 'quote must match the submitted request and its selected active vendor' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER purchase_request_quotes_guard BEFORE INSERT OR UPDATE OR DELETE ON purchase_request_quotes
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_request_quote_guard();
CREATE FUNCTION eduos_purchase_request_quote_item_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE q purchase_request_quotes; p purchase_requests; a financial_control_actions;
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'quote line items are append-only' USING ERRCODE='23514'; END IF;
  SELECT * INTO q FROM purchase_request_quotes WHERE id=NEW.quote_id AND district_id=eduos_ctx_district();
  SELECT * INTO p FROM purchase_requests WHERE district_id=q.district_id AND id=q.request_id;
  SELECT * INTO a FROM financial_control_actions WHERE district_id=p.district_id AND id=p.financial_control_id;
  IF q.id IS NULL OR a.status<>'submitted' OR q.created_at < transaction_timestamp()
    OR NOT eduos_financial_control_actor_scope(q.district_id,p.school_id) THEN
    RAISE EXCEPTION 'submitted purchase quote scope required' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER purchase_request_quote_items_guard BEFORE INSERT OR UPDATE OR DELETE ON purchase_request_quote_items
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_request_quote_item_guard();
CREATE FUNCTION eduos_purchase_request_quote_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE q purchase_request_quotes; p purchase_requests; n bigint; total numeric;
BEGIN
  SELECT * INTO q FROM purchase_request_quotes WHERE id=NEW.id;
  SELECT * INTO p FROM purchase_requests WHERE district_id=q.district_id AND id=q.request_id;
  SELECT count(*),coalesce(sum(line_total_cents),0) INTO n,total
    FROM purchase_request_quote_items WHERE quote_id=q.id;
  IF n<1 OR total<>q.quote_total_cents OR q.quote_total_cents<>p.amount_cents THEN
    RAISE EXCEPTION 'quote line items must sum exactly to the immutable request amount' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER purchase_request_quote_complete
  AFTER INSERT ON purchase_request_quotes DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_request_quote_complete();
ALTER TABLE purchase_request_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_request_quotes FORCE ROW LEVEL SECURITY;
CREATE POLICY purchase_request_quotes_scope ON purchase_request_quotes
  USING (eduos_is_table_owner() OR (district_id=eduos_ctx_district()
    AND EXISTS (SELECT 1 FROM purchase_requests p WHERE p.district_id=purchase_request_quotes.district_id
      AND p.id=purchase_request_quotes.request_id AND eduos_financial_control_actor_scope(p.district_id,p.school_id))))
  WITH CHECK (eduos_is_table_owner() OR (district_id=eduos_ctx_district()
    AND EXISTS (SELECT 1 FROM purchase_requests p WHERE p.district_id=purchase_request_quotes.district_id
      AND p.id=purchase_request_quotes.request_id AND eduos_financial_control_actor_scope(p.district_id,p.school_id))));
ALTER TABLE purchase_request_quote_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_request_quote_items FORCE ROW LEVEL SECURITY;
CREATE POLICY purchase_request_quote_items_scope ON purchase_request_quote_items
  USING (eduos_is_table_owner() OR EXISTS (SELECT 1 FROM purchase_request_quotes q
    JOIN purchase_requests p ON p.district_id=q.district_id AND p.id=q.request_id
    WHERE q.id=purchase_request_quote_items.quote_id AND q.district_id=eduos_ctx_district()
      AND eduos_financial_control_actor_scope(p.district_id,p.school_id)))
  WITH CHECK (eduos_is_table_owner() OR EXISTS (SELECT 1 FROM purchase_request_quotes q
    JOIN purchase_requests p ON p.district_id=q.district_id AND p.id=q.request_id
    WHERE q.id=purchase_request_quote_items.quote_id AND q.district_id=eduos_ctx_district()
      AND eduos_financial_control_actor_scope(p.district_id,p.school_id)));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('purchase_request_quotes');
    PERFORM eduos_close_to_chief_of_staff('purchase_request_quote_items');
  END IF;
END $$;
REVOKE ALL ON FUNCTION eduos_purchase_request_quote_guard(),eduos_purchase_request_quote_item_guard(),
  eduos_purchase_request_quote_complete() FROM PUBLIC;
