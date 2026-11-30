-- D-01: append-only, route-scoped vehicle inspections for bus drivers.
-- Bus labels are captured from the assigned route; no fleet registry or GPS is added.
ALTER TABLE transport_runs ADD CONSTRAINT transport_runs_inspection_identity
  UNIQUE(district_id,id,route_id,driver_user_id);

CREATE TABLE transport_vehicle_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  route_id uuid NOT NULL,
  run_id uuid,
  driver_user_id uuid NOT NULL REFERENCES users(id),
  bus_label text NOT NULL CHECK(length(btrim(bus_label)) BETWEEN 1 AND 40),
  service_date date NOT NULL,
  inspection_type text NOT NULL CHECK(inspection_type IN ('pre_trip','post_trip')),
  result text NOT NULL CHECK(result IN ('pass','needs_attention','out_of_service')),
  checks jsonb NOT NULL CHECK(
    jsonb_typeof(checks)='object'
    AND checks - ARRAY['brakes','tires','lights','mirrors','horn','doors','lift','emergency_equipment','cleanliness'] = '{}'::jsonb
    AND checks ?& ARRAY['brakes','tires','lights','mirrors','horn','doors','lift','emergency_equipment','cleanliness']
    AND jsonb_typeof(checks->'brakes')='boolean'
    AND jsonb_typeof(checks->'tires')='boolean'
    AND jsonb_typeof(checks->'lights')='boolean'
    AND jsonb_typeof(checks->'mirrors')='boolean'
    AND jsonb_typeof(checks->'horn')='boolean'
    AND jsonb_typeof(checks->'doors')='boolean'
    AND jsonb_typeof(checks->'lift')='boolean'
    AND jsonb_typeof(checks->'emergency_equipment')='boolean'
    AND jsonb_typeof(checks->'cleanliness')='boolean'
  ),
  notes text CHECK(notes IS NULL OR length(notes)<=500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK((inspection_type='pre_trip' AND run_id IS NULL) OR (inspection_type='post_trip' AND run_id IS NOT NULL)),
  CHECK(result='pass' OR length(btrim(coalesce(notes,'')))>0),
  CHECK(
    (result='pass' AND checks->'brakes'='true'::jsonb AND checks->'tires'='true'::jsonb
      AND checks->'lights'='true'::jsonb AND checks->'mirrors'='true'::jsonb AND checks->'horn'='true'::jsonb
      AND checks->'doors'='true'::jsonb AND checks->'lift'='true'::jsonb
      AND checks->'emergency_equipment'='true'::jsonb AND checks->'cleanliness'='true'::jsonb)
    OR (result='needs_attention' AND checks->'brakes'='true'::jsonb AND checks->'tires'='true'::jsonb
      AND checks->'lights'='true'::jsonb AND checks->'mirrors'='true'::jsonb AND checks->'horn'='true'::jsonb
      AND checks->'doors'='true'::jsonb AND checks->'lift'='true'::jsonb
      AND checks->'emergency_equipment'='true'::jsonb AND checks->'cleanliness'='false'::jsonb)
    OR (result='out_of_service' AND (
      checks->'brakes'='false'::jsonb OR checks->'tires'='false'::jsonb OR checks->'lights'='false'::jsonb
      OR checks->'mirrors'='false'::jsonb OR checks->'horn'='false'::jsonb OR checks->'doors'='false'::jsonb
      OR checks->'lift'='false'::jsonb OR checks->'emergency_equipment'='false'::jsonb))
  ),
  UNIQUE(district_id,id),
  FOREIGN KEY(district_id,route_id) REFERENCES transport_routes(district_id,id),
  FOREIGN KEY(district_id,run_id,route_id,driver_user_id)
    REFERENCES transport_runs(district_id,id,route_id,driver_user_id),
  FOREIGN KEY(district_id,school_id) REFERENCES schools(district_id,id)
);
CREATE INDEX transport_vehicle_inspections_route_date
  ON transport_vehicle_inspections(district_id,route_id,service_date,created_at DESC);
ALTER TABLE transport_vehicle_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_vehicle_inspections FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('transport_vehicle_inspections');
CREATE POLICY tenant_isolation ON transport_vehicle_inspections
  USING (district_id=nullif(current_setting('app.district_id',true),'')::uuid)
  WITH CHECK (district_id=nullif(current_setting('app.district_id',true),'')::uuid);
CREATE POLICY scope_read ON transport_vehicle_inspections AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner()
    OR eduos_ctx_role()='superintendent'
    OR (school_id=eduos_ctx_school() AND (
      (driver_user_id=eduos_ctx_user() AND eduos_drives_route(route_id))
      OR eduos_transport_manager(school_id)
    )));
CREATE POLICY scope_insert ON transport_vehicle_inspections AS RESTRICTIVE FOR INSERT
  WITH CHECK (driver_user_id=eduos_ctx_user() AND school_id=eduos_ctx_school()
    AND eduos_ctx_role()='driver' AND eduos_drives_route(route_id)
    AND (inspection_type='pre_trip' OR EXISTS(
      SELECT 1 FROM transport_runs x WHERE x.id=run_id AND x.status='completed'
    )));
CREATE TRIGGER transport_vehicle_inspections_append_only
  BEFORE UPDATE OR DELETE ON transport_vehicle_inspections
  FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

-- Enforce the pre-trip gate again at the database boundary. API validation is
-- not the security boundary: even a direct runtime-role INSERT cannot start a
-- route without a same-service-day inspection, or override an out-of-service
-- result by submitting a second checklist.
DROP POLICY scope_insert ON transport_runs;
CREATE POLICY scope_insert ON transport_runs AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner()
    OR (eduos_ctx_role()='driver' AND school_id=eduos_ctx_school()
      AND driver_user_id=eduos_ctx_user() AND eduos_drives_route(route_id)
      AND EXISTS (
        SELECT 1 FROM transport_vehicle_inspections i
        WHERE i.route_id=transport_runs.route_id
          AND i.driver_user_id=transport_runs.driver_user_id
          AND i.service_date=transport_runs.service_date
          AND i.inspection_type='pre_trip'
      )
      AND NOT EXISTS (
        SELECT 1 FROM transport_vehicle_inspections i
        WHERE i.route_id=transport_runs.route_id
          AND i.driver_user_id=transport_runs.driver_user_id
          AND i.service_date=transport_runs.service_date
          AND i.inspection_type='pre_trip' AND i.result='out_of_service'
      )));
