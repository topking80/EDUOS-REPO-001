-- OPS-07c: immutable link from a purchasing request to an active district supplier.
CREATE TABLE purchase_request_vendor_links (
  request_id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  vendor_id uuid NOT NULL,
  selected_by uuid NOT NULL REFERENCES users(id),
  selected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, request_id) REFERENCES purchase_requests(district_id, id),
  FOREIGN KEY (district_id, vendor_id) REFERENCES procurement_vendors(district_id, id),
  UNIQUE (district_id, request_id, vendor_id)
);
CREATE INDEX purchase_request_vendor_links_vendor
  ON purchase_request_vendor_links(district_id, vendor_id, selected_at DESC);

CREATE FUNCTION eduos_purchase_request_vendor_link_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $function$
DECLARE p purchase_requests; v procurement_vendors; a financial_control_actions;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'purchase request vendor links are immutable and retained' USING ERRCODE = '23514';
  END IF;
  NEW.district_id := eduos_ctx_district();
  NEW.selected_by := eduos_ctx_user();
  NEW.selected_at := clock_timestamp();
  IF NEW.district_id IS NULL OR NEW.selected_by IS NULL THEN
    RAISE EXCEPTION 'purchase request vendor link actor required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO p FROM purchase_requests
   WHERE district_id = NEW.district_id AND id = NEW.request_id;
  SELECT * INTO v FROM procurement_vendors
   WHERE district_id = NEW.district_id AND id = NEW.vendor_id;
  IF v.id IS NULL OR v.status <> 'active' OR p.id IS NULL
     OR NOT eduos_financial_control_actor_scope(p.district_id, p.school_id) THEN
    RAISE EXCEPTION 'active same-district vendor and scoped purchase request required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM financial_control_actions
   WHERE district_id = p.district_id AND id = p.financial_control_id;
  IF a.id IS NULL OR a.terms->>'vendorId' IS DISTINCT FROM NEW.vendor_id::text
     OR p.vendor_name IS DISTINCT FROM v.name THEN
    RAISE EXCEPTION 'vendor link must match immutable FIN-13 purchase terms' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION eduos_purchase_request_vendor_link_guard() FROM PUBLIC;
CREATE TRIGGER purchase_request_vendor_links_guard
  BEFORE INSERT OR UPDATE OR DELETE ON purchase_request_vendor_links
  FOR EACH ROW EXECUTE FUNCTION eduos_purchase_request_vendor_link_guard();

ALTER TABLE purchase_request_vendor_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_request_vendor_links FORCE ROW LEVEL SECURITY;
CREATE POLICY purchase_request_vendor_links_scope ON purchase_request_vendor_links
  USING (eduos_is_table_owner() OR (district_id = eduos_ctx_district()
    AND EXISTS (SELECT 1 FROM purchase_requests p
      WHERE p.district_id = purchase_request_vendor_links.district_id
        AND p.id = purchase_request_vendor_links.request_id
        AND eduos_financial_control_actor_scope(p.district_id, p.school_id))))
  WITH CHECK (eduos_is_table_owner() OR (district_id = eduos_ctx_district()
    AND EXISTS (SELECT 1 FROM purchase_requests p
      WHERE p.district_id = purchase_request_vendor_links.district_id
        AND p.id = purchase_request_vendor_links.request_id
        AND eduos_financial_control_actor_scope(p.district_id, p.school_id))));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('purchase_request_vendor_links');
  END IF;
END $$;
