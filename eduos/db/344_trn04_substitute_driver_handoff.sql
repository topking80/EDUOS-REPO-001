-- TRN-04: cover one school day without changing the permanent driver or GPS permissions.
CREATE TABLE transport_substitute_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  route_id uuid NOT NULL,
  shift_id uuid NOT NULL,
  substitute_user_id uuid NOT NULL REFERENCES users(id),
  service_date date NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended','revoked')),
  notes text CHECK (length(btrim(notes)) > 0 AND length(notes) <= 500),
  handed_off_by uuid NOT NULL REFERENCES users(id),
  handed_off_at timestamptz NOT NULL DEFAULT now(),
  ended_by uuid REFERENCES users(id),
  ended_at timestamptz,
  FOREIGN KEY (district_id,route_id) REFERENCES transport_routes(district_id,id),
  FOREIGN KEY (district_id,shift_id,school_id) REFERENCES coverage_shifts(district_id,id,school_id),
  CHECK ((status='active') = (ended_by IS NULL) AND (status='active') = (ended_at IS NULL)),
  CHECK (ended_at >= handed_off_at AND ended_at <= now())
);
CREATE UNIQUE INDEX transport_substitute_day ON transport_substitute_handoffs(district_id,route_id,service_date)
  WHERE status='active';
CREATE INDEX transport_substitute_driver ON transport_substitute_handoffs(district_id,substitute_user_id);

CREATE FUNCTION eduos_handoff_manager(p_school uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT eduos_transport_manager(p_school) AND EXISTS (
    SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.district_id=eduos_ctx_district() AND m.user_id=eduos_ctx_user()
      AND m.status='active' AND u.status='active' AND m.role=eduos_ctx_membership_role()
      AND ((eduos_ctx_role()='principal' AND m.role IN ('principal','vice_principal') AND m.school_id=p_school)
        OR (eduos_ctx_role()='superintendent' AND m.role='superintendent')))
$$;
REVOKE ALL ON FUNCTION eduos_handoff_manager(uuid) FROM PUBLIC;

CREATE FUNCTION eduos_transport_substitute_active(p_route uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_ctx_role()='driver' AND eduos_ctx_membership_role()='driver' AND EXISTS (
    SELECT 1 FROM transport_substitute_handoffs h
    JOIN transport_routes r ON r.id=h.route_id AND r.school_id=h.school_id
    JOIN coverage_shifts s ON s.id=h.shift_id AND s.substitute_user_id=h.substitute_user_id
    JOIN memberships m ON m.user_id=h.substitute_user_id AND m.school_id=h.school_id AND m.district_id=h.district_id
    WHERE h.district_id=eduos_ctx_district() AND h.school_id=eduos_ctx_school()
      AND h.route_id=p_route AND h.substitute_user_id=eduos_ctx_user() AND h.status='active'
      AND h.service_date=eduos_school_today(h.school_id) AND s.shift_date=h.service_date
      AND s.status='assigned' AND s.role_needed='bus_driver' AND r.status='active'
      AND m.role='driver' AND m.status='active'
      AND eduos_coverage_eligible(h.substitute_user_id,h.school_id,'bus_driver'))
$$;
REVOKE ALL ON FUNCTION eduos_transport_substitute_active(uuid) FROM PUBLIC;

ALTER TABLE transport_substitute_handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_substitute_handoffs FORCE ROW LEVEL SECURITY;
SELECT eduos_close_to_chief_of_staff('transport_substitute_handoffs');
CREATE POLICY tenant_isolation ON transport_substitute_handoffs
  USING (eduos_is_table_owner() OR district_id=eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id=eduos_ctx_district());
CREATE POLICY scope_read ON transport_substitute_handoffs AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_handoff_manager(school_id)
    OR (substitute_user_id=eduos_ctx_user() AND status='active' AND service_date=eduos_school_today(school_id)
        AND eduos_transport_substitute_active(route_id)));
CREATE POLICY scope_insert ON transport_substitute_handoffs AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_handoff_manager(school_id)
    AND handed_off_by=eduos_ctx_user() AND handed_off_at=now() AND status='active'
    AND eduos_transport_driver_eligible(district_id,school_id,substitute_user_id)
    AND eduos_coverage_eligible(substitute_user_id,school_id,'bus_driver')
    AND eduos_coverage_note_issue(school_id,notes) IS NULL
    AND EXISTS (SELECT 1 FROM coverage_shifts s WHERE s.id=shift_id AND s.status='assigned'
      AND s.role_needed='bus_driver' AND s.shift_date=service_date
      AND s.substitute_user_id=transport_substitute_handoffs.substitute_user_id)
    AND EXISTS (SELECT 1 FROM transport_routes r WHERE r.id=route_id AND r.status='active'
      AND r.school_id=transport_substitute_handoffs.school_id)));
