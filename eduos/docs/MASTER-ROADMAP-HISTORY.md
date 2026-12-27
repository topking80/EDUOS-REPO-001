# EduOS roadmap history

Dated snapshots, queues, merge lists and slice logs moved here on 24 December 2026 from [`MASTER-ROADMAP.md`](MASTER-ROADMAP.md) and [`MASTER-ROADMAP-PR-BACKLOG.md`](MASTER-ROADMAP-PR-BACKLOG.md). The text is as it was written, apart from links between these sections. **Nothing here is current:** words like "open", "in review", "remains" and "next" describe the day each section was written. For status read the roadmap; for what is left read the backlog.

# From the master roadmap

## Earlier baselines and refreshes

**Baseline:** `origin/main` at `34f148fc` (merge of #480), audited 7 December 2026 at 07:14 Eastern. Current-main marker: `origin/main` at `d0cfb3bffd8b90f546dfe29fe4a6531972e93b30` (merge #572), 10 December 2026.
**Refresh:** targeted PR and roadmap reconciliation through #572; open PRs #570, #573 and #574 checked on 10 December 2026. The last full repository inventory remains the #406 inventory at `ab11062`; it has not been recounted. This is not a complete per-ID acceptance audit of every phase. No capability is promoted to Verified merely because its implementation PR merged. A targeted refresh on 19 December 2026 reconciled rows against origin/main at `144e6c30` (merge #700); open PR #701 (ATH-14 requirements) checked.
**Previous refresh:** `origin/main` at `0eff4e1` (merge of #397), 5 December 2026.

## Current priorities — 22 December 2026

**Checked:** [`main` at `f88b44eb`](https://github.com/topking80/EDUOS-REPO-001/commit/f88b44eb) (merge #848), against each PR's merge on GitHub and its files on `main`. A targeted reconciliation of #823–#848 (ATH-13 slice 1, #847, still open), not an acceptance audit: merged is not Verified, deployed or accepted. The 21 December table below is history.

| Workstream | Merged since 21 December | Next or blocked |
|---|---|---|
| WATCH-01 | Playback stops when the player hides [#823](https://github.com/topking80/EDUOS-REPO-001/pull/823); recorded-show screens, web and phone [#836](https://github.com/topking80/EDUOS-REPO-001/pull/836); star ratings and the New and Popular lists, server [#843](https://github.com/topking80/EDUOS-REPO-001/pull/843) and screens [#844](https://github.com/topking80/EDUOS-REPO-001/pull/844); recording cutoff, stale playback and token checks fixed [#845](https://github.com/topking80/EDUOS-REPO-001/pull/845). | Real Mux live and recorded streams, crew consent and withdrawal, purchase and refund, and device acceptance are untested. |
| Classroom Exchange | COX-02 oversight counts [#815](https://github.com/topking80/EDUOS-REPO-001/pull/815) (`362_cox_district_oversight.sql`); COX-03A pending pickup review [#827](https://github.com/topking80/EDUOS-REPO-001/pull/827) (`363_cox_pickup_review.sql`); COX-03B review screen [#834](https://github.com/topking80/EDUOS-REPO-001/pull/834). | COX-03C1 guarded review decisions merged [#846](https://github.com/topking80/EDUOS-REPO-001/pull/846). Pilot stays off until a superintendent enables schools; no sales, swaps or uploads. See the [COX/DIR roadmap](COX-DIR-ROADMAP.md). |
| District Directory | DIR-06F5F3 retained-inventory comparison [#825](https://github.com/topking80/EDUOS-REPO-001/pull/825); DIR-06F5F4 verifier-gated staging and CI [#828](https://github.com/topking80/EDUOS-REPO-001/pull/828); DIR-06F5F5 concurrency and seal backfill tests [#829](https://github.com/topking80/EDUOS-REPO-001/pull/829); DIR-06F5G1 publication preflight [#835](https://github.com/topking80/EDUOS-REPO-001/pull/835). | DIR-06F5G2 approval binding merged [#848](https://github.com/topking80/EDUOS-REPO-001/pull/848); G3 publication under lock merged [#856](https://github.com/topking80/EDUOS-REPO-001/pull/856). This PR adds G4 tampering, replay and rollback tests. No real boundary release has been published. Federal source completeness and the Alaska antimeridian case remain open. |
| Lesson Studio (APP-03) | Link-only starters for six more subjects [#830](https://github.com/topking80/EDUOS-REPO-001/pull/830); local asset-manifest check [#832](https://github.com/topking80/EDUOS-REPO-001/pull/832); teacher-authored alternatives [#833](https://github.com/topking80/EDUOS-REPO-001/pull/833); storyboard and timed preview [#838](https://github.com/topking80/EDUOS-REPO-001/pull/838). | Still teacher drafting only: no class assignment, curriculum handoff or provider integration. |
| Athletics | ATH-07 clearance requirements agreed [#839](https://github.com/topking80/EDUOS-REPO-001/pull/839); slice 1, physical clearance in eligibility [#842](https://github.com/topking80/EDUOS-REPO-001/pull/842) (`364_ath07_physical_in_eligibility.sql`). ATH-13 requirements [#840](https://github.com/topking80/EDUOS-REPO-001/pull/840); the owner chose every default on 22 December 2026, so its open questions are answered. | ATH-13 slice 1 (sanctions, record only) in review [#847](https://github.com/topking80/EDUOS-REPO-001/pull/847); ATH-07 slice 2 built (db/370). Slice 3 built (db/373, physical forms). Slice 4 built (db/384, return-to-play holds). Slice 5 built (phone screens); the learner's own phone view remains. |
| Engineering and assets | Bounded performance experiments [#826](https://github.com/topking80/EDUOS-REPO-001/pull/826); video-derived capability queue [#831](https://github.com/topking80/EDUOS-REPO-001/pull/831); evidence-gated agent verification [#837](https://github.com/topking80/EDUOS-REPO-001/pull/837); authored Rive assets for Elizabeth, Leo and the mascot [#841](https://github.com/topking80/EDUOS-REPO-001/pull/841). | External tools stay unapproved until a measured gap and a license and data review justify one. Rive assets are untested on physical devices. |
| Pilot readiness | No new evidence since 21 December. | Unchanged: one fictional school, private rehearsal of sign-in, district isolation, upgrade and restore before any launch. |

## Current priorities — 21 December 2026, 10:04 p.m. Eastern

**Checked:** [`main` at `daf978a0`](https://github.com/topking80/EDUOS-REPO-001/commit/daf978a051ba3e55d6dbaf743651751abce11eeb). This is a targeted reconciliation, not a full acceptance audit. A merge is not a deployment or a Verified status. Older dated snapshots below are historical.

| Workstream | On main | Next or blocked |
|---|---|---|
| WATCH-01 | Web/Flutter live playback ([#813](https://github.com/topking80/EDUOS-REPO-001/pull/813), [#817](https://github.com/topking80/EDUOS-REPO-001/pull/817)); web refinements ([#818](https://github.com/topking80/EDUOS-REPO-001/pull/818)); crew-only manual blur/keep-off-camera list ([#819](https://github.com/topking80/EDUOS-REPO-001/pull/819)); recorded shows API/database ([#822](https://github.com/topking80/EDUOS-REPO-001/pull/822)). | Finish [#823](https://github.com/topking80/EDUOS-REPO-001/pull/823) (hide/sign-out must stop web playback; CI running at this check). Then add recording publication and viewing screens. Test recording-specific masking, pass enforcement, expiry/withdrawal, and playback stop through the UI; no automatic facial recognition. |
| Classroom Exchange | [#807](https://github.com/topking80/EDUOS-REPO-001/pull/807): browser-only pilot for free physical resources; school opt-in, with both schools opting in for cross-district sharing. | COX-02 [#815](https://github.com/topking80/EDUOS-REPO-001/pull/815) open. Its branch adds `360_cox_district_oversight.sql`, while main already has `360_watch01_stream_blur_flags.sql`. Resolve the branch collision without changing deployed migrations, refresh the upgrade guide, and rerun checks. Sales, swaps and digital uploads are not in this pilot. |
| Directory / State Index | [#812](https://github.com/topking80/EDUOS-REPO-001/pull/812): offline TIGER conversion verification; [#786](https://github.com/topking80/EDUOS-REPO-001/pull/786): FL/NY/TX State Index sources. These are separate from publishing real district boundaries. | DIR-06F5F3 source completeness, then verifier integration and signed publication gates in the [COX/DIR roadmap](COX-DIR-ROADMAP.md). Alaska split-ring verification remains a conversion limitation. No production boundary release or live Master Control list verified. |
| Lesson Studio | [#802](https://github.com/topking80/EDUOS-REPO-001/pull/802), [#808](https://github.com/topking80/EDUOS-REPO-001/pull/808), [#810](https://github.com/topking80/EDUOS-REPO-001/pull/810), [#814](https://github.com/topking80/EDUOS-REPO-001/pull/814): teacher-side drafting, source links, practice and offline sample media. | Prioritize reviewed, rights-labeled subject collections. Course assignment and persistence need a separate teacher-controlled flow. Defer optional 3D until a specific lesson benefits. No student assignment flow or provider integration in the merged work. |
| Help Desk | [#821](https://github.com/topking80/EDUOS-REPO-001/pull/821) and the [HD-06A architecture](HD-06A-SUPERVISED-ASSISTANCE.md) are documentation on main. | Prototype one synthetic, human-controlled Help walkthrough inside HD-01. No live screen capture or provider integration; security/privacy approval remains required before provider data flow. |
| Engineering | [#820](https://github.com/topking80/EDUOS-REPO-001/pull/820) added the opt-in, local migration number check; use it against main and any fetched competing branch. | External tool candidates are not approved integrations. Require a concrete gap, a bounded test and data/license review before a dependency is proposed. |
| Pilot readiness | PR CI passed for the recording server and Help Desk architecture ([CI 50955000067](https://github.com/topking80/EDUOS-REPO-001/actions/runs/50955000067), [CI 50953563957](https://github.com/topking80/EDUOS-REPO-001/actions/runs/50953563957)). No Actions run for the pinned main commit was returned at this check. | Paid hosting deferred. Rehearse one fictional school privately: role sign-in, district isolation, upgrade and restore. No live alerts, payments, real student data, or launch clearance in this checkpoint. |

### Phase 4 re-verification (6 December 2026, `f504fbc`)

Every evidence path in the Phase 4 table exists on `main`. Seven IDs listed as Planned / Missing were corrected to **Partial** above (TRN-01–TRN-04, SAFE-06, SAFE-09, SAFE-10); no ID changed to **Verified**. Other findings:

- **TRN-GPS / TRN-ETA have no client.** No web or Flutter code calls `bus-location` or `arrival-alerts`; the Flutter driver screen still says "it does not use GPS" (`driver_route_screen.dart:292`). Next: the Flutter driver sharing and guardian ETA view, under the TRN-GOV boundary.
- **Route administration has no UI.** Routes, drivers and riders are set only through the API.
- **TRN-07** inspections now have a real-database test (#420), which found that a direct INSERT could store a passing pre-trip for a later day; `db/232` closes it. Maintenance records remain missing.
- **TRN-09** was Missing (SafetyOS roll call is per class, not per bus run); slice 1 adds a per-run, counts-only view during a live incident.
- **SAFE-08** was Missing: emergency contacts can be read in the Health Office (`eduos_ho_emergency_contacts`, `db/194`), but nothing verified them; slice 1 (`db/267`) now records who verified or confirmed them and when.
- **SAFE-01–SAFE-05** each have a real-database test (`safety-rooms`, `safety-vice-principal`, `safety-displays`, `safety-weather`, `safety-nws`); `docs/SAFETY-ACCEPTANCE.md` names those tests against each ID's acceptance criterion, so the six IDs (SAFE-01, 01b, 02, 03, 04, 05) are now **Verified**.

**Suggested order** (one ID per PR): TRN-03 negative test (done in #419); TRN-02 driver reassignment API with a negative test (done in #416; schedules remain); TRN-07 real-database test (done in #420); then the TRN-GPS/TRN-ETA Flutter client, which needs the Flutter scope reopened.

## Current-main reconciliation (6 December 2026, #446)

This is a targeted refresh of the relevant rows, not a replacement for the outstanding full Phase 2 and Phase 5–9 audits.

### Merged since the previous #406 baseline

| PR | Roadmap area | Reconciliation |
|---|---|---|
| #416 | TRN-02 | Driver reassignment API and database guard; web/Flutter workflows remain. |
| #417, #421–#423 | OPS-10 | Meal eligibility, district-set prices, append-only meal accounts/deposits/charges and neutral low-balance notices; web and Flutter meal accounts are implemented. Slice 4 (claim counts and category determination), eligibility screens and price editing remain. |
| #419 | TRN-03 | Rider assignment/revocation negative authorization tests. |
| #420 | TRN-07 | Real PostgreSQL vehicle inspection tests and database guard; maintenance work orders remain. |
| #424–#428 | APP-09 | Library PostgreSQL integration, holds/reservations, family notices and reading log; Flutter media-center parity remains. |
| #427 | TRN-02 | Weekly driver outlines with school proposal and district approval; assignment screens remain. |
| #429 | APP-14 | Staff access-review API and database rules; device/integration/access-review screens remain. |
| #430–#431 | APP-13 | Facilities inspections and parts inventory; screens and complete role acceptance remain. |
| #432–#433 | OPS queues | School/role scoping for service work and operation schedules. |
| #434 | OPS-06 | School asset register API/database; web and Flutter screens implemented on `feat/ops-06-asset-screens` (merged in #558); broader inventory workflows remain. |
| #435 | OPS-12 | Events/tickets/attendance/results/livestream source audit; two event-route defects fixed; rollout evidence remains. |
| #436–#437 | OPS-11 | Requirements and program/enrollment slice 1. |
| #438 | APP-03 | OpenBoard evaluated through app catalog; no runtime connection claimed. |
| #439 | OPS-11 | Field-trip slice 2a and parent permission workflow. |
| #440, #444–#446 | SIGN-01 | Fresh sign-in verification and trip, media, and family-consent verification slices. Eligibility attestations (#448) and the retention purge are in; the native-app return remains. |
| #441 | TRN-ETA | Arrival exception-note correction; driver/guardian screens remain. |
| #442 | ENG-04 / OPS-13 / APP-07 | Discipline/medication requirements brief; open questions remain and no feature implementation is claimed. |
| #443 | APP-15 | Substitute shift submission, lead confirmation and API/database handoff-note screening. |

### Updated capability boundaries

- **APP-15:** substitute self-completion and handoff screening are no longer missing; #443 landed the submit-to-confirm workflow. Production rollout evidence remains.
- **OPS-11:** program enrollment and field trips/parent permission are implemented slices 1 and 2a. Fees/waivers, roll and missing-child escalation, drop-off/pickup, volunteers and screens remain.
- **SIGN-01:** a permanent roadmap ID, now Partial. Fresh re-authentication is tied to exact agreement terms; denial and withdrawal do not require it.
- **OPS-13 / APP-07:** #442 is requirements, not implementation. Resolve open ENG-04 questions before discipline or medication code.
- **TRN-ETA:** #441 is a focused correction, not completion of the driver/guardian experience.
- **APP-09, APP-13, APP-14 and OPS-06:** backend work has advanced; client screens and role-level acceptance evidence remain. OPS-06 web/Flutter register screens are now in review on `feat/ops-06-asset-screens`.

### Audit limits

The Phase 1 re-verification at #410 predates #443; its APP-15 acceptance row is updated above using the #443 evidence. Phase 2 has not had a complete per-ID source/acceptance audit after OPS-11 and SIGN-01. Phase 4's detailed audit predates #441 and #427. Phase 5–9 remain due for per-ID audits. The #406 inventory counts are historical, not current #446 counts.

## Current-main reconciliation (7 December 2026, #480)

This targeted refresh supersedes the #446 status snapshot below. `main` is at `34f148fc` (merge #480, 7 December 2026 at 07:14 Eastern). The last full repository inventory remains #406 at `ab11062`; no current migration, route, test or workflow counts are claimed. Merge status is not production rollout or complete role-level acceptance.

### Merged PRs since #446

| PR | Roadmap area | Reconciliation |
|---|---|---|
| #447 | AUD-01 / AUD-02 | Previous documentation reconciliation through #446. Superseded by this refresh. |
| #448–#449 | SIGN-01 | Eligibility-attestation signing requires fresh verification; retention purge removes expired unused proofs and used proofs no longer referenced by signed records. Native-app return remains. |
| #450–#453 | OPS-11 | Daily attendance roll, drop-off/pick-up linked to school release checks, missing-child alerts/parent replies/escalation, and fee/waiver records (no payment collection). |
| #454, #466 | OPS-11 tests | Deterministic integration-harness clock fixes; test reliability only. |
| #455–#457 | OPS-11 | Volunteer role/certifications/assignments, limited roster and access log, volunteer roll and drop-off API. Volunteer eligibility and pickup remain. |
| #458 | OPS-03 | Staff onboarding/offboarding checklists; no automatic access provisioning/removal and no screens. |
| #459, #462 | OPS-04 | Staff credentials, expiry and neutral reminder job; screens remain. |
| #460–#461, #463, #465, #467–#469, #471–#472, #475, #477 | Documentation/tooling | Diagram-design skill and architecture, school-site, migration, data-flow, schema, dependency, deployment, integration and role-permission diagrams; docs/tooling only. |
| #464 | TRN-01 | Route/stop rename, bus-label/time changes, retirement and history; adding/removing/reordering stops and screens remain. |
| #470, #480 | SAFE-10 | Drill scheduling/completion evidence and counts-only report (#470), plus versioned school emergency plans (#480). Plan approval and web/Flutter screens remain; report is not compliance certification. |
| #473 | SAFE-08 | Append-only leader verification and family confirmation of emergency contacts; contact-change lapse logic, reminders and screens remain. |
| #474 | Dependencies | Production patch updates for `jose` and `sharp`; no roadmap capability completed. |
| #478 | TRN-09 | Counts-only per-run rider accountability during an active/reunification incident; no names, stops, times or location. Screens and owner decision on reunification names remain. |
| #479 | TRN-05 | Operational bus incident report, follow-up and close API; no student names or locations. Neutral notifications and web/Flutter screens remain; student behaviour/injury reporting is outside this slice. |

### Updated capability boundaries

- **OPS-11:** backend slices 1, 2a, 2b, 3a, 3b, 4, 5a, 5b-1 and 5b-2a are merged. Fee collection through commerce, volunteer eligibility from grades/age, volunteer pickup, club-only movement controls and screens remain.
- **OPS-03 / OPS-04:** checklist, credential and reminder API/jobs exist; web/Flutter screens and end-to-end operational acceptance remain. Checklists do not themselves grant or revoke access.
- **SIGN-01:** slices 1–6 include eligibility attestations and retention purge; the phone's native return is built (`db/395`); media approvals have no screen yet.
- **TRN-01:** route editing/retirement/history is partial; stop add/remove/reorder and client screens remain.
- **TRN-05:** operational incident reporting/follow-up/close is partial; notifications and screens remain; student injury/behaviour scope needs separate owner decision.
- **TRN-09:** counts-only emergency accountability API is partial; rider names are deliberately not exposed; reunification-name scope needs owner decision.
- **SAFE-08:** verification and family confirmation are partial; contact-change invalidation, reminders and screens remain.
- **SAFE-10:** drill scheduling and versioned school plans are partial; plan approval and screens remain; counts report is not a compliance certification.
- **Documentation diagrams:** documentation artifacts, not runtime integration or independent architecture/security certification.

### Audit limits and next work

Phase 2 and Phase 4 rows reflect the listed merged slices, but a complete per-ID source/acceptance re-audit has not been performed across either phase. Phases 5–9 remain due. AUD-01 inventory counts remain historical at #406. No production rollout evidence is inferred from a merge.

## Current-main reconciliation (8 December 2026, #514)

This targeted reconciliation supersedes the 7 December #480 snapshot above. Latest merged PR: #514, merge commit `218b27046ab54698a1e8bbd138d967f745ecf388`. PR #515 is open and is not part of `main`. The last full repository inventory remains the #406 inventory at `ab11062`; counts have not been refreshed. This is a targeted merge-history and PR-scope reconciliation, not a fresh exhaustive source audit of every roadmap ID. A merge is not production rollout evidence.

### Merged since #480

| PR | Roadmap area | Reconciliation |
|---|---|---|
| #481 | OPS-08 | School supply request workflow merged (request, decision, fulfilment and cancellation; `db/270`). Web/Flutter screens and purchasing/cost linkage through OPS-07 remain. |
| #483 | OPS-16 | First school-operations analytics slice merged: aggregate facility and meal-service queue counts. Additional sources, dashboards and acceptance remain. |
| #484, #488, #491 | Security | Per-account rate limiting extended across safety, transport, pick-up, guardian invite, flow-event and webhook administration paths; associated tests merged. |
| #485 | SAFE-01–SAFE-05 | Existing safety acceptance tests mapped to each criterion in `docs/SAFETY-ACCEPTANCE.md`; these IDs are **Verified** against the mapped integration tests and CI. |
| #486 | FED-05 | Acceptance coverage added for policy-release start date and promotion override; retain broader FED-05 status pending full per-ID re-audit. |
| #487 | FED-06 | Acceptance coverage added for end date and future-dated reports; retain broader FED-06 status pending full per-ID re-audit. |
| #489–#490 | Governance / audit | Owner decisions recorded; audit hardening, plan-version cap and limiter tests merged. Requirements and guardrails, not standalone application completion. |
| #492–#493 | API authorization | Route tests added for pick-up, SafetyOS and eight main-API controls; improved evidence, not full application completion. |
| #494 | FED-03 / Master Control | Route tests for revoke, close, sign-out, logout, datasets and health; broader federation acceptance remains. |
| #495 | ATH / HSP | Route tests for sports results/media and private-school controls; not completion of athletics federation or private-school ecosystem. |
| #497 | TRN-ETA | Tests for arrival-exception acknowledgement, assignment and history merged; user-facing screens remain. |
| #500 | FED-03 / Master Control | A second revoke of the same assignment is refused; focused lifecycle guard only. |
| #502–#505, #514 | Cross-cutting UI | Contrast, 44px targets, Windows high-contrast/forced-colors, typography/form rendering and hover states improved. Independent accessibility certification remains. |
| #506 | HSP | Homeschool owner-control tests merged. |
| #507 | ENG-04 / HSP-04 | Requirements brief for homeschool resources and syllabus; requirements groundwork only. |
| #508 | HSP-04 | Homeschool resources and syllabus API/database slice merged. |
| #509 | HSP-04 | School-approved outside-learning-sites API/database slice merged. |
| #510 | HSP-04 | Learner-screen outside-sites/syllabus card merged. |
| #512 | HSP-04 | Provider student-name screening and serialized syllabus edit/archive/grade operations merged. PostgreSQL integration, unit, E2E, security and other applicable CI checks passed. |
| #513 | HSP-04 | School-facing approved-outside-sites card merged; completes the registered HSP-04 backend and web slices with #508–#510 and #512. |
| #557 | TRN-01 slice 3 (db/285) | Managers add, retire and reorder route stops; web and Flutter screens remain with owner. |
| #559 | SAFE-08 slice 3 (db/286) | One neutral in-app reminder per lapsed staff verification, sent to active school leaders through the existing outbox; screens remain. |

PRs #498, #499, #501 and #511 closed without merge as superseded/abandoned attempts; they are not completion evidence. #476 is also superseded.

### Status changes and remaining boundaries

- **HSP-04 — Verified for the registered outside-learning-sites and syllabus scope.** Evidence: #506–#510, #512–#513 and their merged acceptance tests. This does not complete HSP-01, HSP-08, HSP-09 or HSP-10, and does not imply production rollout.
- **OPS-08 — Partial.** School supply requests are implemented; purchasing integration, screens and broader inventory/resource workflows remain.
- **OPS-16 — Partial.** Aggregate facility and meal-service queue counts exist; additional operational sources, dashboards and end-to-end role acceptance remain.
- **SAFE-01–SAFE-05 — Verified.** #485 names the existing real-PostgreSQL integration tests against acceptance criteria. This is not certification of all emergency operations or SAFE-06–SAFE-10.
- **FED-05 / FED-06 — acceptance coverage advanced.** #486–#487 add named date/override cases. Do not promote the whole IDs without a complete per-ID acceptance audit.
- **TRN-ETA — Partial.** #497 adds arrival-exception acknowledgement, assignment and history tests; user-facing guardian/driver ETA screens remain.
- **Cross-cutting security and accessibility — improved.** #484 and #488–#491 add per-account limiting; #502–#505 and #514 improve UI accessibility and interaction states. Independent accessibility certification and a full security review remain outstanding.
- **OPS-03/04, APP-09, APP-13/14/15, OPS-10/11/12, TRN-01/02/03/05/07/09 and SAFE-08/10** retain the partial boundaries recorded in the #480 reconciliation; no broader completion is inferred from these newer PRs.

### Open PRs and audit limits

- **#515 — Fix blank pages when printing reports:** open against `main`; not merged and not counted as complete. Track separately until its root cause and affected report paths are audited.
- Open OBS integration (#378) and federation architecture (#179) remain separate trackers.
- Phases 1–4 and 5–9 still require full per-ID source, API, database, web, Flutter and acceptance-test reconciliation. These notes are targeted updates, not a declaration that phase audits are complete.
- The #406 inventory counts remain historical. No current route, migration, test-file or Flutter-test totals are claimed.

## Current-main reconciliation (9 December 2026, #559)

This targeted update supersedes the 8 December #514 snapshot above. `origin/main` is at
`57c72295` (merge #559). Merged PR history and relevant code in `eduos/db`, `eduos/src` and
`eduos/test` were checked through #559. The #406 full inventory remains historical; this is not a
fresh per-ID source or acceptance audit. A merge is not production rollout evidence.

### Merged since #514

| PR | Roadmap area | Reconciliation |
|---|---|---|
| #515 | Reporting UI | Print-layout fix merged in `public/app/app.css`; this is no longer an open PR. |
| #519 | SAFE-10 | Independent leader approval for the newest school plan version merged (`db/274`, `src/safety-plan-routes.js`); web/Flutter screens remain. |
| #521, #527–#531 | FED-01–FED-07 | Acceptance documents and focused route, signing-key, invitation, rule-combination and registry tests advanced; this does not complete a full re-audit of all federation IDs. |
| #523 | OPS-08 | Active vice-principal delegation for supply decisions and fulfilment merged (`db/275`); supply screens and purchasing/cost integration remain. |
| #524, #541 | SAFE-08 | Contact-check lapse handling merged and corrected to use the school's date and midnight (`db/276`, `db/279`); later reminder slice follows in #559. |
| #525, #557 | TRN-01 | Coverage audit and approval guard (#525, `db/277`), then stop add, retirement and reorder with history (#557, `db/285`); web/Flutter screens remain. |
| #526, #535 | OPS-16 | Supply-request aggregate counts and a school-configurable minimum merged (`db/278`); more sources and screens remain. |
| #532, #552 | SAFE-06 | Requirements brief (#532) and district alerts to chosen schools or all schools (#552, `db/282`) merged; broader owner-approved communication scope remains. |
| #533 | HSP-10 | Private-school employee-record requirements brief merged; implementation remains. |
| #537, #539 | Product / school branding | Avatar-creator brief and safe school-avatar model/SVG renderer merged; no new permanent roadmap ID is inferred. |
| #543, #549 | PHOTO-01 | Profile-photo requirements and the student-photo slice 1 merged (`db/280`); the wider all-person profile and display scope remains. |
| #545, #547, #551, #553–#554 | UI-EDOS-THEMES-01 | Theme requirements/catalogue, governed preference API/database, direct-write policy guard and district policy editor merged; web/Flutter picker and rendering remain. |
| #555–#556, #558 | OPS-03/04/06 | Web and Flutter checklist, credential and asset-register screens merged; role-level CI and operational acceptance remain. |
| #559 | SAFE-08 | One neutral reminder per lapsed staff verification to active school leaders merged (`db/286`); family confirmations are not reminded and screens remain. |
| #562 | AUD-01 | Docs-only refresh of headers, statuses and remaining-work lists through #559. |
| #517–#518, #534, #538, #540, #542, #544, #546, #548 | Cross-cutting UI/tooling | Design guidance, session tooling, school-workspace links, artwork and display polish merged; these do not complete an application roadmap ID or independent accessibility certification. |

### Current status and remaining boundaries

- **OPS-03, OPS-04 and OPS-06 — Partial.** Screens merged in #555, #556 and #558 respectively; broader operational acceptance remains. OPS-03 checklists still do not grant or revoke access.
- **OPS-08 — Partial.** Requests and delegated vice-principal decisions are in #481 and #523; screens and purchasing/cost integration through OPS-07 remain.
- **OPS-16 — Partial.** Slices 1–3 (#483, #526, #535) cover facility, meal-service and thresholded supply counts; more sources and screens remain.
- **TRN-01 — Partial.** Coverage and stop editing are in #525 and #557; client screens remain.
- **SAFE-06 — Partial.** District alerts to chosen schools or all are in #552; remaining communication scope needs owner decisions.
- **SAFE-08 — Partial.** School-date lapse behavior (#524, #541) and neutral reminders (#559) are implemented; screens remain.
- **SAFE-10 — Partial.** Plan approval is in #519; web/Flutter screens remain, and counts are not compliance certification.
- **UI-EDOS-THEMES-01 — Partial.** Slices 1–4 are merged (#545, #547, #551, #553–#554); picker/rendering remains owner work.
- **FED-01–FED-07** have focused acceptance evidence from #521 and #527–#531, but no whole-ID promotion is made without full per-ID review.
- **#515** is merged. Open issue trackers #378 and #179 remain separate from PR status. Phases 1–4 and 5–9 still need full per-ID source and acceptance reconciliation; #406 inventory counts remain historical.



## Current-main reconciliation (10 December 2026, OPS-07c)

- #563 established immutable FIN-13-backed purchasing requests; #564 added the district procurement vendor directory; #565 fixed concurrent idempotent submissions and passed all applicable CI jobs.
- OPS-07c adds immutable active-vendor selection on a request, constrained to the same district and included in the FIN-13 terms. This is not quote capture or purchase-order issuance.
- Remaining OPS-07: quote/line-item capture, purchase-order issuance, web and Flutter screens, and complete role-level acceptance. OPS-08 cost/purchasing linkage remains a subsequent slice.


## Current-main OPS-07 continuation (10 December 2026, #568 / #567)

- **#568 / OPS-07c:** immutable active-vendor selection linked to the purchase request and FIN-13 terms.
- **#567 / HSP-03b.1:** private-school operator registry and explicit school associations merged; operator membership does not grant school-record access.
- **OPS-07d (this PR):** adds append-only quote and line-item capture for the already selected vendor. Deferred database checks require line totals to equal the request amount; capture is allowed only while the FIN-13 action remains submitted. CI acceptance is pending.
- Remaining OPS-07: purchase-order issuance, owner-built web and Flutter screens, and full role-level acceptance. OPS-08 cost/purchasing linkage remains a later slice.


## Current-main OPS-07 continuation — OPS-07e implementation slice

- **#571 / OPS-07d:** immutable quote and line-item capture is merged on main; #570 was closed unmerged as a duplicate implementation attempt.
- **#576 / OPS-07e (open PR):** issue one immutable purchase order from an existing quote only after its FIN-13 purchasing action is approved. The order is tied to the exact request, quote, selected vendor, currency and total; the order number is generated by the database. Repeated requests with the same issuer and idempotency key return the existing order.
- FIN-13 remains the sole approval, execution and reconciliation lifecycle. Purchase-order issuance does not mark a financial action executed or reconciled.
- Remaining OPS-07: complete browser and Flutter requester/approver/order workflows, end-to-end role acceptance and rollout evidence. OPS-08 cost/purchasing linkage follows the OPS-07 purchase-order and client slices.


## Current-main reconciliation — 10 December 2026 (#573, #574, #576, #577)

Current main is `cd1e708e2be421556d4f8d1aa832e125040065ec` (merge #577). This
targeted reconciliation supersedes earlier open/blocked statements above for
these PRs. The repository open-PR listing was empty at this refresh.

| PR | Roadmap area | Confirmed result | Remaining boundary |
|---|---|---|---|
| #573 | HD-00 | Requirements foundation merged (documentation only). | Help home, article search and guided walkthrough implementation remain owner work. |
| #574 | HD-06 | Dedicated Help Desk Agent specification merged (documentation only); separate from Christie AI. | No model/provider integration is authorized until HD-06A data-flow, threat-model, privacy, residency and retention decisions are explicitly approved. |
| #576 | OPS-07e | Immutable purchase-order issuance merged, tied to the exact captured quote, vendor, amount/currency and approved FIN-13 request. | Browser/Flutter purchasing workflows and full role-level acceptance remain. FIN-13 remains the only approval/execution/reconciliation lifecycle. |
| #577 | OPS-08 slice 3 | Immutable manual link from an approved supply request to a separately created, same-school submitted FIN-13 purchasing request merged. | Web/Flutter supply-to-purchasing experience remains owner work; OPS-08 stays Partial until the complete workflow is accepted. |
| #570 | OPS-07d duplicate | Closed unmerged; #571 is the merged source of quote/line-item capture. | No unique outstanding implementation is tracked in #570. |
| #593 | SAFE-06 slice 2 (db/296) | School messages, weather expiry, same-district school-to-school notices, and snow-day/in-service notices. | Screens, push/SMS delivery, private-school declaration and retention changes remain out of scope. |

### Updated capability boundaries

- **OPS-07:** request, vendor, quote/line-item and purchase-order API/database slices are on main (#563–#565, #568, #571, #576). Purchasing web/Flutter screens, end-to-end distinct-actor role acceptance and rollout evidence remain. Do not mark OPS-07 complete based only on these backend merges.
- **OPS-08:** supply requests, decisions/delegation and the manual FIN-13 purchasing association are on main (#481, #523, #577). Supply and purchasing screens and end-to-end operational acceptance remain.
- **OPS-16 source audit:** `src/operations-analytics-routes.js` and `test/integration/operations-analytics.test.js` currently expose only facilities, meal-service and thresholded supply-request aggregates. The existing privacy floor is five requests, raised per school up to 50; health-office and counseling counts are intentionally excluded. No additional source category or minimum-count policy is specified, so another source slice needs an owner-approved source and privacy threshold before implementation.
- **HD-00 / HD-06:** #573 and #574 are merged specifications, not shipped Help Desk or agent functionality. HD-06A remains an owner/security/privacy approval gate; no provider data flow or agent build may bypass it.
- **Pull-request status is not capability status.** Permanent roadmap IDs remain Partial until their full web, Flutter, API, database and named acceptance criteria are satisfied on main.

### ATH-03 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-03 slice 1 (db/297, **#595**) | API and database for school athletic directors to request time-bound association memberships, superintendents to approve them, and either to withdraw them with a reason. Membership history stays in the district. | Web and Flutter screens merged (#620). |

### ATH-04 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-04 slice 1 (db/298, **#596**) | District superintendents record and retire association groupings. School athletic directors request placements, and district superintendents approve them after verifying full-period ATH-03 membership. Either may withdraw a placement with a reason. | Web and Flutter screens merged (#691). |

### ATH-05 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-05 slice 1 (db/300) | District superintendents record and retire association rulebook editions by sport and season. Active editions for the same association and activity have disjoint periods. The activity’s school athletic director or a district superintendent can propose and withdraw short local modifications. A different district superintendent can approve while the rulebook is active and unexpired. The district stores edition references, short summaries and lifecycle history. | Web and Flutter screens merged (#697). |

### ATH-08 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-08 slice 1 (db/299) | District superintendents record and retire association credentials. Recertification creates a new record to preserve history. Hosting school athletic directors request assignments to existing sports events. A different superintendent approves after checking certification on the host's local contest date, current date, schedule overlap and active staff membership at the host. School events identify the host only. Either authority can withdraw with a reason. Approved assignments must be withdrawn before changing the event's sport or times. | Web and Flutter screens merged (#698). |

### ATH-09 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-09 slice 1 (db/301) | School principals and athletic directors register existing sport teams for an association, competitive level and season. Requests and district approvals require active ATH-03 membership covering the team and season. A different district superintendent approves with evidence before the season expires. Either authority can withdraw with a reason. Registrations preserve history and reference existing activities and optional ATH-04 placements and assigned coaches. Rosters remain in the existing athletics records. | Web and Flutter screens. |

### ATH-10 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-10 slice 1 (db/302) | Host principals and athletic directors link existing sport events to approved ATH-09 team registrations. A contest names a same-district opponent registration or an outside school by name. The host reports after the event ends, and a different user acting as district superintendent verifies with evidence. Corrections supersede the current result and require verification again. The school scoreboard remains independent in `activity_event_results`. | Web and Flutter screens. ATH-11 can consume the current verified result for championship workflows. |

### ATH-11 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-11 slice 1 (db/303) | A district superintendent records the association's published championship with source evidence. The exact school sport title identifies the activity across schools, and approved ATH-09 registration dates establish season coverage. School principals, athletic directors and district superintendents enter qualified teams before the school-local start date. A different district superintendent confirms each entry with evidence and can record its immutable final placement after the school-local end date. Championship contests use existing ATH-10 schedules and require confirmed entries from both schools. Appeal evidence cites the association's approved decision for district review. | Web and Flutter screens. ATH-12 and ATH-15 can consume confirmed entries, championship contests and placements. |

### ATH-12 implementation log

| Slice | Delivered | Remaining |
| --- | --- | --- |
| ATH-12 slice 1 (db/304) | A district superintendent records the national association's published championship. Each school can enter one team using a confirmed ATH-11 entry for the same sport title and level. A state finish requires a recorded final placement. The association publication and independent district confirmation document which ranks qualify. At-large bids and appeal decisions require evidence. Entry closes on the school-local start date. Final placements are distinct and immutable after the school-local end date. | Web and Flutter screens depend on this API. |


### ATH-15 implementation log

| Slice | Delivered | Remaining |
| --- | --- | --- |
| ATH-15 slice 1 | District superintendents can read district totals and a school breakdown. Principals and athletic directors can read their own school's totals. The API counts approved team registrations, distinct active roster members, sanctioned contests and verified outcomes, approved officials coverage, and confirmed state and national entries and placements. It suppresses participant cells below 10 and hides the district participant total whenever a school participant cell is suppressed. [Report contract and source limits](UPGRADING-37.7.4.md#ath-15-participation-and-safety-reports). | Web and Flutter screens depend on this API. |

### LRN-03 implementation log

| Slice | Delivered | Remaining |
| --- | --- | --- |
| LRN-03 slice 1 | Migration 307 and the course curriculum API add district-scoped set approval and report coverage through approved state mappings. | Web and Flutter screens. |

### LRN-05 implementation log

| Item | Shipped in slice | Remaining work |
|---|---|---|
| LRN-05 slice 1 | Migration 309 and the assessment bank API add district item review and copying into authorized quizzes. | Web and Flutter screens. |
| LRN-05 slice 2 | Web question bank on the teacher and principal Courses tab (principals gain that tab) and the superintendent Curriculum tab, an "Add a question from the bank" picker on each quiz, and Flutter `question_bank_screen.dart`. | None for the screens. |

### LRN-08 implementation log

| Item | Shipped in slice | Remaining work |
|---|---|---|
| LRN-08 slice 1 | Migration 310 and the intervention API add measurable goals, dated observations and target summaries to MTSS plans. | Web and Flutter screens. |
| LRN-08 slice 2 | Web Student support: each support plan the server lets the reader see shows its measures with baseline, target and a table of dated values; the plan's lead, team members and managers add measures, record values and retire a measure with a reason. Flutter `support_plan_measures.dart` shows the same on the student support screen and records a value. | Adding and retiring measures on the phone. |

### LRN-09 implementation log

| Work | Delivered | Follow-up |
|---|---|---|
| LRN-09 slice 1 | Migration 314 and the learning API define district reading programs and benchmark bands and retain school-scoped screening results. | Web and Flutter screens, family reads, improvement plans and notifications. |
| LRN-09 slice 2 | Web Curriculum tab: the superintendent adds programs, sets draft bands, publishes and retires. Web Student support: principals, vice principals, counselors and the superintendent list a program's results with the band label, record and void them. Flutter `reading_programs_screen.dart`, from the Staffing tab, lists programs with bands and a program's results with void. | Results are recorded on the web only. Family reads, improvement plans and notifications. |

### LRN-10 implementation log

| Item | Shipped in slice | Remaining work |
|---|---|---|
| LRN-10 slice 1 | Migration 311 and the learning API add district CTE programs with National Career Clusters, ordered course sequences and retained publication history. | Delivered in #625. |
| LRN-10 slice 2 | Migration 312 and the learning API record and retain student participation and report concentrator status from posted final course grades. | Web and Flutter screens. |
| LRN-10 screens (slices 1 and 2) | Web Curriculum tab: the superintendent adds programs, edits a draft's course sequence, publishes and retires with a reason. Web Student support: principals, counselors and the superintendent start, complete and withdraw participation and list a program's participants with completed-course and concentrator counts. Flutter `cte_programs_screen.dart`, from the Staffing tab, reads programs, sequences and participants. | Participation is changed on the web only. A student's own history view, family reads and notifications. |

### LRN-11 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| LRN-11 slice 1 | Migration 315 and the learning API support district milestones selected from approved codes and staff-confirmed student completions. | Web and Flutter screens and family reads. |
| LRN-11 slice 2 | Web Student support view: the superintendent keeps the milestone catalog; the superintendent, principals, vice principals and counselors record, list (by school and school year) and void completions. Flutter `readiness_screen.dart` reads the catalog and a milestone's records and voids one. | Recording on the phone; family reads. |

### LRN-12 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| LRN-12 slice 1 | Migration 316 and the learning API support district workforce credentials from approved codes and staff-confirmed student attainments. | Web and Flutter screens. |
| LRN-12 slice 2 | Web Student support view: the catalog, which the superintendent keeps, and each credential's records, which school leaders, counselors and the superintendent record, filter and void. Flutter `workforce_credentials_screen.dart` reads the catalog and records and voids one. | Recording on the phone, a student's own credential list, family reads and notifications. |

### LRN-13 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| FIN-13c slice 1 | Migration 318 and the private-school billing API require a third person to confirm an approved refund payout on the existing HSP-05 row. | Other finance workflows. |
| FIN-13c slice 2 | Migration 319 and the private-school billing API require independent verification of aid and discounts before invoice issue and of payment providers before payment recording. | Other finance workflows. |
| LRN-13 slice 1 | Migration 317 and the staff API support a fixed-code district continuing-education catalog and manager-confirmed staff completions with school-year credit totals. | Web and Flutter screens. |
| LRN-13 slice 2 | Web Staffing tab: own credits for staff, and the catalog with completions for district managers. Flutter `continuing_education_screen.dart` shows own credits. | Managers record completions on the web only. |

### FIN-02 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| FIN-02 slice 1 | Migration 320 and the school budget API add per-school fiscal-year budgets and lines with draft, submitted, approved and returned states. A school's principal or vice principal prepares; district finance approves; the preparer and submitter cannot approve; approved lines are locked. | Web and Flutter screens. |
| FIN-02 slice 2 | The web Budgets tab lets principals and vice principals create draft budgets, add/edit/remove lines, and submit draft or returned budgets; a district-wide superintendent can approve or return a submitted budget with a reason. Actions follow API/state role gates; no API or DB change. | Flutter school-budget screens. |
| FIN-02 slice 3 | The native Flutter Budgets tab mirrors the web flow: principals and vice principals create draft budgets, add/edit/remove lines and submit; a district-wide superintendent sees school names and can approve or return with a reason. Availability is read for the first 5 lines, cached across renders and refetched after line edits; the preparer or submitter never sees decision actions. No API or DB change. | — |

### FIN-04 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| FIN-04 slice 1 | Migration 321 links a purchase request to one approved same-school budget line. The initiator links while the FIN-13 action is submitted; the database locks the line and refuses a purchase larger than the remaining amount, so concurrent links cannot overspend. Rejected and cancelled requests free their amount. Approval guard: the immutable, lock-checked encumbrance is sufficient, because approved line amounts and request amounts cannot change afterwards. Budget link optional in slice 1; requiring it before approval/PO is a later slice. | Web and Flutter screens; quote/PO linkage remains from OPS-07. |
| FIN-04 slice 2 | Migration 323 and the purchasing API now require that link before a purchase order is issued for a school-level request (`purchase_requests.school_id IS NOT NULL`): 409 `purchase_order_requires_budget_line` in the API, checked before the insert, and the replaced `eduos_purchase_order_guard` raises 23514 on a direct insert. District-level requests stay exempt because they cannot link to a school budget line at all, so requiring one would make every district order impossible. Orders already issued are untouched: the guard only runs on INSERT and orders are immutable. A school request approved before this migration but never linked is not stranded: `eduos_purchase_budget_link` is replaced to accept a `submitted` or `approved` action while no purchase order exists yet for that request, keeping the line-then-request/action lock order, the recheck under those locks, and a ceiling that still counts approved, executed and reconciled actions. | Web and Flutter screens; district-level purchase orders still carry no budget line. |
| FIN-04 / OPS-07 screens follow-up | The purchase request read carries its linked budget line from `purchase_request_budget_lines` (migrations 321/323), with the line's number, category and amount only where the caller can read the school budget; the web and Flutter purchasing screens show it and drop the link control once linked. The invoice read adds the FIN-13 `approvedBy` and `executedBy`, and the screens add approve/reject, mark paid (a cheque or finance-system reference) and reconcile (a statement or ledger reference) on the existing `/api/finance/controls` routes. The recorder gets no approve and the recorder or approver no reconcile; the database still refuses them. No migration or grant change. | Paying a vendor stays outside EduOS; no payment provider is called. |

### FIN-05 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| FIN-05 slice 1 | Migration 322 adds immutable vendor invoices against an issued purchase order. Recording an invoice creates the matching FIN-13 `vendor_payment` action; the database locks the order and refuses invoices whose live total exceeds the order total, so concurrent invoices cannot overspend. Rejected and cancelled actions free their amount; approved, executed and reconciled invoices still count. The recorder cannot approve their own vendor payment. | Reconciliation exports beyond the FIN-13 lifecycle remain. |
| FIN-05 slice 2 | `GET /api/finance/accounts-payable/aging?asOf=YYYY-MM-DD` reports open vendor invoices, meaning their FIN-13 `vendor_payment` action is still submitted or approved. Ages run from `received_at` read in the district's own time zone (the same zone `eduos_district_today` uses) to `asOf` (default: the district's today) into current 0-30, 31-60, 61-90 and over-90 buckets; an invoice whose district-local received day is after `asOf` is left out, so a historical `asOf` never ages an invoice backwards. Totals, per-vendor and per-school rows are keyed by currency, and the JSON open-invoice list stops at 200 rows while the CSV exports them all. `GET /api/finance/accounts-payable/aging.csv` exports the same open invoices with a header row, quote escaping and formula neutralization. Read-only: no migration, no new grants; forced RLS limits a superintendent to the district and a principal or vice principal to their school, while non-finance callers are refused before any read. Both reads are audited with money and counts only. | Web and Flutter receivables and receiving screens remain. |
| FIN-05 slice 3 | The web Payables tab and the native Flutter `PayablesScreen` show the aging report to principals, vice principals and the superintendent. The as-of field starts blank and the server uses the district's today; a typed day must be a real `YYYY-MM-DD` date, and a bad day is refused on screen before any request. Each currency gets its own four bucket totals, and vendor and school rows stay keyed by currency, so different currencies are never added together. The open-invoice list shows the 200-row cap and can download the CSV for the date shown; the Flutter app says CSV download is on the web app because it has no export/share pattern yet. Read only: no API, migration or grant change. | Paging beyond the 200-row list stays CSV-only. |
| FIN-05 slice 4 | Private-school finance and school administrators can read `GET /api/private-school/billing/receivables/aging` or download `aging.csv`. Both accept a real `asOf=YYYY-MM-DD` and default to school today. Include invoices issued by that day and still unvoided then, with positive frozen total less payments received plus refunds approved through that day. Issue, void and decision dates use the school's current time zone (UTC fallback). Migration 319 freezes issued terms. Backdated receipts can change historical balances. Age runs from the due date or local issue day. Current includes future dues through 30 days, followed by 31–60, 61–90 and over 90. USD totals, billing account totals and CSV include every open invoice. Only JSON invoice detail stops at 200. Audit records the date, counts and totals. District commerce is prepaid, program fees collect no money and meal balances lack due dates. | Web and Flutter receivables screens and district family aging if a dated receivables ledger is added. |
| FIN-05 receipt matching | Under `/api/purchasing/requests/:id`, POST `/receipts` with position, quantity and idempotencyKey. POST `/receipts/:receiptId/reversal` with quantity, reason and idempotencyKey. GET `/receipts` lists signed movements. GET `/invoices` allocates receivedCents (net quantities × immutable quote unit prices) by invoice received_at then id, oldest first. Full, partial and zero allocation give matchStatus `matched`, `partly_received` and `not_received`, including zero left after earlier invoices. Rejected and cancelled invoices are `not_counted` and consume nothing. | Web and Flutter screens to record a delivery and take it back are built. Owner decision, 27 December 2026: a payment can't be approved until its invoice is `matched`; the decision route answers 409 `invoice_goods_not_received`. |

### OPS-15 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| OPS-15 slice 1 | `GET /api/finance/district-budget-report?fiscalYear=YYYY-YY` answers a district-wide superintendent with one row per school in their district: approved budgeted cents, committed cents, invoiced cents, remaining cents and draft/submitted/approved/returned budget counts, plus the district total. Committed and invoiced cents use the same rule as `eduos_purchase_budget_committed` and `eduos_purchase_order_invoiced`, so a rejected or cancelled FIN-13 action frees its amount. Read only: no migration, no new grants, no learner rows; forced RLS already limits every row to the caller's district and role, and every read is audited. | Web and Flutter show it on the Budgets screen; further reporting slices (variance, trends, exports) remain. |

## Current-main reconciliation — 19 December 2026 (#700)

Current main is `144e6c30e471e7818e0ee6e7652340afcc13ffc0` (merge #700). This targeted reconciliation supersedes earlier statements above that describe the items below as open, in review, or remaining. Open PR at this refresh: #701 (ATH-14 requirements, plan only; not merged).

| PR | Roadmap area | Confirmed result | Remaining boundary |
|---|---|---|---|
| #700 | Safety | Incident status changes serialized (concurrency fix). | No roadmap status change. |
| #699 | FIN-11 slice 1 | Grants API and database (`db/330`). | Web and Flutter screens remain. |
| #698 / #697 / #691 | ATH-08 / ATH-05 / ATH-04 | Web and Flutter screens merged. | — |
| #696 | HSP-10 slice 1 | Private-school employee records (`db/329`). | Screens and the items in the HSP-10 requirements brief remain. |
| #695 | I18N-01 slice 2 | Language card on the Account page (web). | Translated end-to-end guardian flows remain. |
| #694 | SEC | CodeQL fixes across API, legacy web and tests. | — |
| #693 | SAFE-06 slice 3 | Neutral notices when a district alert starts (`db/328`). | Broader owner-approved scope remains. |
| #692 / #690 / #685 / #635 / #633 | PHOTO-01 slices 6 / 5 / 4 / 3 / 2 | Slices merged. | Wider all-person profile and display scope remains. |
| #689 / #686 / #683 / #680 | ART-2 | State and territory artwork sheets and linking merged. | — |
| #688 / #734 / #737 | WATCH-01 | Requirements, viewer accounts (`db/336`) and passkeys (`db/337`) merged; slice 2 (public streams and catalog, `db/340`, #744) merged; slice 3 (viewer purchase, `db/350`, #760) merged; slice 4 (access check for viewers, `db/351`, #775) merged; slice 5 web screens (#779) merged; phone sign-in for viewers (`db/354`, #782) merged; Flutter viewer screens (#789) merged; slice 6 signed playback (`db/356`, #791) merged; web video player (#813) merged; phone video player (#817) merged; slice 7 crew blur flag (`db/360`, #819) merged; slice 7 recorded shows server/API (`db/361`, [#822](https://github.com/topking80/EDUOS-REPO-001/pull/822)) and screens (#836) merged; slice 8 star ratings and the New and Popular lists (`db/365`, #843, screens #844) merged; slice 9 per-sale breakdown record (#849) and refund helpers (`db/368`, helper asks, principal confirms) in review. | Recording publish, browse, and playback screens remain, followed by slices 8 and 9. |
| #641 / #644 / #560 | FIN-13c / FIN-13a/b | FIN-13c slices and FIN-13a/b foundation merged. | Earlier "not merged" statements are obsolete. |
| #620, #616-#619, #622-#624, #587-#589 | ATH-03, APP-14, TRN-05, SAFE-08, SAFE-10, FED-09, TRN-09, OPS-16, APP-13, TRN-08 secretary tabs | Screens merged that older rows called "in review". | — |
| #515 | Reporting UI | Print-layout fix merged. | Earlier "open" statements are obsolete. |

Pull-request status is not capability status; no ID is promoted to Verified by this refresh.


## Phase 1: suggested order (6 December 2026)

**Suggested order** (one ID per PR, each closing with its acceptance test): APP-09 library integration test (the one app with no real-database test); APP-05, APP-14 and APP-04 Flutter parity; APP-07 medication administration (needs requirements under ENG-04 first: health data); APP-04/APP-05 discipline (ENG-04 first: discipline data about minors).

# From the PR backlog

**The sequence numbers are not GitHub PR numbers.** Several rows need their own source audit before a branch is created; "Missing" in the roadmap means "not found", not "proven absent". Historical baseline: `main` at `34f148fc` (merge #480), 7 December 2026 at 07:14 Eastern. Current-main marker: `origin/main` at `a1f8b313` (merge #562), 10 December 2026; reconciled through #562.

## Next execution queue — 22 December 2026

Status of the 21 December queue, checked against `main` at `f88b44eb` (merge #848); scope and evidence are in [Current priorities](#current-priorities--22-december-2026). The order below keeps the 21 December queue's rows. A longer 30-item order proposed in the owner's 22 December audit is not adopted here, since it hasn't been approved.

| Order | Row | Done since 21 December | Next reviewable outcome |
|---|---|---|---|
| 1 | WATCH-01 | [#823](https://github.com/topking80/EDUOS-REPO-001/pull/823), [#836](https://github.com/topking80/EDUOS-REPO-001/pull/836), [#843](https://github.com/topking80/EDUOS-REPO-001/pull/843), [#844](https://github.com/topking80/EDUOS-REPO-001/pull/844), [#845](https://github.com/topking80/EDUOS-REPO-001/pull/845) merged. | Provider, consent, purchase and device acceptance with real streams. |
| 2 | COX-02 / COX-03 | COX-02 [#815](https://github.com/topking80/EDUOS-REPO-001/pull/815), COX-03A [#827](https://github.com/topking80/EDUOS-REPO-001/pull/827), COX-03B [#834](https://github.com/topking80/EDUOS-REPO-001/pull/834) merged. | Resolution itself, after COX-03C1 [#846](https://github.com/topking80/EDUOS-REPO-001/pull/846) merged. |
| 3 | DIR-06F5F3 to DIR-06F5G | [#825](https://github.com/topking80/EDUOS-REPO-001/pull/825), [#828](https://github.com/topking80/EDUOS-REPO-001/pull/828), [#829](https://github.com/topking80/EDUOS-REPO-001/pull/829), [#835](https://github.com/topking80/EDUOS-REPO-001/pull/835) merged. | G2 [#848](https://github.com/topking80/EDUOS-REPO-001/pull/848) and G3 [#856](https://github.com/topking80/EDUOS-REPO-001/pull/856) merged. This PR adds G4 tampering, replay and rollback tests. No real boundary release has been published. |
| 4 | APP-03 / Lesson Studio | [#830](https://github.com/topking80/EDUOS-REPO-001/pull/830), [#832](https://github.com/topking80/EDUOS-REPO-001/pull/832), [#833](https://github.com/topking80/EDUOS-REPO-001/pull/833), [#838](https://github.com/topking80/EDUOS-REPO-001/pull/838) merged. | Rights-labeled source collections; assignment stays out until separately scoped. |
| 5 | HD-01 | Nothing merged. | One synthetic web walkthrough from [#821](https://github.com/topking80/EDUOS-REPO-001/pull/821) before any provider work. |
| Release gate | Phase 9 | Nothing merged. | One-school, web-only private rehearsal when a host and operator are available. |

## Next execution queue — 21 December 2026

Scope and evidence are pinned in [Current priorities](#current-priorities--21-december-2026-1004-pm-eastern). This small queue supersedes stale status labels in older checkpoints below; it does not rename any roadmap ID.

| Order | Row | Next reviewable outcome | Evidence before calling it done |
|---|---|---|---|
| 1 | WATCH-01 | Finish web playback-stop regression [#823](https://github.com/topking80/EDUOS-REPO-001/pull/823); then build recorded-show screens on [#822](https://github.com/topking80/EDUOS-REPO-001/pull/822). | Browser covers sign-out and unavailable playback. Recordings: publish, view with a valid pass, and refuse when consent/masking or pass requirements are not met, or access is withdrawn/expired. Flutter coverage separately. |
| 2 | COX-02 | Resolve the duplicate `360` prefix in [#815](https://github.com/topking80/EDUOS-REPO-001/pull/815), update documented migration inventory, then review oversight. | Migration collision and upgrade-guide checks; synthetic sign-in verifies one school's counts, superintendent-only access, no listing titles and another district denied. |
| 3 | DIR-06F5F3 | Verify source completeness after [#812](https://github.com/topking80/EDUOS-REPO-001/pull/812). | Match expected state and district identity to retained source evidence; reject omissions and keep publication closed. |
| 4 | APP-03 / Lesson Studio | Plan rights-labeled source collections; keep publishing and assignment out of this slice. | Published source/rights label validation, blocked unsafe links, and student materials omit teacher-only answers. |
| 5 | HD-01 | Exercise one synthetic web walkthrough from [#821](https://github.com/topking80/EDUOS-REPO-001/pull/821) before any provider work. | Keyboard, visible Stop, stale callback/role-change negatives, no media capture or external calls. |
| Release gate | Phase 9 | Run a one-school, web-only private rehearsal when an isolated host and operator are available. | Verify role sign-in, two-district separation, database upgrade and restore. No launch on CI evidence alone. |

## Log

| PR | Rows | Note |
|---|---|---|
| #418 | all | Backlog created from the 6 December roadmap and the owner's wave plan |
| Reconciliation through #446 | all | Current-main status addendum and stale row corrections; documentation PR records the refreshed baseline |


## Current-main status addendum — 6 December 2026 (#446)

This backlog is reconciled to `main` at `fd76fb64` (merge #446). Sequence numbers remain planning labels, never GitHub PR numbers.

### Merged since backlog creation (#418)

| PR | Area | Result and remaining work |
|---|---|---|
| #416 | TRN-02 | Driver reassignment API/DB guard merged; screens remain. |
| #417, #421–#423 | OPS-10 | Meal category, prices, accounts/ledger and neutral low-balance notices merged; web and Flutter meal accounts are implemented. Slice 4 (claim counts and category determination), eligibility screens and price editing remain. |
| #419 | TRN-03 | Negative authorization tests merged. |
| #420 | TRN-07 | Real PostgreSQL vehicle inspection tests merged; maintenance work orders remain. |
| #424–#428 | APP-09 | Library integration, holds, reservations, notices and reading log merged; client parity remains. |
| #427 | TRN-02 | Weekly driver outline/scheduling rules merged; web/Flutter screens remain. |
| #429 | APP-14 | Access-review API merged; device/integration/access-review screens remain. |
| #430–#431 | APP-13 | Facilities inspections and parts inventory merged; screens and full acceptance remain. |
| #432–#433 | OPS queues | School/role queue scoping merged. |
| #434 | OPS-06 | Asset register API/DB merged; web and Flutter asset-register screens are in `feat/ops-06-asset-screens`; broader inventory workflows remain. |
| #435 | OPS-12 | Events source audit and two bug fixes merged; production rollout evidence remains. |
| #436–#437 | OPS-11 | Requirements and program/enrollment slice 1 merged. |
| #438 | APP-03 | OpenBoard evaluated through app catalog; this is not a runtime integration. |
| #439 | OPS-11 | Field-trip slice 2a and parent permission workflow merged. |
| #440, #444–#446 | SIGN-01 | Verification foundation and trip, media, and family-consent verification slices merged. |
| #441 | TRN-ETA | Arrival exception-note correction merged; user-facing ETA screens remain. |
| #442 | ENG-04 | Discipline/medication requirements brief merged; unresolved scope questions mean no feature implementation. |
| #443 | APP-15 | Substitute submit-to-lead-confirm workflow and API/database handoff-note screening merged. |

### Next work order

1. Complete Phase 2 per-ID audit (OPS), including OPS-11 and SIGN-01.
2. Complete TRN-02 assignment screens, TRN-GPS driver sharing, TRN-ETA guardian screens and TRN-08 crew screens.
3. Deliver APP-09, APP-13, APP-14 and OPS-06 web/Flutter parity and acceptance evidence.
4. Collect OPS-09 production rollout evidence and complete OPS-10 slice 4.
5. Resolve remaining ENG-04 discipline/medication questions before implementation.
6. Continue Phases 3–4 follow-through, then perform per-ID audits of Phases 5–9.

## Current-main status addendum — 7 December 2026 (#480)

This backlog is reconciled to `main` at `34f148fc` (merge #480, 7 December 2026 at 07:14 Eastern). Sequence numbers remain planning labels, never GitHub PR numbers. The last full repository inventory remains #406; no new inventory counts are claimed. PR #476 was an outdated refresh against #474 and is superseded by this #480-based refresh.

### Merged since #446

| PR | Area | Result and remaining work |
|---|---|---|
| #447 | AUD-01 / AUD-02 | Prior documentation refresh through #446; superseded here. |
| #448–#449 | SIGN-01 | Eligibility-attestation verification and signing-proof retention purge merged; native-app return remains. |
| #450–#453 | OPS-11 | Daily roll, drop-off/pick-up linked to school release checks, missing-child notices/replies/escalation, and fee/waiver records (no collection). |
| #454, #466 | Tests | Deterministic missing-child test harness fixes; no new product scope. |
| #455–#457 | OPS-11 | Volunteer role/certifications/assignments, restricted roster/access log, roll and drop-off API; eligibility and pickup remain. |
| #458 | OPS-03 | Onboarding/offboarding checklists merged; screens and actual access provisioning/removal remain separate. |
| #459, #462 | OPS-04 | Credential expiry tracking and neutral reminders merged; screens remain. |
| #460–#461, #463, #465, #467–#469, #471–#472, #475, #477 | Docs/tooling | Diagram design skill and diagrams; documentation only. |
| #464 | TRN-01 | Route/stop editing, retirement and history merged; stop add/remove/reorder and screens remain. |
| #470, #480 | SAFE-10 | Drill schedule/completion and versioned school emergency plans merged; plan approval and screens remain. No compliance certification. |
| #473 | SAFE-08 | Leader verification and family confirmation merged; contact-change invalidation, reminders and screens remain. |
| #474 | Dependencies | `jose` and `sharp` patch updates; no feature completion. |
| #478 | TRN-09 | Counts-only per-run emergency accountability API; screens and reunification-name scope remain. |
| #479 | TRN-05 | Operational incident reporting/follow-up/close API; notifications and screens remain; behaviour/injury scope needs separate owner decision. |

### Next work order

1. Finish OPS-11 volunteer eligibility, pickup and club-only movement controls; then web/Flutter screens.
2. Deliver OPS-03/04 screens and verify complete onboarding/offboarding and credential-reminder workflows.
3. Complete SAFE-08 contact-change invalidation/reminders/screens and SAFE-10 plan approval/screens.
4. Complete TRN-01 stop add/remove/reorder and screens; TRN-05 notices/screens; TRN-09 screens and owner decision on reunification names.
5. Continue TRN-02 assignment screens, TRN-GPS, TRN-ETA and TRN-08 client work; finish SIGN-01 native-app return and UI migration.
6. Perform full per-ID Phase 2 and Phase 4 acceptance audits, then continue Phases 3 and 5–9.

## Current-main status addendum — 8 December 2026 (#514)

This addendum supersedes the #480 snapshot above. Latest merged PR: #514, merge commit `218b27046ab54698a1e8bbd138d967f745ecf388`. PR #515 remains open and is not merged. Sequence numbers are planning labels, never GitHub PR numbers. The last full repository inventory remains #406; this is a targeted merge-history and PR-scope reconciliation, not a fresh exhaustive feature audit.

### Backlog rows completed or advanced since #480

| PR | Backlog ID / area | Status update |
|---|---|---|
| #481 | OPS-08 | **Partial:** school supply requests (request, decide, fulfil, cancel; `db/270`) merged. Screens and purchasing/cost integration through OPS-07 remain. |
| #483 | OPS-16 | **Partial:** first aggregate operations-analytics slice for facilities and meal-service queue counts merged. More sources and screens remain. |
| #484, #488, #491 | Security | Per-account rate limiting extended to safety, transport, pick-up, guardian invites, flow events and webhook administration; limiter tests merged. |
| #485 | SAFE-01–SAFE-05 | **Verified:** existing PostgreSQL integration tests mapped to each acceptance criterion in `docs/SAFETY-ACCEPTANCE.md`. |
| #486 | FED-05 | Acceptance tests added for release start date and promotion override; full FED-05 re-audit remains before promoting the whole ID. |
| #487 | FED-06 | Acceptance tests added for end date and future-dated reports; full FED-06 re-audit remains before promoting the whole ID. |
| #492–#493 | API authorization | Pick-up, SafetyOS and eight main-API controls gained route tests; supporting evidence, not full application completion. |
| #494 | FED-03 / Master Control | Route tests for revoke, close, sign-out, logout, datasets and health merged; broader federation acceptance remains. |
| #495 | ATH / HSP private-school controls | Route tests for sports results/media and private-school controls merged; not completion of athletics federation or the private-school ecosystem. |
| #497 | TRN-ETA | Arrival exception acknowledgement, assignment and history tests merged; screens remain. |
| #500 | FED-03 / Master Control | A second revoke of the same assignment is refused; focused lifecycle guard. |
| #502–#505, #514 | Cross-cutting UI | Contrast, 44px targets, Windows high-contrast/forced-colors, typography/form rendering and hover states merged. Independent accessibility certification remains. |
| #506 | HSP owner controls | Homeschool owner-control tests merged. |
| #507 | ENG-04 / HSP-04 | Requirements brief merged; requirements only, not implementation. |
| #508 | HSP-04 | Homeschool resources and syllabus API/database slice merged. |
| #509 | HSP-04 | School-approved outside-learning-sites API/database slice merged. |
| #510 | HSP-04 | Learner-screen outside-sites/syllabus card merged. |
| #512 | HSP-04 | Provider student-name screening and serialized syllabus edit/archive/grade operations merged; PostgreSQL integration and all other applicable CI checks passed. |
| #513 | HSP-04 | School-facing approved-outside-sites card merged. Together #506–#510 and #512–#513 complete the registered HSP-04 scope and acceptance evidence. |

### Reconciled Wave 0–4 status

- **Wave 0:** 0.1 TRN-02 driver reassignment (#416), 0.3 TRN-03 negative rider-authorization tests (#419), 0.4 TRN-07 real-PostgreSQL vehicle-inspection test (#420), and 0.5 TRN-02 weekly driver outlines/scheduling (#427) are merged. 0.6 assignment web/Flutter screens, 0.7 TRN-GPS Flutter sharing, 0.8 TRN-ETA guardian/driver screens, and 0.9 TRN-08 crew screens remain.
- **Wave 1:** APP-09 library integration, holds, reservations, notices and reading log (#424–#428) are merged; screens/client parity remain. APP-13 inspections and parts inventory (#430–#431) are backend slices; screens and full work-order acceptance remain. APP-14 access-review API (#429) is merged; screens remain. APP-15 substitute submit/lead-confirm and handoff-note screening (#443) is merged; operational rollout evidence remains. Discipline and medication remain blocked on unresolved ENG-04 decisions (#442 is a requirements brief only).
- **Wave 2:** OPS-03 onboarding/offboarding checklists (#458) and OPS-04 credential expiry/reminders (#459, #462) are merged at API/database/job level; screens and actual access provisioning/removal remain. OPS-06 asset register (#434) has API/DB and web/Flutter screens in `feat/ops-06-asset-screens`; CI and operational acceptance remain. OPS-08 supply requests (#481) are partial. OPS-09 web and Flutter screens are implemented. Production rollout evidence remains. OPS-10 eligibility, prices, accounts and neutral low-balance notices (#417, #421–#423) are merged; web and Flutter meal accounts are implemented. Slice 4 (claim counts and category determination), eligibility screens and price editing remain. OPS-11 merged slices #437, #439, #450–#457; fee collection, volunteer eligibility/pickup, club-only movement controls and screens remain. OPS-12 event source audit/bug fixes (#435) remains short of rollout evidence. OPS-16 first aggregate counts slice (#483) is partial.
- **Wave 3:** **HSP-04 is Verified** for its registered outside-learning-sites and syllabus scope (#506–#510, #512–#513). HSP-00 and HSP-02–HSP-07 remain verified per the prior #414 audit. HSP-01, HSP-08, HSP-09 and HSP-10 remain backlog work; do not rebuild the verified foundation.
- **Wave 4:** TRN-01 route editing/retirement/history (#464), TRN-05 incident reporting/follow-up/close (#479), TRN-09 counts-only live-run accountability (#478), SAFE-08 contact verification (#473) and SAFE-10 drill scheduling/versioned plans (#470, #480) remain partial as previously documented. SAFE-01–SAFE-05 are now Verified via #485. TRN-ETA arrival-exception tests advanced in #497; screens remain.

### Governance, test and accessibility work

- #489 records owner decisions; #490 records audit fixes and limiter tests.
- #492–#495 improve route-level acceptance coverage, but route tests alone do not prove end-to-end role workflows.
- #484 and #488–#491 move selected sensitive endpoints to per-account rate limits. Continue checking each new endpoint against the per-account policy.
- #502–#505 and #514 are shared UI quality improvements. They do not replace app-specific browser/axe tests, Flutter accessibility checks or independent certification.
- #498, #499, #501 and #511 closed without merge as superseded/abandoned attempts. They are not delivered work. #476 is also superseded.

### Open item

- **#515 — Fix blank pages when printing reports:** open, not merged. Keep it outside the completed count. Audit affected report paths and acceptance tests before assigning it to a permanent roadmap ID.

### Next execution order

1. Continue Wave 0 client work: TRN-02 assignment screens, TRN-GPS Flutter sharing, TRN-ETA guardian/driver screens and TRN-08 crew screens.
2. Complete Wave 1/2 parity and acceptance: APP-09, APP-13, APP-14, OPS-03/04, OPS-06, OPS-08, OPS-10, OPS-11 and OPS-16.
3. Finish SAFE-08/10 screens and remaining TRN-01/05/09 workflows; resolve owner decisions where scope is deliberately withheld.
4. Preserve HSP-04 as completed; proceed to HSP-01, HSP-08, HSP-09 and HSP-10 without rebuilding HSP-04.
5. Re-audit FED-03–FED-07 after #486–#500 and then perform full per-ID audits of Waves 5–10.
6. Keep #515 separate until its defect and test coverage are understood.

## Current-main status addendum — 9 December 2026 (#559)

This addendum supersedes the 8 December #514 snapshot above. `origin/main` is at
`57c72295` (merge #559). Merged PRs and relevant code in `eduos/db`, `eduos/src` and
`eduos/test` were reconciled through #559. The #406 inventory remains historical; this is not a
fresh exhaustive audit. Sequence numbers remain planning labels, never GitHub PR numbers.

### Merged since #514

| PR | Backlog ID / area | Status update |
|---|---|---|
| #515 | Reporting UI | Print-layout fix merged; the prior open-PR note is historical. |
| #516 | AUD-01 / AUD-02 | Prior docs reconciliation through #514; superseded by this current-main addendum. |
| #517–#518, #534, #538, #540, #542, #544, #546, #548 | Cross-cutting UI / tooling | Design and session-tooling updates, school workspace links, artwork and display polish merged; not application completion or independent accessibility certification. |
| #519 | SAFE-10 | Independent approval of the newest school emergency-plan version merged (`db/274`); screens remain. |
| #521, #527–#531 | FED-01–FED-07 | Focused acceptance docs and tests merged; full per-ID audit remains before broad status changes. |
| #523 | OPS-08 | Supply-decision delegation to an active vice principal merged (`db/275`); screens and cost/purchasing integration remain. |
| #524, #541 | SAFE-08 | Contact-check lapse handling merged and corrected to use the school's date/midnight (`db/276`, `db/279`). |
| #525, #557 | TRN-01 | Coverage audit/approval guard (`db/277`) and stop add, retirement and reorder (`db/285`) merged; screens remain. |
| #526, #535 | OPS-16 | Supply-request aggregate counts and a school-configurable minimum merged (`db/278`); more sources and screens remain. |
| #532, #552 | SAFE-06 | Requirements brief and district alerts to chosen schools or all schools merged (`db/282`); slice 2 (school messages, weather expiry, school-to-school notices, snow-day/in-service notices, db/296) **#593**. |
| #533 | HSP-10 | Private-school employee-record requirements brief merged; implementation remains. |
| #537, #539 | School branding | Avatar-creator brief and safe avatar model/SVG renderer merged; no new permanent roadmap ID is inferred. |
| #543, #549 | PHOTO-01 | Requirements and student profile-photo slice 1 merged (`db/280`); the wider all-person profile and display scope remains. |
| #545, #547, #551, #553–#554 | UI-EDOS-THEMES-01 | Theme requirements/catalogue, governed preference API/database, direct-write policy guard and district policy editor merged; web/Flutter picker and rendering remain. |
| #555–#556, #558 | OPS-03/04/06 | Web and Flutter checklist, credential and asset-register screens merged; broader operational acceptance remains. |
| #559 | SAFE-08 | One neutral reminder per lapsed staff verification to active school leaders merged (`db/286`); screens remain. |
| #562 | AUD-01 | Docs-only refresh of headers, statuses and remaining-work lists through #559. |

### Reconciled Wave 0–4 status and next work

- **Wave 0:** TRN-02 assignment screens, TRN-GPS Flutter sharing, TRN-ETA guardian/driver screens and TRN-08 crew screens remain.
- **Wave 1:** APP-09, APP-13, APP-14 and APP-15 retain their prior partial boundaries. OPS-03, OPS-04 and OPS-06 screens are merged (#555, #556, #558); broader acceptance remains. Discipline and medication remain blocked on ENG-04 decisions (#442).
- **Wave 2:** OPS-08 requests and delegated vice-principal decisions are merged (#481, #523); screens and OPS-07 cost/purchasing link remain. OPS-16 slices 1–3 are merged (#483, #526, #535); more sources and screens remain. OPS-10/11/12 boundaries remain as recorded above.
- **Wave 3:** HSP-04 remains Verified for its registered scope (#506–#510, #512–#513); HSP-01, HSP-08, HSP-09 and HSP-10 remain work, with HSP-10 implementation awaiting requirements follow-through (#533).
- **Wave 4:** TRN-01 coverage and stop editing are merged (#525, #557); screens remain. SAFE-06 has district alert slice 1 (#552), with broader scope open. SAFE-08 lapse handling and reminders are merged (#524, #541, #559); screens remain. SAFE-10 plan approval is merged (#519); screens remain. TRN-05/09 client work and owner decisions remain. SAFE-01–SAFE-05 remain Verified via #485.
- **UI-EDOS-THEMES-01:** slices 1–4 are merged (#545, #547, #551, #553–#554); picker/rendering is owner work.
- **FED-01–FED-07:** #521 and #527–#531 add focused acceptance evidence; complete a per-ID audit before promoting any broader roadmap status.
- **Other owner work:** photo workflows follow PHOTO-01 requirements (#543) and implementation slice #549; school avatar scope is in its product brief (#537) with model/rendering code in #539.

The prior #514 entry about #515 being open is retained as history; #515 is merged. The last full
repository inventory remains #406. No current migration, route, test-file or Flutter-test counts are
claimed, and no production rollout evidence is inferred from merges.


## Phase 8: finance and institutional controls

| Slice | Scope | Depends on | Acceptance evidence | Status |
|---|---|---|---|---|
| FIN-13a | Shared financial-control contract, three-actor lifecycle, threat boundaries and acceptance specification | — | `docs/FIN-13-SEPARATION-OF-DUTIES.md` | Included in PR #560; pending review and merge |
| FIN-13b | District database model (`db/287`), forced tenant RLS, immutable actor/state guards, authenticated transition API and runtime-role PostgreSQL tests | FIN-13a | `test/integration/financial-separation-of-duties.test.js`; API and direct-SQL positive/negative tests | Implemented on PR #560 branch; CI must pass on final head |
| FIN-13c | Adapt applicable existing finance workflows without weakening or duplicating domain controls | FIN-13b | HSP-05 compatibility tests plus domain-specific finance tests | Slice 1 (HSP-05 refunds payout confirmation, db/318) merged #641; slice 2 (aid/discount lines and payment providers third-person verification, db/319) in this PR; other finance workflows remain |
| OPS-07 | Purchasing requests and approvals; web and Flutter screens in bounded slices | FIN-13b merged and acceptance suite passing | Purchasing integration tests prove initiator, approver and reconciler are distinct; browser + Flutter tests | Blocked on FIN-13b merge and verification |

FIN-13 is not complete when its design document merges. OPS-07 must not start against a documentation-only FIN-13a contract. PR #560 contains FIN-13a and the district FIN-13b foundation together; it remains unmerged and unverified until the final-head CI and PostgreSQL acceptance suite pass.


## Current-main OPS-07 continuation (10 December 2026)

- **#563 / OPS-07a:** immutable purchase requests linked atomically to FIN-13.
- **#564 / OPS-07b:** district-scoped procurement vendor directory.
- **#565:** concurrent idempotency fix; all applicable CI jobs passed.
- **OPS-07c:** immutable active-vendor selection linked to the request and FIN-13 terms. Acceptance is in `test/integration/purchase-requests.test.js`.
- Next OPS-07 slices: quote/line-item capture, purchase-order issuance, then owner-built web and Flutter screens. OPS-08 cost/purchasing linkage follows these request/vendor foundations.


## OPS-07 continuation — 10 December 2026

- **#563–#565 / OPS-07a–b:** immutable FIN-13-backed purchase requests, district vendor directory and idempotency hardening merged.
- **#568 / OPS-07c:** immutable same-district active-vendor selection merged.
- **#567 / HSP-03b.1:** private-school operator registry and school associations merged; CI passed on the final head.
- **OPS-07d (this PR):** append-only quote and line-item capture. It requires a selected vendor, an existing request in submitted FIN-13 state, and line totals exactly equal to the immutable request amount and currency. Real-PostgreSQL integration tests cover API totals, duplicate capture, tenant hiding, forced RLS and direct-SQL immutability. Backend/database only; no web or Flutter files.
- Follow-on slices: purchase-order issuance, then owner-built web and Flutter screens. OPS-08 cost/purchasing linkage remains after these request/vendor foundations.


## Current-main PR roadmap refresh — 10 December 2026 (#572; open PRs through #574)

**Current main:** d0cfb3bffd8b90f546dfe29fe4a6531972e93b30 (merge #572). This snapshot supersedes the earlier #562 current-main marker for present-day execution. Historical addenda above remain as audit history; do not treat their open/blocked notes as current when this section updates them. The full inventory is still the #406 inventory; this refresh is a targeted PR and roadmap reconciliation, not a new exhaustive code or acceptance audit.

### Confirmed merged since the #559 snapshot

| PR | Roadmap area | Confirmed result | Remaining work / status rule |
|---|---|---|---|
| #560 | FIN-13a | Separation-of-duties contract and district enforcement foundation merged | Treat FIN-13 as implemented foundation, not fully verified until its complete acceptance evidence and applicable finance integrations pass. |
| #561 | FIN-13b | Three-person financial controls enforced in PostgreSQL/API | Verify final-main CI and real-PostgreSQL acceptance before closing FIN-13; preserve separate initiator, approver and reconciler. |
| #563 | OPS-07a | FIN-13-backed purchasing request foundation merged | Purchase workflow remains partial. |
| #564 | OPS-07b | District procurement vendor directory merged | Vendor selection/linkage remains a separate immutable step. |
| #565 | OPS-07a | Concurrent idempotent purchase submission fix merged | Keep concurrency regression test in acceptance suite. |
| #566 | HSP-03b | Private-school group operator administration requirements/authority slice merged | Verify group-to-school scope and operator lifecycle against the master HSP requirements. |
| #567 | HSP-03b.1 | Private-school operator registry and school associations merged | Multi-school operator foundation is on main; full admin UI and end-to-end acceptance are not implied. |
| #568 | OPS-07c | Active district vendor selection linked to purchase request merged | Quote capture, purchase orders and web/Flutter workflow remain. |
| #569 | I18N-01 | Multilingual guardian-app requirements brief merged | Requirements only; no complete translated app claim. |
| #571 | OPS-07d | Append-only purchase quote and line-item capture merged | Purchase-order issuance and owner-built web/Flutter screens remain; OPS-08 cost linkage follows. |
| #572 | I18N-01 | Language engine and per-person language choice slice 1 merged | Translation catalogue, coverage, app surfaces and acceptance remain; do not mark the full multilingual guardian app complete. |

### Open pull requests — checked against GitHub on 10 December 2026

| PR | Roadmap ID | Title / scope | Live status | Next action |
|---|---|---|---|---|
| [#570](https://github.com/topking80/EDUOS-REPO-001/pull/570) | OPS-07d (duplicate attempt) | Append-only purchase quote and line-item capture, earlier branch | Open; GitHub reports not mergeable. The same roadmap slice was subsequently merged as #571. | Do not merge duplicate work. Compare against #571, close as superseded if no unique commits remain, and preserve any unique fix as a follow-up PR. |
| [#573](https://github.com/topking80/EDUOS-REPO-001/pull/573) | HD-00 | Help Desk and guided walkthrough requirements/roadmap | Open; mergeable | Review and merge as documentation-only foundation. |
| [#574](https://github.com/topking80/EDUOS-REPO-001/pull/574) | HD-06 | Dedicated Help Desk Agent specification, explicitly separate from Christie AI | Open; mergeable | Review after HD-00; keep as plan-only. No model/provider integration is authorized by this PR. |

No other open PRs were returned by the repository's current open-PR listing at this refresh. Issues are not pull requests and remain tracked separately.

### Rebuilt execution order — next PRs

| Priority | Roadmap ID | Next bounded PR / work package | Depends on | Exit evidence | Owner |
|---|---|---|---|---|---|
| P0 | OPS-07 | Reconcile and close/supersede duplicate #570 against merged #571 | #571 | Diff comparison; no unique change lost; open-PR list clean | Agent |
| P0 | HD-00 | Merge Help Desk requirements foundation | — | PR #573 reviewed; requirements, role boundaries and phased delivery accepted | Owner/reviewer |
| P0 | HD-06A | Help Desk Agent data-flow, threat model, privacy/provider/retention decision | HD-00, #574 | Explicit approval before any model/provider data flow | Owner + security/privacy |
| P1 | OPS-07e | Purchase-order issuance with immutable source request/quote and FIN-13 separation | OPS-07a–d, FIN-13 | Real-PostgreSQL positive/negative tests, lifecycle immutability, idempotency and audit | Agent API/DB |
| P1 | OPS-07f | Purchasing web and Flutter requester/approver/reconciler screens | OPS-07e and approved APIs | Browser/axe + Flutter tests; distinct actors; no self-approval; school/district negatives | Owner |
| P1 | OPS-08 | Link supply requests to approved OPS-07 purchasing/cost flow | OPS-07e/f | school-supply-requests.test.js plus web/Flutter acceptance | Agent API/DB; Owner screens |
| P1 | HD-01 | Help home, approved article search and guided walkthrough player | HD-00 | Web + Flutter tests, role/content filtering, accessibility and preserve pupil safety Help | Owner |
| P1 | HD-02 | Support requests: own create, list, read, reply, close (server only) | HD-00 | **Built** (`db/375`, `test/integration/support-requests.test.js`). Screens are HD-03. | Agent API/DB |
| P1 | HD-04 | School and district support queue: triage, assign, reply, escalate, resolve (server only) | HD-02 | **Built** (`db/380`, `test/integration/support-queue.test.js`). No screens. | Agent API/DB |
| P2 | HD-05 (slice 1) | Neutral support notices and queue counts | HD-04 | **Built** (`db/381`). Retention, legal holds, monitoring and runbook remain. | Agent API/DB |
| P2 | HD-06B | Read-only knowledge retrieval and policy/tool gateway | HD-00, HD-06A, HD-01 contracts | Role/tenant/version filters, prompt-injection tests, tool allow-list, no write tools | Agent API/DB |
| P2 | HD-06C/D | Separate Help Desk Agent web and Flutter interfaces | HD-06B | Source attribution, safe fallback, explicit human escalation, responsive/accessibility tests | Owner |
| P2 | HD-06E | User-reviewed support-ticket draft and human escalation integration | HD-02 ticket contracts, HD-06B | Explicit consent, tenant routing, audit, transcript excluded by default | Agent API/DB; Owner UI |
| P1 | UI-EDOS-THEMES-01 | Web and Flutter theme picker/rendering | Slices 1–4 (#545, #547, #551, #553–#554) | Browser + Flutter parity/accessibility tests | Owner |
| P1 | TRN-01 / TRN-05 / TRN-09 | Remaining transport screens, notices and owner decisions | Existing API slices (#464/#525/#557, #479, #478) | Browser + Flutter tests; no expanded location/student data | Owner |
| P1 | SAFE-06 / SAFE-08 / SAFE-10 | Remaining district-alert, contact-check and drill-plan screens | Existing API slices (#552, #524/#541/#559, #470/#480/#519) | Role/tenant negative tests, browser + Flutter acceptance | Owner |
| P1 | OPS-03/04/06 | Complete operational acceptance for onboarding, credentials and assets | #555/#556/#558 | End-to-end lifecycle tests, operational runbooks and screen workflows | Owner |
| P2 | HSP-03b | Complete private-school group operator management experience | #566/#567 | Operator can administer only explicitly associated schools; cross-operator and cross-tenant negatives; web/Flutter parity | Agent API/DB; Owner UI |
| P2 | I18N-01 | Continue multilingual guardian app beyond engine and language preference | #569/#572 | Translated end-to-end guardian flows, fallback/RTL/accessibility and Flutter/web coverage | Owner |
| P2 | OPS-16 | Add remaining approved aggregate operational data sources and screens | #483/#526/#535 | Minimum-count privacy rules, no individual profiling, tenant negatives | Agent API/DB |

### Reconciled status corrections

- **FIN-13:** #560 and #561 are merged. Remove the obsolete statement that FIN-13b is still waiting on #560. Keep FIN-13 partial/implemented until the full acceptance suite and relevant downstream compatibility are evidenced on main.
- **OPS-07:** #563–#565, #568 and #571 are merged. The earlier statement that quote/line-item capture is still in PR #571 is historical; it is now merged. Purchase orders and web/Flutter screens remain. #570 is a duplicate open PR to reconcile, not the active source of OPS-07d.
- **HSP-03b:** #566 and #567 establish private-school group operator administration and operator-school association foundations. Do not claim full operator UI or full lifecycle verification without tests and client evidence.
- **I18N-01:** #569 and #572 deliver requirements plus language engine/person-level language choice slice 1. Remaining translation and guardian-app parity work is still planned.
- **Help Desk:** HD-00 (#573) and HD-06 (#574) are open, documentation-only PRs. HD-06 explicitly defines a dedicated support agent separate from Christie AI. The agent remains unbuilt and must not send user data to a model provider before HD-06A review.
- **PR state is not capability state:** a merged PR is delivery evidence for its slice only; the permanent roadmap ID moves to Verified only when its full named acceptance criteria pass on main.

### Operating rule for this refreshed list

Work the P0 items first, then the P1 rows in dependency order. Keep each implementation PR limited to one permanent roadmap ID and a testable slice. Before creating a branch, re-read current main, check the open PR list, inspect the target source and tests, and confirm that no merged PR already delivered the same slice.


## OPS-07e — Purchase-order issuance

| Scope | Depends on | Acceptance evidence | Owner |
|---|---|---|---|
| **#576 (open):** issue one immutable purchase order from a captured quote after the linked FIN-13 purchasing action is approved. Bind request, quote, vendor, amount and currency; generate a unique order number; support idempotent replay; expose read/issue API only. Do not add a second approval/execution/reconciliation state machine. | OPS-07a–d and FIN-13 (#563–#565, #568, #571) | Real-PostgreSQL integration tests: submitted/rejected/unquoted requests cannot issue; approved matching quote issues once; idempotent replay; duplicate/different-key rejection; cross-district hiding; forced RLS; runtime and owner mutation denied; FIN-13 remains independently executed/reconciled. | Agent API/DB |



## OPS-08 slice 3 — manual purchasing association

- **Scope:** an authorized purchaser explicitly associates an approved school supply request with an independently created, same-school FIN-13 purchasing request. This slice does not invent item pricing, vendor selection, or budget policy. The purchaser creates the financial request through OPS-07 with its own amount, currency and justification, then links it to the approved supply request.
- **Controls:** the database requires the supply request to be approved, both records to belong to the same district and school, the linked FIN-13 action to be a submitted purchasing action, and the purchasing request initiator to be the linking actor. One supply request maps to one purchasing request and vice versa. The link is immutable; FIN-13 remains the only approval, execution and reconciliation lifecycle.
- **Acceptance:** real-PostgreSQL API/direct-SQL tests for unapproved, missing, cross-school, cross-district, duplicate, spoofed-actor and mutation attempts; verify linking does not advance FIN-13. Web/Flutter screens remain owner work.


## Superseding current-main refresh — 10 December 2026 (#573, #574, #576, #577)

**Current main:** `cd1e708e2be421556d4f8d1aa832e125040065ec` (merge #577).
The GitHub open-PR listing was empty at this refresh. This section supersedes
older rows above that still describe #573, #574 or #576 as open, #570 as open,
or OPS-08 purchasing linkage as future work.

| PR | Roadmap ID | Live status | Delivered slice | Still outstanding |
|---|---|---|---|---|
| #570 | OPS-07d duplicate | Closed, unmerged | None; superseded by #571 | No further action unless a unique lost change is identified. |
| #571 | OPS-07d | Merged | Immutable quote and line-item capture | Purchasing UI and full workflow acceptance. |
| #573 | HD-00 | Merged | Help Desk requirements foundation | Owner-built help home, article search and walkthroughs. |
| #574 | HD-06 | Merged | Dedicated Help Desk Agent specification | HD-06A owner/security/privacy approval before any provider data flow. |
| #576 | OPS-07e | Merged | Immutable purchase-order issuance from approved FIN-13 request and captured quote | Owner-built web/Flutter purchasing workflows and role-level acceptance. |
| #577 | OPS-08 slice 3 | Merged | Immutable manual supply-to-FIN-13 purchasing association | Owner-built supply/purchasing UI and full OPS-08 acceptance. |
| #683 | ART-2 | Merged | Link territory/state artwork sheets 132-144 into web/Flutter: state/territory picker, shared territory home, shared Select a District screen | Owner to wire real district-by-state data/API when available; gaps listed in the PR description |

### Correct next-work sequence

1. **HD-06A — owner + security/privacy gate.** Agree data-flow diagram, model/provider boundary, permitted data, residency, retention, logging, threat model and explicit approval. No agent implementation can safely proceed until this decision exists.
2. **OPS-07f — owner.** Build requester, independent approver and reconciler purchasing workflows in web and Flutter against the merged APIs. Preserve FIN-13's three distinct actors and no self-approval.
3. **OPS-08 client completion — owner.** Add supply request approval, explicit purchasing-request creation/linking and status visibility to web and Flutter; do not infer price/vendor from supply quantities.
4. **HD-01 — owner.** Build role-aware help home, approved article search and walkthrough player after HD-00; preserve pupil safety guidance.
5. **OPS-16 API/DB continuation — pending owner scope.** The source audit found only facilities, meal-service and thresholded supply-request aggregates in `src/operations-analytics-routes.js`, with acceptance in `test/integration/operations-analytics.test.js`. Supply analytics are hidden below five requests (principal may raise the threshold to 50); health-office and counseling are intentionally excluded. No next source category or privacy threshold is authorized. Owner must select a non-sensitive aggregate source and approve its minimum-count rule before an agent opens an implementation PR.

There is no unblocked, clearly specified agent-owned implementation PR ahead of
the owner work above. Do not invent an additional financial or student-data
workflow just to create another PR. The next agent action, when authorized, is
a source-and-test audit for a narrowly scoped OPS-16 aggregate source; otherwise
the project is correctly waiting on the owner decisions and UI work listed here.

## Current-main refresh — 19 December 2026 (#700)

**Current main:** `144e6c30e471e7818e0ee6e7652340afcc13ffc0` (merge #700). This section supersedes older rows above that still describe merged screens as "in review", #560 as unmerged, or #515 as open. Open PR at this refresh: #701 (ATH-14 requirements, plan only; not merged).

| PR | Roadmap ID | Live status | Delivered slice | Still outstanding |
|---|---|---|---|---|
| #700 | Safety | Merged | Incident status changes serialized (concurrency fix). | No roadmap status change. |
| #699 | FIN-11 | Merged | Grants API/DB (`db/330`). | Web and Flutter screens. |
| #698 / #697 / #691 | ATH-08 / ATH-05 / ATH-04 | Merged | Web and Flutter screens. | — |
| #696 | HSP-10 | Merged | Private-school employee records (`db/329`). | Screens and HSP-10 requirements-brief items. |
| #695 | I18N-01 | Merged | Language card on Account page (web). | Translated end-to-end guardian flows. |
| #694 | SEC | Merged | CodeQL fixes across API, legacy web and tests. | — |
| #693 | SAFE-06 | Merged | Neutral notices when a district alert starts (`db/328`). | Broader owner-approved scope. |
| #692 / #690 / #685 / #635 / #633 | PHOTO-01 | Merged | Slices 6 / 5 / 4 / 3 / 2. | Wider all-person profile and display scope. |
| #689 / #686 / #683 / #680 | ART-2 | Merged | State and territory artwork sheets and linking. | — |
| #688 / #734 / #737 | WATCH-01 | Merged | Requirements, viewer accounts (`db/336`), passkeys (`db/337`); slice 2 (public streams and catalog, `db/340`, #744) merged; slice 3 (viewer purchase, `db/350`, #760) merged; slice 4 (access check for viewers, `db/351`, #775) merged; slice 5 web screens (#779) merged; phone sign-in for viewers (`db/354`, #782) merged; Flutter viewer screens (#789) merged; slice 6 signed playback (`db/356`, #791) merged; web video player (#813) merged; phone video player (#817) merged; slice 7 crew blur flag (`db/360`, #819) merged; slice 7 recorded shows (`db/361`, #822, screens #836) merged; slice 8 star ratings and the New and Popular lists (`db/365`, #843, screens #844) merged; slice 9 per-sale breakdown record (#849) and refund helpers (`db/368`, helper asks, principal confirms) in review. | Recorded shows, slices 8 and 9. |
| #641 / #644 / #560 | FIN-13c / FIN-13a/b | Merged | FIN-13c slices and FIN-13a/b foundation. | Earlier "not merged" statements obsolete. |
| #620, #616-#619, #622-#624, #587-#589 | ATH-03, APP-14, TRN-05, SAFE-08, SAFE-10, FED-09, TRN-09, OPS-16, APP-13, TRN-08 | Merged | Screens older rows called "in review". | — |
| #515 | Reporting UI | Merged | Print-layout fix. | Earlier "open" statements obsolete. |
