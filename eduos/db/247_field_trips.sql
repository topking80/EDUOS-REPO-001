-- OPS-11 slice 2a: field trips (owner decision 6, 6 December;
-- docs/OPS-11-PROGRAMS-REQUIREMENTS.md). A trip is a school activity of kind
-- 'field_trip' with a date, departure and return times and a destination. The
-- school's principal or vice principal (or the superintendent) plans it and
-- approves it. A child goes only with a parent's permission: the lead asks per
-- learner, the family answers (an active link and no custody block,
-- eduos_pickup_family). Nothing is deleted; a trip is cancelled.

ALTER TABLE school_activities DROP CONSTRAINT IF EXISTS school_activities_kind_246_check;
ALTER TABLE school_activities ADD CONSTRAINT school_activities_kind_247_check CHECK (kind IN ('club', 'sport', 'program', 'field_trip'));

CREATE TABLE field_trips (
  activity_id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  destination text NOT NULL CHECK (length(btrim(destination)) BETWEEN 2 AND 200),
  trip_date date NOT NULL,
  departs_at time NOT NULL,
  returns_at time NOT NULL,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'approved', 'cancelled')),
  planned_by uuid NOT NULL REFERENCES users(id),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES school_activities(district_id, school_id, id),
  UNIQUE (district_id, school_id, activity_id),
  CHECK (returns_at > departs_at),
  CHECK ((status = 'planned') = (decided_at IS NULL)),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);

CREATE TABLE trip_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  student_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'granted', 'declined')),
  asked_by uuid NOT NULL REFERENCES users(id),
  asked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  answered_by uuid REFERENCES users(id),
  answered_at timestamptz,
  FOREIGN KEY (district_id, school_id, activity_id) REFERENCES field_trips(district_id, school_id, activity_id),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id),
  UNIQUE (activity_id, student_id),
  CHECK ((status = 'asked') = (answered_at IS NULL)),
  CHECK ((answered_by IS NULL) = (answered_at IS NULL))
);
CREATE INDEX trip_permissions_student ON trip_permissions(district_id, student_id);

-- A trip is for a field_trip activity, on or after today (UTC). Status moves
-- planned -> approved or cancelled, and approved -> cancelled; approval needs a
-- date that hasn't passed. The server clock is the time.
CREATE FUNCTION eduos_field_trip_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM school_activities a WHERE a.id = NEW.activity_id AND a.district_id = NEW.district_id
                     AND a.school_id = NEW.school_id AND a.kind = 'field_trip') THEN
      RAISE EXCEPTION 'the activity must be a field trip' USING ERRCODE = '23514';
    END IF;
    IF NEW.trip_date < (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
      RAISE EXCEPTION 'a trip can''t be planned in the past' USING ERRCODE = '23514';
    END IF;
    NEW.created_at = clock_timestamp();
    RETURN NEW;
  END IF;
  IF NOT ((OLD.status = 'planned' AND NEW.status IN ('approved', 'cancelled')) OR (OLD.status = 'approved' AND NEW.status = 'cancelled')) THEN
    RAISE EXCEPTION 'a trip can''t move from % to %', OLD.status, NEW.status USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'approved' AND OLD.trip_date < (clock_timestamp() AT TIME ZONE 'UTC')::date THEN
    RAISE EXCEPTION 'a trip that has passed can''t be approved' USING ERRCODE = '23514';
  END IF;
  NEW.decided_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_field_trip_guard() FROM PUBLIC;
CREATE TRIGGER field_trips_guard BEFORE INSERT OR UPDATE ON field_trips
  FOR EACH ROW EXECUTE FUNCTION eduos_field_trip_guard();

-- Permission is asked, and answered, only for an approved trip that hasn't
-- happened, for a learner at the trip's school. A family may change its answer
-- until then; the table's CHECK keeps it from going back to 'asked'.
CREATE FUNCTION eduos_trip_permission_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM field_trips t WHERE t.activity_id = NEW.activity_id AND t.status = 'approved'
                   AND t.trip_date >= (clock_timestamp() AT TIME ZONE 'UTC')::date) THEN
    RAISE EXCEPTION 'the trip is not open for permission' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.district_id = NEW.district_id
                     AND s.school_id = NEW.school_id AND s.records_deleted_at IS NULL) THEN
      RAISE EXCEPTION 'the learner must be at the trip''s school' USING ERRCODE = '23514';
    END IF;
    NEW.asked_at = clock_timestamp();
    RETURN NEW;
  END IF;
  NEW.answered_at = clock_timestamp();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_trip_permission_guard() FROM PUBLIC;
CREATE TRIGGER trip_permissions_guard BEFORE INSERT OR UPDATE ON trip_permissions
  FOR EACH ROW EXECUTE FUNCTION eduos_trip_permission_guard();

ALTER TABLE field_trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE field_trips FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON field_trips
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: as the activity itself (db/056); the routes show non-leads only
-- approved trips.
CREATE POLICY field_trip_read ON field_trips AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin') OR school_id = eduos_ctx_school());
CREATE POLICY field_trip_insert ON field_trips AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_program_lead(school_id) AND planned_by = eduos_ctx_user() AND status = 'planned'));
CREATE POLICY field_trip_update ON field_trips AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id))
  WITH CHECK (eduos_is_table_owner() OR (eduos_program_lead(school_id) AND decided_by = eduos_ctx_user()));

ALTER TABLE trip_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE trip_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON trip_permissions
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the school's leads, the trip's current staff and the learner's family.
CREATE POLICY trip_permission_read ON trip_permissions AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_program_lead(school_id)
         OR eduos_is_activity_staff(activity_id) OR eduos_pickup_family(student_id));
-- Ask: the school's leads. Answer: the learner's family, as themselves.
CREATE POLICY trip_permission_insert ON trip_permissions AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_program_lead(school_id) AND asked_by = eduos_ctx_user() AND status = 'asked'));
CREATE POLICY trip_permission_update ON trip_permissions AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_pickup_family(student_id))
  WITH CHECK (eduos_is_table_owner() OR (eduos_pickup_family(student_id) AND answered_by = eduos_ctx_user()));

DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('field_trips');
    PERFORM eduos_close_to_chief_of_staff('trip_permissions');
  END IF;
END $$;
