-- SEC-09 slice 6: room for the second, much larger signature and key.
-- portfolio_packages keeps an Ed25519 and an ML-DSA-65 signature (and the two
-- public keys) joined by a dot; storage_devices keeps an X25519 and an
-- ML-KEM-768 public key the same way. Rows already here don't change.
ALTER TABLE portfolio_packages
  DROP CONSTRAINT portfolio_packages_signature_check,
  ADD CONSTRAINT portfolio_packages_signature_check CHECK (signature IS NULL OR length(signature) <= 5000),
  DROP CONSTRAINT portfolio_packages_signer_public_key_check,
  ADD CONSTRAINT portfolio_packages_signer_public_key_check CHECK (signer_public_key IS NULL OR length(signer_public_key) <= 3000);

ALTER TABLE storage_devices
  DROP CONSTRAINT storage_devices_public_key_check,
  ADD CONSTRAINT storage_devices_public_key_check CHECK (public_key IS NULL OR length(public_key) <= 2000);
