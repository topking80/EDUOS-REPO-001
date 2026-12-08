-- TRN-01 slice 2 (owner decision, 7 December): no run-level substitute
-- handoff; instead a coverage audit before routes and drivers are confirmed,
-- so no rider is missed. For a school and an ISO weekday, a route with riders
-- is uncovered when it has no assigned driver who is still an active driver at
-- the school, or no approved outline for that weekday whose driver is still
-- eligible; a stop with riders is uncovered when it has no time. Everything is
-- computed when asked, so a driver who leaves or a rider added later shows up
-- without any row changing. Counts only: no rider is named.
--
-- The district confirms a route's driver for a weekday by approving its outline
-- (db/239). That approval is now refused while the route itself has a gap
-- (no driver, or a stop with riders and no time); the missing outline is the
-- one being approved. The API makes the same check first.
--
-- SECURITY INVOKER: the caller's own row-level security decides what is
-- counted, so this reads nothing the caller couldn't already read. Only the
-- school's principal (or vice principal) and the superintendent may ask.
CREATE FUNCTION eduos_transport_coverage_gaps(p_school uuid, p_weekday smallint)
RETURNS TABLE (route_id uuid, stop_id uuid, gap text, riders integer)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $fn$
BEGIN
  IF NOT (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
          OR (eduos_ctx_role() = 'principal' AND p_school = eduos_ctx_school())) THEN
    RAISE EXCEPTION 'not a transport manager for this school' USING ERRCODE = '42501';
  END IF;
  IF p_weekday IS NULL OR p_weekday NOT BETWEEN 1 AND 7 THEN
    RAISE EXCEPTION 'weekday must be 1 (Monday) to 7 (Sunday)' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH a AS (  -- live riders; a learner whose records were deleted needs no bus
    SELECT x.route_id, x.stop_id FROM transport_rider_assignments x
     WHERE x.district_id = eduos_ctx_district() AND x.school_id = p_school AND x.revoked_at IS NULL
       AND EXISTS (SELECT 1 FROM students st WHERE st.id = x.student_id AND st.district_id = x.district_id AND st.records_deleted_at IS NULL)
  ), r AS (
    SELECT x.id, x.district_id, x.school_id, x.driver_user_id, (SELECT count(*)::int FROM a WHERE a.route_id = x.id) AS n
      FROM transport_routes x
     WHERE x.district_id = eduos_ctx_district() AND x.school_id = p_school AND x.status = 'active'
  )
  SELECT r.id, NULL::uuid, 'no_driver'::text, r.n FROM r
   WHERE r.n > 0 AND (r.driver_user_id IS NULL OR NOT eduos_transport_driver_eligible(r.district_id, r.school_id, r.driver_user_id))
  UNION ALL
  SELECT r.id, NULL::uuid, 'no_outline'::text, r.n FROM r
   WHERE r.n > 0 AND NOT EXISTS (
     SELECT 1 FROM transport_driver_schedules s
      WHERE s.route_id = r.id AND s.district_id = r.district_id AND s.school_id = r.school_id
        AND s.weekday = p_weekday AND s.status = 'approved'
        AND eduos_transport_driver_eligible(s.district_id, s.school_id, s.driver_user_id))
  UNION ALL
  SELECT r.id, t.id, 'stop_without_time'::text, count(*)::int
    FROM r
    JOIN transport_stops t ON t.route_id = r.id AND t.district_id = r.district_id
    JOIN a ON a.stop_id = t.id AND a.route_id = r.id
   WHERE t.scheduled_time IS NULL AND NOT t.is_school
   GROUP BY r.id, t.id;
END
$fn$;
REVOKE ALL ON FUNCTION eduos_transport_coverage_gaps(uuid, smallint) FROM PUBLIC;

-- db/239's guard, unchanged except for the coverage check on approval.
CREATE OR REPLACE FUNCTION eduos_transport_driver_schedule_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE r transport_routes;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO r FROM transport_routes x WHERE x.id = NEW.route_id AND x.district_id = NEW.district_id AND x.status = 'active';
    IF NOT FOUND OR NEW.status <> 'proposed' OR NEW.proposed_by IS DISTINCT FROM eduos_ctx_user()
       OR NOT eduos_transport_driver_eligible(NEW.district_id, r.school_id, NEW.driver_user_id) THEN
      RAISE EXCEPTION 'only the school proposes, for its own route and driver' USING ERRCODE = '23514';
    END IF;
    NEW.school_id = r.school_id; NEW.direction = r.direction; NEW.proposed_at = now();
    RETURN NEW;
  END IF;
  IF NOT ((OLD.status = 'proposed' AND NEW.status IN ('approved', 'declined') AND eduos_ctx_role() = 'superintendent')
       OR (OLD.status IN ('proposed', 'approved') AND NEW.status = 'withdrawn'
           AND (eduos_ctx_role() = 'superintendent' OR (eduos_ctx_role() = 'principal' AND OLD.school_id = eduos_ctx_school()))))
     OR (NEW.status = 'approved' AND NOT eduos_transport_driver_eligible(OLD.district_id, OLD.school_id, OLD.driver_user_id)) THEN
    RAISE EXCEPTION 'invalid driver schedule change' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'approved' AND EXISTS (
      SELECT 1 FROM eduos_transport_coverage_gaps(OLD.school_id, OLD.weekday) g
       WHERE g.route_id = OLD.route_id AND g.gap <> 'no_outline') THEN
    RAISE EXCEPTION 'route has coverage gaps' USING ERRCODE = '23514';
  END IF;
  NEW.decided_at = now();
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION eduos_transport_driver_schedule_guard() FROM PUBLIC;
