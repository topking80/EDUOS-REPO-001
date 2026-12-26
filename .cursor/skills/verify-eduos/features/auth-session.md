# Authentication and role access

EduOS signs in provisioned demo accounts through the local OpenID Connect provider and returns a session bound to the selected role and school context.

## Sub-features

- `auth-oidc` completes the authorization-code flow through the local IdP.
- `auth-session` returns the signed-in identity from `/api/me`.
- `auth-role-boundary` rejects a role without permission for a protected route.

## How to get to it (user POV)

- Open `/app/` and choose **Sign in** to reach the local IdP account list.
- Select any named account from `dev/demo-fixture.js`; for role-boundary proof use `driver` and `principal`.

## Driving it with control-eduos

Preconditions:

- The isolated stack passes `control-eduos.mjs doctor`.
- Demo accounts come from `demo-fixture.js`: `driver`, `principal`, `teacher`, `parent`, and `superintendent`.

- **Sign in.** Complete the real local IdP flow. Run `node .cursor/skills/verify-eduos/control-eduos.mjs login --as driver`. Output identifies Dana Whitfield with role `driver`.
- **Read own identity.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/me --as driver`. Status is 200 and role is `driver`.
- **Check role boundary.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/transport/routes --as driver`. Status is 403 because route management requires the transport-manage permission.
- **Authorized view.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/transport/routes --as principal`. Status is 200 and returns only principal's school routes.

## Gotchas

- `/api/transport/routes` is a management view; use `/api/transport/today` for the driver's assigned routes.
- Login expires with the configured session TTL. Re-run `login` to renew it.
- A 403 is expected for the driver on management route listing; it is not evidence of an auth failure.
