-- Publication evidence foundation; no runtime read grants or automatic publication.
SET search_path = master_control, pg_temp;
CREATE TABLE district_boundary_publications (
 boundary_release_id uuid PRIMARY KEY REFERENCES district_boundary_releases(id),
 validation_sha256 text NOT NULL CHECK (validation_sha256 ~ '^[0-9a-f]{64}$'),
 approval_sha256 text NOT NULL UNIQUE CHECK (approval_sha256 ~ '^[0-9a-f]{64}$'),
 change_reference text NOT NULL CHECK (length(btrim(change_reference)) BETWEEN 1 AND 200),
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 published_by name NOT NULL DEFAULT current_user,
 withdrawn_at timestamptz,
 withdrawal_reason text,
 CHECK ((withdrawn_at IS NULL AND withdrawal_reason IS NULL) OR
 (withdrawn_at IS NOT NULL AND withdrawn_at >= published_at AND
 withdrawal_reason IS NOT NULL AND length(btrim(withdrawal_reason)) BETWEEN 1 AND 500))
);
ALTER TABLE district_boundary_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE district_boundary_publications FORCE ROW LEVEL SECURITY;
CREATE POLICY boundary_publication_owner ON district_boundary_publications
 USING (current_user=pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='master_control.district_boundary_publications'::regclass)))
 WITH CHECK (current_user=pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='master_control.district_boundary_publications'::regclass)));
REVOKE ALL ON district_boundary_publications FROM PUBLIC;
-- Evidence hashes are references, not proof of verification. A later controlled
-- publisher must verify signatures and bind the reviewed immutable release.
