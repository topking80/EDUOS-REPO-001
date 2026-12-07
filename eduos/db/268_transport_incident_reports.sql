-- TRN-05 (backlog 4.3), slice 1: transportation incident reports. The driver of a
-- route, or the school's principal or the superintendent, reports an operational
-- bus incident (collision, breakdown, delay, road hazard, other). The school's
-- principal or the superintendent follows it up with a note and then closes it.
-- A report names no student and records no location: only a rider count is kept.
-- Student behaviour and injuries on a bus are discipline and health data and are
-- not recorded here; the free text is screened with db/248's note check.
-- The database enforces the rules, so direct SQL as the runtime role can do no
-- more than the API:
--   * a report needs the route's active driver or a transport manager of its school;
--   * the school and who reported are set by the database; the time can't be in the
--     future or outside the linked run;
--   * only the status and the follow-up note can be updated, by a manager, in the
--     order open, followed up, closed (a follow-up needs a note); who and when are set
--     by the database; rows are never deleted.
-- shortcut: no notification to the school on a new report; add a neutral one in a later slice.

CREATE TABLE transport_incident_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  route_id uuid NOT NULL,
  run_id uuid,
  kind text NOT NULL CHECK (kind IN ('collision', 'breakdown', 'delay', 'road_hazard', 'other')),
  summary text NOT NULL CHECK (length(summary) BETWEEN 1 AND 1000),
  riders_on_board integer CHECK (riders_on_board BETWEEN 0 AND 200),
  occurred_at timestamptz NOT NULL,
  reported_by uuid NOT NULL REFERENCES users(id),
  reported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'followed_up', 'closed')),
  follow_up_note text CHECK (follow_up_note IS NULL OR length(follow_up_note) BETWEEN 1 AND 1000),
  follow_up_by uuid REFERENCES users(id),
  follow_up_at timestamptz,
  closed_by uuid REFERENCES users(id),
  closed_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, route_id) REFERENCES transport_routes(district_id, id),
  FOREIGN KEY (district_id, run_id) REFERENCES transport_runs(district_id, id),
  CHECK ((status = 'open') = (follow_up_note IS NULL)),
  CHECK ((status = 'open') = (follow_up_at IS NULL AND follow_up_by IS NULL)),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL AND closed_by IS NOT NULL))
);
CREATE INDEX transport_incident_reports_school ON transport_incident_reports(district_id, school_id, status, reported_at DESC);

CREATE FUNCTION eduos_transport_incident_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE r record; x record; issue text;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT school_id INTO r FROM transport_routes WHERE id = NEW.route_id AND district_id = NEW.district_id;
    IF r.school_id IS NULL THEN RAISE EXCEPTION 'route not found' USING ERRCODE = '23514'; END IF;
    NEW.school_id = r.school_id; NEW.reported_by = eduos_ctx_user();
    IF NEW.occurred_at > clock_timestamp() THEN RAISE EXCEPTION 'the incident cannot be in the future' USING ERRCODE = '23514'; END IF;
    IF NEW.run_id IS NOT NULL THEN
      SELECT route_id, started_at, completed_at INTO x FROM transport_runs WHERE id = NEW.run_id AND district_id = NEW.district_id;
      IF x.route_id IS DISTINCT FROM NEW.route_id THEN RAISE EXCEPTION 'run is not on this route' USING ERRCODE = '23514'; END IF;
      IF NEW.occurred_at < x.started_at OR NEW.occurred_at > COALESCE(x.completed_at, clock_timestamp()) THEN
        RAISE EXCEPTION 'the incident is outside the run' USING ERRCODE = '23514';
      END IF;
    END IF;
    issue := eduos_coverage_note_issue(NEW.school_id, NEW.summary);
    IF issue IS NOT NULL THEN RAISE EXCEPTION 'a report can''t include a student name or health, IEP or discipline details (%)', issue USING ERRCODE = '23514'; END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.district_id, NEW.school_id, NEW.route_id, NEW.run_id, NEW.kind, NEW.summary, NEW.riders_on_board, NEW.occurred_at, NEW.reported_by, NEW.reported_at)
     IS DISTINCT FROM (OLD.id, OLD.district_id, OLD.school_id, OLD.route_id, OLD.run_id, OLD.kind, OLD.summary, OLD.riders_on_board, OLD.occurred_at, OLD.reported_by, OLD.reported_at) THEN
    RAISE EXCEPTION 'a report cannot be changed' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'open' AND NEW.status = 'followed_up' THEN
    IF NEW.follow_up_note IS NULL THEN RAISE EXCEPTION 'a follow-up needs a note' USING ERRCODE = '23514'; END IF;
    issue := eduos_coverage_note_issue(NEW.school_id, NEW.follow_up_note);
    IF issue IS NOT NULL THEN RAISE EXCEPTION 'a note can''t include a student name or health, IEP or discipline details (%)', issue USING ERRCODE = '23514'; END IF;
    NEW.follow_up_by = eduos_ctx_user(); NEW.follow_up_at = clock_timestamp();
    IF NEW.closed_at IS NOT NULL OR NEW.closed_by IS NOT NULL THEN RAISE EXCEPTION 'invalid follow-up' USING ERRCODE = '23514'; END IF;
  ELSIF OLD.status = 'followed_up' AND NEW.status = 'closed' THEN
    IF (NEW.follow_up_note, NEW.follow_up_by, NEW.follow_up_at) IS DISTINCT FROM (OLD.follow_up_note, OLD.follow_up_by, OLD.follow_up_at) THEN
      RAISE EXCEPTION 'the follow-up cannot be changed' USING ERRCODE = '23514';
    END IF;
    NEW.closed_by = eduos_ctx_user(); NEW.closed_at = clock_timestamp();
  ELSE
    RAISE EXCEPTION 'invalid status change' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_transport_incident_guard() FROM PUBLIC;
CREATE TRIGGER transport_incident_reports_guard BEFORE INSERT OR UPDATE ON transport_incident_reports
  FOR EACH ROW EXECUTE FUNCTION eduos_transport_incident_guard();

ALTER TABLE transport_incident_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_incident_reports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON transport_incident_reports
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Managers read their school's reports; a driver reads only the ones they filed.
CREATE POLICY incident_read ON transport_incident_reports AS RESTRICTIVE FOR SELECT
  USING (eduos_transport_manager(school_id) OR (eduos_ctx_role() = 'driver' AND reported_by = eduos_ctx_user()));
CREATE POLICY incident_insert ON transport_incident_reports AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_transport_manager(school_id) OR eduos_drives_route(route_id));
CREATE POLICY incident_update ON transport_incident_reports AS RESTRICTIVE FOR UPDATE
  USING (eduos_transport_manager(school_id)) WITH CHECK (eduos_transport_manager(school_id));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('transport_incident_reports');
  END IF;
END $$;
