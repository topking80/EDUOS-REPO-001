# Changelog

All notable changes after the 37.7.4 package baseline are recorded here. The
entries under **Unreleased** describe changes merged to `main`; they are not a
claim that a new package release has been published or deployed. The package
and Flutter app versions remain 37.7.4 and 37.7.4+370704 respectively.

## Unreleased

### Added
- SIGN-01 (slice 2): a parent's answer to a field-trip permission now needs a fresh sign-in (`db/250`). Ask for one with `POST /api/signing/verifications {kind:'trip_permission', subject:{permissionId, decision:'granted'|'declined'}}`, then send its `verificationId` with `POST /api/field-trips/permissions/:id/answer` (403 `signing_verification_required` without a valid one). The proof is for this permission, this answer and the trip's destination, day and times, so a changed trip voids it. The database refuses an answer without it. Screens that answer today must ask for the sign-in first (the owner's).
- SIGN-01 (slice 1): user verification for signings (owner decision, 6 December). Before signing, the person signs in again with the district's own sign-in provider (`POST /api/signing/verifications`, then the provider, then back with a verification id). The proof is single-use, ten minutes, and tied to the user, the session and the exact agreement; the database refuses a signature without it. Permission-slip signatures (`POST /api/permission-slips/:id/sign`) now need `verificationId`; screens must ask for the verification first. Migration 247; the other signings follow in later slices (`docs/SIGN-01-SIGNING-VERIFICATION.md`).
- APP-15: substitute self-completion and handoff-note screening (`db/248`). After a shift ends, the substitute marks it submitted (`POST /api/substitute-coverage/shifts/:id/submit`) and the school's leads are told; a lead confirms it with the existing complete route, which still works on an unsubmitted shift. A handoff note that names a student at the school, or carries health, IEP or discipline words, is refused with 400 `handoff_note_not_allowed` and a `kind`; the database refuses the same note from direct SQL. The word lists are a screen, not a guarantee. Screens are the owner's.
- Fix: resolving an arrival exception (`POST /api/arrival/exceptions/:handoffId/:kind/resolve`) stored the word "true" instead of the manager's note, in the resolution record and in its history. The route now keeps the trimmed note text; a missing, blank, non-text or over-long note is still a 400. Notes already saved as "true" are unchanged (the history is append-only).
- OPS-11 (slice 2a): field trips (`/api/field-trips`). A principal, vice principal or the superintendent plans a trip (date, departure and return times, destination) and approves or cancels it, then asks a parent for each child; the parent grants or declines, and may change the answer until the trip. A child goes only with a granted permission. Migration 247; the database holds the same rules (transitions, approved and not-yet-past trip, learner at the school, family link with no custody block, server clocks). Teacher-proposed trips, the roll, pickup and chaperones are later slices.
- OPS-11 (slice 1): before- and after-school programs (`/api/programs`). A principal, vice principal or the superintendent sets up a program with days, times and a capacity. A parent asks to enroll their own child (an active link and no custody block); the school's leads approve or decline, and the leads or the family withdraw. A full program refuses approval. Migration 246; owner decisions in `docs/OPS-11-PROGRAMS-REQUIREMENTS.md`.
- OPS-06 (slice 1): each school's equipment and asset register (`/api/facilities/assets`): furniture, audio-visual, sports, instructional, kitchen and grounds equipment with a tag, location, condition and status. The school's maintenance staff and principals keep it; the district reads every school. Assets are retired, never deleted (migration 245). Classroom devices stay in the device registry.
- Current attendance read model, grade-integrity protections, and assignment co-teachers.
- Health Office school-boundary enforcement, day-list read guards, and concurrent-edit protection.
- School-local date handling, district location/time-zone data, and push-device delivery support.
- Transportation foundations for active-run GPS, ETA alerts, substitute coverage, and reunification handoffs.
- Counselor intervention records and digest workflows.
- Teacher schedule collision prevention.
- Classroom-media metadata, explicit participant records, and guardian consent history. These are foundations only; upload, storage, scanning, delivery, and publication are not enabled by these migrations.
- Teacher guest-speaker screening, approval, visitor verification, visit-bound digital pass, and emergency visitor accountability requirements.
- OBS Studio integration architecture, local-recording design, synthetic policy-gate contract tests, and a district approval checklist. No OBS runtime recording, upload, streaming, playback, or publication integration is enabled.
- Principal-named dismissal and transport crew (API and database, migration 227); the crew's web and Flutter screens are not yet built.
- Meal service at the line: served-meal records, void reasons and daily counts (API and database, migration 228); screens, prices, meal accounts and eligibility are not yet built.
- Route driver assignment: a principal or the superintendent assigns, reassigns or clears a bus route's driver, never while today's run is in progress (API and database, migration 229); there are no driver schedules or screens yet.
- Meal eligibility: the district records each learner's confidential free, reduced or paid meal category, with history, and the learner's principal can read it (API and database, migration 230); no prices, accounts, claims or screens yet.
- Meal prices: the district sets each school's price per meal service and category (free is always 0), with history; the school's lunch staff and leaders read them (API and database, migration 233); no accounts or charges yet.
- Meal accounts: each served meal is charged at the school's price for the learner's category and a void charges it back; lunch staff and the district record deposits, the district records corrections; the balance may go negative; the school's lunch staff and leaders, the district and the learner's family read it (API and database, migration 234); no family notice or screens yet.
- Library holds: the school's library staff list holds, and its librarian, principal or the district marks a hold ready, fulfilled or cancelled, in that order (API and database, migration 237); no family notice or screens yet.
- Library notices: overdue and due-soon notices now reach the learner and their parents and guardians (not custody-blocked), saying only that a library book is overdue or due soon; my-loans and family-loans return `seconds_left` for a loan-period countdown (migration 238); screens not yet built.
- Weekly driver outlines: a school's principal proposes which driver covers a route on each weekday, the superintendent approves or declines, and either withdraws; a driver sees their own outline; an outline is a plan and never changes the route's assigned driver (API and database, migration 239); screens not yet built.
- School reading log: the school's staff, or the learner, record books the learner finished; each library book can carry a grade level (K–12); the school's staff, the learner and their family see the list and a count of books by grade level. It computes no score, level or prediction about the learner (migration 240); screens not yet built.
- Staff access reviews: the district opens a review before the term starts, at mid-year or on request, turning every green staff account yellow; the principal marks their school's staff green or yellow and proposes red (suspended) or black (cancelled); the district signs off. Red and black disable the account's sign-in and sessions, red until the district restores it, black for good (API and database, migration 241); screens not yet built.
- Facilities inspections: the school's maintenance staff, principal or vice principal record a check of an area as pass or needs work; needs work opens a facilities work order. The school and the district read them; the database holds the school's date and keeps every record unchanged (migration 242).
- Maintenance parts: the school's maintenance staff and principals keep a list of parts with a reorder level; stock is received, used on a facilities work order or corrected, and never goes below zero. The district reads every school (migration 243).
- Meal account notice: when a served meal takes a learner's balance below zero, the learner's parents and guardians (not custody-blocked) get a neutral notice, with no name, amount or category (migration 235).
- Bus rider checks: the database now refuses a rider assignment for another school's or a deleted learner, another route's stop or a retired route, and only lets an assignment be revoked (migration 231); the API also refuses deleted learners.
- Bus inspection checks: the database now refuses a vehicle inspection dated any day but the school's today or naming another bus, and stamps the server time (migration 232), so a passing check can't be stored ahead for a later run.
- A carrier STOP reply (Twilio error 21610) now turns that person's SMS notifications off, keeps the consent date and verified phone, and writes an IDs-only audit event.
- Repository review configuration for CodeRabbit (inactive until the app is installed) and plans for optional error monitoring, family SMS/push gaps, and district SSO/roster sync.

### Changed
- Staff contact search and paging, substitute-coverage workflows, counselor workflows, and additional web/Flutter operating experiences.
- District operational coverage and notification digests.
- Edge proxy updated to Caddy 2.10, which negotiates hybrid post-quantum TLS key exchange (X25519MLKEM768) by default.
- Semgrep security gates now match what they were written to catch, each rule proven by a fixture in CI; the RLS coverage test covers every table with a `district_id`.
- Roadmap and release-readiness evidence through the 6 December 2026 main-branch audit, including the Phase 1 and Phase 4 re-verification. A test now keeps the upgrade guide's migration inventory and the Flutter app version in step with the release.

### Fixed
- Renaming a school event (`PATCH /api/events/:id`) stored the title "true" instead of the new title, and an unreadable `startsAt` or `endsAt` there or on `PUT /api/events/:id/stream` returned 500 instead of 400.
- School operations queues (facilities, health office, counseling, meal service) could be read or changed by any role in the district by direct SQL, and the teacher dashboard and staff workspace listed other queues' unassigned items, so a counseling crisis item reached every teacher at a school with two counselors. Each queue's team now sees its own queue, principals and vice principals see and file in all four at their school, the district sees every school, and anyone sees an item assigned to them (migration 244).
- Webhook delivery ceiling test coverage and guardian-release integration-test synchronization.
- Library loans, holds, borrower cards and overdue notices could be read or changed by any role in the district by direct SQL; they are now limited to the school's library staff, the learner and their family (migration 236). Catalogue import and library requests stored "true" instead of the title, barcode and other text.
- Integration tests that failed around UTC midnight, and a transport ETA audit test that failed when a random route ID contained `-75`.

## 37.7.4

See [RELEASE-NOTES-37.7.4.md](RELEASE-NOTES-37.7.4.md) for the weather-warning Update/Cancel behavior, decision-race handling, and related tests.
