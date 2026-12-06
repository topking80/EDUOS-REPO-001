-- SIGN-01 (slice 4): a family's agreement to wellbeing check-ins, to sharing
-- an athlete's information with a service, or with an athletic association is
-- a signing, so it needs a fresh sign-in made for these exact terms (db/249).
-- Only agreeing is gated: opting out and revoking protect the child and never
-- wait on a second sign-in. Each table is written by an INSERT as the caller,
-- so a trigger on the insert consumes the proof.

-- Wellbeing check-ins (db/063): the terms are the learner and the notice they
-- read (its version and text), so a notice edited after the sign-in voids it.
ALTER TABLE wellbeing_consents ADD COLUMN signing_verification_id uuid REFERENCES signing_verifications(id);
CREATE FUNCTION eduos_wellbeing_signing_sha256(p_student uuid, p_notice_version text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(sha256(convert_to('wellbeing_consent|' || p_student || '|' || w.notice_version || '|' || w.notice_text || '|opted_in', 'UTF8')), 'hex')
    FROM wellbeing_settings w WHERE w.district_id = eduos_ctx_district() AND w.notice_version = p_notice_version
$$;
REVOKE ALL ON FUNCTION eduos_wellbeing_signing_sha256(uuid, text) FROM PUBLIC;
CREATE FUNCTION eduos_wellbeing_consent_verify() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  -- A missing proof finds no row to consume, so it is refused the same way.
  PERFORM eduos_consume_signing_verification(NEW.signing_verification_id, 'wellbeing_consent',
    eduos_wellbeing_signing_sha256(NEW.student_id, NEW.notice_version));
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_wellbeing_consent_verify() FROM PUBLIC;
CREATE TRIGGER wellbeing_consents_verify BEFORE INSERT ON wellbeing_consents
  FOR EACH ROW WHEN (NEW.decision = 'opted_in') EXECUTE FUNCTION eduos_wellbeing_consent_verify();

-- Sharing with a sports service (db/115): one proof per service and learner.
ALTER TABLE athlete_sharing_consents ADD COLUMN signing_verification_id uuid REFERENCES signing_verifications(id);
CREATE FUNCTION eduos_sharing_signing_sha256(p_student uuid, p_service text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(sha256(convert_to('athlete_sharing|' || p_student || '|' || p_service, 'UTF8')), 'hex')
$$;
REVOKE ALL ON FUNCTION eduos_sharing_signing_sha256(uuid, text) FROM PUBLIC;
CREATE FUNCTION eduos_sharing_consent_verify() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  PERFORM eduos_consume_signing_verification(NEW.signing_verification_id, 'athlete_sharing',
    eduos_sharing_signing_sha256(NEW.student_id, NEW.service));
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_sharing_consent_verify() FROM PUBLIC;
CREATE TRIGGER athlete_sharing_consents_verify BEFORE INSERT ON athlete_sharing_consents
  FOR EACH ROW EXECUTE FUNCTION eduos_sharing_consent_verify();

-- Sharing with an athletic association (db/159): the terms are the learner and
-- the agreement's name, purpose, legal basis and dates.
ALTER TABLE athlete_association_consents ADD COLUMN signing_verification_id uuid REFERENCES signing_verifications(id);
CREATE FUNCTION eduos_association_signing_sha256(p_student uuid, p_agreement uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(sha256(convert_to('association_consent|' || p_student || '|' || a.id || '|' || a.association_name || '|' || a.purpose
           || '|' || a.legal_basis || '|' || a.effective_from || '|' || a.effective_to, 'UTF8')), 'hex')
    FROM athletic_association_agreements a WHERE a.id = p_agreement
$$;
REVOKE ALL ON FUNCTION eduos_association_signing_sha256(uuid, uuid) FROM PUBLIC;
CREATE FUNCTION eduos_association_consent_verify() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  PERFORM eduos_consume_signing_verification(NEW.signing_verification_id, 'association_consent',
    eduos_association_signing_sha256(NEW.student_id, NEW.agreement_id));
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_association_consent_verify() FROM PUBLIC;
CREATE TRIGGER athlete_association_consents_verify BEFORE INSERT ON athlete_association_consents
  FOR EACH ROW EXECUTE FUNCTION eduos_association_consent_verify();
