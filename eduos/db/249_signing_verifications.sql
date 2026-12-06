-- SIGN-01 slice 1: user verification for signings (owner decision, 6
-- December: "all signings should use user verification to establish custody
-- of the agreement"). Before a person signs, they sign in again with the
-- district's own sign-in provider. That proves the person at the screen is the
-- signed-in user. The proof is a short-lived, single-use row tied to the user,
-- the session and the exact agreement; a signature insert consumes it, and the
-- database refuses a signature without one. Slice 1 covers permission-slip
-- signatures (db/060); the other signings follow in later slices.

ALTER TABLE oidc_pending_logins
  ADD COLUMN purpose text NOT NULL DEFAULT 'login' CHECK (purpose IN ('login', 'signing')),
  ADD COLUMN signing_user_id uuid,
  ADD COLUMN signing_session_id uuid,
  ADD COLUMN signing_kind text CHECK (signing_kind ~ '^[a-z_]{3,40}$'),
  ADD COLUMN signing_sha256 text CHECK (signing_sha256 ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT oidc_pending_signing_complete CHECK (
    (purpose = 'signing') = (signing_user_id IS NOT NULL AND signing_session_id IS NOT NULL AND signing_kind IS NOT NULL AND signing_sha256 IS NOT NULL)),
  ADD CONSTRAINT oidc_pending_signing_web CHECK (purpose = 'login' OR return_path IN ('/', '/app/'));

-- session_id has no foreign key: the session purge must stay free to delete old sessions.
CREATE TABLE signing_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  district_id uuid NOT NULL REFERENCES districts(id),
  user_id uuid NOT NULL REFERENCES users(id),
  session_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind ~ '^[a-z_]{3,40}$'),
  agreement_sha256 text NOT NULL CHECK (agreement_sha256 ~ '^[a-f0-9]{64}$'),
  method text NOT NULL DEFAULT 'oidc_reauth' CHECK (method IN ('oidc_reauth')),
  authenticated_at timestamptz NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CHECK (expires_at > verified_at AND expires_at <= verified_at + interval '15 minutes')
);
CREATE INDEX signing_verifications_user ON signing_verifications(district_id, user_id, verified_at DESC);

-- A verification is written for the live session of the user it names; the
-- server clock sets the times (ten minutes to use it).
CREATE FUNCTION eduos_signing_verification_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = NEW.session_id AND s.user_id = NEW.user_id AND s.district_id = NEW.district_id
                   AND s.revoked_at IS NULL AND s.expires_at > now()) THEN
    RAISE EXCEPTION 'the session is not live' USING ERRCODE = '23514';
  END IF;
  NEW.verified_at = clock_timestamp();
  NEW.expires_at = NEW.verified_at + interval '10 minutes';
  NEW.used_at = NULL;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_signing_verification_guard() FROM PUBLIC;
CREATE TRIGGER signing_verifications_guard BEFORE INSERT ON signing_verifications
  FOR EACH ROW EXECUTE FUNCTION eduos_signing_verification_guard();

-- Use a verification once: it must be the caller's own, from this session,
-- for this kind of agreement and these exact terms, unused and unexpired. It
-- runs as the table owner because the runtime role can't update the table;
-- it trusts only the caller's own context settings.
CREATE FUNCTION eduos_consume_signing_verification(p_id uuid, p_kind text, p_sha256 text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE signing_verifications SET used_at = clock_timestamp()
   WHERE id = p_id AND kind = p_kind AND agreement_sha256 = p_sha256 AND used_at IS NULL AND expires_at > clock_timestamp()
     AND user_id = eduos_ctx_user() AND district_id = eduos_ctx_district()
     AND session_id = nullif(current_setting('app.session_id', true), '')::uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a fresh sign-in is required to sign this' USING ERRCODE = '23514';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION eduos_consume_signing_verification(uuid, text, text) FROM PUBLIC;

ALTER TABLE signing_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE signing_verifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON signing_verifications
  USING (eduos_is_table_owner() OR district_id = eduos_ctx_district())
  WITH CHECK (eduos_is_table_owner() OR district_id = eduos_ctx_district());
-- A person sees and writes only their own verifications.
CREATE POLICY signing_verification_own ON signing_verifications AS RESTRICTIVE FOR SELECT
  USING (eduos_is_table_owner() OR user_id = eduos_ctx_user());
CREATE POLICY signing_verification_insert ON signing_verifications AS RESTRICTIVE FOR INSERT
  WITH CHECK (eduos_is_table_owner() OR user_id = eduos_ctx_user());
DO $$ BEGIN
  IF to_regprocedure('eduos_close_to_chief_of_staff(regclass)') IS NOT NULL THEN
    PERFORM eduos_close_to_chief_of_staff('signing_verifications');
  END IF;
END $$;

-- Permission-slip signatures: the terms are the slip's fixed text, for this
-- learner and this decision. The slip's own checks (db/060) run first.
ALTER TABLE activity_permission_slip_signatures ADD COLUMN signing_verification_id uuid REFERENCES signing_verifications(id);
CREATE FUNCTION eduos_slip_signing_sha256(p_slip uuid, p_student uuid, p_decision text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(sha256(convert_to('permission_slip|' || s.id || '|' || s.body_sha256 || '|' || p_student || '|' || p_decision, 'UTF8')), 'hex')
    FROM activity_permission_slips s WHERE s.id = p_slip
$$;
REVOKE ALL ON FUNCTION eduos_slip_signing_sha256(uuid, uuid, text) FROM PUBLIC;
CREATE FUNCTION eduos_slip_signature_verify() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF NEW.signing_verification_id IS NULL THEN
    RAISE EXCEPTION 'a fresh sign-in is required to sign this' USING ERRCODE = '23514';
  END IF;
  PERFORM eduos_consume_signing_verification(NEW.signing_verification_id, 'permission_slip',
    eduos_slip_signing_sha256(NEW.slip_id, NEW.student_id, NEW.decision));
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_slip_signature_verify() FROM PUBLIC;
-- Named to run after activity_permission_slip_signatures_check (db/060).
CREATE TRIGGER activity_permission_slip_signatures_verify BEFORE INSERT ON activity_permission_slip_signatures
  FOR EACH ROW EXECUTE FUNCTION eduos_slip_signature_verify();
