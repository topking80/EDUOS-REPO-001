-- SIGN-01 (slice 5): an athletic director's eligibility attestation for an
-- athletic association is a signing, so it needs a fresh sign-in made for
-- these exact terms (db/249): the team, the agreement (name, purpose, legal
-- basis, dates) and the attestation's own date range. Withdrawing an
-- attestation protects families and never waits on a sign-in.
ALTER TABLE eligibility_attestations ADD COLUMN signing_verification_id uuid REFERENCES signing_verifications(id);
CREATE FUNCTION eduos_attestation_signing_sha256(p_activity uuid, p_agreement uuid, p_as_of date, p_expires_on date) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(sha256(convert_to('eligibility_attestation|' || p_activity || '|' || a.id || '|' || a.association_name || '|' || a.purpose
           || '|' || a.legal_basis || '|' || a.effective_from || '|' || a.effective_to || '|' || p_as_of || '|' || p_expires_on, 'UTF8')), 'hex')
    FROM athletic_association_agreements a WHERE a.id = p_agreement
$$;
REVOKE ALL ON FUNCTION eduos_attestation_signing_sha256(uuid, uuid, date, date) FROM PUBLIC;
CREATE FUNCTION eduos_attestation_verify() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  -- A missing proof finds no row to consume, so it is refused the same way.
  PERFORM eduos_consume_signing_verification(NEW.signing_verification_id, 'eligibility_attestation',
    eduos_attestation_signing_sha256(NEW.activity_id, NEW.agreement_id, NEW.as_of, NEW.expires_on));
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_attestation_verify() FROM PUBLIC;
CREATE TRIGGER eligibility_attestations_verify BEFORE INSERT ON eligibility_attestations
  FOR EACH ROW EXECUTE FUNCTION eduos_attestation_verify();
