-- OPS-11 slice 4: drop-off and pick-up records for a program or a field trip
-- (owner decisions, 6 December). Programs and trips keep their own drop-off and
-- pick-up records, tied back to the school. A pick-up is a release that went
-- through the school's own checks (db/013, db/200: authorized adult, pass,
-- do-not-release flag, custody order, photo-ID check), so there is one list of
-- who may collect a child; the program record points at that release. Append
-- only: nothing is changed or deleted.

-- Is the child on this program or trip on this day? The same rule the roll
-- uses (db/255): an active enrollment on a scheduled weekday, or a granted
-- permission on the approved trip's date. It reads as the caller.
CREATE FUNCTION eduos_child_on_activity_today(p_activity uuid, p_student uuid, p_date date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM school_activities a WHERE a.id = p_activity AND a.district_id = eduos_ctx_district()
       AND ((a.kind = 'program'
             AND EXISTS (SELECT 1 FROM school_program_schedules p WHERE p.activity_id = a.id
                           AND (p.days & (1 << (extract(isodow FROM p_date)::int - 1))) <> 0)
             AND EXISTS (SELECT 1 FROM program_enrollments e WHERE e.activity_id = a.id AND e.student_id = p_student AND e.status = 'active'))
         OR (a.kind = 'field_trip'
             AND EXISTS (SELECT 1 FROM field_trips t JOIN trip_permissions p ON p.activity_id = t.activity_id
                          WHERE t.activity_id = a.id AND t.status = 'approved' AND t.trip_date = p_date
                            AND p.student_id = p_student AND p.status = 'granted')))
  )
$$;
REVOKE ALL ON FUNCTION eduos_child_on_activity_today(uuid, uuid, date) FROM PUBLIC;

-- The roll uses the one rule. (Replaces db/255's guard body; the trigger stays.)
CREATE OR REPLACE FUNCTION eduos_day_roll_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NEW.roll_date <> eduos_school_today(NEW.school_id) THEN
    RAISE EXCEPTION 'the roll is for today' USING ERRCODE = '23514';
  END IF;
  IF NOT eduos_child_on_activity_today(NEW.activity_id, NEW.student_id, NEW.roll_date) THEN
    RAISE EXCEPTION 'the child is not on this activity today' USING ERRCODE = '23514';
  END IF;
  NEW.marked_by = eduos_ctx_user();
  NEW.marked_at = clock_timestamp();
  RETURN NEW;
END
$$;

CREATE TABLE activity_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  movement_date date NOT NULL,
  student_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('drop_off', 'pick_up')),
  -- A pick-up points at the school's release. No foreign key: the pick-up log has its own retention.
  pickup_event_id uuid,
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES school_activities(district_id, school_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id),
  UNIQUE (activity_id, movement_date, student_id, kind),
  CHECK ((kind = 'pick_up') = (pickup_event_id IS NOT NULL))
);
CREATE UNIQUE INDEX activity_movements_release ON activity_movements(pickup_event_id) WHERE pickup_event_id IS NOT NULL;
CREATE INDEX activity_movements_student ON activity_movements(district_id, student_id);

-- Is this a release of this child, today, that the caller recorded? Reads the
-- pick-up log as its owner; it trusts only the caller's own context settings.
CREATE FUNCTION eduos_pickup_release_ok(p_event uuid, p_student uuid, p_date date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM pickup_events e WHERE e.id = p_event AND e.district_id = eduos_ctx_district() AND e.student_id = p_student
                   AND e.event = 'released' AND e.service_date = p_date AND e.recorded_by = eduos_ctx_user())
$$;
REVOKE ALL ON FUNCTION eduos_pickup_release_ok(uuid, uuid, date) FROM PUBLIC;

-- A movement is for today at the school. A drop-off is for a child on the
-- activity today; a pick-up is for a child marked present or late on today's
-- roll, and for a release the caller just recorded. The caller and the server
-- clock are recorded.
CREATE FUNCTION eduos_activity_movement_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NEW.movement_date <> eduos_school_today(NEW.school_id) THEN
    RAISE EXCEPTION 'a drop-off or pick-up is recorded on the day' USING ERRCODE = '23514';
  END IF;
  IF NEW.kind = 'drop_off' THEN
    IF NOT eduos_child_on_activity_today(NEW.activity_id, NEW.student_id, NEW.movement_date) THEN
      RAISE EXCEPTION 'the child is not on this activity today' USING ERRCODE = '23514';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM activity_day_roll r WHERE r.activity_id = NEW.activity_id AND r.roll_date = NEW.movement_date
                      AND r.student_id = NEW.student_id AND r.status IN ('present', 'late'))
        OR NOT eduos_pickup_release_ok(NEW.pickup_event_id, NEW.student_id, NEW.movement_date) THEN
    RAISE EXCEPTION 'a pick-up needs the child on today''s roll and a release recorded at the pick-up desk' USING ERRCODE = '23514';
  END IF;
  NEW.recorded_by = eduos_ctx_user();
  NEW.recorded_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_activity_movement_guard() FROM PUBLIC;
CREATE TRIGGER activity_movements_guard BEFORE INSERT ON activity_movements
  FOR EACH ROW EXECUTE FUNCTION eduos_activity_movement_guard();

ALTER TABLE activity_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON activity_movements
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read and record: the activity's staff and the school's leads (as the API; no family view yet).
CREATE POLICY activity_movement_read ON activity_movements AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id) OR eduos_is_activity_staff(activity_id));
CREATE POLICY activity_movement_insert ON activity_movements AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR eduos_program_lead(school_id) OR eduos_is_activity_staff(activity_id));

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('activity_movements');
  END IF;
END $$;
