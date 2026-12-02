-- A district's location and time zone, asked for when the district is set up
-- (src/bootstrap-district.js) and changed later by the superintendent or IT
-- administrator (PUT /api/admin/district-place).
--
-- The time zone is the district's own day: district-wide dates (the chief of
-- staff's follow-ups) use it, and a new school starts in it. Each school keeps
-- its own zone (schools.timezone) for its school day.

CREATE TABLE district_place (
  district_id uuid PRIMARY KEY REFERENCES districts(id),
  location text NOT NULL CHECK (length(trim(location)) BETWEEN 2 AND 160),
  time_zone text NOT NULL CHECK (length(time_zone) BETWEEN 3 AND 64),
  changed_by uuid REFERENCES users(id),
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE district_place ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_place FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON district_place USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Restrictive too, so no later permissive policy can reach another district's row.
CREATE POLICY district_only ON district_place AS RESTRICTIVE FOR ALL USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Only the superintendent or IT administrator sets it (the owner, at setup, too).
CREATE POLICY leaders_set ON district_place AS RESTRICTIVE FOR INSERT
  WITH CHECK (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_ctx_role() IN ('superintendent','it_admin') AND changed_by = eduos_ctx_user() END);
CREATE POLICY leaders_change ON district_place AS RESTRICTIVE FOR UPDATE
  USING (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_ctx_role() IN ('superintendent','it_admin') END)
  WITH CHECK (CASE WHEN eduos_is_table_owner() THEN true ELSE eduos_ctx_role() IN ('superintendent','it_admin') AND changed_by = eduos_ctx_user() END);

-- A zone PostgreSQL knows, so every date computed from it works.
CREATE FUNCTION eduos_district_place_check() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.time_zone) THEN
    RAISE EXCEPTION 'unknown_time_zone' USING ERRCODE = '22023';
  END IF;
  NEW.location := trim(NEW.location);
  RETURN NEW;
END $$;
CREATE TRIGGER district_place_check BEFORE INSERT OR UPDATE ON district_place
  FOR EACH ROW EXECUTE FUNCTION eduos_district_place_check();
REVOKE ALL ON FUNCTION eduos_district_place_check() FROM PUBLIC;

-- Today in the district's zone; UTC until the district has set one.
CREATE FUNCTION eduos_district_today(p_district uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (now() AT TIME ZONE coalesce(
    (SELECT p.time_zone FROM district_place p WHERE p.district_id = p_district AND p_district = eduos_ctx_district()), 'UTC'))::date
$$;
REVOKE ALL ON FUNCTION eduos_district_today(uuid) FROM PUBLIC;

DO $$ BEGIN
  -- The chief of staff gets the district's day through eduos_district_today, not the table.
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('district_place');
  END IF;
END $$;
