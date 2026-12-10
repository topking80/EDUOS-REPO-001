-- OPS-07d: immutable supplier quote and line-item capture before FIN-13 approval.
CREATE TABLE purchase_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  request_id uuid NOT NULL,
  vendor_id uuid NOT NULL,
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total_cents bigint NOT NULL CHECK (total_cents BETWEEN 1 AND 1000000000000),
  captured_by uuid NOT NULL REFERENCES users(id),
  captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, request_id) REFERENCES purchase_requests(district_id,id),
  FOREIGN KEY (district_id, request_id, vendor_id) REFERENCES purchase_request_vendor_links(district_id,request_id,vendor_id),
  UNIQUE (district_id, request_id),
  UNIQUE (district_id, id)
);
CREATE TABLE purchase_quote_line_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  quote_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 1 AND 100),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 200),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  unit_price_cents bigint NOT NULL CHECK (unit_price_cents BETWEEN 1 AND 1000000000000),
  line_total_cents bigint GENERATED ALWAYS AS (quantity::bigint * unit_price_cents) STORED,
  FOREIGN KEY (district_id, quote_id) REFERENCES purchase_quotes(district_id,id),
  UNIQUE (district_id, quote_id, position),
  CHECK (quantity::bigint * unit_price_cents <= 1000000000000)
);
CREATE INDEX purchase_quote_line_items_order ON purchase_quote_line_items(district_id,quote_id,position);

CREATE FUNCTION eduos_purchase_quote_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $function$
DECLARE p purchase_requests; v purchase_request_vendor_links; a financial_control_actions;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'purchase quotes are immutable and retained' USING ERRCODE='23514';
  END IF;
  NEW.district_id := eduos_ctx_district();
  NEW.captured_by := eduos_ctx_user();
  NEW.captured_at := clock_timestamp();
  SELECT * INTO p FROM purchase_requests
    WHERE district_id=NEW.district_id AND id=NEW.request_id;
  SELECT * INTO v FROM purchase_request_vendor_links
    WHERE district_id=NEW.district_id AND request_id=NEW.request_id;
  IF p.id IS NULL OR v.request_id IS NULL
     OR NOT eduos_financial_control_actor_scope(p.district_id,p.school_id) THEN
    RAISE EXCEPTION 'scoped request with selected vendor required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO a FROM financial_control_actions
    WHERE district_id=p.district_id AND id=p.financial_control_id;
  IF a.id IS NULL OR a.status <> 'submitted'
     OR NEW.vendor_id IS DISTINCT FROM v.vendor_id
     OR NEW.currency IS DISTINCT FROM p.currency
     OR NEW.total_cents IS DISTINCT FROM p.amount_cents THEN
    RAISE EXCEPTION 'quote must match selected vendor, submitted request amount and currency' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION eduos_purchase_quote_guard() FROM PUBLIC;
CREATE TRIGGER purchase_quotes_guard BEFORE INSERT OR UPDATE OR DELETE ON purchase_quotes
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_quote_guard();

CREATE FUNCTION eduos_purchase_quote_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $function$
DECLARE q purchase_quotes;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'purchase quote line items are immutable and retained' USING ERRCODE='23514';
  END IF;
  NEW.district_id := eduos_ctx_district();
  SELECT * INTO q FROM purchase_quotes WHERE district_id=NEW.district_id AND id=NEW.quote_id;
  IF q.id IS NULL OR NOT EXISTS (
    SELECT 1 FROM purchase_requests p
     WHERE p.district_id=q.district_id AND p.id=q.request_id
       AND eduos_financial_control_actor_scope(p.district_id,p.school_id)
  ) THEN
    RAISE EXCEPTION 'purchase quote line scope denied' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION eduos_purchase_quote_line_guard() FROM PUBLIC;
CREATE TRIGGER purchase_quote_line_items_guard BEFORE INSERT OR UPDATE OR DELETE ON purchase_quote_line_items
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_quote_line_guard();

CREATE FUNCTION eduos_purchase_quote_total_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $function$
DECLARE q purchase_quotes; item_total bigint; request_total bigint;
BEGIN
  IF TG_TABLE_NAME = 'purchase_quotes' THEN
    SELECT * INTO q FROM purchase_quotes WHERE district_id=NEW.district_id AND id=NEW.id;
  ELSE
    SELECT * INTO q FROM purchase_quotes WHERE district_id=NEW.district_id AND id=NEW.quote_id;
  END IF;
  IF q.id IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(sum(line_total_cents),0) INTO item_total
    FROM purchase_quote_line_items WHERE district_id=q.district_id AND quote_id=q.id;
  SELECT amount_cents INTO request_total FROM purchase_requests
    WHERE district_id=q.district_id AND id=q.request_id;
  IF item_total <> q.total_cents OR item_total <> request_total THEN
    RAISE EXCEPTION 'quote line-item total must equal the request amount' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION eduos_purchase_quote_total_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER purchase_quotes_total_check
  AFTER INSERT ON purchase_quotes DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_quote_total_check();
CREATE CONSTRAINT TRIGGER purchase_quote_line_total_check
  AFTER INSERT ON purchase_quote_line_items DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_quote_total_check();

ALTER TABLE purchase_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_quotes FORCE ROW LEVEL SECURITY;
CREATE POLICY purchase_quotes_scope ON purchase_quotes
  USING (eduos_is_table_owner() OR (district_id=eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM purchase_requests p WHERE p.district_id=purchase_quotes.district_id
      AND p.id=purchase_quotes.request_id AND eduos_financial_control_actor_scope(p.district_id,p.school_id))))
  WITH CHECK (eduos_is_table_owner() OR (district_id=eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM purchase_requests p WHERE p.district_id=purchase_quotes.district_id
      AND p.id=purchase_quotes.request_id AND eduos_financial_control_actor_scope(p.district_id,p.school_id))));
ALTER TABLE purchase_quote_line_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_quote_line_items FORCE ROW LEVEL SECURITY;
CREATE POLICY purchase_quote_line_items_scope ON purchase_quote_line_items
  USING (eduos_is_table_owner() OR (district_id=eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM purchase_quotes q JOIN purchase_requests p
      ON p.district_id=q.district_id AND p.id=q.request_id
     WHERE q.district_id=purchase_quote_line_items.district_id
       AND q.id=purchase_quote_line_items.quote_id
       AND eduos_financial_control_actor_scope(p.district_id,p.school_id))))
  WITH CHECK (eduos_is_table_owner() OR (district_id=eduos_ctx_district() AND EXISTS (
    SELECT 1 FROM purchase_quotes q JOIN purchase_requests p
      ON p.district_id=q.district_id AND p.id=q.request_id
     WHERE q.district_id=purchase_quote_line_items.district_id
       AND q.id=purchase_quote_line_items.quote_id
       AND eduos_financial_control_actor_scope(p.district_id,p.school_id))));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('purchase_quotes');
    PERFORM eduos_close_to_chief_of_staff('purchase_quote_line_items');
  END IF;
END $$;
