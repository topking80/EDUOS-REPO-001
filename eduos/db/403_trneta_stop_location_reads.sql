-- TRN-ETA (owner, 25 December 2026): a stop's typed latitude and longitude are read by the stop editors and by
-- nobody else, on direct SQL too. Every EduOS session is the one runtime role, so the runtime grants template stops
-- granting SELECT on transport_stops.lat/lng (column grants on the other columns) and the two readers get a
-- definer each:
--   * eduos_transport_stop_locations: the stops of the given routes, for an active principal (a vice principal
--     acting as one) at the route's school or the superintendent, the same check as eduos_transport_stop_edit.
--   * eduos_transport_arrival_distances: for the assigned driver's in-progress run today (driversOpenRun's checks),
--     each located stop with riders and its distance from the run's stored bus position. The driver's session gets
--     distances, never a stop's coordinates.
-- Writes are unchanged: managers still INSERT and UPDATE lat/lng (db/285's policies). No row or data changes.
-- History: setting, changing or clearing a stop's location is a stop_edited row whose changes say only
-- {"location": "set" | "changed" | "cleared"}; never a number. Who reads history is unchanged (db/265's change_read).

CREATE FUNCTION eduos_transport_stop_locations(p_routes uuid[]) RETURNS TABLE(stop_id uuid, lat double precision, lng double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT st.id, st.lat, st.lng
    FROM transport_stops st JOIN transport_routes r ON r.id=st.route_id AND r.district_id=st.district_id
   WHERE st.route_id=ANY(p_routes) AND st.active AND st.district_id=eduos_ctx_district()
     AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=eduos_ctx_user() AND m.district_id=r.district_id
           AND m.role=eduos_ctx_membership_role() AND m.status='active'
           AND ((eduos_ctx_role()='superintendent' AND m.role='superintendent' AND m.school_id IS NULL)
             OR (eduos_ctx_role()='principal' AND m.role IN ('principal','vice_principal') AND m.school_id=r.school_id)))
$$;
REVOKE ALL ON FUNCTION eduos_transport_stop_locations(uuid[]) FROM PUBLIC;

-- The same haversine (metres) the API used before, from the position the driver just posted for this run.
CREATE FUNCTION eduos_transport_arrival_distances(p_run uuid) RETURNS TABLE(stop_id uuid, stop_name text, metres double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT st.id, st.name,
         6371000 * 2 * atan2(sqrt(h.v), sqrt(1 - h.v))
    FROM transport_runs x
    JOIN transport_routes r ON r.id=x.route_id AND r.district_id=x.district_id
    JOIN transport_bus_positions p ON p.run_id=x.id AND p.district_id=x.district_id
    JOIN transport_stops st ON st.route_id=x.route_id AND st.district_id=x.district_id AND st.lat IS NOT NULL
    JOIN transport_rider_assignments a ON a.stop_id=st.id AND a.route_id=st.route_id AND a.district_id=st.district_id AND a.revoked_at IS NULL
    CROSS JOIN LATERAL (SELECT power(sin((st.lat - p.lat) * pi() / 180 / 2), 2)
      + cos(p.lat * pi() / 180) * cos(st.lat * pi() / 180) * power(sin((st.lng - p.lng) * pi() / 180 / 2), 2) AS v) h
   WHERE x.id=p_run AND x.district_id=eduos_ctx_district() AND eduos_drives_run(p_run)
     AND x.driver_user_id=eduos_ctx_user() AND r.driver_user_id=eduos_ctx_user() AND r.status='active'
     AND x.school_id=eduos_ctx_school() AND x.status='in_progress' AND x.service_date=eduos_school_today(x.school_id)
$$;
REVOKE ALL ON FUNCTION eduos_transport_arrival_distances(uuid) FROM PUBLIC;

-- db/352's history, plus a stop's location as one word.
CREATE OR REPLACE FUNCTION eduos_transport_route_history() RETURNS trigger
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
    -- db/216's CHECK keeps lat and lng both set or both null.
    IF (NEW.lat, NEW.lng) IS DISTINCT FROM (OLD.lat, OLD.lng) THEN
      c := c || jsonb_build_object('location', CASE WHEN OLD.lat IS NULL THEN 'set' WHEN NEW.lat IS NULL THEN 'cleared' ELSE 'changed' END);
    END IF;
    k := 'stop_edited';
  END IF;
  IF k = 'retired' THEN c := c || jsonb_build_object('status', jsonb_build_object('from', OLD.status, 'to', NEW.status)); END IF;
  IF c = '{}'::jsonb THEN RETURN NULL; END IF;
  INSERT INTO transport_route_changes(district_id, school_id, route_id, stop_id, kind, changes, changed_by, comment)
    VALUES (NEW.district_id, NEW.school_id, rte, stop, k, c, eduos_ctx_user(), eduos_transport_change_comment());
  RETURN NULL;
END $$;

DROP TRIGGER transport_stops_history ON transport_stops;
CREATE TRIGGER transport_stops_history AFTER UPDATE OF name, scheduled_time, lat, lng ON transport_stops
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_route_history();
