# Safety status and alerts

Staff use the role app to view school safety status and authorized leaders can start, confirm, manage and clear an incident.

## Sub-features

- `safety-status` shows active incidents visible to the signed-in role.
- `safety-incident` starts and confirms a staff alert through the two-step flow.
- `safety-rollcall` records classroom accountability during an incident.
- `safety-clear` ends the incident and returns role apps to normal views.

## How to get to it (user POV)

- Sign in at `/app/` as `principal` and open **Safety** or the safety button.
- Teachers open **Safety** during an active incident to record roll call.
- Family accounts see generic notices for their own linked children.

## Driving it with control-eduos

Preconditions:

- `principal` is Elena Ruiz for Riverside Elementary; `teacher` is Jordan Lee at the same school.
- `dev/seed-demo.js` creates historical safety demo data; use the read-only baseline unless testing a new incident.

- **Read status.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/safety/status --as principal`. Status is 200 and returns authorized school safety state.
- **Check teacher access.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/safety/status --as teacher`. Status is 200; staff sees only authorized school status.
- **Confirm UI entry.** Open `http://127.0.0.1:<api-port>/app/` and use the visible **Safety** action after signing in as principal.

## Gotchas

- Creating an incident changes state and notifies users. Do not do so during read-only verification.
- Starting an incident is a two-step operation: `POST /api/safety/incidents`, then `POST /api/safety/incidents/:id/confirm`; include CSRF on both.
- Family notifications contain generic text. Keep incident details in EduOS.
- No student location tracking, facial recognition, or behavioral threat scoring exists in the permitted workflow.
