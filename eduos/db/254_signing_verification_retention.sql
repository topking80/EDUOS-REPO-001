-- SIGN-01 (slice 6): retention for the fresh sign-in proofs (db/249). A proof
-- that was never used is only an expired promise, so it goes after the window.
-- A used proof is custody evidence for the record it signed, so it stays for as
-- long as any signed record points at it (found from the foreign keys, so a
-- later slice's table is covered without editing this) and goes once none does.
-- RETENTION_SIGNING_VERIFICATION_DAYS (default 30, minimum 1). Run by the
-- src/retention.js feature loop, so a legal hold stops it like every other purge.
CREATE FUNCTION eduos_retention_feature_signing(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := nullif(current_setting('app.district_id', true), '')::uuid; n int; unreferenced text;
  days int := greatest(1, coalesce(nullif(p->>'RETENTION_SIGNING_VERIFICATION_DAYS','')::int, 30));
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'app.district_id is required'; END IF;
  SELECT string_agg(format('NOT EXISTS (SELECT 1 FROM %s r WHERE r.%I = v.id)', c.conrelid::regclass, a.attname), ' AND ')
    INTO unreferenced
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
   WHERE c.contype = 'f' AND c.confrelid = 'signing_verifications'::regclass;
  EXECUTE format('DELETE FROM signing_verifications v WHERE v.district_id = $1 AND v.expires_at < now() - make_interval(days => $2) AND %s', unreferenced)
    USING d, days;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('signing_verifications', n);
END; $$;
REVOKE ALL ON FUNCTION eduos_retention_feature_signing(jsonb) FROM PUBLIC;