CREATE POLICY scope_update ON transport_substitute_handoffs AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_handoff_manager(school_id) AND status='active'))
  WITH CHECK (eduos_is_table_owner() OR (eduos_handoff_manager(school_id)
    AND status IN ('ended','revoked') AND ended_by=eduos_ctx_user()));

-- Serialize both sides of the start/end race. Recheck access after waiting for the lock.
CREATE FUNCTION eduos_transport_handoff_run_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('transport-run:' || NEW.route_id,0));
  IF TG_TABLE_NAME='transport_runs' THEN
    IF TG_OP='UPDATE' THEN
      IF OLD.status='completed' AND NEW.status='in_progress' THEN
        RAISE EXCEPTION 'run already completed' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    IF NOT eduos_drives_route(NEW.route_id) AND NOT
        (NEW.service_date=eduos_school_today(NEW.school_id) AND eduos_transport_substitute_active(NEW.route_id)) THEN
      RAISE EXCEPTION 'route not assigned' USING ERRCODE='42501';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM transport_runs x WHERE x.route_id=NEW.route_id
      AND x.service_date=NEW.service_date AND x.status='in_progress') THEN
    RAISE EXCEPTION 'run in progress' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_handoff_run_guard() FROM PUBLIC;
CREATE TRIGGER transport_handoff_guard BEFORE INSERT OR UPDATE ON transport_substitute_handoffs
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_handoff_run_guard();
CREATE TRIGGER transport_start_guard BEFORE INSERT OR UPDATE OF status ON transport_runs
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_handoff_run_guard();

-- db/046 gives ordinary drivers school-wide route metadata. Pool drivers and former
-- substitutes must see only their permanent routes and today's live coverage.
CREATE FUNCTION eduos_transport_is_substitute() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_ctx_role()='driver' AND (
    EXISTS (SELECT 1 FROM substitute_pool_members WHERE district_id=eduos_ctx_district()
      AND user_id=eduos_ctx_user() AND 'bus_driver'=ANY(coverage_roles))
    OR EXISTS (SELECT 1 FROM transport_substitute_handoffs WHERE district_id=eduos_ctx_district()
      AND substitute_user_id=eduos_ctx_user()))
$$;
REVOKE ALL ON FUNCTION eduos_transport_is_substitute() FROM PUBLIC;
CREATE POLICY substitute_scope ON transport_routes AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR NOT (SELECT eduos_transport_is_substitute()) OR eduos_drives_route(id) OR eduos_transport_substitute_active(id));
CREATE POLICY substitute_scope ON transport_stops AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR NOT (SELECT eduos_transport_is_substitute()) OR eduos_drives_route(route_id) OR eduos_transport_substitute_active(route_id));
CREATE POLICY substitute_scope ON transport_runs AS RESTRICTIVE
  USING (eduos_is_table_owner() OR NOT (SELECT eduos_transport_is_substitute()) OR eduos_drives_route(route_id)
    OR (service_date=eduos_school_today(school_id) AND eduos_transport_substitute_active(route_id)))
  WITH CHECK (eduos_is_table_owner() OR NOT (SELECT eduos_transport_is_substitute()) OR eduos_drives_route(route_id)
    OR (service_date=eduos_school_today(school_id) AND eduos_transport_substitute_active(route_id)
        AND cardinality(arrival_alert_minutes)=0));

ALTER POLICY scope_read ON transport_rider_assignments USING (
  eduos_is_table_owner() OR eduos_staff_can_see_student(school_id,student_id)
  OR (eduos_ctx_role()='vice_principal' AND school_id=eduos_ctx_school())
  OR (eduos_ctx_role()='driver' AND school_id=eduos_ctx_school() AND eduos_drives_route(route_id))
  OR eduos_is_linked_student(student_id)
  OR (revoked_at IS NULL AND school_id=eduos_ctx_school() AND eduos_transport_substitute_active(route_id)));

