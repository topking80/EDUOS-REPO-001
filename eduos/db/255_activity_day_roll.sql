-- OPS-11 slice 3a: the day's roll for a program or a field trip (owner
-- decisions, 6 December; docs/OPS-11-PROGRAMS-REQUIREMENTS.md). Program staff
-- (or the school's principal or vice principal, or the superintendent) mark
-- each child present, late, excused or absent for the session that is
-- happening today at the school (its own time zone, db/013). A program child
-- must have an active enrollment on a scheduled weekday; a trip child must have
-- a granted permission, on the approved trip's date. Corrections the same day
-- are an UPDATE of the status. Nothing is deleted. The missing-child notices
-- and escalation are slice 3b.
CREATE TABLE activity_day_roll (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  roll_date date NOT NULL,
  student_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('present', 'late', 'excused', 'absent')),
  marked_by uuid NOT NULL REFERENCES users(id),
  marked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES school_activities(district_id, school_id, id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id),
  UNIQUE (activity_id, roll_date, student_id)
);
CREATE INDEX activity_day_roll_student ON activity_day_roll(district_id, student_id);

-- The roll is for today at the school, for a child who is on the activity
-- today; only the status can change afterwards. The server clock and the
-- caller are recorded.
CREATE FUNCTION eduos_day_roll_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NEW.roll_date <> eduos_school_today(NEW.school_id) THEN
    RAISE EXCEPTION 'the roll is for today' USING ERRCODE = '23514';
  END IF;
  SELECT a.kind INTO k FROM school_activities a WHERE a.id = NEW.activity_id AND a.district_id = NEW.district_id AND a.school_id = NEW.school_id;
  IF k = 'program' THEN
    IF NOT EXISTS (SELECT 1 FROM school_program_schedules p WHERE p.activity_id = NEW.activity_id
                     AND (p.days & (1 << (extract(isodow FROM NEW.roll_date)::int - 1))) <> 0)
       OR NOT EXISTS (SELECT 1 FROM program_enrollments e WHERE e.activity_id = NEW.activity_id AND e.student_id = NEW.student_id AND e.status = 'active') THEN
      RAISE EXCEPTION 'the child is not on this program today' USING ERRCODE = '23514';
    END IF;
  ELSIF k = 'field_trip' THEN
    IF NOT EXISTS (SELECT 1 FROM field_trips t JOIN trip_permissions p ON p.activity_id = t.activity_id
                    WHERE t.activity_id = NEW.activity_id AND t.status = 'approved' AND t.trip_date = NEW.roll_date
                      AND p.student_id = NEW.student_id AND p.status = 'granted') THEN
      RAISE EXCEPTION 'the child is not on this trip today' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'only a program or a field trip has a roll' USING ERRCODE = '23514';
  END IF;
  NEW.marked_by = eduos_ctx_user();
  NEW.marked_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_day_roll_guard() FROM PUBLIC;
CREATE TRIGGER activity_day_roll_guard BEFORE INSERT OR UPDATE ON activity_day_roll
  FOR EACH ROW EXECUTE FUNCTION eduos_day_roll_guard();

ALTER TABLE activity_day_roll ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_day_roll FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON activity_day_roll
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read and mark: the activity's staff and the school's leads (as the API; no family view yet).
CREATE POLICY day_roll_read ON activity_day_roll AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id) OR eduos_is_activity_staff(activity_id));
CREATE POLICY day_roll_insert ON activity_day_roll AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR ((eduos_program_lead(school_id) OR eduos_is_activity_staff(activity_id)) AND marked_by = eduos_ctx_user()));
CREATE POLICY day_roll_update ON activity_day_roll AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id) OR eduos_is_activity_staff(activity_id))
  WITH CHECK (eduos_is_table_owner() OR ((eduos_program_lead(school_id) OR eduos_is_activity_staff(activity_id)) AND marked_by = eduos_ctx_user()));

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('activity_day_roll');
  END IF;
END $$;
