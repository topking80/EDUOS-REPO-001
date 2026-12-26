# EduOS verification feature map

Read the matching feature recipe after launching the isolated stack. Every journey uses real routes, named demo accounts and seeded data.

## Baseline

- Start with `node .cursor/skills/verify-eduos/control-eduos.mjs launch --pg-url 'postgres://postgres@127.0.0.1:55432/postgres'`.
- Require `doctor` to pass before driving a feature.
- Evidence goes to `.cursor/skills/verify-eduos/evidence/<run-id>/` and survives cleanup.
- Demo accounts are exported by `dev/demo-fixture.js`; run `control-eduos.mjs --help` for the account names.

## Features

- [Authentication and role access](./auth-session.md) — full OIDC flow, session identity, and role-limited API access.
- [School branding](./branding.md) — published Riverside colors, mascot and school scope.
- [Transportation](./transportation.md) — Route 7, stops, driver manifest and check-in journey.
- [Safety status and alerts](./safety.md) — school safety status and staff-visible incident state.
- [Attendance](./attendance.md) — family and staff attendance views and acknowledgement.
