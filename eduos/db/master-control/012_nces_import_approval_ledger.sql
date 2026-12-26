-- Ledger foundation only: existing importers do not consume these records yet.
-- Migration owners are privileged; this is not an immutable external audit log.
SET search_path = master_control, pg_temp;

CREATE TABLE nces_import_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  approval_sha256 text NOT NULL UNIQUE CHECK (approval_sha256 ~ '^[0-9a-f]{64}$'),
  operation text NOT NULL CHECK (operation IN ('directory','statistics')),
  reporting_year text NOT NULL CHECK (reporting_year = '2024-2025'),
  source_release text NOT NULL CHECK (source_release = '1a'),
  input_sha256 text NOT NULL CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
  target_sha256 text NOT NULL CHECK (target_sha256 ~ '^[0-9a-f]{64}$'),
  validation_sha256 text NOT NULL CHECK (validation_sha256 ~ '^[0-9a-f]{64}$'),
  preflight_sha256 text NOT NULL CHECK (preflight_sha256 ~ '^[0-9a-f]{64}$'),
  change_id text NOT NULL CHECK (length(btrim(change_id)) BETWEEN 1 AND 200),
  directory_release_id uuid REFERENCES district_directory_releases(id),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '24 hours'),
  CHECK ((operation = 'statistics') = (directory_release_id IS NOT NULL)),
  UNIQUE (id, operation)
);

CREATE TABLE nces_import_consumptions (
  approval_id uuid PRIMARY KEY,
  operation text NOT NULL CHECK (operation IN ('directory','statistics')),
  directory_release_id uuid NOT NULL REFERENCES district_directory_releases(id),
  statistics_release_id uuid,
  consumed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  consumed_by name NOT NULL DEFAULT current_user,
  FOREIGN KEY (approval_id, operation) REFERENCES nces_import_approvals(id, operation),
  FOREIGN KEY (statistics_release_id, directory_release_id)
    REFERENCES district_statistics_releases(id, directory_release_id),
  CHECK ((operation = 'statistics') = (statistics_release_id IS NOT NULL))
);

ALTER TABLE nces_import_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE nces_import_approvals FORCE ROW LEVEL SECURITY;
ALTER TABLE nces_import_consumptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE nces_import_consumptions FORCE ROW LEVEL SECURITY;

CREATE POLICY nces_approval_owner ON nces_import_approvals
  USING (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.nces_import_approvals'::regclass)))
  WITH CHECK (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.nces_import_approvals'::regclass)));
CREATE POLICY nces_consumption_owner ON nces_import_consumptions
  USING (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.nces_import_consumptions'::regclass)))
  WITH CHECK (current_user = pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.nces_import_consumptions'::regclass)));

-- Invoker rights, no runtime grant. Call in the same transaction as the import.
-- Approval registration must follow independent signature/evidence verification.
CREATE FUNCTION consume_nces_import_approval(
  p_approval_id uuid, p_operation text, p_input_sha256 text,
  p_target_sha256 text, p_directory_release_id uuid, p_statistics_release_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = master_control, pg_temp
AS $$
DECLARE
  a nces_import_approvals%ROWTYPE;
  d district_directory_releases%ROWTYPE;
BEGIN
  IF current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'master_control.nces_import_approvals'::regclass)) THEN
    RAISE EXCEPTION 'Migration owner required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM nces_import_approvals WHERE id = p_approval_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Approval not found'; END IF;
  IF clock_timestamp() < a.issued_at OR clock_timestamp() >= a.expires_at THEN
    RAISE EXCEPTION 'Approval outside validity window';
  END IF;
  IF a.operation IS DISTINCT FROM p_operation
     OR a.input_sha256 IS DISTINCT FROM p_input_sha256
     OR a.target_sha256 IS DISTINCT FROM p_target_sha256 THEN
    RAISE EXCEPTION 'Approval scope mismatch';
  END IF;
  IF EXISTS (SELECT 1 FROM nces_import_consumptions WHERE approval_id = a.id) THEN
    RAISE EXCEPTION 'Approval already consumed' USING ERRCODE = '23505';
  END IF;
  SELECT * INTO d FROM district_directory_releases WHERE id = p_directory_release_id;
  IF NOT FOUND OR d.reporting_year IS DISTINCT FROM a.reporting_year THEN
    RAISE EXCEPTION 'Directory release mismatch';
  END IF;
  IF a.operation = 'directory' THEN
    IF p_statistics_release_id IS NOT NULL OR d.source_sha256 IS DISTINCT FROM a.input_sha256 THEN
      RAISE EXCEPTION 'Directory input mismatch';
    END IF;
  ELSE
    IF a.directory_release_id IS DISTINCT FROM p_directory_release_id OR p_statistics_release_id IS NULL THEN
      RAISE EXCEPTION 'Statistics release mismatch';
    END IF;
  END IF;
  INSERT INTO nces_import_consumptions(approval_id, operation, directory_release_id, statistics_release_id)
    VALUES (a.id, a.operation, p_directory_release_id, p_statistics_release_id);
END;
$$;

REVOKE ALL ON nces_import_approvals, nces_import_consumptions FROM PUBLIC;
REVOKE ALL ON FUNCTION consume_nces_import_approval(uuid,text,text,text,uuid,uuid) FROM PUBLIC;
