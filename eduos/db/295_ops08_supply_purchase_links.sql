-- OPS-08 slice 3: explicitly link an approved school supply request to an
-- independently initiated, submitted FIN-13 purchasing request. No price or
-- vendor is inferred from the supply list; the purchaser creates the financial
-- request through OPS-07 and then links it here. FIN-13 owns all financial states.
CREATE TABLE school_supply_purchase_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  supply_request_id uuid NOT NULL REFERENCES school_supply_requests(id),
  purchase_request_id uuid NOT NULL,
  linked_by uuid NOT NULL REFERENCES users(id),
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, purchase_request_id)
    REFERENCES purchase_requests(district_id, id),
  UNIQUE (district_id, supply_request_id),
  UNIQUE (district_id, purchase_request_id)
);
CREATE INDEX school_supply_purchase_links_recent
  ON school_supply_purchase_links(district_id, linked_at DESC);

CREATE FUNCTION eduos_school_supply_purchase_link_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s school_supply_requests; p purchase_requests; a financial_control_actions;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'school supply purchasing links are immutable and retained'
      USING ERRCODE = '23514';
  END IF;
  NEW.district_id := eduos_ctx_district();
  NEW.linked_by := eduos_ctx_user();
  NEW.linked_at := clock_timestamp();
  SELECT * INTO s FROM school_supply_requests
    WHERE district_id = NEW.district_id AND id = NEW.supply_request_id;
  SELECT * INTO p FROM purchase_requests
    WHERE district_id = NEW.district_id AND id = NEW.purchase_request_id;
  IF s.id IS NULL OR p.id IS NULL
     OR s.status <> 'approved'
     OR p.school_id IS DISTINCT FROM s.school_id
     OR p.requested_by IS DISTINCT FROM eduos_ctx_user()
     OR NOT eduos_financial_control_actor_scope(NEW.district_id, s.school_id) THEN
    RAISE EXCEPTION 'approved supply request and same-school purchaser-owned request required'
      USING ERRCODE = '23514';
  END IF;
  SELECT * INTO a FROM financial_control_actions
    WHERE district_id = NEW.district_id AND id = p.financial_control_id;
  IF a.id IS NULL OR a.action_type <> 'purchasing'
     OR a.resource_type <> 'purchase_request' OR a.resource_id <> p.id
     OR a.initiated_by <> eduos_ctx_user() OR a.status <> 'submitted'
     OR a.school_id IS DISTINCT FROM s.school_id THEN
    RAISE EXCEPTION 'linked FIN-13 purchase request must be submitted and match the school'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_school_supply_purchase_link_guard() FROM PUBLIC;
CREATE TRIGGER school_supply_purchase_links_guard
  BEFORE INSERT OR UPDATE OR DELETE ON school_supply_purchase_links
  FOR EACH ROW EXECUTE FUNCTION eduos_school_supply_purchase_link_guard();

ALTER TABLE school_supply_purchase_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_supply_purchase_links FORCE ROW LEVEL SECURITY;
CREATE POLICY school_supply_purchase_links_scope ON school_supply_purchase_links
  USING (eduos_is_table_owner() OR (
    district_id = eduos_ctx_district()
    AND EXISTS (SELECT 1 FROM school_supply_requests s
      WHERE s.district_id = school_supply_purchase_links.district_id
        AND s.id = school_supply_purchase_links.supply_request_id
        AND eduos_supply_approver(s.school_id))
    AND EXISTS (SELECT 1 FROM purchase_requests p
      WHERE p.district_id = school_supply_purchase_links.district_id
        AND p.id = school_supply_purchase_links.purchase_request_id
        AND eduos_financial_control_actor_scope(p.district_id, p.school_id))
  ))
  WITH CHECK (eduos_is_table_owner() OR (
    district_id = eduos_ctx_district()
    AND eduos_financial_control_actor_scope(district_id,
      (SELECT p.school_id FROM purchase_requests p
       WHERE p.district_id = school_supply_purchase_links.district_id
         AND p.id = school_supply_purchase_links.purchase_request_id))
  ));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('school_supply_purchase_links');
  END IF;
END $$;
