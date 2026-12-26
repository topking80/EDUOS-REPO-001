-- WATCH-01 slice 5 (db/354): a viewer signs in to the phone app. As for a
-- district sign-in on the phone (db/037, RFC 8252), the app opens the system
-- browser to /auth/viewer/:provider/login?next=native with a PKCE challenge
-- of its own and a registered redirect. After the provider sign-in the
-- server sends the app a single-use handoff code (60 seconds), which the app
-- redeems with its verifier at POST /auth/viewer/native/token for a viewer
-- session it sends as "Authorization: Bearer". The handoff holds no session
-- secret: the session is made when the code is redeemed, in the same
-- statement that consumes it and checks the verifier.

ALTER TABLE viewer_pending_logins
  ADD COLUMN app_challenge text CHECK (app_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  ADD COLUMN app_redirect text CHECK (length(app_redirect) <= 200),
  ADD CONSTRAINT viewer_pending_native_complete CHECK ((app_challenge IS NULL) = (app_redirect IS NULL));

CREATE TABLE viewer_native_handoffs (
  code_hash text PRIMARY KEY CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  app_challenge text NOT NULL CHECK (app_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  viewer_id uuid NOT NULL REFERENCES viewer_accounts(id),
  provider text NOT NULL CHECK (provider IN ('google','apple','microsoft')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX viewer_native_handoffs_expiry ON viewer_native_handoffs(expires_at);
ALTER TABLE viewer_native_handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE viewer_native_handoffs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON viewer_native_handoffs USING (eduos_is_table_owner()) WITH CHECK (eduos_is_table_owner());
SELECT eduos_close_to_chief_of_staff('viewer_native_handoffs');

-- The native half of a sign-in's state (the browser half stays in the state cookie).
CREATE FUNCTION eduos_viewer_begin_login(p_state_hash text, p_provider text, p_nonce text, p_verifier text, p_ttl_seconds integer,
  p_app_challenge text, p_app_redirect text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM viewer_pending_logins WHERE expires_at <= now();
  INSERT INTO viewer_pending_logins(state_hash, provider, nonce, code_verifier, expires_at, app_challenge, app_redirect)
    VALUES (p_state_hash, p_provider, p_nonce, p_verifier, now() + make_interval(secs => least(greatest(p_ttl_seconds, 60), 600)), p_app_challenge, p_app_redirect);
END $$;

-- The same single-use take, now also returning the native half (NULL for a browser sign-in).
DROP FUNCTION eduos_viewer_take_login(text, text);
CREATE FUNCTION eduos_viewer_take_login(p_state_hash text, p_provider text)
RETURNS TABLE(nonce text, code_verifier text, expires_at timestamptz, created_at timestamptz, app_challenge text, app_redirect text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN QUERY DELETE FROM viewer_pending_logins l WHERE l.state_hash = p_state_hash
    RETURNING CASE WHEN l.provider = p_provider THEN l.nonce END, CASE WHEN l.provider = p_provider THEN l.code_verifier END,
              CASE WHEN l.provider = p_provider THEN l.expires_at ELSE '-infinity'::timestamptz END, l.created_at,
              CASE WHEN l.provider = p_provider THEN l.app_challenge END, CASE WHEN l.provider = p_provider THEN l.app_redirect END;
END $$;

-- The account for this provider identity, opened on first use (sign-up), as eduos_viewer_sign_in does.
-- Returns the viewer, or NULL with p_error set when the account is turned off.
CREATE FUNCTION eduos_viewer_account_for(p_provider text, p_issuer text, p_subject text, p_email text, p_display_name text, OUT viewer uuid, OUT created boolean)
LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE vstatus text;
BEGIN
  created := false;
  IF p_provider NOT IN ('google','apple','microsoft') OR coalesce(p_issuer, '') = '' OR coalesce(p_subject, '') = '' OR coalesce(p_email, '') = '' THEN
    RAISE EXCEPTION 'incomplete viewer identity' USING ERRCODE = 'check_violation';
  END IF;
  SELECT a.id, a.status INTO viewer, vstatus FROM viewer_identities i JOIN viewer_accounts a ON a.id = i.viewer_id
   WHERE i.oidc_issuer = p_issuer AND i.oidc_subject = p_subject;
  IF viewer IS NULL THEN
    INSERT INTO viewer_accounts(display_name, email) VALUES (p_display_name, lower(p_email)) RETURNING id INTO viewer;
    INSERT INTO viewer_identities(viewer_id, provider, oidc_issuer, oidc_subject) VALUES (viewer, p_provider, p_issuer, p_subject);
    INSERT INTO viewer_audit_events(viewer_id, action, provider) VALUES (viewer, 'sign_up', p_provider);
    created := true;
  ELSIF vstatus <> 'active' THEN
    viewer := NULL;
  ELSE
    UPDATE viewer_accounts SET email = lower(p_email) WHERE id = viewer AND email <> lower(p_email);
  END IF;
END $$;

-- A finished phone sign-in: the account (opened if new) and a 60-second handoff for the app's challenge.
CREATE FUNCTION eduos_viewer_native_handoff(p_provider text, p_issuer text, p_subject text, p_email text, p_display_name text,
  p_code_hash text, p_app_challenge text, p_ttl_seconds integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a record;
BEGIN
  a := eduos_viewer_account_for(p_provider, p_issuer, p_subject, p_email, p_display_name);
  IF a.viewer IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'viewer_account_disabled'); END IF;
  DELETE FROM viewer_native_handoffs WHERE expires_at <= now();
  INSERT INTO viewer_native_handoffs(code_hash, app_challenge, viewer_id, provider, expires_at)
    VALUES (p_code_hash, p_app_challenge, a.viewer, p_provider, now() + make_interval(secs => least(greatest(p_ttl_seconds, 10), 120)));
  RETURN jsonb_build_object('ok', true, 'created', a.created);
END $$;

-- Redeem a handoff once: the code is consumed whatever happens, and a session starts only for the
-- right verifier, before the code expires, for an account that is still on.
CREATE FUNCTION eduos_viewer_native_redeem(p_code_hash text, p_verifier_s256 text, p_token_hash text, p_csrf_hash text, p_ttl_hours integer, p_max_sessions integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE h viewer_native_handoffs; exp timestamptz := now() + make_interval(hours => least(greatest(p_ttl_hours, 1), 24));
BEGIN
  DELETE FROM viewer_native_handoffs WHERE code_hash = p_code_hash RETURNING * INTO h;
  IF h.code_hash IS NULL OR h.expires_at <= now() OR h.app_challenge IS DISTINCT FROM p_verifier_s256
     OR NOT EXISTS (SELECT 1 FROM viewer_accounts WHERE id = h.viewer_id AND status = 'active') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_grant');
  END IF;
  INSERT INTO viewer_sessions(token_hash, csrf_token_hash, viewer_id, provider, expires_at) VALUES (p_token_hash, p_csrf_hash, h.viewer_id, h.provider, exp);
  UPDATE viewer_sessions SET revoked_at = now() WHERE viewer_id = h.viewer_id AND revoked_at IS NULL AND id NOT IN (
    SELECT id FROM viewer_sessions WHERE viewer_id = h.viewer_id AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC, id DESC LIMIT greatest(p_max_sessions, 1));
  INSERT INTO viewer_audit_events(viewer_id, action, provider) VALUES (h.viewer_id, 'sign_in', h.provider);
  RETURN jsonb_build_object('ok', true, 'viewerId', h.viewer_id, 'expiresAt', exp);
END $$;

REVOKE ALL ON FUNCTION eduos_viewer_begin_login(text,text,text,text,integer,text,text), eduos_viewer_take_login(text,text),
  eduos_viewer_account_for(text,text,text,text,text), eduos_viewer_native_handoff(text,text,text,text,text,text,text,integer),
  eduos_viewer_native_redeem(text,text,text,text,integer,integer) FROM PUBLIC;
