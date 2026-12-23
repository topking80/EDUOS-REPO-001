-- TRN-06 slice 2: the learner's home address, a closed record (docs/TRN-06-TRANSPORTATION-ELIGIBILITY-REQUIREMENTS.md,
-- section 12 item 2; the owner answered "Use all 12" on 23 December 2026, question 12).
-- * Only the linked parent or guardian, the transport managers at the learner's school (the principal or vice
--   principal) and the superintendent give, change or read it. A guardian under a custody restriction gets
--   nothing, whatever the school's custody scope says: the address is safety and access data, like pick-up.
-- * One current address per learner. Replacing it deletes the old row at once (the brief's one runtime delete).
-- * Deleted when the learner leaves the school (their school changes) or their records are deleted (db/203's
--   sweep covers the student_id column; the trigger below also covers records_deleted_at).
-- * Nothing here takes or computes a location: no coordinates, no geocoding, no distance (question 3). The
--   manager still types the walking distance they measured on the decision (db/386).
-- * It never reaches the driver, the manifest, a notice, an export, an audit event or another district.
CREATE TABLE transport_home_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL,
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  FOREIGN KEY (district_id,school_id) REFERENCES schools(district_id,id),
  FOREIGN KEY (district_id,student_id) REFERENCES students(district_id,id),
  UNIQUE (district_id,student_id),
  -- One line per field, no control characters and no markup (src/transport-eligibility.js holds the same rule).
  street text NOT NULL CHECK (street ~ '^[^[:cntrl:]<>]{1,120}$'),
  unit text CHECK (unit ~ '^[^[:cntrl:]<>]{1,40}$'),
  city text NOT NULL CHECK (city ~ '^[^[:cntrl:]<>]{1,80}$'),
  postal_code text NOT NULL CHECK (postal_code ~ '^[A-Za-z0-9 -]{2,12}$'),
  given_by uuid NOT NULL REFERENCES users(id),
  given_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE transport_home_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_home_addresses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON transport_home_addresses USING (eduos_is_table_owner() OR district_id=eduos_ctx_district());
CREATE POLICY definers_only ON transport_home_addresses AS RESTRICTIVE FOR ALL USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff('transport_home_addresses');

-- The learner's school when the caller may hold the address: a transport manager of that school (db/386), or
-- a parent or guardian with an active link and no custody restriction in force. NULL for everyone else.
-- Roles are tested with eduos_ctx_role(); nothing here trusts the table owner.
CREATE FUNCTION eduos_trn_addr_school(p_student uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.school_id FROM students s
  WHERE s.id = p_student AND s.district_id = eduos_ctx_district() AND s.records_deleted_at IS NULL
    AND (eduos_trn_elig_manager(s.school_id)
      OR (eduos_ctx_role() = 'parent'
        AND EXISTS (SELECT 1 FROM student_user_links l WHERE l.student_id = s.id AND l.district_id = s.district_id
          AND l.user_id = eduos_ctx_user() AND l.status = 'active' AND l.relationship IN ('parent','guardian'))
        AND NOT eduos_custody_blocked(s.id, eduos_ctx_user())))
$$;

-- The current address for a caller who may hold it: one row, with NULL fields when none is on file.
-- No row at all for anyone else (the API answers 404).
CREATE FUNCTION eduos_trn_addr_get(p_student uuid)
RETURNS TABLE(street text, unit text, city text, postal_code text, given_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.street, a.unit, a.city, a.postal_code, a.given_at
  FROM (SELECT eduos_trn_addr_school(p_student) AS school_id) k
  LEFT JOIN transport_home_addresses a ON a.district_id = eduos_ctx_district() AND a.student_id = p_student AND a.school_id = k.school_id
  WHERE k.school_id IS NOT NULL
$$;

-- Give or change the address: the old row is deleted and the new one written in full. Returns 0 (new) or
-- 1 (replaced); NULL when the caller may not hold it.
CREATE FUNCTION eduos_trn_addr_set(p_student uuid, p_street text, p_unit text, p_city text, p_postal text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE school uuid := eduos_trn_addr_school(p_student); n integer;
BEGIN
  IF school IS NULL THEN RETURN NULL; END IF;
  -- Two saves at once for one learner take turns, so the second replaces the first (no unique violation).
  PERFORM pg_advisory_xact_lock(hashtextextended('trn-addr:' || p_student::text, 0));
  DELETE FROM transport_home_addresses WHERE district_id = eduos_ctx_district() AND student_id = p_student;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO transport_home_addresses(district_id,school_id,student_id,street,unit,city,postal_code,given_by)
    VALUES (eduos_ctx_district(),school,p_student,p_street,p_unit,p_city,p_postal,eduos_ctx_user());
  RETURN n;
END $$;

-- The learner leaves the school, or their records are deleted: the address goes at once.
CREATE FUNCTION eduos_trn_addr_on_leave() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM transport_home_addresses WHERE district_id = NEW.district_id AND student_id = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER students_trn_addr_on_leave AFTER UPDATE OF school_id, records_deleted_at ON students
  FOR EACH ROW WHEN (OLD.school_id IS DISTINCT FROM NEW.school_id OR (OLD.records_deleted_at IS NULL AND NEW.records_deleted_at IS NOT NULL))
  EXECUTE FUNCTION eduos_trn_addr_on_leave();

REVOKE ALL ON FUNCTION eduos_trn_addr_school(uuid), eduos_trn_addr_get(uuid), eduos_trn_addr_set(uuid,text,text,text,text),
  eduos_trn_addr_on_leave() FROM PUBLIC;
