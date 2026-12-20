-- WATCH-01 slice 1b: passkeys for viewer accounts. A viewer who signed in
-- with Google, Apple or Microsoft in the last 10 minutes can add a passkey;
-- the passkey then signs in to that same account. No passkey-only sign-up: an
-- account still starts from a provider-verified email. The WebAuthn checks are
-- in src/webauthn.js; the database keeps the public key, the counter and the
-- one-time challenges, reached by the runtime role only through these definers.

CREATE TABLE viewer_passkeys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  viewer_id uuid NOT NULL REFERENCES viewer_accounts(id),
  credential_id text NOT NULL UNIQUE CHECK (credential_id ~ '^[A-Za-z0-9_-]+$' AND length(credential_id) BETWEEN 22 AND 1366),
  public_key jsonb NOT NULL CHECK (public_key->>'kty' IN ('EC','RSA')),
  alg integer NOT NULL CHECK (alg IN (-7, -257)),
  sign_count bigint NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  removed_at timestamptz
);
CREATE INDEX viewer_passkeys_viewer ON viewer_passkeys(viewer_id) WHERE removed_at IS NULL;

CREATE TABLE viewer_passkey_challenges (
  challenge_hash text PRIMARY KEY CHECK (challenge_hash ~ '^[a-f0-9]{64}$'),
  purpose text NOT NULL CHECK (purpose IN ('register','sign_in')),
  viewer_id uuid REFERENCES viewer_accounts(id),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((purpose = 'register') = (viewer_id IS NOT NULL))
);

ALTER TABLE viewer_passkeys ENABLE ROW LEVEL SECURITY;
ALTER TABLE viewer_passkeys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON viewer_passkeys USING (eduos_is_table_owner() OR viewer_id = eduos_ctx_viewer()) WITH CHECK (eduos_is_table_owner() OR viewer_id = eduos_ctx_viewer());
SELECT eduos_close_to_chief_of_staff('viewer_passkeys');
ALTER TABLE viewer_passkey_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE viewer_passkey_challenges FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON viewer_passkey_challenges USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff('viewer_passkey_challenges');

-- A passkey session and its audit rows name 'passkey' as the way in.
ALTER TABLE viewer_sessions DROP CONSTRAINT viewer_sessions_provider_check;
ALTER TABLE viewer_sessions ADD CONSTRAINT viewer_sessions_provider_check CHECK (provider IN ('google','apple','microsoft','passkey'));
ALTER TABLE viewer_audit_events DROP CONSTRAINT viewer_audit_events_provider_check;
ALTER TABLE viewer_audit_events ADD CONSTRAINT viewer_audit_events_provider_check CHECK (provider IN ('google','apple','microsoft','passkey'));
ALTER TABLE viewer_audit_events DROP CONSTRAINT viewer_audit_events_action_check;
ALTER TABLE viewer_audit_events ADD CONSTRAINT viewer_audit_events_action_check CHECK (action IN ('sign_up','sign_in','sign_out','passkey_added','passkey_removed'));

-- ---------------------------------------------------------------- challenges
-- A registration challenge needs a live session that signed in with a provider in the last 10 minutes.
CREATE FUNCTION eduos_viewer_passkey_challenge(p_challenge_hash text, p_purpose text, p_session uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE vid uuid;
BEGIN
  DELETE FROM viewer_passkey_challenges WHERE expires_at <= now();
  IF p_purpose = 'register' THEN
    SELECT s.viewer_id INTO vid FROM viewer_sessions s JOIN viewer_accounts a ON a.id = s.viewer_id AND a.status = 'active'
     WHERE s.id = p_session AND s.revoked_at IS NULL AND s.expires_at > now() AND s.provider <> 'passkey' AND s.created_at > now() - interval '10 minutes';
    IF vid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'recent_sign_in_required'); END IF;
  ELSIF p_purpose <> 'sign_in' THEN
    RAISE EXCEPTION 'unknown challenge purpose' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO viewer_passkey_challenges(challenge_hash, purpose, viewer_id, expires_at) VALUES (p_challenge_hash, p_purpose, vid, now() + interval '5 minutes');
  RETURN jsonb_build_object('ok', true, 'viewerId', vid);
END $$;

