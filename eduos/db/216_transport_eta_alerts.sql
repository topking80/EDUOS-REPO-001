-- TRN-ETA. Driver-set arrival notices use active-run bus positions and route stop locations.
-- A stop's location is route data (where the bus stops), not a record of where any student is.
ALTER TABLE transport_stops
  ADD COLUMN lat double precision,
  ADD COLUMN lng double precision,
  ADD CONSTRAINT transport_stops_location_pair CHECK ((lat IS NULL) = (lng IS NULL)),
  ADD CONSTRAINT transport_stops_lat_range CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  ADD CONSTRAINT transport_stops_lng_range CHECK (lng IS NULL OR lng BETWEEN -180 AND 180);

ALTER TABLE transport_runs
  ADD COLUMN arrival_alert_minutes smallint[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT transport_runs_arrival_alert_minutes CHECK (
    cardinality(arrival_alert_minutes) <= 3
    AND array_position(arrival_alert_minutes, NULL) IS NULL
    AND 1 <= ALL(arrival_alert_minutes) AND 30 >= ALL(arrival_alert_minutes));

CREATE TABLE transport_arrival_alerts (
  run_id uuid NOT NULL,
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  route_id uuid NOT NULL,
  stop_id uuid NOT NULL,
  minutes smallint NOT NULL CHECK (minutes BETWEEN 1 AND 30),
  fired_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, stop_id, minutes),
  FOREIGN KEY (district_id, run_id) REFERENCES transport_runs(district_id, id) ON DELETE CASCADE,
  FOREIGN KEY (district_id, route_id) REFERENCES transport_routes(district_id, id),
  FOREIGN KEY (district_id, stop_id) REFERENCES transport_stops(district_id, id),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
ALTER TABLE transport_arrival_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_arrival_alerts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON transport_arrival_alerts
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY scope_read ON transport_arrival_alerts AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_drives_run(run_id)
    OR (eduos_ctx_role() IN ('principal','vice_principal') AND school_id = eduos_ctx_school())
    OR eduos_ctx_role() = 'superintendent');
CREATE POLICY scope_insert ON transport_arrival_alerts AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (school_id = eduos_ctx_school() AND eduos_drives_route(route_id)
    AND EXISTS (SELECT 1 FROM transport_runs x WHERE x.id=run_id AND x.route_id=transport_arrival_alerts.route_id
      AND x.school_id=transport_arrival_alerts.school_id AND x.driver_user_id=eduos_ctx_user() AND x.status='in_progress'
      AND transport_arrival_alerts.minutes = ANY(x.arrival_alert_minutes))
    AND EXISTS (SELECT 1 FROM transport_stops st WHERE st.id=transport_arrival_alerts.stop_id AND st.route_id=transport_arrival_alerts.route_id)));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('transport_arrival_alerts');
  END IF;
END $$;

ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS transport_arrival_alerts_enabled boolean NOT NULL DEFAULT true;

CREATE FUNCTION eduos_transport_arrival_recipients(p_run uuid, p_stop uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT l.user_id
    FROM transport_runs x
    JOIN transport_rider_assignments a ON a.district_id=x.district_id AND a.route_id=x.route_id
      AND a.stop_id=p_stop AND a.revoked_at IS NULL
    JOIN student_user_links l ON l.district_id=x.district_id AND l.student_id=a.student_id
      AND l.status='active' AND l.relationship IN ('parent','guardian')
    LEFT JOIN user_preferences up ON up.district_id=x.district_id AND up.user_id=l.user_id
   WHERE x.id=p_run AND x.district_id=eduos_ctx_district() AND x.status='in_progress'
     AND eduos_drives_run(p_run) AND a.district_id=eduos_ctx_district()
     AND l.district_id=eduos_ctx_district() AND (up.transport_arrival_alerts_enabled IS DISTINCT FROM false)
$$;
REVOKE ALL ON FUNCTION eduos_transport_arrival_recipients(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION eduos_retention_feature_transport_eta(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); n integer := 0;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'app.district_id is required'; END IF;
  DELETE FROM transport_arrival_alerts a USING transport_runs x
   WHERE a.district_id=d AND x.id=a.run_id AND x.district_id=d
     AND (x.status <> 'in_progress' OR x.service_date < eduos_school_today(x.school_id));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('transport_arrival_alerts', n);
END; $$;
REVOKE ALL ON FUNCTION eduos_retention_feature_transport_eta(jsonb) FROM PUBLIC;
