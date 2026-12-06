-- OPS-10 slice 3a: meal accounts as an append-only ledger per learner.
--
--   deposit      money paid in: the learner's school's lunch staff, or the
--                district (superintendent, IT admin); 1 to 100000 cents
--   charge       written by the database when a meal is served: the school's
--                current price for the service and the learner's current
--                category (no category is "paid"; no price set is 0)
--   charge_void  written by the database when that meal is voided: the
--                charge back
--   correction   the district only, a signed amount, for a wrong deposit
--
-- The balance is the sum and may go negative: a meal is always served (owner
-- decision, 6 December). Readers: the school's lunch staff and leaders, the
-- district, and the learner's family (eduos_is_linked_student, which honours
-- custody blocks). Nothing is edited or deleted at runtime; learner record
-- deletion (db/203) purges entries with the learner.
--
-- Charges are written by a SECURITY DEFINER trigger because lunch staff may
-- not read a learner's category (db/230). It reads no caller context, so it
-- can't open access: it only turns a served or voided meal into its entry.

CREATE TABLE meal_account_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  student_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('deposit', 'charge', 'charge_void', 'correction')),
  amount_cents integer NOT NULL,
  meal_record_id uuid REFERENCES meal_service_records(id) ON DELETE CASCADE,
  recorded_by uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind IN ('charge', 'charge_void')) = (meal_record_id IS NOT NULL)),
  CHECK (CASE kind WHEN 'deposit' THEN amount_cents BETWEEN 1 AND 100000
                   WHEN 'charge' THEN amount_cents BETWEEN -10000 AND 0
                   WHEN 'charge_void' THEN amount_cents BETWEEN 0 AND 10000
                   ELSE amount_cents BETWEEN -100000 AND 100000 AND amount_cents <> 0 END),
  FOREIGN KEY (district_id, school_id, student_id) REFERENCES students(district_id, school_id, id) ON DELETE CASCADE
);
-- One charge and at most one charge back per meal.
CREATE UNIQUE INDEX meal_account_entries_meal ON meal_account_entries (meal_record_id, kind) WHERE meal_record_id IS NOT NULL;
CREATE INDEX meal_account_entries_student ON meal_account_entries (district_id, student_id, recorded_at);

-- Runtime inserts: deposits and corrections only, by the caller, for a current
-- learner of the row's school; the server clock.
CREATE FUNCTION eduos_meal_account_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NEW.kind NOT IN ('deposit', 'correction') OR NEW.meal_record_id IS NOT NULL OR NEW.recorded_by IS DISTINCT FROM eduos_ctx_user() THEN
    RAISE EXCEPTION 'invalid account entry' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM students s WHERE s.id = NEW.student_id AND s.district_id = NEW.district_id
                   AND s.school_id = NEW.school_id AND s.records_deleted_at IS NULL) THEN
    RAISE EXCEPTION 'learner not at this school' USING ERRCODE = '23514';
  END IF;
  NEW.recorded_at = now();
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_meal_account_guard() FROM PUBLIC;
CREATE TRIGGER meal_account_entries_guard BEFORE INSERT ON meal_account_entries
  FOR EACH ROW EXECUTE FUNCTION eduos_meal_account_guard();

CREATE FUNCTION eduos_meal_charge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cat text; price integer;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'served' THEN
    SELECT e.category INTO cat FROM meal_eligibility e
     WHERE e.district_id = NEW.district_id AND e.student_id = NEW.student_id AND e.ended_on IS NULL;
    SELECT p.price_cents INTO price FROM meal_prices p
     WHERE p.district_id = NEW.district_id AND p.school_id = NEW.school_id AND p.meal_service = NEW.meal_service
       AND p.category = coalesce(cat, 'paid') AND p.ended_on IS NULL;
    INSERT INTO meal_account_entries(district_id, school_id, student_id, kind, amount_cents, meal_record_id, recorded_by)
    VALUES (NEW.district_id, NEW.school_id, NEW.student_id, 'charge', -coalesce(price, 0), NEW.id, NEW.served_by);
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'served' AND NEW.status = 'voided' THEN
    INSERT INTO meal_account_entries(district_id, school_id, student_id, kind, amount_cents, meal_record_id, recorded_by)
    SELECT c.district_id, c.school_id, c.student_id, 'charge_void', -c.amount_cents, c.meal_record_id, NEW.voided_by
      FROM meal_account_entries c WHERE c.meal_record_id = NEW.id AND c.kind = 'charge';
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION eduos_meal_charge() FROM PUBLIC;
CREATE TRIGGER meal_service_records_charge AFTER INSERT OR UPDATE OF status ON meal_service_records
  FOR EACH ROW EXECUTE FUNCTION eduos_meal_charge();

ALTER TABLE meal_account_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE meal_account_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON meal_account_entries
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY account_read ON meal_account_entries AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_meal_reader(school_id) OR eduos_is_linked_student(student_id));
CREATE POLICY account_insert ON meal_account_entries AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (recorded_by = eduos_ctx_user() AND (
    (kind = 'deposit' AND (eduos_meal_staff(school_id) OR eduos_meal_eligibility_manager()))
    OR (kind = 'correction' AND eduos_meal_eligibility_manager()))));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('meal_account_entries');
  END IF;
END $$;
