# HSP-10: private-school employee records (ENG-04 brief)

Status: **owner answered 8 December 2026 (section 9), 19 December (district oversight, below) and 24 December (A, C and D confirmed as built); slices 1 to 3 are merged.** This brief follows `ENG-04-REQUIREMENTS.md` for backlog row 3.6, which the roadmap marks Partial: private-school members have staff roles, and role change and revoke already end sessions, but there are no employee records such as credentials, contracts or onboarding.

## 1. Problem

- **Problem:** a private school can invite staff and give them a role, but it cannot record the things an employer has to keep: that a teacher's credential is on file and when it expires, that a contract was signed and for what term, and that onboarding and offboarding steps were done.
- **Users and context:** private-school administrators, and the staff member for their own record. Homeschool families and district schools are separate contexts and stay out.
- **Current behavior (read from `src/private-school-routes.js`, `db/162` and `db/262`):**
  - `private_school_memberships` holds a member, a role and a status. Role change (`POST /api/private-school/members/:id/role`) and revoke (`.../revoke`) exist, and revoke ends the person's sessions.
  - Every action writes a row to `private_school_audit_events`, and `GET /api/private-school/audit` lists them.
  - The state-template half of HSP-10 is done (`src/compliance-template.js`, `src/compliance-routes.js`).
  - `employee_checklists` (`db/262`, OPS-03) is built for district staff. Its table references `districts(id)`, so it does not cover a private school.
  - Nothing stores a credential, a contract or its term.
- **Desired outcome (to confirm):** a private-school administrator can keep one record per employee with credentials and expiry dates, a contract term, and onboarding and offboarding steps. The record is visible only to that school's administrators and the employee, and it is audited.

## 2. Scope

- **In scope (proposed):** credential records (kind, issuer, number held as a reference, issue and expiry dates); contract records (kind, start and end dates, signed date); an expiry list for administrators; onboarding and offboarding steps for a private-school member; audit; the API and database. Screens are the owner's.
- **Out of scope:** pay, benefits, tax or immigration documents, background-check results (only that a check is on file and when), performance reviews, and any change to district staff records. No document or media upload in this slice.
- **Dependencies:** HSP-03 foundation (`db/162`); the audit table; the media and retention rules if a document is ever attached (not in this slice).
- **Authority (to confirm):** which private-school roles may create, edit and read employee records, and whether an employee may read their own.

## 3. Acceptance criteria (proposed, testable)

- **Happy path:** given a private school with an administrator and a teacher, when the administrator records a credential and a contract for the teacher, then both appear in that teacher's record and the credential shows in the expiry list as its date nears.
- **Authorization:** only the confirmed roles can create, change or read an employee record; an employee can read only their own.
- **Negative cases:** a teacher cannot read a colleague's record; an administrator of another private school gets 403 or an empty list; a district principal, a parent and a homeschool family get 403; a record cannot be written for a member of another school.
- **Failure and recovery:** a revoked member's records stay readable to administrators for the retention period; an expired credential is flagged, never deleted; a double click does not create two records.
- **Data lifecycle:** records follow the school's retention setting; closing the school and the existing records-delete flow cover them; a legal hold blocks deletion.
- **User experience:** web and Flutter screens for the administrator and the employee, with the accessibility rules in `DESIGN.md`.
- **Operations:** an audit event for create, change and every read of another person's record.

## 4. Safety and governance check

- RLS forced on every new table, with a `tenant_isolation` policy and the private-school boundary; grants only in `db/runtime_grants.template.sql`.
- Employee records are not child data, but private-school staff work with children, so a credential or background-check flag is sensitive. Notifications about them carry no sensitive words.
- Nothing here widens access to a learner record or a district record.
- No blocked capability is involved.
- A background-check **result** is not stored, only that it is on file.

## 5. Verification

