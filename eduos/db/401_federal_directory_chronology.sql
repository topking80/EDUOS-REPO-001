-- DIST-LINKS 03: serialize same-district directory promotion and recheck release
-- order under the lock. Keep the existing function signature, role check and grants.
CREATE OR REPLACE FUNCTION eduos_load_federal_directory(p_release jsonb, p_records jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_district uuid := eduos_ctx_district(); v_user uuid := eduos_ctx_user(); v_id uuid;
  v_held federal_directory_releases%ROWTYPE;
BEGIN
  IF v_district IS NULL OR v_user IS NULL OR eduos_ctx_role() IS DISTINCT FROM 'superintendent' THEN
    RAISE EXCEPTION 'only the superintendent loads the federal district list' USING ERRCODE = '42501';
  END IF;
  -- Same district lock as the upload and directory read routes; also protects direct calls.
  PERFORM pg_advisory_xact_lock(hashtextextended('eduos:federal-directory:' || v_district::text, 0));
  SELECT * INTO v_held FROM federal_directory_releases
    WHERE district_id = v_district ORDER BY reporting_year DESC, issued_at DESC, loaded_at DESC LIMIT 1;
  IF FOUND THEN
    IF v_held.release_id = (p_release->>'release_id')::uuid THEN RETURN v_held.id; END IF;
    IF p_release->>'reporting_year' < v_held.reporting_year OR
       (p_release->>'reporting_year' = v_held.reporting_year AND (p_release->>'issued_at')::timestamptz <= v_held.issued_at) THEN
      RAISE EXCEPTION 'older_than_held' USING ERRCODE = '22023';
    END IF;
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
