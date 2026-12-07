# Owner decisions, 7 December 2026

Answers from the owner to the open questions on the Phase 4, OPS and FED slices. Each row says what the answer unblocks. A row marked **needs scoping** is a decision, not yet a design: build it only after the requirements step (`ENG-04-REQUIREMENTS.md`). Screens (web `public/app/app.js` and Flutter) are written by the owner; coding agents build the API, database and tests.

| ID | Decision | Next step |
|---|---|---|
| SIGN-01 / SAFE-08 | Family confirmations need only an acknowledgement, no fresh sign-in. A contact check lapses when the contacts change. | SAFE-08 slice 2: lapse on change. |
| TRN-09 | Rider names and a location line are wanted in an emergency. | **Needs scoping** with TRN-GOV: names are per run, never a student location. |
| OPS-11 | A grade-eligibility flag and a student birth date are wanted. Volunteer pick-up is allowed, but not during normal school hours. Screens are wanted. | Birth date: **needs scoping** (new student field). Volunteer pick-up: child-safety review first. Screens: owner. |
| ENG-04 discipline and medication | Both stay documented, with supporting documents stored; no profile system. The district may approve certain indicators for medical, never for discipline. | Document only; no build. |
| TRN-05 | Parents and school administrators with district oversight are notified of behaviour and injury reports. | **Needs scoping**: neutral notice wording, health and discipline data rules. |
| SAFE-10 | Nobody else reads plans for now, including for lockdowns and emergencies (already a faculty or administrator duty). A plan needs an approval step. The student-name check stays. | Plan approval slice. |
| OPS-08 | A vice principal decides only what the principal delegates; the principal can always take over. | Delegation slice. |
| OPS-16 | More sources and queues are accepted. | Add with minimum-count rules. |
| Safety limiters | Count per account, not per IP address (#488). | Done in #488. |
| TRN-04 / TRN-01 slice 2 | No run-level substitute handoff. Add a coverage audit before routes and drivers can be confirmed: check that every stop and route is covered so no one is missed. | Coverage audit slice. |
| FED-05 | Add a test for the missing signing key. | Test slice. |
| Memory import | Skipped. | None. |

Not answered: OPS-08 cost, OPS-07 link and notices; OPS-11 fee collection.