-- Return only manifest fields. The substitute gets no general student record access.
CREATE FUNCTION eduos_substitute_riders(p_routes uuid[])
RETURNS TABLE(route_id uuid,student_id uuid,stop_id uuid,display_name text,grade_level text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.route_id,a.student_id,a.stop_id,s.display_name,s.grade_level
    FROM transport_rider_assignments a JOIN students s ON s.id=a.student_id AND s.school_id=a.school_id
    WHERE eduos_ctx_role()='driver' AND a.district_id=eduos_ctx_district() AND a.school_id=eduos_ctx_school() AND a.revoked_at IS NULL
      AND a.route_id=ANY(p_routes) AND eduos_transport_substitute_active(a.route_id) AND NOT eduos_drives_route(a.route_id)
$$;
REVOKE ALL ON FUNCTION eduos_substitute_riders(uuid[]) FROM PUBLIC;

-- GPS and ETA also call eduos_drives_run. Only check-ins use temporary coverage.
CREATE OR REPLACE FUNCTION eduos_drives_run(p_run uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT eduos_ctx_role()='driver' AND EXISTS(SELECT 1 FROM transport_runs x
    WHERE x.id=p_run AND x.district_id=eduos_ctx_district() AND x.driver_user_id=eduos_ctx_user()
      AND (NOT eduos_transport_is_substitute() OR eduos_drives_route(x.route_id)))
$$;
REVOKE ALL ON FUNCTION eduos_drives_run(uuid) FROM PUBLIC;

-- The run's restrictive policy rechecks the service date and live assignment.
ALTER POLICY scope_read ON transport_checkins USING (
  eduos_is_table_owner() OR eduos_staff_can_see_student(school_id,student_id)
  OR (eduos_ctx_role()='vice_principal' AND school_id=eduos_ctx_school())
  OR eduos_is_linked_student(student_id) OR eduos_drives_run(run_id)
  OR (eduos_ctx_role()='driver' AND school_id=eduos_ctx_school() AND EXISTS (
    SELECT 1 FROM transport_runs x WHERE x.id=run_id AND x.driver_user_id=eduos_ctx_user()
      AND eduos_transport_substitute_active(x.route_id))));
ALTER POLICY scope_insert ON transport_checkins WITH CHECK (
  eduos_is_table_owner() OR (recorded_by=eduos_ctx_user() AND school_id=eduos_ctx_school()
    AND (eduos_ctx_role()='principal' OR eduos_drives_run(run_id) OR EXISTS (
      SELECT 1 FROM transport_runs x WHERE x.id=run_id AND x.driver_user_id=eduos_ctx_user()
        AND eduos_transport_substitute_active(x.route_id)))));

-- Preserve db/199's driver-specific pre-trip gate. GPS still uses eduos_drives_route alone.
ALTER POLICY scope_read ON transport_vehicle_inspections
  USING (eduos_is_table_owner()
    OR eduos_ctx_role()='superintendent'
    OR (school_id=eduos_ctx_school() AND (
      (driver_user_id=eduos_ctx_user() AND (eduos_drives_route(route_id) OR (service_date=eduos_school_today(school_id) AND eduos_transport_substitute_active(route_id))))
      OR eduos_transport_manager(school_id)
    )));
ALTER POLICY scope_insert ON transport_vehicle_inspections
  WITH CHECK (driver_user_id=eduos_ctx_user() AND school_id=eduos_ctx_school()
    AND eduos_ctx_role()='driver' AND (eduos_drives_route(route_id) OR (service_date=eduos_school_today(school_id) AND eduos_transport_substitute_active(route_id)))
    AND (inspection_type='pre_trip' OR EXISTS(
      SELECT 1 FROM transport_runs x WHERE x.id=run_id AND x.status='completed'
    )));
ALTER POLICY scope_insert ON transport_runs
  WITH CHECK (eduos_is_table_owner()
    OR (eduos_ctx_role()='driver' AND school_id=eduos_ctx_school()
      AND driver_user_id=eduos_ctx_user() AND (eduos_drives_route(route_id) OR (service_date=eduos_school_today(school_id) AND eduos_transport_substitute_active(route_id)))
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
