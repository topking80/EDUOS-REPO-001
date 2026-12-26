-- TRN-07: bus maintenance work orders. There is no fleet registry (db/199), so
-- a bus is the label a school's routes carry. A closed work order is the bus's
-- maintenance record: it is never changed or deleted.

CREATE TABLE transport_work_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  bus_label text NOT NULL CHECK(length(btrim(bus_label)) BETWEEN 1 AND 40),
  inspection_id uuid,
  title text NOT NULL CHECK(length(btrim(title)) BETWEEN 2 AND 160),
  detail text CHECK(detail IS NULL OR length(detail)<=2000),
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','done','cancelled')),
  resolution text CHECK(resolution IS NULL OR length(btrim(resolution)) BETWEEN 2 AND 2000),
  opened_by uuid NOT NULL REFERENCES users(id),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES users(id),
  closed_at timestamptz,
  CHECK((status='open')=(closed_at IS NULL) AND (closed_at IS NULL)=(closed_by IS NULL)),
  CHECK(status='open' OR resolution IS NOT NULL),
  FOREIGN KEY(district_id,school_id) REFERENCES schools(district_id,id),
  FOREIGN KEY(district_id,inspection_id) REFERENCES transport_vehicle_inspections(district_id,id)
);
CREATE INDEX transport_work_orders_school ON transport_work_orders(district_id,school_id,status,opened_at DESC);

-- The bus must be one of the school's, an inspection must be of that bus, and
-- the server's clock and the signed-in person stamp who closed it.
CREATE FUNCTION eduos_transport_work_order_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM transport_routes r WHERE r.district_id = NEW.district_id AND r.school_id = NEW.school_id AND r.bus_label = NEW.bus_label) THEN
      RAISE EXCEPTION 'work order must name one of the school''s buses' USING ERRCODE = '23514';
    END IF;
    IF NEW.inspection_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transport_vehicle_inspections i
         WHERE i.id = NEW.inspection_id AND i.school_id = NEW.school_id AND i.bus_label = NEW.bus_label) THEN
      RAISE EXCEPTION 'inspection is of another bus' USING ERRCODE = '23514';
    END IF;
    NEW.opened_at = now();
  ELSE
    NEW.closed_by = eduos_ctx_user();
    NEW.closed_at = now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_work_order_guard() FROM PUBLIC;
CREATE TRIGGER transport_work_orders_guard BEFORE INSERT OR UPDATE ON transport_work_orders
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_work_order_guard();

ALTER TABLE transport_work_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_work_orders FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('transport_work_orders');
CREATE POLICY tenant_isolation ON transport_work_orders
  USING (district_id=nullif(current_setting('app.district_id',true),'')::uuid)
  WITH CHECK (district_id=nullif(current_setting('app.district_id',true),'')::uuid);
-- eduos_transport_manager: the school's principal (a vice principal acts as
-- one, db/046) and the superintendent.
CREATE POLICY work_order_read ON transport_work_orders AS RESTRICTIVE FOR SELECT
  USING (eduos_transport_manager(school_id));
CREATE POLICY work_order_insert ON transport_work_orders AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_transport_manager(school_id) AND opened_by=eduos_ctx_user() AND status='open');
CREATE POLICY work_order_close ON transport_work_orders AS RESTRICTIVE FOR UPDATE
  USING (eduos_transport_manager(school_id) AND status='open')
  WITH CHECK (eduos_transport_manager(school_id) AND status<>'open');
