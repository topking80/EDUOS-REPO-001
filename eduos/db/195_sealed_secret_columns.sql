-- SEC-02 (2026-11-29 audit, High): the runtime role can no longer read stored
-- provider secrets with an ordinary SELECT. The API never returned them, but
-- the role could read the ciphertext of every provider credential in its
-- district: a stray SELECT *, a debug query or an injection would have
-- exposed it.
--
-- runtime_grants.template.sql now gives the runtime role column-level SELECT
-- on these tables, leaving out each secret column:
--   commerce_provider_accounts.secrets_enc       (payment processors)
--   district_stream_settings.secrets_enc         (livestream provider)
--   integration_connectors.client_secret_enc     (SIS / Canvas)
--   integration_canvas_oauth_grants.access_token_enc, refresh_token_enc
--   sports_connectors.secret_enc                 (GameChanger, Hudl, ...)
-- Writing them is unchanged. The only reads left are the definers below and
-- the existing commerce ones (eduos_commerce_checkout_account,
-- eduos_commerce_webhook_account), each for one record in the caller's
-- district, used just before the API decrypts it to call the provider.
-- Livestream secrets are never decrypted, so they get a presence flag
-- instead of a reader.
--
-- No grants here: the runtime grants template is the one place they live.

ALTER TABLE district_stream_settings
  ADD COLUMN has_credentials boolean GENERATED ALWAYS AS (secrets_enc IS NOT NULL) STORED;

CREATE FUNCTION eduos_integration_connector_secret(p_connector uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); s text;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  SELECT x.client_secret_enc INTO s FROM integration_connectors x WHERE x.id = p_connector AND x.district_id = d;
  RETURN s;
END; $$;

CREATE FUNCTION eduos_canvas_grant_tokens(p_connector uuid)
RETURNS TABLE(access_token_enc text, refresh_token_enc text, expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district();
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT g.access_token_enc, g.refresh_token_enc, g.expires_at
    FROM integration_canvas_oauth_grants g WHERE g.connector_id = p_connector AND g.district_id = d;
END; $$;

CREATE FUNCTION eduos_sports_connector_secret(p_connector uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d uuid := eduos_ctx_district(); s text;
BEGIN
  IF d IS NULL THEN RAISE EXCEPTION 'session context required' USING ERRCODE = '42501'; END IF;
  SELECT k.secret_enc INTO s FROM sports_connectors k WHERE k.id = p_connector AND k.district_id = d AND k.status = 'approved';
  RETURN s;
END; $$;

REVOKE ALL ON FUNCTION eduos_integration_connector_secret(uuid), eduos_canvas_grant_tokens(uuid), eduos_sports_connector_secret(uuid) FROM PUBLIC;
