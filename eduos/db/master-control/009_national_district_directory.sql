-- DIR-02: source snapshots, not enrolled federation nodes or district tenants.
-- No runtime grants in this slice. The migration owner alone stages records.
SET search_path = master_control, pg_temp;

CREATE TABLE district_directory_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporting_year text NOT NULL CHECK (reporting_year ~ '^[0-9]{4}-[0-9]{4}$'),
  source_url text NOT NULL CHECK (source_url ~ '^https://' AND length(source_url) <= 2048),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_url, source_sha256)
);

CREATE TABLE district_directory_agencies (
  release_id uuid NOT NULL REFERENCES district_directory_releases(id),
  nces_lea_id text NOT NULL CHECK (nces_lea_id ~ '^[0-9]{7}$'),
  jurisdiction text NOT NULL CHECK (jurisdiction IN (
    'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA',
    'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
    'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
    'VA','WA','WV','WI','WY','DC','PR','VI','GU','AS','MP')),
  state_lea_id text CHECK (length(state_lea_id) BETWEEN 1 AND 128),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 512),
  agency_type text CHECK (length(agency_type) BETWEEN 1 AND 128),
  operational_status text CHECK (length(operational_status) BETWEEN 1 AND 128),
  physical_address jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(physical_address) = 'object'),
  phone text CHECK (length(phone) BETWEEN 1 AND 64),
  website text CHECK (length(website) BETWEEN 1 AND 2048),
  PRIMARY KEY (release_id, nces_lea_id)
);
CREATE INDEX district_directory_jurisdiction ON district_directory_agencies (release_id, jurisdiction, name, nces_lea_id);

-- Explicitly deny PUBLIC. Runtime roles receive no grants from the template.
-- FORCE RLS protects the tables even if a non-owner is inadvertently granted access.
ALTER TABLE district_directory_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_directory_releases FORCE ROW LEVEL SECURITY;
ALTER TABLE district_directory_agencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_directory_agencies FORCE ROW LEVEL SECURITY;

CREATE POLICY directory_release_owner ON district_directory_releases
  USING (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.district_directory_releases'::regclass)))
  WITH CHECK (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.district_directory_releases'::regclass)));
CREATE POLICY directory_agency_owner ON district_directory_agencies
  USING (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.district_directory_agencies'::regclass)))
  WITH CHECK (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.district_directory_agencies'::regclass)));

REVOKE ALL ON district_directory_releases, district_directory_agencies FROM PUBLIC;