-- Single use: consumed whether or not the rest of the check succeeds.
CREATE FUNCTION eduos_viewer_passkey_take_challenge(p_challenge_hash text, p_purpose text, p_viewer uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c viewer_passkey_challenges%ROWTYPE;
BEGIN
  DELETE FROM viewer_passkey_challenges WHERE challenge_hash = p_challenge_hash RETURNING * INTO c;
  RETURN FOUND AND c.purpose = p_purpose AND c.viewer_id IS NOT DISTINCT FROM p_viewer AND c.expires_at > now();
END $$;

-- ---------------------------------------------------------------- the viewer's passkeys
CREATE FUNCTION eduos_viewer_passkey_add(p_viewer uuid, p_credential_id text, p_public_key jsonb, p_alg integer, p_sign_count bigint, p_name text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE pid uuid;
BEGIN
  PERFORM 1 FROM viewer_accounts WHERE id = p_viewer AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'viewer_account_disabled'); END IF;
  IF (SELECT count(*) FROM viewer_passkeys WHERE viewer_id = p_viewer AND removed_at IS NULL) >= 10 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'passkey_limit_reached');
  END IF;
  IF EXISTS (SELECT 1 FROM viewer_passkeys WHERE credential_id = p_credential_id) THEN RETURN jsonb_build_object('ok', false, 'error', 'passkey_already_added'); END IF;
  INSERT INTO viewer_passkeys(viewer_id, credential_id, public_key, alg, sign_count, name) VALUES (p_viewer, p_credential_id, p_public_key, p_alg, p_sign_count, p_name) RETURNING id INTO pid;
  INSERT INTO viewer_audit_events(viewer_id, action, provider) VALUES (p_viewer, 'passkey_added', 'passkey');
  RETURN jsonb_build_object('ok', true, 'id', pid);
END $$;

CREATE FUNCTION eduos_viewer_passkeys(p_viewer uuid)
RETURNS TABLE(id uuid, name text, created_at timestamptz, last_used_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.name, p.created_at, p.last_used_at FROM viewer_passkeys p WHERE p.viewer_id = p_viewer AND p.removed_at IS NULL ORDER BY p.created_at, p.id
$$;

-- Removing a passkey keeps the row (removed_at); it never signs in again.
CREATE FUNCTION eduos_viewer_passkey_remove(p_viewer uuid, p_passkey uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE viewer_passkeys SET removed_at = now() WHERE id = p_passkey AND viewer_id = p_viewer AND removed_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO viewer_audit_events(viewer_id, action, provider) VALUES (p_viewer, 'passkey_removed', 'passkey');
  RETURN true;
END $$;

-- ---------------------------------------------------------------- signing in with a passkey
CREATE FUNCTION eduos_viewer_passkey_key(p_credential_id text)
RETURNS TABLE(passkey_id uuid, viewer_id uuid, public_key jsonb, alg integer, sign_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.viewer_id, p.public_key, p.alg, p.sign_count FROM viewer_passkeys p JOIN viewer_accounts a ON a.id = p.viewer_id AND a.status = 'active'
   WHERE p.credential_id = p_credential_id AND p.removed_at IS NULL
$$;

-- The counter moves forward in the same statement that starts the session, so two sign-ins can't both use one count.
CREATE FUNCTION eduos_viewer_passkey_sign_in(p_passkey uuid, p_sign_count bigint, p_token_hash text, p_csrf_hash text, p_ttl_hours integer, p_max_sessions integer, p_previous_hash text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE vid uuid; exp timestamptz := now() + make_interval(hours => least(greatest(p_ttl_hours, 1), 24));
BEGIN
  UPDATE viewer_passkeys p SET sign_count = p_sign_count, last_used_at = now()
   WHERE p.id = p_passkey AND p.removed_at IS NULL AND (p.sign_count < p_sign_count OR (p.sign_count = 0 AND p_sign_count = 0))
     AND EXISTS (SELECT 1 FROM viewer_accounts a WHERE a.id = p.viewer_id AND a.status = 'active')
  RETURNING p.viewer_id INTO vid;
  IF vid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'passkey_not_valid'); END IF;
  IF p_previous_hash IS NOT NULL THEN UPDATE viewer_sessions SET revoked_at = now() WHERE token_hash = p_previous_hash AND revoked_at IS NULL; END IF;
  INSERT INTO viewer_sessions(token_hash, csrf_token_hash, viewer_id, provider, expires_at) VALUES (p_token_hash, p_csrf_hash, vid, 'passkey', exp);
  UPDATE viewer_sessions SET revoked_at = now() WHERE viewer_id = vid AND revoked_at IS NULL AND id NOT IN (
    SELECT id FROM viewer_sessions WHERE viewer_id = vid AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC, id DESC LIMIT greatest(p_max_sessions, 1));
  INSERT INTO viewer_audit_events(viewer_id, action, provider) VALUES (vid, 'sign_in', 'passkey');
  RETURN jsonb_build_object('ok', true, 'viewerId', vid, 'expiresAt', exp);
END $$;

REVOKE ALL ON FUNCTION eduos_viewer_passkey_challenge(text,text,uuid), eduos_viewer_passkey_take_challenge(text,text,uuid),
  eduos_viewer_passkey_add(uuid,text,jsonb,integer,bigint,text), eduos_viewer_passkeys(uuid), eduos_viewer_passkey_remove(uuid,uuid),
  eduos_viewer_passkey_key(text), eduos_viewer_passkey_sign_in(uuid,bigint,text,text,integer,integer,text) FROM PUBLIC;