| Requirement | Evidence |
|---|---|
| Create, change and read by the right roles | integration test as the runtime role, with a positive and each negative above |
| School boundary | integration test across two private schools |
| Expiry list | integration test on dates either side of the window |
| Retention and delete | integration test with a legal hold |
| Audit | integration test for audit rows |
| Web and Flutter | browser smoke with axe; a Dart test (owner) |

## 6. Ready-to-implement check

- [ ] The problem and desired outcome are clear: needs the owner to confirm section 1.
- [ ] Affected roles and authority are identified: not yet (section 8, question 1).
- [ ] Scope, non-goals and dependencies are stated: proposed above.
- [ ] Acceptance criteria are testable: proposed above.
- [ ] Data lifecycle and governance are addressed: proposed above; retention needs a decision (question 4).
- [ ] Verification evidence is identified: yes.

## 7. What was not verified

- Which private-school roles exist and what each can do today was read only from the route names, not traced through the permission code.
- Whether `employee_checklists` can be widened to private schools, or a separate private-school table is cleaner, was not checked.
- The school's retention setting for staff records was not traced.

## 8. Questions for the owner

1. Which roles may create and read employee records: the school administrator only, or also a business or HR role?
2. May an employee read their own record, and may they upload or only view?
3. Which credential kinds should be listed: a fixed list (teaching license, first aid, CPR, background check on file), or free text?
4. How long are employee records kept after a person leaves, and does the school's retention setting apply?
5. Do onboarding and offboarding steps reuse the district checklist (`db/262`) for private schools, or are they separate and simpler?
6. Should the expiry list send a reminder, and to whom?

## 9. Owner decisions (8 December 2026)

1. **Who may create and read employee records:** both the school administrator and an HR representative.
2. **Employee access:** an employee can read their own record and submit documents. A submitted document needs the school's approval, with district oversight.
3. **Credential kinds:** a fixed list.
4. **Retention:** 5 years after the person leaves, unless a school or the district has a different requirement.
5. **Onboarding and offboarding:** a simpler, separate checklist for private schools, not the district checklist (`db/262`). Many private schools are a single school, or one school per grade block.
6. **Reminders:** an expiring credential sends an alert to both the person it belongs to and the place where they are active.

What these decisions change in the proposal above:

- Documents are now in scope (section 2 said no upload in this slice). That brings in the media rules: virus scan, consent, retention and legal hold, and a "submitted, then approved" state set by the school. District oversight needs a defined read path for the district.
- A new role, HR representative, is needed in the private-school roles, with its own negative tests.
- Retention is a default of 5 years with a school or district override. FED-07's "highest minimum wins" rule is the model to reuse.
- The reminder goes to two places. A reminder carries no credential type, number or person's details, only that something is due.

**Still open before implementation:**

- A. Which private-school role is the HR representative: a new membership role, or a flag on an existing one?
- B. What does "district oversight" mean for a private school with no district: a district that chartered it or a district the school chooses to follow? What can that district see and approve, and what happens when there is none?
- C. The fixed credential list itself, and whether each kind has a default validity period.
- D. May a submitted document be seen by the employee's school before approval, and who can reject it?

**Owner answers, 24 December 2026:** "Use all 13" confirmed A, C and D as slice 1 built them (below): the HR representative stays a flag, the fixed lists stay as they are with no default validity period, and the school's administrators and HR see a submitted credential and approve or reject it. B was answered on 19 December (section after slice 3). The reminder to the person and the place waits for a private-school notice channel, which the owner chose the same day (in the app first).

**Slice 1, built 19 December (A, C and D confirmed on 24 December):**
- **A. HR representative:** a flag on a registrar, finance or staff membership, set by the school administrator (`PUT /api/private-school/employees/:id/hr`). Not a new role.
- **B. District oversight:** not built. A private school has no district of its own; which district oversees it needs your answer first.
- **C. Fixed lists:** credentials teaching license, first aid, CPR, background check on file, child safety training; contracts employment, fixed term, contractor, volunteer; onboarding contract signed, credentials on file, background check on file, handbook acknowledged, equipment issued; offboarding access removed, equipment returned, exit conversation held. No default validity period.
- **D. Submitted credentials:** an employee submits their own; the school's administrators and HR see it and approve or reject. A manager's own record is approved at once.
- **Built:** the records, the manager and own-record reads, an audit event when a manager reads another person's record, the expiry list.
- **Not built:** document upload (needs the media rules), the 5-year retention rule and deletion, ~~the reminder to the person and the place~~ (built in the app only, see Reminders below), district oversight, web and Flutter screens.

