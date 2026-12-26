-- DIR-03B2: normalized statistics snapshots, tied to an exact directory release.
-- No runtime grants. Ingestion and read exposure require separate review.
SET search_path = master_control, pg_temp;

CREATE TABLE district_statistics_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  directory_release_id uuid NOT NULL REFERENCES district_directory_releases(id),
  district_input_sha256 text NOT NULL CHECK (district_input_sha256 ~ '^[0-9a-f]{64}$'),
  school_input_sha256 text NOT NULL CHECK (school_input_sha256 ~ '^[0-9a-f]{64}$'),
  totals_input_sha256 text NOT NULL CHECK (totals_input_sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (directory_release_id, district_input_sha256, school_input_sha256, totals_input_sha256),
  UNIQUE (id, directory_release_id)
);

CREATE TABLE district_statistics_metrics (
  statistics_release_id uuid NOT NULL,
  directory_release_id uuid NOT NULL,
  nces_lea_id text NOT NULL,
  metric text NOT NULL CHECK (metric IN ('school_count','enrollment','teacher_fte','staff_fte')),
  status text NOT NULL CHECK (status IN ('reported','missing','suppressed','not_applicable')),
  value numeric,
  CHECK ((status = 'reported') = (value IS NOT NULL)),
  CHECK (value IS NULL OR (value >= 0 AND value <= 9007199254740991)),
  CHECK (metric NOT IN ('school_count','enrollment') OR value IS NULL OR value = trunc(value)),
  PRIMARY KEY (statistics_release_id, nces_lea_id, metric),
  FOREIGN KEY (statistics_release_id,directory_release_id) REFERENCES district_statistics_releases(id,directory_release_id),
  FOREIGN KEY (directory_release_id,nces_lea_id) REFERENCES district_directory_agencies(release_id,nces_lea_id)
);
CREATE INDEX district_statistics_directory_agency ON district_statistics_metrics(directory_release_id,nces_lea_id);

ALTER TABLE district_statistics_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_statistics_releases FORCE ROW LEVEL SECURITY;
ALTER TABLE district_statistics_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_statistics_metrics FORCE ROW LEVEL SECURITY;

CREATE POLICY statistics_release_owner ON district_statistics_releases
  USING (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.district_statistics_releases'::regclass)))
  WITH CHECK (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.district_statistics_releases'::regclass)));
CREATE POLICY statistics_metric_owner ON district_statistics_metrics
  USING (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.district_statistics_metrics'::regclass)))
  WITH CHECK (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.district_statistics_metrics'::regclass)));

REVOKE ALL ON district_statistics_releases, district_statistics_metrics FROM PUBLIC;
