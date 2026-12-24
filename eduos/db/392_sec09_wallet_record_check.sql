-- SEC-09 slice 8: a pasted credential is also compared with the school's own
-- record, so a forged signature isn't enough. The three new fields (title, kind,
-- issue date) go to the server's check only; the public answer doesn't carry them.
CREATE OR REPLACE FUNCTION eduos_wallet_credential_status(p_credential uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('status', CASE WHEN c.id IS NULL THEN 'unknown' WHEN c.revoked_at IS NOT NULL THEN 'revoked' ELSE 'active' END,
                            'schoolId', c.school_id, 'school', s.name, 'title', c.title, 'kind', c.kind, 'issuedAt', c.issued_at)
    FROM (SELECT 1) one LEFT JOIN credentials c ON c.id=p_credential AND c.district_id=eduos_ctx_district()
    LEFT JOIN schools s ON s.id=c.school_id AND s.district_id=c.district_id
$$;
