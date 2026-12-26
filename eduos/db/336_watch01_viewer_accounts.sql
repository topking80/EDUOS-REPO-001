-- WATCH-01 slice 1 (docs/WATCH-01-COMMUNITY-STREAM-VIEWERS-REQUIREMENTS.md):
-- viewer accounts for people outside a district (grandparents, former
-- students) who will watch school event streams. A viewer signs in with
-- Google, Apple or Microsoft. A viewer account belongs to no district, holds a
-- name and the provider-verified email, and has no role anywhere. Its sessions
-- live in their own table, so no district session code path or district row
-- policy ever sees one. The runtime role reaches these tables only through the
-- definer functions below (no table grants).

CREATE FUNCTION eduos_ctx_viewer() RETURNS uuid LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$ SELECT nullif(current_setting('app.viewer_id', true), '')::uuid $$;

CREATE TABLE viewer_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  email text NOT NULL CHECK (length(email) <= 320 AND email = lower(email)),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One account per provider identity (issuer + subject). Email alone is not identity.
CREATE TABLE viewer_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  viewer_id uuid NOT NULL REFERENCES viewer_accounts(id),
  provider text NOT NULL CHECK (provider IN ('google','apple','microsoft')),
  oidc_issuer text NOT NULL CHECK (length(oidc_issuer) <= 300),
  oidc_subject text NOT NULL CHECK (length(oidc_subject) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (oidc_issuer, oidc_subject)
);
CREATE INDEX viewer_identities_viewer ON viewer_identities(viewer_id);

