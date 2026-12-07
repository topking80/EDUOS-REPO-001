-- SAFE-10 (backlog 4.11), slice 1: drill scheduling and completion evidence. A
-- school's leaders (the principal and vice principal; the superintendent for any
-- school of the district) schedule a drill of one of the incident kinds (lockdown,
-- shelter, evacuate, hold) on a date, then cancel it, or complete it by naming
-- the closed drill incident that was run (db/013, is_drill) as the evidence. Only
-- leaders can read the schedule, so an unannounced drill stays unannounced.
-- The database enforces the rules, so direct SQL as the runtime role can do no
-- more than the API:
--   * a drill is scheduled for today or later, at most 400 days ahead;
--   * a scheduled drill ends once: cancelled, or completed by a closed drill
--     incident of the same kind at the same school, started after the schedule
--     was made, that no other scheduled drill already uses;
--   * who ended it, and when, are set by the database.
-- The report that counts completed drills is read from the incidents themselves;
-- it carries counts and dates, never a compliance verdict. Plans and screens are
-- later slices. Nothing is deleted.

CREATE TABLE safety_drill_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('lockdown', 'shelter', 'evacuate', 'hold')),
  scheduled_for date NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  incident_id uuid,
  ended_by uuid REFERENCES users(id),
  ended_at timestamptz,
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  FOREIGN KEY (district_id, incident_id) REFERENCES safety_incidents(district_id, id),
  CHECK ((status = 'completed') = (incident_id IS NOT NULL)),
  CHECK ((status = 'scheduled') = (ended_at IS NULL AND ended_by IS NULL))
);
CREATE UNIQUE INDEX safety_drill_schedules_incident ON safety_drill_schedules(incident_id) WHERE incident_id IS NOT NULL;
CREATE INDEX safety_drill_schedules_school ON safety_drill_schedules(district_id, school_id, scheduled_for);

CREATE FUNCTION eduos_safety_drill_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE today date; i safety_incidents;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    today := coalesce(eduos_school_today(NEW.school_id), current_date);
    IF NEW.scheduled_for < today OR NEW.scheduled_for > today + 400 THEN
      RAISE EXCEPTION 'the drill date is out of range' USING ERRCODE = '23514';
    END IF;
    NEW.status = 'scheduled'; NEW.incident_id = NULL; NEW.ended_by = NULL; NEW.ended_at = NULL;
    NEW.created_by = eduos_ctx_user(); NEW.created_at = clock_timestamp();
    RETURN NEW;
  END IF;
  IF OLD.status <> 'scheduled' THEN RAISE EXCEPTION 'the drill has ended' USING ERRCODE = '23514'; END IF;
  IF NEW.status = 'completed' THEN
    SELECT * INTO i FROM safety_incidents x WHERE x.id = NEW.incident_id;
    IF NOT FOUND OR i.school_id <> OLD.school_id OR i.kind <> OLD.kind OR NOT i.is_drill OR i.status <> 'closed' OR i.initiated_at < OLD.created_at THEN
      RAISE EXCEPTION 'not a drill that completes this one' USING ERRCODE = '23514';
    END IF;
  END IF; -- cancelling carries no incident, and no other status is allowed: the table's CHECKs refuse both
  NEW.ended_by = eduos_ctx_user(); NEW.ended_at = clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_safety_drill_guard() FROM PUBLIC;
CREATE TRIGGER safety_drill_schedules_guard BEFORE INSERT OR UPDATE OF status, incident_id ON safety_drill_schedules
  FOR EACH ROW EXECUTE FUNCTION eduos_safety_drill_guard();

ALTER TABLE safety_drill_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE safety_drill_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON safety_drill_schedules
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY drill_read ON safety_drill_schedules AS RESTRICTIVE FOR SELECT USING (eduos_safety_lead(school_id));
CREATE POLICY drill_insert ON safety_drill_schedules AS RESTRICTIVE FOR INSERT WITH CHECK (eduos_safety_lead(school_id));
-- (An update also needs the read policy above, so this is a second guard.)
CREATE POLICY drill_end ON safety_drill_schedules AS RESTRICTIVE FOR UPDATE
  USING (eduos_safety_lead(school_id)) WITH CHECK (eduos_safety_lead(school_id));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('safety_drill_schedules');
  END IF;
END $$;
