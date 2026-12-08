# SAFE-06: district-wide and cross-school emergency communication (ENG-04 brief)

Status: **needs owner decisions** (section 8). No code has been written. This brief follows `ENG-04-REQUIREMENTS.md` for backlog row 4.8, which the roadmap marks Partial: an alert already reaches every role at one school, and district-wide or cross-school communication is not covered.

## 1. Problem

- **Problem:** a district leader has no way to tell several schools at once that something is happening (a weather event, a threat near several campuses, a utility outage). Each school's incident is started separately by that school.
- **Users and context:** district schools only. Homeschool families and private schools are separate contexts and stay out unless the owner says otherwise.
- **Current behavior (read from `src/safety-routes.js` and `src/safety-model.js`):**
  - An incident belongs to exactly one school (`safety_incidents.school_id` is `NOT NULL`, `db/013`), and a school can have only one live incident at a time (`safety_incidents_live`).
  - `POST /api/safety/incidents` needs the `safety.initiate` permission; confirm and cancel use the same permission.
  - `GET /api/safety/status` already shows the superintendent every live incident in the district. A parent sees only schools where they have a child; everyone else sees their own school.
  - Families and students get generic text only (`audienceFor`, `incidentMessage`): the details stay inside EduOS.
  - Principal-and-superintendent weather prompts exist (`ACTIVE_ALERTS`), separate from incidents.
- **Desired outcome (to confirm):** an authorized district leader can send a short alert to the schools they choose, or all of them, and each school's staff, families and students see the same kind of generic message the school's own alert gives today. It can be cancelled, and it is audited.

## 2. Scope

- **In scope (proposed):** an alert sent by the district to a chosen list of schools in that district; the audience and wording per role; confirmation and cancel; audit; read access for the superintendent; the API and database. Screens are the owner's.
- **Out of scope:** a school's own incident flow (lockdown, reunification, roll call) and its rules; SRO assignment; any text outside the district; texting or calling people outside the app; location of any student or staff member.
- **Dependencies:** SAFE-01 to SAFE-05 (the existing school flow, `docs/SAFETY-ACCEPTANCE.md`); notification rules for safety text (no sensitive words in notifications).
- **Authority (to confirm):** who may send (superintendent only, or also a named district safety role), who may cancel (the sender, or any holder of the role), and whether a principal may send to another school (this brief assumes not).

## 3. Acceptance criteria (proposed, testable)

- **Happy path:** given the superintendent and three schools of one district, when they send an alert to two of them, then staff, families and students at those two see the generic message, and the third sees nothing.
- **Authorization:** only the confirmed senders can send or cancel; a school's principal cannot send to another school.
- **Negative cases:** another district's leader, a school's principal, a teacher, a parent and a student all get 403 on send and cancel; a school outside the sender's district is refused with 400 or 403, and no row for it is written; a family sees only alerts for schools where they have a child.
- **Failure and recovery:** a double click does not send twice; a partial failure leaves no school half-notified without a record; a cancel reaches every school the alert reached.
- **Data lifecycle:** the alert stores its text, schools, sender, times and cancel; no student names, no locations. Retention follows the safety-record rule (`records.safety.minimum_years`, FED-07) and a legal hold blocks deletion.
- **User experience:** web and Flutter full-screen state for every role at an alerted school, with the existing accessibility rules (focus, contrast, reduced motion).
- **Operations:** an audit event for send, cancel and each read of the alert list; notification text for families and staff with no sensitive words.

## 4. Safety and governance check

- RLS stays forced; a new table needs the `tenant_isolation` policy and restrictive role policies; grants only in `db/runtime_grants.template.sql`.
- Nothing here widens a school's boundary: an alert is a message to a school, and no school record leaves its school.
- No blocked capability is involved: no location, no tracking, no scoring. The alert must not name a student.
- Text is generic for families and students, as the school flow already does.

## 5. Verification

| Requirement | Evidence |
|---|---|
| Send and cancel by the right role | integration test as the runtime role: positive for the superintendent; negatives for each role above |
| School boundary | integration test across two districts and three schools |
| Generic text for families and students | unit test on the message builder, as `safety-model` has today |
| Audit and notification wording | integration test for audit rows; the existing notification word check |
| Web and Flutter | browser smoke with axe; a Dart test (owner) |

## 6. Ready-to-implement check

- [ ] The problem and desired outcome are clear: needs the owner to confirm section 1.
- [ ] Affected roles and authority are identified: not yet (section 8, questions 1 and 2).
- [ ] Scope, non-goals and dependencies are stated: proposed above.
- [ ] Acceptance criteria are testable: proposed above.
- [ ] Data lifecycle and governance are addressed: proposed above; retention needs a decision (question 5).
- [ ] Verification evidence is identified: yes.

## 7. What was not verified

- Which roles hold `safety.initiate` today was not traced for this brief.
- The current notification path for a school alert was not traced, so how a district alert would reuse it is open.

## 8. Questions for the owner

1. Who may send a district-wide alert: the superintendent only, or also a named district safety role? Who may cancel it?
2. May a principal alert another school (for example a neighbouring campus), or only their own?
3. What messages are allowed: free text, or a fixed list (for example weather, utility outage, secure-the-area), written once by the district?
4. Should a district alert replace or sit beside a school's own incident when a school already has one live?
5. How long is a district alert kept, and does it follow the safety-record minimum?
6. Should the alert also go to homeschool or private-school families who use the district's safety feed (this brief assumes no)?
