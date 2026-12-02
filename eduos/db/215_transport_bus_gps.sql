-- TRN-GPS. The bus's latest position during an active run, sent from the
-- assigned driver's own phone. One row per run; the latest fix overwrites the
-- previous one, so no trail is kept. Never a student id or name. Removed when
-- the run is completed and by nightly retention for anything left over.
CREATE TABLE transport_bus_positions (
  run_id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  route_id uuid NOT NULL,
  driver_user_id uuid NOT NULL REFERENCES users(id),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  accuracy_m real CHECK (accuracy_m IS NULL OR accuracy_m BETWEEN 0 AND 10000),
  heading_deg real CHECK (heading_deg IS NULL OR (heading_deg >= 0 AND heading_deg < 360)),
  speed_mps real CHECK (speed_mps IS NULL OR speed_mps BETWEEN 0 AND 100),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (district_id, run_id) REFERENCES transport_runs(district_id, id) ON DELETE CASCADE,
  FOREIGN KEY (district_id, route_id) REFERENCES transport_routes(district_id, id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
ALTER TABLE transport_bus_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_bus_positions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON transport_bus_positions
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY scope_read ON transport_bus_positions AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_drives_run(run_id)
    OR (eduos_ctx_role() IN ('principal','vice_principal') AND school_id = eduos_ctx_school())
    OR eduos_ctx_role() = 'superintendent'
    OR (eduos_ctx_role() = 'parent' AND eduos_child_rides_route(route_id)));
-- Writes: the route's current driver, for that route's in-progress run, as themselves.
CREATE POLICY scope_insert ON transport_bus_positions AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (driver_user_id = eduos_ctx_user() AND school_id = eduos_ctx_school() AND eduos_drives_route(route_id)
    AND EXISTS (SELECT 1 FROM transport_runs x WHERE x.id = transport_bus_positions.run_id AND x.route_id = transport_bus_positions.route_id
                  AND x.school_id = transport_bus_positions.school_id AND x.driver_user_id = eduos_ctx_user() AND x.status = 'in_progress')));
CREATE POLICY scope_update ON transport_bus_positions AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR driver_user_id = eduos_ctx_user())
  WITH CHECK (eduos_is_table_owner() OR (driver_user_id = eduos_ctx_user() AND school_id = eduos_ctx_school() AND eduos_drives_route(route_id)
    AND EXISTS (SELECT 1 FROM transport_runs x WHERE x.id = transport_bus_positions.run_id AND x.route_id = transport_bus_positions.route_id
                  AND x.school_id = transport_bus_positions.school_id AND x.driver_user_id = eduos_ctx_user() AND x.status = 'in_progress')));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('transport_bus_positions');
  END IF;
END $$;

CREATE FUNCTION eduos_transport_bus_position_clear() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status <> 'in_progress' THEN
    DELETE FROM transport_bus_positions WHERE run_id = NEW.id;
  END IF;
  RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION eduos_transport_bus_position_clear() FROM PUBLIC;
CREATE TRIGGER transport_runs_clear_bus_position AFTER UPDATE OF status ON transport_runs
  FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'in_progress')
  EXECUTE FUNCTION eduos_transport_bus_position_clear();

CREATE FUNCTION eduos_retention_feature_transport_gps(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); n integer := 0;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'app.district_id is required'; END IF;
  DELETE FROM transport_bus_positions b USING transport_runs x
   WHERE b.district_id = d AND x.id = b.run_id AND x.district_id = d
     AND (x.status <> 'in_progress' OR x.service_date < eduos_school_today(x.school_id) OR b.recorded_at < now() - interval '12 hours');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('transport_bus_positions', n);
END; $$;
REVOKE ALL ON FUNCTION eduos_retention_feature_transport_gps(jsonb) FROM PUBLIC;
