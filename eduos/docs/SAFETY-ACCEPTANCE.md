# Safety alerts: acceptance tests (SAFE-01 to SAFE-05)

Each ID's acceptance criterion (`MASTER-ROADMAP.md`, Phase 4 table) is listed with the test that proves it. All five files run against real PostgreSQL as the non-owner runtime role (`test/integration/`). A test is named by its `it(...)` title.

| ID | Criterion | File | Tests that prove it |
|---|---|---|---|
| SAFE-01 | Emergency room status | `safety-rooms.test.js` | "my room: rooms at my school…; families, students and other schools can't" (who may report); "reports: validated; rooms must be at the school; needs help alerts the principal and the SRO" (input checks, alerts); "the board: principal, SRO and superintendent; latest report per room…" (who may read); "the database holds the same lines: append-only, own reports only, nothing after the all clear" (direct SQL); "a lockdown: the nurse and the SRO now see it too" |
| SAFE-01b | Vice principals lead alerts | `safety-vice-principal.test.js` | "a vice principal starts and confirms a lockdown; the whole school is alerted…"; "roll-call alerts reach the vice principal; the vice principal runs the board and the delivery report"; "reunification and the all clear; the vice principal works the pick-up desk as the principal" (the file header also covers another school's vice principal and the SRO assignment staying with the principal) |
| SAFE-02 | Displays follow authorized alerts | `safety-displays.test.js` | "no alert: devices show normally; a bad key gets nothing"; "a lockdown: displays and kiosks go dark and silent…; another school's stay normal"; "while it's live: check-in and teacher commands pause"; "leaders and the SRO see which devices switched; others can't"; "reunification shows a notice; the all clear shows briefly, then normal"; "a shelter: a muted full-screen notice with the student instructions" |
| SAFE-03 | Severe-weather alerts target shelter areas and appropriate audiences | `safety-weather.test.js` | "the principal (or a vice principal) sets shelter areas per room and hazard, with a school default"; "a hazard only goes with a shelter or hold, and the confirm repeats it"; "staff, students and families get the hazard; staff see their room's shelter area; the room's screen shows it"; "a hazardous-materials shelter: families get the generic notice" |
| SAFE-04 | Prompt on NWS alerts | `safety-nws.test.js` | "off until the superintendent turns it on; locations are set by the school's leaders"; "a sweep sends only the coordinates; a tornado warning prompts the leaders and starts nothing"; "a leader starts the shelter from it (the usual two steps), and it's recorded"; "another warning is dismissed with a reason; warnings NWS drops end"; "the runtime role can't write alerts directly; NWS errors don't stop the sweep"; the 37.7.4 tests for simultaneous decisions, ended or expired alerts, Update and Cancel messages |
| SAFE-05 | Refresh authoritative NWS fields | `safety-nws.test.js` | "refreshes all guidance fields when NWS updates an existing alert ID"; "37.7.4: an NWS Update (new id, references the old one) replaces the guidance on the same alert"; "37.7.4: an update to an already-decided warning keeps the decision, unless it raises the stakes" (`db/131_weather_alert_refresh.sql`) |

## What these tests do not cover

Not part of SAFE-01 to SAFE-05, and not claimed here: district-wide or cross-school communication (SAFE-06), per-student reunification (SAFE-07), and any screen (web or Flutter) for these features.

Last run on the commit that added this file: see the pull request's **Tests** section.
