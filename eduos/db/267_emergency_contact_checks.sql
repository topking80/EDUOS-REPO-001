-- SAFE-08 (backlog 4.9), slice 1: emergency contact checks. A school's leaders
-- (the principal and vice principal; the superintendent for any school of the
-- district) record that they verified a student's emergency contacts, and a linked
-- parent or guardian (not under a custody restriction) records that they confirmed
-- them. Each is an append-only row: who, when, and which kind. The row carries no
-- names, phones or relationships, and nothing here reads the contacts themselves:
-- they stay behind the Health Office grant and read log (db/194).
-- The database enforces the rules, so direct SQL as the runtime role can do no
-- more than the API:
--   * a staff check needs a leader of the student's school; a family check needs
--     a parent or guardian with an active link and no custody restriction;
--   * the school and who checked are set by the database, and when is the column default (no grant to name it);
--   * rows are never updated or deleted.
-- shortcut: a check does not expire when the contacts change; that needs triggers on
-- links and pick-up adults, a later slice.

CREATE TABLE emergency_contact_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL REFERENCES students(id),
  kind text NOT NULL CHECK (kind IN ('staff_verified', 'family_confirmed')),
  checked_by uuid NOT NULL REFERENCES users(id),
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
CREATE INDEX emergency_contact_checks_student ON emergency_contact_checks(district_id, student_id, kind, checked_at DESC);

CREATE FUNCTION eduos_emergency_contact_check_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s uuid;
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  SELECT school_id INTO s FROM students WHERE id = NEW.student_id AND district_id = NEW.district_id;
  IF s IS NULL THEN RAISE EXCEPTION 'student not found' USING ERRCODE = '23514'; END IF;
  NEW.school_id = s; NEW.checked_by = eduos_ctx_user();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_emergency_contact_check_guard() FROM PUBLIC;
CREATE TRIGGER emergency_contact_checks_guard BEFORE INSERT ON emergency_contact_checks
  FOR EACH ROW EXECUTE FUNCTION eduos_emergency_contact_check_guard();

ALTER TABLE emergency_contact_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE emergency_contact_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON emergency_contact_checks
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Leaders read their school's checks; a family member reads their own child's.
CREATE POLICY contact_check_read ON emergency_contact_checks AS RESTRICTIVE FOR SELECT
  USING (eduos_safety_lead(school_id) OR eduos_pickup_family(student_id));
CREATE POLICY contact_check_insert ON emergency_contact_checks AS RESTRICTIVE FOR INSERT
  WITH CHECK ((kind = 'staff_verified' AND eduos_safety_lead(school_id)) OR (kind = 'family_confirmed' AND eduos_pickup_family(student_id)));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('emergency_contact_checks');
  END IF;
END $$;
