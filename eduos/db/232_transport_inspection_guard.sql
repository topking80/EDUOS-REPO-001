-- TRN-07: a vehicle inspection is a record of today's check of the route's bus.
-- The API stamps the school's own date, the route's bus label and the server
-- clock; the database took whatever a direct INSERT sent. A driver could store
-- a passing pre-trip for tomorrow and start tomorrow's run (db/199's gate looks
-- for a same-day pre-trip) without inspecting the bus. This guard holds the
-- API's values:
--   service_date  the school's today (eduos_school_today)
--   bus_label     the active route's own label, at the row's school
--   created_at    now()
-- Owner and superuser maintenance is not checked, as in db/207.

CREATE FUNCTION eduos_transport_inspection_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NEW.service_date IS DISTINCT FROM eduos_school_today(NEW.school_id) THEN
    RAISE EXCEPTION 'inspection must be for today' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM transport_routes r WHERE r.id = NEW.route_id AND r.district_id = NEW.district_id
                   AND r.school_id = NEW.school_id AND r.status = 'active' AND r.bus_label = NEW.bus_label) THEN
    RAISE EXCEPTION 'inspection must name the route''s bus' USING ERRCODE = '23514';
  END IF;
  NEW.created_at = now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_inspection_guard() FROM PUBLIC;

CREATE TRIGGER transport_vehicle_inspections_guard BEFORE INSERT ON transport_vehicle_inspections
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_inspection_guard();
