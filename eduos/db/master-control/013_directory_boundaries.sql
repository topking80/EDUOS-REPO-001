-- DIR-06D: offline staging storage only. Native PostgreSQL box indexing avoids
-- requiring PostGIS on existing Master Control deployments. Exact polygon tests
-- and authoritative topology verification belong to later reviewed slices.
SET search_path = master_control, pg_temp;

ALTER TABLE district_directory_agencies
  ADD CONSTRAINT directory_agency_jurisdiction_identity UNIQUE (release_id,nces_lea_id,jurisdiction);

CREATE TABLE district_boundary_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  directory_release_id uuid NOT NULL REFERENCES district_directory_releases(id),
  source_url text NOT NULL CHECK (source_url ~ '^https://' AND length(source_url)<=2048),
  archive_sha256 text NOT NULL CHECK (archive_sha256 ~ '^[0-9a-f]{64}$'),
  crosswalk_sha256 text NOT NULL CHECK (crosswalk_sha256 ~ '^[0-9a-f]{64}$'),
  normalized_sha256 text NOT NULL CHECK (normalized_sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id,directory_release_id),
  UNIQUE (directory_release_id,source_url,archive_sha256,crosswalk_sha256,normalized_sha256)
);

CREATE TABLE district_boundary_features (
  boundary_release_id uuid NOT NULL,
  directory_release_id uuid NOT NULL,
  nces_lea_id text NOT NULL,
  jurisdiction text NOT NULL,
  boundary_kind text NOT NULL CHECK (boundary_kind IN ('elementary','secondary','unified')),
  geometry jsonb NOT NULL CHECK (
    jsonb_typeof(geometry)='object' AND
    COALESCE(geometry->>'type' IN ('Polygon','MultiPolygon'),false) AND
    COALESCE(jsonb_typeof(geometry->'coordinates')='array',false)
  ),
  west double precision NOT NULL CHECK (west BETWEEN -180 AND 180),
  east double precision NOT NULL CHECK (east BETWEEN -180 AND 180),
  south double precision NOT NULL CHECK (south BETWEEN -90 AND 90),
  north double precision NOT NULL CHECK (north BETWEEN -90 AND 90),
  bounds box GENERATED ALWAYS AS (box(point(west,south),point(east,north))) STORED,
  CHECK (west < east AND south < north),
  PRIMARY KEY (boundary_release_id,nces_lea_id,boundary_kind),
  FOREIGN KEY (boundary_release_id,directory_release_id) REFERENCES district_boundary_releases(id,directory_release_id),
  FOREIGN KEY (directory_release_id,nces_lea_id,jurisdiction) REFERENCES district_directory_agencies(release_id,nces_lea_id,jurisdiction)
);
CREATE INDEX district_boundary_features_bounds ON district_boundary_features USING gist(bounds);
CREATE INDEX district_boundary_features_scope ON district_boundary_features(boundary_release_id,jurisdiction,boundary_kind);
CREATE INDEX district_boundary_features_directory ON district_boundary_features(directory_release_id,nces_lea_id,jurisdiction);

ALTER TABLE district_boundary_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_boundary_releases FORCE ROW LEVEL SECURITY;
ALTER TABLE district_boundary_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_boundary_features FORCE ROW LEVEL SECURITY;

CREATE POLICY boundary_release_owner ON district_boundary_releases
 USING (current_user=pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='master_control.district_boundary_releases'::regclass)))
 WITH CHECK (current_user=pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='master_control.district_boundary_releases'::regclass)));
CREATE POLICY boundary_feature_owner ON district_boundary_features
 USING (current_user=pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='master_control.district_boundary_features'::regclass)))
 WITH CHECK (current_user=pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='master_control.district_boundary_features'::regclass)));

REVOKE ALL ON district_boundary_releases,district_boundary_features FROM PUBLIC;
-- No runtime grants. Bounding boxes are candidate filters only, not proof
-- of polygon containment. The future importer must derive bounds from geometry
-- and verify source, topology and authorization before committing a release.
