-- TRN-03: who rides which route. The API (POST and DELETE
-- /api/transport/routes/:routeId/riders) only lets a transport manager put a
-- learner of the route's own school on an active route at one of its stops,
-- and only revoke, never edit. Until now the database checked only that the
-- caller manages the row's school_id: direct SQL could put another school's
-- learner on a route (whose driver then sees that learner), use another
-- route's stop, or rewrite an assignment. This guard holds the API's rules:
--   insert  by the caller; an active route of the row's school; a stop on that
--           route; a learner at that school whose records aren't deleted
--   update  only revoking a current assignment, as the caller
-- Runtime UPDATE is narrowed to the revoke columns (runtime_grants).
-- Owner and superuser maintenance (DECN failover, seeding) is not checked, as in db/207.

CREATE FUNCTION eduos_transport_rider_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS DISTINCT FROM eduos_ctx_user() OR NEW.revoked_at IS NOT NULL OR NEW.revoked_by IS NOT NULL THEN
      RAISE EXCEPTION 'invalid rider insert' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM transport_routes r WHERE r.id = NEW.route_id AND r.district_id = NEW.district_id
                     AND r.school_id = NEW.school_id AND r.status = 'active') THEN
      RAISE EXCEPTION 'route not active at this school' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM transport_stops st WHERE st.id = NEW.stop_id AND st.route_id = NEW.route_id AND st.district_id = NEW.district_id) THEN
      RAISE EXCEPTION 'stop not on route' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.district_id = NEW.district_id
                     AND s.school_id = NEW.school_id AND s.records_deleted_at IS NULL) THEN
      RAISE EXCEPTION 'learner not at this school' USING ERRCODE = '23514';
    END IF;
    NEW.created_at = now();
    RETURN NEW;
  END IF;
  IF ROW(NEW.district_id, NEW.school_id, NEW.route_id, NEW.stop_id, NEW.student_id, NEW.created_by, NEW.created_at)
    IS DISTINCT FROM ROW(OLD.district_id, OLD.school_id, OLD.route_id, OLD.stop_id, OLD.student_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'immutable rider fields' USING ERRCODE = '23514';
  END IF;
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_by IS DISTINCT FROM eduos_ctx_user() THEN
    RAISE EXCEPTION 'invalid rider revoke' USING ERRCODE = '23514';
  END IF;
  NEW.revoked_at = now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_rider_guard() FROM PUBLIC;

CREATE TRIGGER transport_rider_assignments_guard BEFORE INSERT OR UPDATE ON transport_rider_assignments
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_rider_guard();
