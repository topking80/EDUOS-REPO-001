-- CS-03: learner-to-learner sharing through the school node, with Report.
-- A learner's file always goes up to the node (or the EduOS server, which is
-- the same code): checked by its bytes, scanned by ClamAV, stored privately,
-- offered to one classmate, who accepts, declines or reports it. The teacher
-- sees the whole log, can review a reported file, remove any file still held,
-- pause a learner's sending, and end the session.
--
-- 1. A transfer can be 'reported' (the recipient reported it; it can no longer
--    be downloaded by them).
-- 2. class_share_reports: who reported which file, and why. The reporter and
--    the session's managers can read it; nobody can change or delete it.
-- 3. A link can be for review: a manager's link to a reported file.
-- 4. Removed and declined files are purged at the next sweep, not after the
--    retention days.

ALTER TABLE class_share_transfers DROP CONSTRAINT IF EXISTS class_share_transfers_status_check;
ALTER TABLE class_share_transfers ADD CONSTRAINT class_share_transfers_status_check
  CHECK (status IN ('offered','accepted','declined','removed','reported'));

CREATE TABLE class_share_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  session_id uuid NOT NULL REFERENCES class_share_sessions(id),
  transfer_id uuid NOT NULL UNIQUE REFERENCES class_share_transfers(id),
  reporter_user_id uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE class_share_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE class_share_reports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON class_share_reports
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY report_read ON class_share_reports AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR reporter_user_id = eduos_ctx_user() OR eduos_class_share_manager(session_id));
-- Only the file's recipient reports it, and only a file from a classmate.
CREATE POLICY report_file ON class_share_reports AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR (reporter_user_id = eduos_ctx_user() AND EXISTS (
    SELECT 1 FROM class_share_transfers t JOIN class_share_members m ON m.session_id = t.session_id AND m.user_id = t.sender_user_id
     WHERE t.id = transfer_id AND t.session_id = class_share_reports.session_id
       AND t.recipient_user_id = eduos_ctx_user() AND m.member_role = 'student')));

ALTER TABLE class_share_links ADD COLUMN IF NOT EXISTS review boolean NOT NULL DEFAULT false;

-- Redeem: a learner's link works for an accepted file; a manager's review
-- link also for a reported one.
CREATE OR REPLACE FUNCTION eduos_class_share_redeem(p_hash text)
RETURNS TABLE(district_id uuid, transfer_id uuid, object_key text, file_name text, mime_type text, sha256 text, size_bytes bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN QUERY UPDATE class_share_links l SET used_at = now()
    FROM class_share_transfers t
   WHERE l.token_hash = p_hash AND l.used_at IS NULL AND l.expires_at > now()
     AND t.id = l.transfer_id AND t.object_key IS NOT NULL AND t.purged_at IS NULL
     AND (t.status = 'accepted' OR (l.review AND t.status = 'reported'))
  RETURNING t.district_id, t.id, t.object_key, t.file_name, t.mime_type, t.sha256, t.size_bytes;
END $$;

-- The sweep: past the retention days, or removed or declined (no one can get
-- those any more, so they go at once).
CREATE OR REPLACE FUNCTION eduos_class_share_due_purge(p_limit integer) RETURNS TABLE(transfer_id uuid, object_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.object_key FROM class_share_transfers t
    LEFT JOIN class_share_settings st ON st.district_id = t.district_id
   WHERE t.object_key IS NOT NULL AND t.purged_at IS NULL
     AND (t.status IN ('removed','declined') OR t.created_at < now() - make_interval(days => coalesce(st.retention_days, 7)))
   ORDER BY t.created_at LIMIT least(greatest(p_limit, 1), 1000)
$$;
REVOKE ALL ON FUNCTION eduos_class_share_redeem(text), eduos_class_share_due_purge(integer) FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    GRANT SELECT, INSERT ON class_share_reports TO eduos_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON class_share_reports FROM eduos_app;
    GRANT EXECUTE ON FUNCTION eduos_class_share_redeem(text), eduos_class_share_due_purge(integer) TO eduos_app;
  END IF;
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('class_share_reports');
  END IF;
END $$;
