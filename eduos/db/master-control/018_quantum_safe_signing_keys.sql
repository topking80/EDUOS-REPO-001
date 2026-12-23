-- SEC-09: a policy signing key is now an Ed25519 and an ML-DSA-65 public key
-- joined by a dot, about 2,700 characters. The fingerprint stays the Ed25519 one.
SET search_path = master_control, pg_temp;

ALTER TABLE signing_keys DROP CONSTRAINT signing_keys_public_key_check,
  ADD CONSTRAINT signing_keys_public_key_check CHECK (length(public_key) BETWEEN 40 AND 4000);
