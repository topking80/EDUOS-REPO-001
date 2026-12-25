# ATH-07 physical and medical clearance: requirements (ENG-04)

Status: **requirements agreed (22 December 2026).** The owner chose every suggested default in the open questions ("Yes, use all 12", covering this brief and ATH-13). Slices 1 to 5, the learner's own status (#969) and the notice 30 days before a physical expires (db/400) are built.

## 1. Problem

Before a learner plays a school sport, most states want a pre-participation
physical exam (a "sports physical") on file, signed by a clinician. It lasts a
set time and then expires. After an injury, and always after a suspected
concussion, the athlete must sit out until a clinician clears them to return.

EduOS today keeps only two dates per learner (cleared on, expires on). It keeps
no form, so nobody can check what the dates came from. An expired or missing
physical does not change the eligibility check, so a coach can see "Eligible"
next to "Physical expired". There is no way to hold an athlete out after an
injury or concussion, and no record of who cleared them to return.

## 2. Who is involved

District schools only (private-school links and homeschool families are out of
scope, as in ATH-14).

- **Guardian:** gets the physical done and hands in the form. Needs to know
  when it expires and whether their child may play.
- **Learner:** the athlete. Sees their own status.
- **School nurse** (session role `nurse`) and **athletic trainer** (role
  `athletic_trainer`, db/347): the people who read clinical paperwork.
- **Athletic director** (a staff member named in `school_athletic_directors`)
  and **coach** (`activity_staff` coach): run teams. Need to know who may play,
  never why not.
- **Principal / vice principal:** run the school. Same need as the athletic
  director.
- **Superintendent:** sets district rules (how long a physical lasts, whether an
  expired one blocks play).
- **Clinician** (a doctor, nurse practitioner, physician assistant or other
  person the state allows): signs the paper form. Has no EduOS account.

## 3. Current behaviour (on `main` at 29f9616c)

- **Clearance dates.** `db/152_activity_attendance_physicals.sql` and
  `db/154_activity_physicals_nurse_guardian.sql`: table
  `student_physical_clearances` holds `cleared_on`, `expires_on` (at most 800
  days later), who recorded it and when. Append-only; the latest row is the
  answer. "Never medical details." Forced RLS with a school scope.
  - Migration 370 limits recording to active nurses and trainers at the school.
    Trainers use scoped functions for active athletes on published sports teams.
    Raw tables stay closed. School leaders, directors, assigned coaches and
    linked families retain status access. Superintendents see school counts.
- **Routes.** `src/activity-operations-routes.js`:
  `GET /api/activities/:id/physicals` (team list, statuses `cleared`,
  `expiring` within 30 days, `expired`, `missing`, audited as counts),
  `POST /api/students/:id/physical-clearance` (record dates; audit detail
  carries only the expiry, per SEC-05/06 and `db/198`),
  `GET /api/students/:id/physical-clearance` (family view). Status logic is
  `physicalStatus()` in `src/activity-operations.js`.
- **Screens.** Web `physicalsPanel()` shows the record form only in Health
  office for nurses and Traveling teams for trainers. Clubs & Sports shows
  status only. Flutter
  coach view in `mobile/flutter/lib/ui/screens/activity_ops_screens.dart`.
  Tests: `test/activity-operations.test.js`,
  `test/integration/activity-operations.test.js`.
- **Eligibility ignores physicals.** `src/sports-eligibility.js`
  `evaluateStudent()` checks only grades, attendance and "enough records". Its
  inputs come from `eduos_sports_eligibility_inputs()` (`db/206`), which reads
  no clearance. The same result feeds four places: the team eligibility view
  (`src/sports-eligibility-routes.js`), the coach workspace
  (`src/coach-routes.js`), association attestations
  (`src/association-attestation-routes.js`) and the cross-district and state
  association rosters (`src/athletic-challenge-routes.js`, db/346, db/357),
  which carry only `name` and `eligible` (plus school and grade for the
  association).
