# School branding

School branding applies a published school identity to the user experience while keeping a separate published profile for each school.

## Sub-features

- `branding-current` reads branding for the selected school.
- `branding-scope` lets an authorized principal inspect editable scopes.
- `branding-publish` publishes validated school colors and assets.

## How to get to it (user POV)

- Sign in at `/app/` as `principal` and open **School branding**.
- Sign in as a family or student to see published school appearance on the app.

## Driving it with control-eduos

Preconditions:

- The seeded profile for Riverside Elementary is published by `dev/seed-demo.js`.
- `principal` is Elena Ruiz at Riverside Elementary; `principalMiddle` is Marcus Bell at Lincoln Middle School.

- **Read applied branding.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/branding/current --as principal`. Status is 200 and the response has Riverside colors and Otters branding.
- **Read authorized scopes.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/branding/scopes --as principal`. Status is 200 and includes the principal's school scope.
- **Check school boundary.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/branding/current --as principalMiddle`. Status is 200 and identifies Lincoln branding, not Riverside branding.
- **Confirm UI.** Open `http://127.0.0.1:<api-port>/app/` after signing in as `principal`; the top-level brand and school view match the API response.

## Gotchas

- `current` follows the active membership context. Do not infer another school's branding from the district default.
- Draft/publish changes are mutations; preserve the baseline by using read-only journeys unless deliberately restoring the seeded profile.
- Mascot source images are demo assets and are transformed during seed; the user-facing asset is served through the branding asset route.
