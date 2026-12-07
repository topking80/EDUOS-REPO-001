-- TRN-01 (backlog 4.1): editing and retiring a route, with history. A transport
-- manager (the school's principal, or the superintendent; RLS from db/012)
-- renames a route, changes its bus label, renames a stop or changes its time,
-- or retires the route. The database enforces the rules, so direct SQL as the
-- runtime role can do no more than the API:
--   * only name, bus label and status of a route, and name and time of a stop,
--     can be changed (runtime_grants); a stop is never added, moved or removed
--     here, and a route's school and direction never change;
--   * nothing changes on a retired route, and a route is only ever retired
--     (never reactivated: create a new route);
--   * nothing changes while today's run on the route is in progress;
--   * a route with riders still assigned is not retired, so no child is left
--     silently without a bus.
-- Every change is recorded by a trigger (what it was, what it became, who, when)
-- in an append-only table the runtime role can only read. It holds route and
-- stop names and times, never a rider. Owner and superuser maintenance (seeding,
-- DECN restore) is not checked, as in db/229.

CREATE TABLE transport_route_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  route_id uuid NOT NULL,
  stop_id uuid,
  kind text NOT NULL CHECK (kind IN ('route_edited', 'stop_edited', 'retired')),
  changes jsonb NOT NULL,
  changed_by uuid REFERENCES users(id), -- null only for owner maintenance
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, route_id) REFERENCES transport_routes(district_id, id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE INDEX transport_route_changes_route ON transport_route_changes(route_id, changed_at DESC);
ALTER TABLE transport_route_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_route_changes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON transport_route_changes
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY change_read ON transport_route_changes AS RESTRICTIVE FOR SELECT
  USING (eduos_transport_manager(school_id));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('transport_route_changes');
  END IF;
END $$;

CREATE FUNCTION eduos_transport_route_edit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NEW.name IS NOT DISTINCT FROM OLD.name AND NEW.bus_label IS NOT DISTINCT FROM OLD.bus_label AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF OLD.status <> 'active' THEN RAISE EXCEPTION 'route is not active' USING ERRCODE = '23514'; END IF;
  IF EXISTS (SELECT 1 FROM transport_runs x WHERE x.route_id = NEW.id AND x.district_id = NEW.district_id
      AND x.status = 'in_progress' AND x.service_date = eduos_school_today(NEW.school_id)) THEN
    RAISE EXCEPTION 'run in progress' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'retired' AND EXISTS (SELECT 1 FROM transport_rider_assignments a WHERE a.route_id = NEW.id AND a.district_id = NEW.district_id AND a.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'route has riders' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_route_edit_guard() FROM PUBLIC;
CREATE TRIGGER transport_routes_edit_guard BEFORE UPDATE OF name, bus_label, status ON transport_routes
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_route_edit_guard();

CREATE FUNCTION eduos_transport_stop_edit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE r transport_routes;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NEW.name IS NOT DISTINCT FROM OLD.name AND NEW.scheduled_time IS NOT DISTINCT FROM OLD.scheduled_time THEN RETURN NEW; END IF;
  SELECT * INTO r FROM transport_routes x WHERE x.id = NEW.route_id AND x.district_id = NEW.district_id;
  IF NOT FOUND OR r.status <> 'active' THEN RAISE EXCEPTION 'route is not active' USING ERRCODE = '23514'; END IF;
  IF EXISTS (SELECT 1 FROM transport_runs x WHERE x.route_id = r.id AND x.district_id = r.district_id
      AND x.status = 'in_progress' AND x.service_date = eduos_school_today(r.school_id)) THEN
    RAISE EXCEPTION 'run in progress' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_stop_edit_guard() FROM PUBLIC;
CREATE TRIGGER transport_stops_edit_guard BEFORE UPDATE OF name, scheduled_time ON transport_stops
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_stop_edit_guard();

-- The history is written by the trigger, as the owner, so no caller can skip or
-- forge it: who changed it is the session's user, whatever the caller sent.
CREATE FUNCTION eduos_transport_route_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c jsonb := '{}'; k text; stop uuid; sch uuid; rte uuid; dist uuid;
BEGIN
  IF TG_TABLE_NAME = 'transport_routes' THEN
    stop := NULL; rte := NEW.id;
    IF NEW.name IS DISTINCT FROM OLD.name THEN c := c || jsonb_build_object('name', jsonb_build_object('from', OLD.name, 'to', NEW.name)); END IF;
    IF NEW.bus_label IS DISTINCT FROM OLD.bus_label THEN c := c || jsonb_build_object('bus_label', jsonb_build_object('from', OLD.bus_label, 'to', NEW.bus_label)); END IF;
    k := CASE WHEN NEW.status IS DISTINCT FROM OLD.status THEN 'retired' ELSE 'route_edited' END;
  ELSE
    stop := NEW.id; rte := NEW.route_id;
    IF NEW.name IS DISTINCT FROM OLD.name THEN c := c || jsonb_build_object('name', jsonb_build_object('from', OLD.name, 'to', NEW.name)); END IF;
    IF NEW.scheduled_time IS DISTINCT FROM OLD.scheduled_time THEN c := c || jsonb_build_object('time', jsonb_build_object('from', OLD.scheduled_time, 'to', NEW.scheduled_time)); END IF;
    k := 'stop_edited';
  END IF;
  IF k = 'retired' THEN c := c || jsonb_build_object('status', jsonb_build_object('from', OLD.status, 'to', NEW.status)); END IF;
  IF c = '{}'::jsonb THEN RETURN NULL; END IF;
  INSERT INTO transport_route_changes(district_id, school_id, route_id, stop_id, kind, changes, changed_by)
    VALUES (NEW.district_id, NEW.school_id, rte, stop, k, c, eduos_ctx_user());
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_route_history() FROM PUBLIC;
CREATE TRIGGER transport_routes_history AFTER UPDATE OF name, bus_label, status ON transport_routes
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_route_history();
CREATE TRIGGER transport_stops_history AFTER UPDATE OF name, scheduled_time ON transport_stops
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_route_history();
