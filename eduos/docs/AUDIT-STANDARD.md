# Repository audit standard (ENG-02)

> The audit format is [`AUDIT-TEMPLATE.md`](AUDIT-TEMPLATE.md) (ENG-02 on main). This file keeps the EduOS checks, the worked example and the log of audits done on the `claude/intelligent-hopper-2h60cl` work; where they differ, the template wins.

How EduOS audits a subsystem, informed by Ponytail's audit practice (`docs/ROADMAP-STATUS-2026-11-28.md`). An audit reports findings; fixes are separate PRs, one finding or one tight group per PR, under [`AGENTS.md`](../../AGENTS.md).

## Scope first

Name what was audited and what wasn't, in one or two lines. "The parent app's pick-up, guardian invitations and links, and custody restrictions; not yet: messages, alerts, library, clubs, capsules, Flutter" is a scope. "The parent app" isn't.

## Each finding

| Field | What it holds |
|---|---|
| **Title** | The problem as a plain sentence: "A parent whose link ended still reads and writes messages about the child." |
| **Severity** | **High**: a child's safety, a record reaching the wrong person, or a record changed or lost without trace. **Medium**: a wrong result people act on, or a boundary weaker than designed. **Low**: hardening, or a wrong result with little consequence. **Policy**: works as built, but the design is a decision for the district. |
| **Where** | `file:line` for each place it happens, and the migration if it's in the database. |
| **Failure scenario** | Concrete inputs and the wrong outcome: who does what, and what they see or get. Not "could be abused". |
| **Evidence** | **Confirmed** (reproduced, against real PostgreSQL as the runtime role, with the observed output) or **from reading the code** (say so). Never present a reading as confirmed. |
| **Fix** | The smallest change that closes it, and any behaviour change it brings. |

Rank findings most severe first. Close with **What held up**: the controls checked and found sound, so the next audit doesn't repeat them. Then **Decisions**: anything that's the district's call, asked as a question with a recommended default.

## EduOS checks

Run these on every subsystem, as well as reading its logic:

- **Row security.** Every table it touches has `ENABLE` and `FORCE ROW LEVEL SECURITY`, district isolation, and a scope policy. Definer-only tables have no grants.
- **No chief of staff.** Tables holding learner records are closed to the chief of staff (`eduos_close_to_chief_of_staff`).
- **Route inventory.** Every route has a session guard or is listed as public in `test/route-inventory.test.js`.
- **Session, limiter and CSRF order.** `requireSession` before a per-account limiter (its key needs `req.actor`), `requireCsrf` on every write.
- **Grants.** Every new function or table the runtime role uses is in `db/runtime_grants.template.sql`; every `SECURITY DEFINER` function has `REVOKE ALL ... FROM PUBLIC`.
- **Ownership, not just scope.** A write checks the caller owns or manages the thing (an assignment, a pass, a visit), not only that it's at their school.
- **Standing, not just a link.** Family access follows an active link and, where the district extends it, custody restrictions (db/202): views, messages, pick-up and notifications alike.
- **Append-only logs read right.** A log of observations (attendance, grades, versions) is read through its current-state view (`attendance_current`), not counted raw.
- **Dates** are each school's own.
- **Consent and retention.** Learner data reaches deletion (db/205) and the records export; clinical records stay in their own definers.

## How to confirm a finding

Write a throwaway integration test against the harness (`test/integration/harness.js`) that sets up the case, does the action as the runtime role, and prints what happens. Delete it after. When the finding is fixed, the fix's test is the same scenario with assertions, and it must fail without the fix.

## Worked example: HO-01 Health Office visits

The first audit in this format (2026-11-29). Scope: `src/health-office-routes.js`, `db/192_health_office_visits.sql`, the web client's health views; tests run against PostgreSQL 16. Not covered: the Flutter screens.

**1. A visit follows the learner to a new school, without the transfer approval.** Severity: medium. Where: `db/192_health_office_visits.sql:117-121`, used at lines 186, 200, 231 and 273. Failure scenario: Alice moves from school 1 to school 2 with a visit still open. The school-2 nurse finds her, gets the open visit's ID from the search, reads the school-1 nurse's notes ("Suspected strep, temp 38.9"), edits and checks out the visit; the school-1 nurse gets a 404 on her own visit. Evidence: confirmed. Fix: check the nurse against the visit's own school (`eduos_ho_nurse_at`); check-in and search keep the learner's current school. Fixed in db/200.

**2. The read review misses day-list views.** Severity: low. Where: `db/192_health_office_visits.sql:220`, `:308`. Failure scenario: a nurse opens the day list, which shows names and visit reasons; the per-learner "who read" review never shows it, because the list's log row has no learner. Evidence: from reading the code. Fix: one log row per learner shown.

**3. An impossible date is a 500.** Severity: low. Where: `src/health-office-routes.js:32`. Failure scenario: `GET /api/health/visits?day=2026-02-31` passes the format check, PostgreSQL rejects it, the server answers 500. Evidence: confirmed. Fix: validate the calendar date; answer 400 `invalid_day`. Fixed with #1.

**4. Saving settings resets what you leave out.** Severity: low. Where: `src/health-office-routes.js:98-102`. Failure scenario: a client that sends only `visitRetentionDays` resets guardian notices and reason categories to their defaults. Evidence: from reading the code; the web client always sends both.

**5. Two nurses saving at once can overwrite each other.** Severity: low. Where: `src/health-office-routes.js:140-144`. Failure scenario: the PATCH reads the notes before the row lock, so the second save replaces the first. Evidence: from reading the code; earlier versions are kept, so nothing is lost for good.

**What held up.** No table grants for the runtime role; definers are the only way in, with forced RLS behind them. Every clinical read is logged; the log and versions are append-only. Notices carry no clinical words. Families don't see the nurse's working notes, and custody restrictions apply. The web client renders with `textContent`. The retention sweep is planned (HO-07), not missing.

**Decisions.** None needed for this audit.

## Audits done in this format

All from 2026-11-29, with their fixes:

| Subsystem | Main findings | Fixed in |
|---|---|---|
| Health Office (HO-01) | visits followed transfers; impossible date was a 500 | db/200 |
| Attendance | corrections counted twice on every dashboard and in transfers; no date window on marks | db/204; the date window in `src/server.js` and `src/sis-import.js` |
| Parent app: pick-up, links, custody | an ended link or custody restriction didn't stop pick-up; a re-invitation restored an ended link; co-parent passes | db/201 |
| Parent app: the rest | an ended link kept message threads; custody reach a district choice | db/202 |
| Teacher app | colleagues could overwrite grades without trace; resubmission erased grades; rosters writable by staff | db/203 |
| Principal app | record deletion failed for most learners; the records export missed newer record types | db/205; IMP-01 |
| Follow-ups | the nine findings left open above | IMP-01 to IMP-09 (`ROADMAP-STATUS-2026-11-28.md`) |
| Webhooks and outbound connections (2026-11-30) | connector and AI provider requests had only an idle timer, so a trickling server held them open; open: the sports connector reads its whole answer before the 1 MB check | the deadline in `src/integrations/http.js` and `src/ai/provider-egress.js` |
