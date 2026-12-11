# Transportation

Transportation shows assigned routes and stops to drivers and families, and lets assigned drivers record rider check-ins during an active run.

## Sub-features

- `transport-manifest` shows the driver's route, stop list and expected riders.
- `transport-run` starts and completes an assigned route run.
- `transport-checkin` records a rider event at a route stop.
- `transport-family-view` exposes check-ins for a guardian's linked children.

## How to get to it (user POV)

- Sign in at `/app/` as Dana Whitfield (`driver`) and open **Transport**.
- Sign in as Alex Morgan (`parent`) and open **Arrival** for linked children.
- School leaders use the **Transport** tab in the role app.

## Driving it with control-eduos

Preconditions:

- `dev/seed-demo.js` seeds `Route 7 Morning`, `Route 7 Afternoon`, stops and rider assignments in `transport_routes`, `transport_stops`, and `transport_rider_assignments`.
- The driver account is `driver`; the family account is `parent`.

- **Read driver view.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/transport/today --as driver`. Status is 200; response contains Route 7, stop names, and synthetic riders.
- **Read guardian view.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/transport/today --as parent`. Status is 200 and contains only linked-child transportation information.
- **Read stored routes.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs db-check`. The read-only result has seeded routes.
- **Check location boundary.** Only active-run bus location is supported. Do not create a location event for this recipe; named-student GPS is forbidden.

## Gotchas

- The driver manifest is `/api/transport/today`; `/api/transport/routes` is an administrative route list.
- Run creation and check-ins are writes. A check-in needs a live run and an assigned driver; verify the result with a fresh `/api/transport/today` read and a `transport_checkins` DB read.
- The fixture contains no active run at baseline, so run/check-in steps need the explicit run-creation precondition and must complete the run after proof.
- Bus location is bus/run scoped during an active run only, then cleared. Never treat it as student location.