- **Health Office.** `db/192` to `db/194`, `src/health-office-routes.js`,
  `docs/HEALTH-OFFICE-ARCHITECTURE.md`. Clinical data (H1) sits in `ho_*`
  tables the runtime role cannot touch; definers check the caller and write
  `ho_read_log` in the same statement. Retention is a district setting with no
  default that claims to meet a law. Health attachments (HO-06) and the health
  retention sweep (HO-07) are planned, not built. Injury is a visit reason
  category; there is no injury or concussion record.
- **ATH-14 part C** (`db/347` to `db/349`, `db/353`): the `athletic_trainer`
  role, the district sports slip, and medical action cards (four plain fields)
  for traveling teams and for the trainer's own school. Card reads go in
  `ho_read_log`. Untreated cards are purged by
  `eduos_retention_feature_medical_cards()` through `src/retention.js`, which
  skips feature purges while a FED-07 legal hold is on.
- **Scanned files.** Class Share (`src/class-share-routes.js`,
  `src/class-share-files.js`) is the pattern for an uploaded document: the
  bytes decide the type (PDF, PNG, JPEG), ClamAV must pass it, the SHA-256 is
  kept, it goes to the private bucket from `historyMedia()`
  (`src/history-media-routes.js`), and it is read through a one-minute,
  one-use link. No camera anywhere. (Enrollment documents in
  `src/enrollment-routes.js` are now ClamAV-scanned but stored in the
  database, so they are not the pattern to copy.)
- **Signing.** SIGN-01 (`docs/SIGN-01-SIGNING-VERIFICATION.md`, db/249) needs a
  fresh sign-in for every guardian signing. ATH-07 adds no e-signature: the
  clinician signs on paper.

## 4. Desired outcome

1. A physical is on file as the scanned form plus its dates. Only the nurse and
   the athletic trainer at the athlete's school can open the form, and every
   opening is logged like the Health Office.
2. Coaches, athletic directors and school leaders see only **Cleared**, **Not
   cleared** or **Expires on <date>** for each athlete. Never the form, a
   condition, an injury, or why.
