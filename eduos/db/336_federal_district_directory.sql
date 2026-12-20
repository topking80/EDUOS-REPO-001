-- DIST-LINKS 03 (docs/product/dist-links-03-federal-district-list-on-picker.md): a district's copy
-- of the federal (NCES) district list, from a file Master Control signs. Everyone in the
-- district reads it on the Select a District screens. Only the superintendent loads a
-- release, through eduos_load_federal_directory(); the route checks the file's signature
-- first (src/federal-directory-routes.js). Public records about education agencies:
-- no student, family or staff data.
--
-- Loading a newer release replaces the district rows; the releases stay as a record of
-- what was loaded, when and by whom.
CREATE TABLE federal_directory_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  release_id uuid NOT NULL,
  reporting_year text NOT NULL CHECK (reporting_year ~ '^[0-9]{4}-[0-9]{4}$'),
  source_url text NOT NULL CHECK (source_url ~ '^https://' AND length(source_url) <= 2048),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  key_fingerprint text NOT NULL CHECK (key_fingerprint ~ '^[0-9a-f]{32}$'),
  issued_at timestamptz NOT NULL,
  record_count integer NOT NULL CHECK (record_count >= 0),
  loaded_by uuid NOT NULL REFERENCES users(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (district_id, release_id),
  UNIQUE (district_id, id)
);

CREATE TABLE federal_directory_districts (
  district_id uuid NOT NULL REFERENCES districts(id),
  release_row uuid NOT NULL,
  nces_lea_id text NOT NULL CHECK (nces_lea_id ~ '^[0-9]{7}$'),
  jurisdiction text NOT NULL CHECK (jurisdiction ~ '^[A-Z]{2}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 512),
  city text CHECK (city IS NULL OR length(city) <= 128),
  -- Only an address the federal list published as https with a real host; otherwise NULL.
  website text CHECK (website IS NULL OR (website ~ '^https://[^[:space:]]+$' AND length(website) <= 500)),
  PRIMARY KEY (district_id, release_row, nces_lea_id),
  FOREIGN KEY (district_id, release_row) REFERENCES federal_directory_releases(district_id, id)
);
CREATE INDEX federal_directory_districts_state ON federal_directory_districts(district_id, release_row, jurisdiction, lower(name), nces_lea_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['federal_directory_releases','federal_directory_districts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (district_id = nullif(current_setting('app.district_id', true), '')::uuid)
      WITH CHECK (district_id = nullif(current_setting('app.district_id', true), '')::uuid)$p$, t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END $$;

-- The superintendent's load. The runtime role has no INSERT or DELETE on either table, so
-- this is the only way in. It checks the caller's role itself (never an owner-trusting
-- helper: inside a definer the owner check is always true).
CREATE FUNCTION eduos_load_federal_directory(p_release jsonb, p_records jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_district uuid := eduos_ctx_district(); v_user uuid := eduos_ctx_user(); v_id uuid;
BEGIN
  IF v_district IS NULL OR v_user IS NULL OR eduos_ctx_role() IS DISTINCT FROM 'superintendent' THEN
    RAISE EXCEPTION 'only the superintendent loads the federal district list' USING ERRCODE = '42501';
  END IF;
  INSERT INTO federal_directory_releases(district_id, release_id, reporting_year, source_url, source_sha256, file_sha256, key_fingerprint, issued_at, record_count, loaded_by)
  VALUES (v_district, (p_release->>'release_id')::uuid, p_release->>'reporting_year', p_release->>'source_url', p_release->>'source_sha256',
    p_release->>'file_sha256', p_release->>'key_fingerprint', (p_release->>'issued_at')::timestamptz, jsonb_array_length(p_records), v_user)
  RETURNING id INTO v_id;
  INSERT INTO federal_directory_districts(district_id, release_row, nces_lea_id, jurisdiction, name, city, website)
  SELECT v_district, v_id, r.nces_lea_id, r.jurisdiction, r.name, nullif(btrim(r.city), ''), r.website
    FROM jsonb_to_recordset(p_records) AS r(nces_lea_id text, jurisdiction text, name text, city text, website text);
  DELETE FROM federal_directory_districts WHERE district_id = v_district AND release_row <> v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION eduos_load_federal_directory(jsonb, jsonb) FROM PUBLIC;