**Slice 2 (web screens), merged 24 December (#957):**
- **Staff records** (school administrator and HR representatives, in the private-school view): the staff list with Open, credentials expiring in the next 60 days or expired, and one person's record: credentials with their status, contracts and the onboarding and offboarding steps. A manager records a credential (approved at once), approves or rejects a submitted one (never their own submission: the API refuses), records a contract and marks a step done. Only the school administrator sees the HR representative switch, and only on a registrar, finance or staff member.
- **My record** (every staff member, not guardians): their own credentials, contracts and steps, read only, and "Add a credential", which shows "Waiting for approval" until a manager decides it. A reference is labelled "Reference (optional, not the full number)".
- **Not built:** Flutter screens, and everything slice 1 lists as not built.

**Slice 3 (phone screens), merged 24 December (#959):** the same words, lists and role rules as slice 2, in the Flutter app (`lib/ui/screens/private_school_employees_screen.dart`, `test/private_school_employees_test.dart`). A staff member's private-school Home gets an Employee records card with **My record** (their own credentials, contracts and steps, and Add a credential, submitted for approval) and, for a manager, **Staff records** (the staff list, what expires in the next 60 days, and each person's record with the forms; the HR representative switch for the school administrator only). Only the school administrator and office roles ask for the staff list; a 403 hides it. Guardians get nothing new. No employee-record write is queued offline. Not built: everything slice 1 lists as not built.

## Owner decision (19 December 2026): district oversight of a private school

A private school keeps control of its own records. Where it takes part in a district's competitions it acts like a school in that district for that purpose only, and the only outside limits are those its state sets. This answers the "district oversight" part of question B in the narrow case of competitions; it does not give a district access to a private school's employee records. Whether a district has any other oversight of employee records is still open, and nothing is built for it.

## Reminders, built 24 December (in the app only)

Owner decision 6 (8 December) and the owner's choice of 24 December: "add a private-school notice channel, in the app only to start". No email or text: a private school has no district, so the district outbox can't carry these.

- **When:** an approved credential with an expiry date, once when it is 60 days or less from expiring and once when it has expired, on the school's own date (`db/397_hsp10_private_school_notices.sql`, job `src/ps-credential-reminders.js`, `PS_CREDENTIAL_REMINDER_INTERVAL_SECONDS`, default 3600, 0 turns it off). Nothing for a waiting or rejected credential, one with no expiry date, a person whose access was removed, or a school that is suspended or closed.
- **Who:** the person it belongs to, and every school administrator and HR representative of that school. Nobody else, and nobody in another school.
- **What it says:** "Please check EduOS. Open EduOS to see an item that needs attention." No credential kind, number, issuer or name; the details stay in the employee record screens.
- **Where:** `GET /api/private-school/notices` (your own, newest first, at most 100) and `POST /api/private-school/notices/:id/read`. The private-school Home on the web and the phone shows a Notices card with each notice, Mark read and Open Employee records; it is hidden when there are none.
- **Kept:** 90 days from when it was sent, then the job deletes it.
- **Assumed (to confirm):** a renewed credential is recorded as a new one; the old one still gets its expired notice, as the expiry list still shows it.
- **Only from now on (owner, 24 December):** a credential that had already expired when the upgrade ran gets no notice; the migration stamps it as sent. One that expires later still gets both notices.
- **Tests:** `test/integration/private-school-notices.test.js`, `test/browser/app-smoke.test.js`, `mobile/flutter/test/private_school_notices_test.dart`.
