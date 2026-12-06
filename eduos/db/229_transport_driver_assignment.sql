-- TRN-02: a transport manager (the school's principal, or the superintendent)
-- assigns, reassigns or clears a route's driver. The database enforces the same
-- rules as PUT /api/transport/routes/:routeId/driver, so direct SQL as the
-- runtime role can't do more than the API:
--   * the driver holds an active account and an active driver membership at
--     the route's school (also checked when a route is created);
--   * a retired route's driver doesn't change;
--   * the driver doesn't change while today's run is in progress. GPS, arrival
--     notices, check-ins and reunification all expect the run's driver to be
--     the route's driver until the run ends.
-- Only driver_user_id is updatable by the runtime role (runtime_grants).

-- Is p_user an active driver at p_school, asked by a transport manager of that
-- school? Roles are tested directly: this definer runs as the owner, so
-- eduos_transport_manager() (which trusts the owner) must not be called here.
CREATE FUNCTION eduos_transport_driver_eligible(p_district uuid, p_school uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_district = eduos_ctx_district()
    AND (eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school()))
    AND EXISTS (
      SELECT 1 FROM users u JOIN memberships m ON m.user_id = u.id
      WHERE u.id = p_user AND u.status = 'active' AND m.district_id = p_district AND m.school_id = p_school
        AND m.role = 'driver' AND m.status = 'active')
$$;
REVOKE ALL ON FUNCTION eduos_transport_driver_eligible(uuid, uuid, uuid) FROM PUBLIC;

-- Owner and superuser maintenance (seeding, DECN failover restore) is not
-- checked, as in db/207.
CREATE FUNCTION eduos_transport_route_driver_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.driver_user_id IS NOT DISTINCT FROM OLD.driver_user_id THEN RETURN NEW; END IF;
  IF NEW.driver_user_id IS NOT NULL AND NOT eduos_transport_driver_eligible(NEW.district_id, NEW.school_id, NEW.driver_user_id) THEN
    RAISE EXCEPTION 'driver not eligible for this school' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status <> 'active' THEN
    RAISE EXCEPTION 'route is not active' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM transport_runs x WHERE x.route_id = NEW.id AND x.district_id = NEW.district_id
      AND x.status = 'in_progress' AND x.service_date = eduos_school_today(NEW.school_id)) THEN
    RAISE EXCEPTION 'run in progress' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_route_driver_guard() FROM PUBLIC;

CREATE TRIGGER transport_routes_driver_guard BEFORE INSERT OR UPDATE OF driver_user_id ON transport_routes
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_route_driver_guard();
