-- IMP-02: deleting a learner's records deletes their stored files too.
--
-- Record deletion (db/205) removed the rows that point at a learner's photos
-- and documents (Student History attachments, family photos, guardian
-- documents, capsule photos) but left the files in the bucket, and their
-- entries in private_media_objects.
--
-- Now eduos_purge_rows collects the files those rows point at before
-- deleting them, and afterwards removes each file no remaining row points at
-- from the registry and queues its storage key in storage_deletions. The
-- route removes queued files right after the deletion commits
-- (src/storage-deletions.js); the nightly retention run retries anything left.
-- Group media (club and team photos, activity_media_assets) aren't the
-- learner's own and stay. Kept records (Student History unless the family
-- asked, db/205) keep their files.

CREATE TABLE storage_deletions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  storage_key text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('learner_records_deleted')),
  queued_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  last_error text CHECK (last_error IS NULL OR length(last_error) <= 300),
  done_at timestamptz
);
CREATE INDEX storage_deletions_due ON storage_deletions(district_id, queued_at) WHERE done_at IS NULL;
ALTER TABLE storage_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_deletions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON storage_deletions
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
CREATE POLICY definers_only ON storage_deletions AS RESTRICTIVE FOR ALL
  USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());

CREATE OR REPLACE FUNCTION eduos_purge_rows(p_id uuid, p_keep text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t record; n int; out jsonb := '{}'::jsonb; blocked text[] := '{}'; assets uuid[] := '{}'; a uuid; got uuid[]; referenced boolean; files int := 0; k record;
BEGIN
  PERFORM set_config('eduos.retention_purge', 'on', true);
  -- IMP-02: the stored files these rows point at (photos, documents), collected before the rows go.
  FOR t IN SELECT a1.table_name::text AS tbl, l.column_name::text AS col FROM information_schema.columns a1
             JOIN information_schema.columns l ON l.table_schema = a1.table_schema AND l.table_name = a1.table_name
              AND l.column_name IN ('student_id', 'subject_student_id', 'learner_id', 'family_learner_id', 'ps_learner_id') AND l.data_type = 'uuid'
            WHERE a1.table_schema = 'public' AND a1.column_name = 'asset_id' AND a1.data_type = 'uuid'
              AND a1.table_name::text <> ALL (coalesce(p_keep, '{}')) LOOP
    EXECUTE format('SELECT array_agg(DISTINCT asset_id) FROM %I WHERE %I = $1 AND asset_id IS NOT NULL', t.tbl, t.col) INTO got USING p_id;
    assets := assets || coalesce(got, '{}');
  END LOOP;
  FOR pass IN 1..15 LOOP
    blocked := '{}';
    FOR t IN SELECT c.table_name::text AS tbl, c.column_name::text AS col FROM information_schema.columns c
               JOIN pg_tables p ON p.schemaname = 'public' AND p.tablename = c.table_name
              WHERE c.table_schema = 'public' AND c.data_type = 'uuid'
                AND c.column_name IN ('student_id', 'subject_student_id', 'learner_id', 'family_learner_id', 'ps_learner_id')
                AND c.table_name NOT IN ('students', 'family_learners', 'private_school_learners')
                AND c.table_name::text <> ALL (coalesce(p_keep, '{}'))
              ORDER BY 1, 2 LOOP
      BEGIN
        PERFORM eduos_purge_descendants(t.tbl, format('SELECT * FROM %I WHERE %I = %L', t.tbl, t.col, p_id), p_keep, 0);
        EXECUTE format('DELETE FROM %I WHERE %I = $1', t.tbl, t.col) USING p_id;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN out := out || jsonb_build_object(t.tbl, coalesce((out->>t.tbl)::int, 0) + n); END IF;
      EXCEPTION WHEN foreign_key_violation THEN blocked := blocked || t.tbl;
      END;
    END LOOP;
    EXIT WHEN cardinality(blocked) = 0;
  END LOOP;
  IF cardinality(blocked) > 0 THEN RAISE EXCEPTION 'learner rows still referenced in %', blocked USING ERRCODE = 'P0001'; END IF;
  -- A file no remaining row points at is removed from the registry and queued
  -- for deletion from the bucket (after the transaction commits).
  FOREACH a IN ARRAY (SELECT coalesce(array_agg(DISTINCT x), '{}') FROM unnest(assets) x) LOOP
    referenced := false;
    FOR t IN SELECT table_name::text AS tbl FROM information_schema.columns
              WHERE table_schema = 'public' AND column_name = 'asset_id' AND data_type = 'uuid' AND table_name <> 'private_media_objects'
                AND table_name IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public') LOOP
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE asset_id = $1)', t.tbl) INTO referenced USING a;
      EXIT WHEN referenced;
    END LOOP;
    CONTINUE WHEN referenced;
    PERFORM eduos_purge_descendants('private_media_objects', format('SELECT * FROM private_media_objects WHERE asset_id = %L', a), p_keep, 0);
    FOR k IN DELETE FROM private_media_objects WHERE asset_id = a RETURNING district_id, storage_key LOOP
      INSERT INTO storage_deletions(district_id, storage_key, reason) VALUES (k.district_id, k.storage_key, 'learner_records_deleted');
      files := files + 1;
    END LOOP;
  END LOOP;
  IF files > 0 THEN out := out || jsonb_build_object('files_queued_for_deletion', files); END IF;
  RETURN out;
END $$;

-- Files waiting to be removed from the bucket, and the outcome of a removal:
-- the superintendent's session (right after a deletion) or the owner (retention).
CREATE FUNCTION eduos_storage_deletions_due(p_limit integer) RETURNS TABLE(id uuid, storage_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.id, d.storage_key FROM storage_deletions d
   WHERE d.district_id = eduos_ctx_district() AND d.done_at IS NULL AND d.attempts < 20
     AND (eduos_owner_session() OR coalesce(eduos_ctx_role(), '') = 'superintendent')
   ORDER BY d.queued_at LIMIT least(greatest(p_limit, 1), 1000)
$$;
CREATE FUNCTION eduos_storage_deletion_result(p_id uuid, p_error text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE storage_deletions SET done_at = CASE WHEN p_error IS NULL THEN now() END, attempts = attempts + 1, last_error = left(p_error, 300)
   WHERE id = p_id AND district_id = eduos_ctx_district() AND (eduos_owner_session() OR coalesce(eduos_ctx_role(), '') = 'superintendent')
$$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION eduos_storage_deletions_due(integer), eduos_storage_deletion_result(uuid, text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eduos_app') THEN
    REVOKE ALL ON storage_deletions FROM eduos_app;
    GRANT EXECUTE ON FUNCTION eduos_storage_deletions_due(integer), eduos_storage_deletion_result(uuid, text) TO eduos_app;
  END IF;
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('storage_deletions');
  END IF;
END $$;
