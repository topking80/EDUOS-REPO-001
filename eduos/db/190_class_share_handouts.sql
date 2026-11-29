-- CS-02 (docs/CLASS-SHARE.md): handouts through the EduOS server or school
-- node (the district's choice of 2026-11-28 over device-to-device for now).
-- The teacher uploads once; the server checks the bytes (not the name),
-- scans with ClamAV, records SHA-256 and stores the file privately. Each
-- learner gets a one-time link that works for a minute, for one file, once.
-- Stored files are deleted after the district's retention days.

ALTER TABLE class_share_transfers
  ADD COLUMN IF NOT EXISTS object_key text CHECK (object_key IS NULL OR object_key ~ '^class-share/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
  ADD COLUMN IF NOT EXISTS mime_type text CHECK (mime_type IS NULL OR char_length(mime_type) <= 120),
  ADD COLUMN IF NOT EXISTS scanned_at timestamptz,
  ADD COLUMN IF NOT EXISTS purged_at timestamptz;

CREATE TABLE class_share_links (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  transfer_id uuid NOT NULL REFERENCES class_share_transfers(id),
  district_id uuid NOT NULL REFERENCES districts(id),
  user_id uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at <= created_at + interval '5 minutes')
);
CREATE INDEX class_share_links_transfer ON class_share_links(transfer_id);
ALTER TABLE class_share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE class_share_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON class_share_links
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- A person makes and sees only their own links, and only for a file they can see.
CREATE POLICY own_links ON class_share_links AS RESTRICTIVE FOR ALL
  USING (eduos_is_table_owner() OR user_id = eduos_ctx_user())
  WITH CHECK (eduos_is_table_owner() OR (user_id = eduos_ctx_user() AND EXISTS (SELECT 1 FROM class_share_transfers t WHERE t.id = transfer_id)));

-- Redeem a link (the download itself carries no session): once, before it
-- expires, for a file that is stored, accepted and in an open or recent session.
CREATE FUNCTION eduos_class_share_redeem(p_hash text)
RETURNS TABLE(district_id uuid, transfer_id uuid, object_key text, file_name text, mime_type text, sha256 text, size_bytes bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN QUERY UPDATE class_share_links l SET used_at = now()
    FROM class_share_transfers t
   WHERE l.token_hash = p_hash AND l.used_at IS NULL AND l.expires_at > now()
     AND t.id = l.transfer_id AND t.object_key IS NOT NULL AND t.purged_at IS NULL AND t.status = 'accepted'
  RETURNING t.district_id, t.id, t.object_key, t.file_name, t.mime_type, t.sha256, t.size_bytes;
END $$;
-- The retention sweep (no session, like the history preservation sweep):
-- stored files past their district's retention days, and marking one purged.
CREATE FUNCTION eduos_class_share_due_purge(p_limit integer) RETURNS TABLE(transfer_id uuid, object_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.object_key FROM class_share_transfers t
    LEFT JOIN class_share_settings st ON st.district_id = t.district_id
   WHERE t.object_key IS NOT NULL AND t.purged_at IS NULL
     AND t.created_at < now() - make_interval(days => coalesce(st.retention_days, 7))
   ORDER BY t.created_at LIMIT least(greatest(p_limit, 1), 1000)
$$;
CREATE FUNCTION eduos_class_share_mark_purged(p_transfer uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE class_share_transfers SET purged_at = now(), object_key = NULL WHERE id = p_transfer AND purged_at IS NULL
$$;
REVOKE ALL ON FUNCTION eduos_class_share_redeem(text), eduos_class_share_due_purge(integer), eduos_class_share_mark_purged(uuid) FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    GRANT SELECT, INSERT ON class_share_links TO eduos_app;
    GRANT UPDATE (object_key, mime_type, scanned_at, purged_at) ON class_share_transfers TO eduos_app;
    GRANT EXECUTE ON FUNCTION eduos_class_share_redeem(text), eduos_class_share_due_purge(integer), eduos_class_share_mark_purged(uuid) TO eduos_app;
  END IF;
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('class_share_links');
  END IF;
END $$;
