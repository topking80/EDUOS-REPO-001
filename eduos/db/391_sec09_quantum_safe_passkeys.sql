-- SEC-09 slice 7: viewers may add ML-DSA passkeys (COSE -49 and -48, key type
-- AKP). The checks are in src/webauthn.js; existing passkeys don't change.
ALTER TABLE viewer_passkeys
  DROP CONSTRAINT viewer_passkeys_public_key_check,
  ADD CONSTRAINT viewer_passkeys_public_key_check CHECK (public_key->>'kty' IN ('EC','RSA','AKP')),
  DROP CONSTRAINT viewer_passkeys_alg_check,
  ADD CONSTRAINT viewer_passkeys_alg_check CHECK (alg IN (-7, -257, -48, -49));
