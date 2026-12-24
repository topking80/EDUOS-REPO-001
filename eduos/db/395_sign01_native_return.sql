-- SIGN-01: the phone app's fresh sign-in returns to its registered redirect
-- (the same allow list as native login, NATIVE_APP_REDIRECT_URIS). A signing
-- creates no session, so it carries no app challenge: the proof is useless
-- without the signed-in session that asked for it.
ALTER TABLE oidc_pending_logins DROP CONSTRAINT oidc_pending_signing_web;
ALTER TABLE oidc_pending_logins ADD CONSTRAINT oidc_pending_signing_return
  CHECK (purpose = 'login' OR return_path IN ('/', '/app/', 'native'));
ALTER TABLE oidc_pending_logins DROP CONSTRAINT oidc_pending_native_complete;
ALTER TABLE oidc_pending_logins ADD CONSTRAINT oidc_pending_native_complete CHECK (
  (return_path = 'native') = (app_redirect IS NOT NULL)
  AND (return_path = 'native' AND purpose = 'login') = (app_challenge IS NOT NULL));
