-- TRN-GPS follow-up (owner, 26 December 2026, "Link the trip"): the school's principal, a vice principal acting as one
-- (src/auth.js authorityRole), or the superintendent ties a bus route to a field trip. On the trip's date, while the trip
-- is approved, that route's run takes the bus's position until 1 hour after the trip's planned return in the school's
-- time zone, or 3 hours from the run's start if that is later. Every other run keeps the 3 hours from its start
-- (src/transport-routes.js driversOpenRun). A link holds no position and no rider: only which route serves which trip.

-- The link's route must be at the trip's school; transport_routes had no key with its school in it.
ALTER TABLE transport_routes ADD CONSTRAINT transport_routes_district_school_id_key UNIQUE (district_id, school_id, id);

CREATE TABLE field_trip_buses (
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  route_id uuid NOT NULL,
  linked_by uuid NOT NULL REFERENCES users(id),
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (activity_id, route_id),
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES field_trips(district_id, school_id, activity_id),
  FOREIGN KEY (district_id, school_id, route_id) REFERENCES transport_routes(district_id, school_id, id)
);
CREATE INDEX field_trip_buses_route ON field_trip_buses(route_id);

ALTER TABLE field_trip_buses ENABLE ROW LEVEL SECURITY;
ALTER TABLE field_trip_buses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON field_trip_buses
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the school's leads, and the route's assigned driver (the server reads the link for that driver's own run).
CREATE POLICY field_trip_bus_read ON field_trip_buses AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id) OR eduos_drives_route(route_id));
-- Link and unlink: the school's leads, as themselves, while the trip is planned or approved and its date hasn't passed
-- at the school. A planned trip may be linked so the buses are set before approval; only an approved trip extends sharing.
CREATE POLICY field_trip_bus_insert ON field_trip_buses AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_program_lead(school_id) AND linked_by = eduos_ctx_user()
    AND EXISTS (SELECT 1 FROM field_trips t WHERE t.activity_id = field_trip_buses.activity_id
                  AND t.status IN ('planned', 'approved') AND t.trip_date >= eduos_school_today(t.school_id))));
CREATE POLICY field_trip_bus_delete ON field_trip_buses AS RESTRICTIVE FOR DELETE
  USING (eduos_is_table_owner() OR (eduos_program_lead(school_id)
    AND EXISTS (SELECT 1 FROM field_trips t WHERE t.activity_id = field_trip_buses.activity_id
                  AND t.status IN ('planned', 'approved') AND t.trip_date >= eduos_school_today(t.school_id))));
SELECT eduos_close_to_chief_of_staff('field_trip_buses');
