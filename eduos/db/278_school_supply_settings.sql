-- OPS-16 slice 3 (owner decision, 8 December): each school sets its own minimum request
-- count for supply analytics, and the district oversees. Before this the minimum was one
-- constant (5) in src/operations-analytics-routes.js. The minimum is the privacy rule that
-- keeps a small school's list from pointing at one person, so a school may raise it (up to
-- 50) but never set it below 5. The school's principal sets it; a vice principal and the
-- superintendent read it but do not change it. A school with no row uses 5. One row per
-- school: the school, who set it and when come from the database, never from the caller.
-- shortcut: no change history in the table (the audit log records each change); no district
-- override. Add one if the owner wants the district to set a floor above 5.

CREATE TABLE school_supply_settings (
  school_id uuid PRIMARY KEY,
  district_id uuid NOT NULL REFERENCES districts(id),
  min_supply_requests integer NOT NULL CHECK (min_supply_requests BETWEEN 5 AND 50),
  set_by uuid NOT NULL REFERENCES users(id),
  set_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id)
);

CREATE FUNCTION eduos_school_supply_settings_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF eduos_ctx_role() <> 'principal' OR eduos_ctx_is_vice_principal() THEN
    RAISE EXCEPTION 'only the principal sets the supply minimum' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.district_id = eduos_ctx_district(); NEW.school_id = eduos_ctx_school();
  ELSIF NEW.school_id IS DISTINCT FROM OLD.school_id OR NEW.district_id IS DISTINCT FROM OLD.district_id THEN
    RAISE EXCEPTION 'the school cannot change' USING ERRCODE = '23514';
  END IF;
  NEW.set_by = eduos_ctx_user(); NEW.set_at = clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION eduos_school_supply_settings_guard() FROM PUBLIC;
CREATE TRIGGER school_supply_settings_guard BEFORE INSERT OR UPDATE ON school_supply_settings
  FOR EACH ROW EXECUTE FUNCTION eduos_school_supply_settings_guard();

ALTER TABLE school_supply_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_supply_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_supply_settings
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY supply_settings_read ON school_supply_settings AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() = 'superintendent'
         OR (eduos_ctx_role() = 'principal' AND school_id = eduos_ctx_school()));
CREATE POLICY supply_settings_insert ON school_supply_settings AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND school_id = eduos_ctx_school()));
CREATE POLICY supply_settings_update ON school_supply_settings AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND school_id = eduos_ctx_school()))
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() = 'principal' AND NOT eduos_ctx_is_vice_principal() AND school_id = eduos_ctx_school()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('school_supply_settings');
  END IF;
END $$;
