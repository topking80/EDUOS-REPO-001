-- OPS-10 slice 1: a learner's meal-price category (free, reduced or paid).
-- The category is confidential: it can reveal a family's income or benefits.
--
-- Who:
--   set and read  the district: superintendent or district IT administrator
--   read          the principal or vice principal of the learner's school
--   nobody else   not lunch staff (the line will only ever see a price the
--                 server works out), teachers, families, learners or the
--                 chief of staff.
--
-- History, not edits: a change ends the current row on the school day and
-- starts a new one the same day. At most one current row per learner; no row
-- means "paid". Rows are never edited or deleted at runtime; learner record
-- deletion (db/203) purges them with the learner.
--
-- Not in this slice (OPS-10 later): how a category was determined (application
-- or direct certification), prices, meal accounts and charges, claim counts.

-- A district superintendent or IT administrator acting as one, active.
-- Roles are tested directly: this definer runs as the owner.
CREATE FUNCTION eduos_meal_eligibility_manager() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_ctx_role() IN ('superintendent', 'it_admin') AND EXISTS (
    SELECT 1 FROM users u JOIN memberships m ON m.user_id = u.id
    WHERE u.id = eduos_ctx_user() AND u.status = 'active'
      AND m.district_id = eduos_ctx_district() AND m.school_id IS NULL AND m.status = 'active'
      AND m.role = eduos_ctx_role() AND m.role = eduos_ctx_membership_role()
  )
$$;
REVOKE ALL ON FUNCTION eduos_meal_eligibility_manager() FROM PUBLIC;

-- A manager, or the principal or vice principal of the learner's own school.
CREATE FUNCTION eduos_meal_eligibility_reader(p_student uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT eduos_meal_eligibility_manager() OR (eduos_ctx_role() = 'principal' AND EXISTS (
    SELECT 1 FROM users u
    JOIN memberships m ON m.user_id = u.id
    JOIN students s ON s.district_id = m.district_id AND s.school_id = m.school_id
    WHERE u.id = eduos_ctx_user() AND u.status = 'active'
      AND m.district_id = eduos_ctx_district() AND m.school_id = eduos_ctx_school() AND m.status = 'active'
      AND m.role IN ('principal', 'vice_principal') AND m.role = eduos_ctx_membership_role()
      AND s.id = p_student AND s.records_deleted_at IS NULL
  ))
$$;
REVOKE ALL ON FUNCTION eduos_meal_eligibility_reader(uuid) FROM PUBLIC;

CREATE TABLE meal_eligibility (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  student_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('free', 'reduced', 'paid')),
  starts_on date NOT NULL,
  ended_on date,
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  ended_by uuid REFERENCES users(id),
  CHECK ((ended_on IS NULL) = (ended_by IS NULL)),
  CHECK (ended_on IS NULL OR ended_on >= starts_on),
  FOREIGN KEY (district_id, student_id) REFERENCES students(district_id, id) ON DELETE CASCADE
);
-- One current category per learner. A period is [starts_on, ended_on).
CREATE UNIQUE INDEX meal_eligibility_current ON meal_eligibility (district_id, student_id) WHERE ended_on IS NULL;
CREATE INDEX meal_eligibility_student ON meal_eligibility (district_id, student_id, starts_on);

CREATE FUNCTION eduos_meal_eligibility_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date;
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  SELECT eduos_school_today(s.school_id) INTO today FROM students s
   WHERE s.id = NEW.student_id AND s.district_id = NEW.district_id AND s.records_deleted_at IS NULL;
  IF today IS NULL THEN RAISE EXCEPTION 'learner not found' USING ERRCODE = '23514'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.recorded_by IS DISTINCT FROM eduos_ctx_user() OR NEW.ended_on IS NOT NULL OR NEW.ended_by IS NOT NULL
      OR NEW.starts_on IS DISTINCT FROM today THEN
      RAISE EXCEPTION 'invalid eligibility insert' USING ERRCODE = '23514';
    END IF;
    NEW.recorded_at = now();
    RETURN NEW;
  END IF;
  IF ROW(NEW.district_id, NEW.student_id, NEW.category, NEW.starts_on, NEW.recorded_by, NEW.recorded_at)
    IS DISTINCT FROM ROW(OLD.district_id, OLD.student_id, OLD.category, OLD.starts_on, OLD.recorded_by, OLD.recorded_at) THEN
    RAISE EXCEPTION 'immutable eligibility fields' USING ERRCODE = '23514';
  END IF;
  IF OLD.ended_on IS NOT NULL OR NEW.ended_by IS DISTINCT FROM eduos_ctx_user() THEN
    RAISE EXCEPTION 'invalid eligibility end' USING ERRCODE = '23514';
  END IF;
  NEW.ended_on = today;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_meal_eligibility_guard() FROM PUBLIC;
CREATE TRIGGER meal_eligibility_guard BEFORE INSERT OR UPDATE ON meal_eligibility
  FOR EACH ROW EXECUTE FUNCTION eduos_meal_eligibility_guard();

ALTER TABLE meal_eligibility ENABLE ROW LEVEL SECURITY;
ALTER TABLE meal_eligibility FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON meal_eligibility
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY eligibility_read ON meal_eligibility AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_meal_eligibility_reader(student_id));
CREATE POLICY eligibility_insert ON meal_eligibility AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_meal_eligibility_manager() AND recorded_by = eduos_ctx_user()));
CREATE POLICY eligibility_update ON meal_eligibility AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_meal_eligibility_manager())
  WITH CHECK (eduos_is_table_owner() OR (eduos_meal_eligibility_manager() AND ended_by = eduos_ctx_user()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('meal_eligibility');
  END IF;
END $$;