CREATE TABLE viewer_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  csrf_token_hash text NOT NULL CHECK (csrf_token_hash ~ '^[a-f0-9]{64}$'),
  viewer_id uuid NOT NULL REFERENCES viewer_accounts(id),
  provider text NOT NULL CHECK (provider IN ('google','apple','microsoft')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX viewer_sessions_viewer ON viewer_sessions(viewer_id, created_at DESC) WHERE revoked_at IS NULL;

-- One-time sign-in state for a viewer's provider round trip.
CREATE TABLE viewer_pending_logins (
  state_hash text PRIMARY KEY CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  provider text NOT NULL CHECK (provider IN ('google','apple','microsoft')),
  nonce text NOT NULL,
  code_verifier text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE viewer_audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  viewer_id uuid NOT NULL REFERENCES viewer_accounts(id),
  action text NOT NULL CHECK (action IN ('sign_up','sign_in','sign_out')),
  provider text CHECK (provider IN ('google','apple','microsoft')),
  occurred_at timestamptz NOT NULL DEFAULT now()
);

-- A viewer is its own tenant: a row is visible only in that viewer's context.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['viewer_identities','viewer_sessions','viewer_audit_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (eduos_is_table_owner() OR viewer_id = eduos_ctx_viewer()) WITH CHECK (eduos_is_table_owner() OR viewer_id = eduos_ctx_viewer())', t);
    PERFORM eduos_close_to_chief_of_staff(t::regclass);
  END LOOP;
END $$;
ALTER TABLE viewer_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE viewer_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON viewer_accounts USING (eduos_is_table_owner() OR id = eduos_ctx_viewer()) WITH CHECK (eduos_is_table_owner() OR id = eduos_ctx_viewer());
SELECT eduos_close_to_chief_of_staff('viewer_accounts');
ALTER TABLE viewer_pending_logins ENABLE ROW LEVEL SECURITY;
ALTER TABLE viewer_pending_logins FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON viewer_pending_logins USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff('viewer_pending_logins');

-- ---------------------------------------------------------------- sign-in state
CREATE FUNCTION eduos_viewer_begin_login(p_state_hash text, p_provider text, p_nonce text, p_verifier text, p_ttl_seconds integer)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM viewer_pending_logins WHERE expires_at <= now();
  INSERT INTO viewer_pending_logins(state_hash, provider, nonce, code_verifier, expires_at)
    VALUES (p_state_hash, p_provider, p_nonce, p_verifier, now() + make_interval(secs => least(greatest(p_ttl_seconds, 60), 600)));
END $$;

-- Single use: the row is consumed whether or not the rest of the sign-in succeeds.
CREATE FUNCTION eduos_viewer_take_login(p_state_hash text, p_provider text)
RETURNS TABLE(nonce text, code_verifier text, expires_at timestamptz, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN QUERY DELETE FROM viewer_pending_logins l WHERE l.state_hash = p_state_hash
    RETURNING CASE WHEN l.provider = p_provider THEN l.nonce END, CASE WHEN l.provider = p_provider THEN l.code_verifier END,
              CASE WHEN l.provider = p_provider THEN l.expires_at ELSE '-infinity'::timestamptz END, l.created_at;
END $$;

-- ---------------------------------------------------------------- sign-up and sign-in
-- Finds the account for this provider identity, or opens one (sign-up), and
-- starts a session. A disabled account gets no session.
CREATE FUNCTION eduos_viewer_sign_in(p_provider text, p_issuer text, p_subject text, p_email text, p_display_name text,
  p_token_hash text, p_csrf_hash text, p_ttl_hours integer, p_max_sessions integer, p_previous_hash text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE vid uuid; vstatus text; created boolean := false; exp timestamptz := now() + make_interval(hours => least(greatest(p_ttl_hours, 1), 24));
BEGIN
  IF p_provider NOT IN ('google','apple','microsoft') OR coalesce(p_issuer, '') = '' OR coalesce(p_subject, '') = '' OR coalesce(p_email, '') = '' THEN
    RAISE EXCEPTION 'incomplete viewer identity' USING ERRCODE = 'check_violation';
  END IF;
  SELECT a.id, a.status INTO vid, vstatus FROM viewer_identities i JOIN viewer_accounts a ON a.id = i.viewer_id
   WHERE i.oidc_issuer = p_issuer AND i.oidc_subject = p_subject;
  IF vid IS NULL THEN
    INSERT INTO viewer_accounts(display_name, email) VALUES (p_display_name, lower(p_email)) RETURNING id, status INTO vid, vstatus;
    INSERT INTO viewer_identities(viewer_id, provider, oidc_issuer, oidc_subject) VALUES (vid, p_provider, p_issuer, p_subject);
    INSERT INTO viewer_audit_events(viewer_id, action, provider) VALUES (vid, 'sign_up', p_provider);
    created := true;
  ELSIF vstatus <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'viewer_account_disabled');
  ELSE
    -- The provider's current verified email; the name stays as it was.
    UPDATE viewer_accounts SET email = lower(p_email) WHERE id = vid AND email <> lower(p_email);
  END IF;
  IF p_previous_hash IS NOT NULL THEN UPDATE viewer_sessions SET revoked_at = now() WHERE token_hash = p_previous_hash AND revoked_at IS NULL; END IF;
  INSERT INTO viewer_sessions(token_hash, csrf_token_hash, viewer_id, provider, expires_at) VALUES (p_token_hash, p_csrf_hash, vid, p_provider, exp);
  UPDATE viewer_sessions SET revoked_at = now() WHERE viewer_id = vid AND revoked_at IS NULL AND id NOT IN (
    SELECT id FROM viewer_sessions WHERE viewer_id = vid AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC, id DESC LIMIT greatest(p_max_sessions, 1));
  INSERT INTO viewer_audit_events(viewer_id, action, provider) VALUES (vid, 'sign_in', p_provider);
  RETURN jsonb_build_object('ok', true, 'viewerId', vid, 'created', created, 'expiresAt', exp);
END $$;

-- The live session for a token, refreshing its idle clock at most once a minute.
CREATE FUNCTION eduos_viewer_session(p_token_hash text, p_idle_minutes integer)
RETURNS TABLE(session_id uuid, viewer_id uuid, display_name text, email text, provider text, csrf_token_hash text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE viewer_sessions s SET last_seen_at = now()
   WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > now()
     AND s.last_seen_at > now() - make_interval(mins => p_idle_minutes) AND s.last_seen_at < now() - interval '1 minute';
  RETURN QUERY SELECT s.id, a.id, a.display_name, a.email, s.provider, s.csrf_token_hash
    FROM viewer_sessions s JOIN viewer_accounts a ON a.id = s.viewer_id AND a.status = 'active'
   WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > now()
     AND s.last_seen_at > now() - make_interval(mins => p_idle_minutes);
END $$;

CREATE FUNCTION eduos_viewer_sign_out(p_token_hash text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE vid uuid;
BEGIN
  UPDATE viewer_sessions SET revoked_at = now() WHERE token_hash = p_token_hash AND revoked_at IS NULL RETURNING viewer_id INTO vid;
  IF vid IS NOT NULL THEN INSERT INTO viewer_audit_events(viewer_id, action) VALUES (vid, 'sign_out'); END IF;
END $$;

REVOKE ALL ON FUNCTION eduos_ctx_viewer(), eduos_viewer_begin_login(text,text,text,text,integer), eduos_viewer_take_login(text,text),
  eduos_viewer_sign_in(text,text,text,text,text,text,text,integer,integer,text), eduos_viewer_session(text,integer), eduos_viewer_sign_out(text) FROM PUBLIC;

-- Retention (src/retention.js, run as the owner) also clears viewer sessions and sign-in state.
CREATE OR REPLACE FUNCTION eduos_purge_sessions(session_days int) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s int; p int; vs int; vp int;
BEGIN
  DELETE FROM sessions WHERE (revoked_at IS NOT NULL AND revoked_at < now() - make_interval(days => session_days))
                          OR expires_at < now() - make_interval(days => session_days);
  GET DIAGNOSTICS s = ROW_COUNT;
  DELETE FROM oidc_pending_logins WHERE expires_at < now();
  GET DIAGNOSTICS p = ROW_COUNT;
  DELETE FROM viewer_sessions WHERE (revoked_at IS NOT NULL AND revoked_at < now() - make_interval(days => session_days))
                                 OR expires_at < now() - make_interval(days => session_days);
  GET DIAGNOSTICS vs = ROW_COUNT;
  DELETE FROM viewer_pending_logins WHERE expires_at < now();
  GET DIAGNOSTICS vp = ROW_COUNT;
  RETURN jsonb_build_object('sessions', s, 'oidc_pending_logins', p, 'viewer_sessions', vs, 'viewer_pending_logins', vp);
END; $$;
REVOKE ALL ON FUNCTION eduos_purge_sessions(int) FROM PUBLIC;
