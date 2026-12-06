-- OPS-06 (slice 1): each school's equipment and asset register: furniture,
-- audio-visual, sports, instructional, kitchen and grounds equipment, with a
-- tag, where it is kept, a condition and a status. Classroom devices that EduOS controls
-- stay in the device registry (db/108). An asset is retired, never deleted,
-- and a retired asset no longer changes. The school's maintenance staff and
-- principals (and vice principals) keep it; the district reads every school.

CREATE TABLE school_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  school_id uuid NOT NULL,
  tag text NOT NULL CHECK (length(tag) BETWEEN 1 AND 40),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  category text NOT NULL CHECK (category IN ('furniture', 'audio_visual', 'sports', 'instructional', 'kitchen', 'grounds', 'other')),
  location text CHECK (location IS NULL OR length(location) BETWEEN 1 AND 80),
  condition text NOT NULL DEFAULT 'good' CHECK (condition IN ('good', 'fair', 'poor')),
  status text NOT NULL DEFAULT 'in_service' CHECK (status IN ('in_service', 'in_repair', 'retired')),
  retired_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (district_id, school_id) REFERENCES schools(district_id, id),
  UNIQUE (district_id, id),
  CHECK ((status = 'retired') = (retired_at IS NOT NULL))
);
CREATE UNIQUE INDEX school_assets_tag ON school_assets(school_id, lower(tag));

-- A retired asset doesn't change, and the server clock sets the retirement
-- time. A new asset starts in service with the server clock: status and the
-- clock columns aren't insert columns.
CREATE FUNCTION eduos_school_asset_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF OLD.status = 'retired' THEN RAISE EXCEPTION 'a retired asset does not change' USING ERRCODE = '23514'; END IF;
  NEW.retired_at = CASE WHEN NEW.status = 'retired' THEN clock_timestamp() END;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_school_asset_guard() FROM PUBLIC;
CREATE TRIGGER school_assets_guard BEFORE UPDATE ON school_assets
  FOR EACH ROW EXECUTE FUNCTION eduos_school_asset_guard();

ALTER TABLE school_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_assets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_assets
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- Read: the district, and the school's maintenance staff and principals.
CREATE POLICY school_asset_read ON school_assets AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR eduos_ctx_role() IN ('superintendent', 'it_admin')
         OR (eduos_ctx_role() IN ('principal', 'maintenance') AND school_id = eduos_ctx_school()));
-- Add: the school's maintenance staff and principals, as themselves.
CREATE POLICY school_asset_insert ON school_assets AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() IN ('principal', 'maintenance')
              AND school_id = eduos_ctx_school() AND created_by = eduos_ctx_user()));
-- Move, re-grade or retire: the same people, at their school.
CREATE POLICY school_asset_update ON school_assets AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR (eduos_ctx_role() IN ('principal', 'maintenance') AND school_id = eduos_ctx_school()))
  WITH CHECK (eduos_is_table_owner() OR (eduos_ctx_role() IN ('principal', 'maintenance') AND school_id = eduos_ctx_school()));
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('school_assets');
  END IF;
END $$;
