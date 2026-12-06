-- TRN-02 (0.5): a weekly outline of which driver covers a route on which
-- weekday (owner decision, 6 December): the school (its principal) proposes,
-- the district (the superintendent) approves or declines, and either may
-- withdraw. The outline is a plan only: it never changes a route's driver
-- (PUT /api/transport/routes/:routeId/driver still does that), so a run is
-- always driven by the route's assigned driver.
--
-- A route and weekday has at most one open proposal and one approved outline.
-- A driver can't be approved for two routes leaving in the same part of the
-- day (am or pm) on the same weekday.
CREATE TABLE transport_driver_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  route_id uuid NOT NULL,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7), -- ISO: 1 Monday .. 7 Sunday
  direction text NOT NULL CHECK (direction IN ('am', 'pm')),
  driver_user_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'declined', 'withdrawn')),
  proposed_by uuid NOT NULL REFERENCES users(id),
  proposed_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, route_id) REFERENCES transport_routes(district_id, id),
  CHECK ((status = 'proposed') = (decided_by IS NULL)),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
CREATE UNIQUE INDEX transport_driver_schedules_open ON transport_driver_schedules(route_id, weekday) WHERE status = 'proposed';
CREATE UNIQUE INDEX transport_driver_schedules_approved ON transport_driver_schedules(route_id, weekday) WHERE status = 'approved';
CREATE UNIQUE INDEX transport_driver_schedules_driver ON transport_driver_schedules(district_id, driver_user_id, weekday, direction) WHERE status = 'approved';

-- The school proposes for its own active route and an eligible driver (the
-- eligibility check also holds the caller to that school's principal or the
-- superintendent; the policies below allow only the principal to propose and
-- the decider to sign); the district decides; the school or the district
-- withdraws. The database sets the school, direction and times.
CREATE FUNCTION eduos_transport_driver_schedule_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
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
  NEW.decided_at = now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_transport_driver_schedule_guard() FROM PUBLIC;
CREATE TRIGGER transport_driver_schedules_guard BEFORE INSERT OR UPDATE ON transport_driver_schedules
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_driver_schedule_guard();

ALTER TABLE transport_driver_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_driver_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON transport_driver_schedules
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the school's principal, the superintendent, and the driver their own outline.
CREATE POLICY driver_schedule_read ON transport_driver_schedules AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
         OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school())
         OR (eduos_ctx_role() = 'driver' AND driver_user_id = eduos_ctx_user()));
CREATE POLICY driver_schedule_insert ON transport_driver_schedules AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()
              AND proposed_by = eduos_ctx_user()));
CREATE POLICY driver_schedule_update ON transport_driver_schedules AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
         OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()))
  WITH CHECK (eduos_is_table_owner() OR ((eduos_ctx_role() = 'superintendent'
         OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school())) AND decided_by = eduos_ctx_user()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('transport_driver_schedules');
  END IF;
END $$;
