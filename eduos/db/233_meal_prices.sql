-- OPS-10 slice 2: meal prices per school, service and category.
--
-- Who:
--   set   the district: superintendent or district IT administrator
--         (eduos_meal_eligibility_manager, db/230)
--   read  that school's lunch staff, principal or vice principal, and the
--         district (eduos_meal_reader, db/228)
--
-- History, not edits: a change ends the current price on the school's day and
-- starts the new one the same day. At most one current price per school,
-- service and category; no row means no price is set. A free meal is always
-- 0. Rows are never edited or deleted at runtime.
--
-- Not in this slice (OPS-10 later): meal accounts, charges and deposits.

CREATE TABLE meal_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  meal_service text NOT NULL CHECK (meal_service IN ('breakfast', 'lunch', 'snack', 'supper')),
  category text NOT NULL CHECK (category IN ('free', 'reduced', 'paid')),
  price_cents integer NOT NULL CHECK (price_cents BETWEEN 0 AND 10000),
  starts_on date NOT NULL,
  ended_on date,
  set_by uuid NOT NULL REFERENCES users(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  ended_by uuid REFERENCES users(id),
  CHECK (category <> 'free' OR price_cents = 0),
  CHECK ((ended_on IS NULL) = (ended_by IS NULL)),
  CHECK (ended_on IS NULL OR ended_on >= starts_on),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);
-- One current price per school, service and category. A period is [starts_on, ended_on).
CREATE UNIQUE INDEX meal_prices_current ON meal_prices (district_id, school_id, meal_service, category) WHERE ended_on IS NULL;
CREATE INDEX meal_prices_school ON meal_prices (district_id, school_id, starts_on);

CREATE FUNCTION eduos_meal_price_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date := eduos_school_today(NEW.school_id);
BEGIN
  IF eduos_is_table_owner() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.set_by IS DISTINCT FROM eduos_ctx_user() OR NEW.ended_on IS NOT NULL OR NEW.ended_by IS NOT NULL
      OR NEW.starts_on IS DISTINCT FROM today THEN
      RAISE EXCEPTION 'invalid price insert' USING ERRCODE = '23514';
    END IF;
    NEW.set_at = now();
    RETURN NEW;
  END IF;
  IF ROW(NEW.district_id, NEW.school_id, NEW.meal_service, NEW.category, NEW.price_cents, NEW.starts_on, NEW.set_by, NEW.set_at)
    IS DISTINCT FROM ROW(OLD.district_id, OLD.school_id, OLD.meal_service, OLD.category, OLD.price_cents, OLD.starts_on, OLD.set_by, OLD.set_at) THEN
    RAISE EXCEPTION 'immutable price fields' USING ERRCODE = '23514';
  END IF;
  IF OLD.ended_on IS NOT NULL OR NEW.ended_by IS DISTINCT FROM eduos_ctx_user() THEN
    RAISE EXCEPTION 'invalid price end' USING ERRCODE = '23514';
  END IF;
  NEW.ended_on = today;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_meal_price_guard() FROM PUBLIC;
CREATE TRIGGER meal_prices_guard BEFORE INSERT OR UPDATE ON meal_prices
  FOR EACH ROW EXECUTE FUNCTION eduos_meal_price_guard();

ALTER TABLE meal_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE meal_prices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON meal_prices
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY price_read ON meal_prices AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_meal_reader(school_id));
CREATE POLICY price_insert ON meal_prices AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_meal_eligibility_manager() AND set_by = eduos_ctx_user()));
CREATE POLICY price_update ON meal_prices AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_meal_eligibility_manager())
  WITH CHECK (eduos_is_table_owner() OR (eduos_meal_eligibility_manager() AND ended_by = eduos_ctx_user()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('meal_prices');
  END IF;
END $$;