3. The eligibility check counts the physical: a missing or expired physical, or
   an open return-to-play hold, makes the athlete not eligible (or warns, per
   the district's setting).
4. After an injury or a suspected concussion, the nurse or trainer puts the
   athlete on a return-to-play hold. Only the nurse or trainer lifts it, and
   only after recording a clinician's written clearance.
5. The guardian sees their child's status, the expiry date and any hold, and
   gets a plain notice when something changes.

## 5. Scope

### In scope

- The physical form: upload of a scanned PDF, PNG or JPEG by the nurse or
  trainer (and by a guardian, as "waiting for review"), stored as H1.
- Clearance dates recorded from the form, with the district's rule for how long
  a physical lasts.
- Return-to-play holds: place, show as Not cleared, record concussion steps,
  lift with a clinician's clearance note.
- The physical and hold feeding `evaluateStudent()` as a new rule
  ("Current physical and medical clearance"), with a district setting:
  block or warn.
- Opening `student_physical_clearances` and the new records to the athletic
  trainer at its own school, for athletes on active sports rosters there (the
  same scope as db/353).
- Web and Flutter screens for each role that gets a new view.

### Out of scope

- Storing the clinician's findings, diagnoses, test results or measurements as
  data. The form is a file; EduOS keeps only dates, a status and a credential
  type.
- Reading the form automatically (OCR, AI). A person types the dates.
- Injury risk scores, concussion prediction, baseline test scoring, wearable or
  sensor data. These are blocked capabilities (profiling of minors).
- Sending the form or any hold detail to another district or the state
  association. Only the existing `eligible` flag crosses (open question 5).
- Medication orders (HO-04), immunizations (HO-05), the general HO-06 and HO-07
  slices. ATH-07 builds only what physicals need and follows their rules.
- Clinician accounts, e-signatures by clinicians, insurance, billing.
- Fixing the district sports slip's missing SIGN-01 check (section 13); it is
  ATH-14 work.

## 6. Dependencies

- Merged: db/152, db/154, the Health Office read log (db/192 to db/194),
  `athletic_trainer` (db/347), the home-athlete scope (db/353), Class Share's
  file checks, `historyMedia()` storage and ClamAV, the retention feature loop
  and FED-07 legal holds.
- Media storage and ClamAV configured in the district. Uploads answer
  `file_storage_not_configured` / `scanning_not_configured` until they are.
- The district's health retention setting for physical forms (section 9).
- The owner's answers to the open questions.

## 7. Authority

"School" means the athlete's own school. Nothing below reaches another school
or district.

| Action | Guardian | Learner | Nurse | Athletic trainer | Athletic director | Coach | Principal / VP | Superintendent |
|---|---|---|---|---|---|---|---|---|
| Upload a physical form | Own child, as waiting for review | No | Yes | Yes | No | No | No | No |
| Open the form file | No (they hold the paper) | No | Yes, logged | Yes, logged | No | No | No | No |
| Record or correct clearance dates | No | No | Yes | Yes | No | No | No | No |
| See status and expiry date | Own child | Own | Yes | Yes | School's athletes | Own teams' athletes | School's athletes | Counts per school only |
| Place a return-to-play hold | No | No | Yes | Yes | No | "Removed from play, needs a check", no notes | No | No |
| See why a hold exists (reason, steps, notes) | Plain step list only | No | Yes, logged | Yes, logged | No | No | No | No |
| Lift a hold | No | No | With a clinician's note | With a clinician's note | No | No | No | No |
| Set the district rules (how long, block or warn, concussion steps, retention) | No | No | No | No | No | No | No | Yes |
| Read the read log for a learner | No | No | Yes | No | No | No | Yes (as `GET /api/health/students/:id/reads` today) | No |

Everyone else gets nothing: teachers, counsellors, the chief of staff, IT
administrators, volunteers, drivers, other districts, state associations,
vendors and every AI feature. A trainer at another school, or one whose
membership ended, reads nothing.

## 8. Acceptance criteria

### Happy path

- Given a nurse at school S1 and an athlete on an S1 team, when the nurse
  uploads a clean PDF and records an exam date of 1 August 2026, then the form
  is stored, the expiry follows the district's rule, the coach sees
  "Cleared · expires <date>", and the athlete's eligibility shows no physical
  reason.
- Given a guardian, when they upload their child's form, then the nurse and
  trainer see it as waiting for review; the status stays Not cleared until one
  of them records the dates.
- Given a trainer, when they place a concussion hold, then the coach, athletic
  director and principal see "Not cleared" with no reason, the eligibility
  check fails with "Not medically cleared" (no detail), and the guardian gets a
  notice that names no condition.
- Given an open concussion hold, when the trainer records each step of the
  district's list on separate days and then uploads a clinician's clearance
  note and records it, then the hold closes and the athlete shows Cleared.

### Authorization and negative cases

- A coach, athletic director, principal, VP, superintendent, teacher, IT
  administrator or chief of staff asking for the form, the hold reason or the
  steps gets 404, in the API and as the runtime role in direct SQL.
- A nurse or trainer at another school, or in another district, gets nothing
  for an S1 athlete. A trainer whose membership ended reads nothing.
- A guardian under a custody restriction (db/118) cannot upload, read status or
  get notices.
- A coach of a different team sees no status for an athlete not on their
  roster.
- A coach's "removed from play" cannot be lifted by the coach, the athletic
  director or the principal.
- A hold cannot be lifted without a stored, scanned clinician's note; a
  concussion hold cannot be lifted before every district step is recorded.
- Cross-district and association rosters still carry exactly their fields
  (`name`, `eligible`; association adds `school`, `grade`), tested in two
  districts. No hold, physical date or reason crosses.

### Failure and recovery

- A file that fails ClamAV, is empty, is not really PDF/PNG/JPEG, or is too
  large is refused, audited as blocked, and never stored. Scanner down answers
  503 and stores nothing.
- If storing the file fails, the database row goes too (same transaction, as in
  Class Share).
- Two people recording at once: both rows are kept (append-only); the latest is
  the answer. No `INSERT … ON CONFLICT`.
- Writes are never queued offline in Flutter; a failed save says so.
- Retention not set: uploads answer `retention_not_set`.

### User experience

- Web: Clubs & Sports physicals panel (all roles above), the Health office for
  the nurse, Traveling teams (renamed tab or a new card) for the trainer, the
  family's Clubs & Sports. Flutter: status for coaches, guardians and learners;
  trainer status and holds. Upload is web only in the first file slice.
- Files are picked, never captured (no camera). Labels, keyboard, focus,
  contrast and 44px targets per `DESIGN.md`; axe in the browser smoke test.
- Words: "Cleared", "Not cleared", "Expires on 12 Aug 2027", "Physical
  expiring". Never "injured", "concussion" or a condition on any coach,
  director or leader screen.

### Operations

- Audit events carry IDs and counts only, never a student ID next to health
  information (the SEC-05/06 rule).
- Every open of a form, a hold or its steps writes one `ho_read_log` row.
- Notifications: guardian "Sports clearance update for Alice. Open EduOS to see
  it."; coach "Alice is not cleared to play." / "Alice is cleared to play."; 30
  days before expiry, the guardian and the nurse/trainer get "Alice's sports
  physical expires on <date>." No condition, injury or concussion word.

## 9. Data lifecycle

| Data | Class | Stored where | Kept |
|---|---|---|---|
| Physical form file (PDF/PNG/JPEG) | H1 clinical | Private bucket, health prefix; row in a definer-only `ho_*` table with SHA-256, type, size, uploader, scan time | District setting (must be set first). Suggested: until the athlete leaves the district plus the district's period |
| Clearance dates | Status (no clinical detail) | `student_physical_clearances` (existing, append-only) | Same as the form |
| Clinician's credential type (MD, DO, NP, PA, other) | H1 | With the form row | Same as the form |
| Return-to-play hold: reason category (injury, concussion, illness, removed by coach), who and when | H1 | Definer-only `ho_*` table | District setting |
| Concussion steps (step name, date, who) | H1 | Same | Same |
| Clinician's clearance note file | H1 | Private bucket, as the form | Same |
| Reads | Log | `ho_read_log` (new record types) | The audit period; no content |

- **No deletes by the runtime role.** Corrections add a row. A superseded form
  stays until retention ends.
- **Retention.** A `eduos_retention_feature_<name>()` purge, like
  `eduos_retention_feature_medical_cards()`, removes rows and queues the files
  for deletion. A FED-07 legal hold stops it (already true in
  `src/retention.js`). HO-07, when built, takes it over.
- **Transfers.** Nothing moves to another district automatically. A record
  moves only through the existing learner-transfer approval, if the receiving
  district accepts the record type.
- **Export.** None in scope.
- **Consent.** The guardian provides the form; storing it is part of school
  health records under the district's rules. No third party receives it.

## 10. Safety and governance checks

- Forced RLS and `tenant_isolation` on every new table;
  `eduos_close_to_chief_of_staff()` (which also closes to volunteers and
  trainers); then the trainer is opened only through definers, only at its
  school, only for athletes on active sports rosters.
- Definers use `SET search_path = public, pg_temp`, test the role with
  `eduos_ctx_role()`, and never call an owner-trusting helper.
- Grants only in `runtime_grants.template.sql`; the runtime role has no table
  access to the new `ho_*` tables.
- Widening `eduos_can_read_physical` / `eduos_can_record_physical` to the
  trainer gets a test proving who gains access, and negative tests for who
  does not.
- CSRF on every write; per-account limiters after `requireSession`.
- No camera, no `prompt`/`confirm`/`alert`/`localStorage`; no offline queue for
  health writes.
- No facial recognition, no location, no scoring or prediction of injury or
  concussion risk, no AI reading of forms.
- No vendor or third-party access; no compliance claim (EduOS does not say a
  district meets its state's concussion law).

## 11. Verification evidence

| Requirement | Evidence |
|---|---|
| Physical feeds eligibility (block and warn) | Unit tests for `evaluateStudent()`; integration test of the team view and coach workspace |
| Rosters across districts unchanged in shape | Two-district integration test: exactly `{name, eligible}` and the association's four fields; no reason or date |
| Who reads the form and hold | Runtime-role integration tests: nurse and trainer at S1 yes; S2 nurse, S1 coach, AD, principal, superintendent, chief of staff, IT, ended trainer, restricted guardian no; direct SQL refused |
| Every read logged | One `ho_read_log` row per open, per test |
| Upload checks | ClamAV infected/unavailable, wrong type, empty, too large, storage failure rollback |
| Lift needs a clinician's note and all steps | Integration negatives |
| Migrations and grants | `test/migration-grants.test.js`, `test/integration/rls-coverage.test.js`, populated upgrade |
| The expiry notice: who, when and once | `physical-expiry-notices.test.js`, as the runtime role: 31 and 30 days, a renewed and an expired physical, custody, an ended link, another school and district, two runs at once, a failed write |
| No sensitive words | Notification body and audit detail scans for seeded condition words |
| Screens | Browser smoke with axe per role; Flutter tests (`phase7_reliability_test.dart` for any new tab) |
| Retention and legal hold | Purge removes rows and queues files; legal hold stops it |

Tests that need PostgreSQL, ClamAV, storage, a browser or Flutter run in CI;
the PR reports what was run locally separately.

## 12. Slice plan

1. **Physical counts in eligibility (smallest useful piece).** Add the latest
   clearance to `eduos_sports_eligibility_inputs()` and a "Current physical"
   rule to `evaluateStudent()`; a superintendent setting (block, warn or off).
   The coach, athletic director and principal see it in the views they already
   have. No new table of health data. Shows the effect on cross-district and
   association rosters in tests.
   **Slice 1 (built):** `db/364_ath07_physical_in_eligibility.sql` adds
   `physical_rule` (block, warn or off; block for new districts, and warn for districts already on EduOS at the upgrade, owner 22 December 2026: "Start on warn") and `physical_days`
   (default 365, 30 to 800) to `sports_eligibility_policy`, set on the web
   (Data links, "Sports eligibility" card) by the superintendent only. The
   length fills in the expiry when a recorder leaves it empty; recorded
   expiries never change. Words: "No physical on file", "Physical expired",
   "Physical expires on 3 Mar 2027" (a warning within 30 days).
2. **Trainer and recorder rules (built, db/370).** The school list at
   `GET /api/sports/physical-teams` feeds the nurse and trainer views.
   The superintendent can set `physicalExpiryMonth` and `physicalExpiryDay`
   together through `PATCH /api/sports/eligibility/policy`. Omission preserves
   the rule. Two nulls restore days. The first cutoff on or after clearance
   applies, with February 29 falling on February 28 in non-leap years.
   Explicit expiries and existing records are preserved.
3. **The form (built, db/373).** Web uploads use raw PDF, PNG or JPEG
   (up to 10 MiB) at `POST /api/students/:id/physical-forms` with optional
   `X-Clinician-Credential`. ClamAV checks the file before private storage.
   Nurses and trainers list metadata with GET at the same path. They request
   a one-minute link with `POST /api/physical-forms/:id/link`. Redemption
   rechecks the reader and logs the open in `ho_read_log`. Guardian uploads
   wait until staff select that form (`formId`) when recording dates.
   The superintendent sets `physicalFormRetentionDays` through
   `PUT /api/health/settings/physical-forms` before uploads. The nightly
   job counts days from upload, including for superseded forms. Existing
   clearance dates and phone status are unchanged.
4. **Return-to-play holds.** Place (nurse, trainer; coach "removed from play"),
   Not cleared everywhere, eligibility counts it, concussion steps (Q4), lift
   with the clinician's note (Q6), notices.
   **Slice 4 (built, db/384):** `384_ath07d_return_to_play_holds.sql` keeps holds,
   append-only concussion steps and clearance notes in definer-only `ho_rtp_*`
   tables. The nurse and trainer place a hold (injury, concussion, illness) with
   `POST /api/students/:id/return-to-play`; a coach of one of the athlete's
   teams may only send `removed_by_coach`. `GET` at the same path gives the
   nurse and trainer the reasons and steps (logged as `rtp_hold`), a guardian
   without a custody restriction a plain step list (logged as `rtp_steps`), and
   coaches, directors, leaders and the learner only `cleared`. Steps go to
   `POST /api/return-to-play/:id/steps` (in the district's order, at most one a
   day). `POST /api/return-to-play/:id/lift` takes a raw PDF, PNG or JPEG with
   `X-Clinician-Credential`, checks every step first for a concussion, refuses
   `AT` for a concussion, and stores the ClamAV-passed note in private storage;
   the note opens through a one-minute link (`rtp_note` in the read log). The
   superintendent sets the steps and credentials with
   `PUT /api/health/settings/return-to-play`. An open hold is "Not medically
   cleared" under the physical rule and shows as Not cleared on every physicals
   list; rosters to other districts and the association carry only `eligible`.
   Lifted holds follow the physical form retention period, counted from the lift.
   Phone screens are slice 5.
5. **Phone screens** for the trainer's holds and the guardian's view, and any
   web-only parts left.
   **Slice 5 (built, Flutter only):** `lib/ui/screens/activity_ops_screens.dart`.
   The coach's team physicals show "Not cleared" for a held athlete and
   "Expires on 12 Aug 2027", and a "Removed from play" button (after a
   confirmation) for their own athletes who aren't already not cleared; no
   reason, steps or place button. The nurse (Health office) and the trainer
   (Traveling teams) get "Sports physicals and return to play": a team's
   physicals, then an athlete's holds with the concussion step list, Place
   hold (injury, concussion, illness) and Record step with a date. Lifting
   needs the clinician's note file, so the phone points to the web. A
   guardian's Forms tab shows each athlete's status, expiry and, while a hold
   is open, the plain step list. Writes are never queued offline. Not built:
   the learner's own status, because the phone has no way to learn its own
   student ID (`/api/me` carries none and there is no self route); it needs a
   server change.
6. **The expiry notice (built, db/400).** `src/physical-expiry-notices.js` runs in
   the API every hour (`PHYSICAL_EXPIRY_NOTICE_INTERVAL_SECONDS`, 0 turns it off).
   When a learner's latest physical at their current school expires within 30
   days on the school's calendar, one in-app notice, "Alice's sports physical
   expires on 12 Aug 2027.", goes to:
   - each linked guardian, never one under a custody restriction;
   - each active nurse at the school;
   - each active athletic trainer at the school, if the learner is on a published
     sports team.
   It is sent once per recorded physical. A newer physical silences the old one
   and gets its own notice. Nothing is sent about a physical that has already
   expired, and one with nobody to tell waits until there is somebody. Email,
   text and push carry only the usual line with no name.
   `physical_expiry_notices` keeps the stamps; the runtime role can't read them.
   The nurse had no Alerts tab, so the bell led nowhere; it is on the web and the
   phone now, and never on a TV, where a learner's name would be on show.

One slice per PR, branched from `main`.

## 13. Notes from reading the code

- `student_physical_clearances` and its routes already exist (db/152, db/154);
  ATH-07 builds on them, not beside them. The roadmap row said "Missing".
- The district sports slip signature (`POST /api/family/sports-slips/:id/sign`,
  db/348) takes a typed name but no SIGN-01 verification, although SIGN-01 says
  every signing, including later ones, needs it. Worth an ATH-14 follow-up.

## Owner's answers (22 December 2026)

The owner answered "Yes, use all 12": every suggested default in the open questions below is decided as written. The questions stay below as the record of what was asked.

## Open questions for the owner

1. **Who may record a physical and lift a hold?** Suggested: only the school
   nurse and the athletic trainer, because they are the only ones who can read
   the form. The principal and athletic director stop recording dates once
   slice 3 lands; they keep seeing the status.
2. **How long does a physical last in your state?** Suggested: the
   superintendent sets it (a number of days, or a fixed end date such as 30
   June); EduOS offers 365 days as a starting value and claims no law.
3. **Does an expired or missing physical block play, or only warn?** Suggested:
   it blocks (not eligible), with a 30-day "expiring" warning first; the
   district may choose "warn only".
4. **What are the concussion return-to-play steps?** Suggested: a district list
   that starts with five graduated steps, at most one a day, after symptoms
   clear; the trainer records each step, and the athlete returns only with a
   licensed clinician's written clearance.
5. **May "not cleared" show as `eligible: false` to other districts and the
   state association?** Suggested: yes, as `false` only, with no reason, date
   or hold detail, because those rosters already carry only that flag.
6. **Whose signature counts on a physical or a clearance note?** Suggested: a
   physician (MD or DO), nurse practitioner or physician assistant; the
   district may add others its state allows; the trainer records the note but
   does not count as the clearing clinician for a concussion.
