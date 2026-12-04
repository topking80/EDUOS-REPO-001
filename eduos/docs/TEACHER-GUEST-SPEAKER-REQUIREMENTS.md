# Teacher guest-speaker workflow — requirements draft

**Status:** Draft; not ready for implementation  
**Standards:** ENG-04 requirements; ENG-05 dependency-aware execution

## 1. Problem and desired outcome

Teachers need a controlled way to request and coordinate an external guest speaker for a class or school learning session. The current repository has teacher operations, school communications, and activity/event attendance foundations, but no guest-speaker invitation lifecycle, visitor-facing access, or visitor approval workflow.

The desired outcome is a school-authorized, time-bounded guest-speaker visit that can be coordinated without creating a general guest account or exposing student records.

## 2. Current behavior and reusable foundations

- `src/teacher-dashboard-routes.js` provides teacher-scoped command-center patterns.
- `src/comms-routes.js` provides school-scoped communications, notifications, moderation, and audit patterns. Its participant model is for existing school/family roles, not external visitors.
- `src/activity-operations-routes.js` manages attendance for existing school activities/events; it is not a visitor-invitation system.
- `src/auth.js`, `src/db.js`, `src/role-app-util.js`, and database RLS/runtime-grant conventions provide session, tenant transaction, validation, audit, and least-privilege foundations.

No guest-speaker routes, visitor identity lifecycle, or invitation-specific database objects were found in the current main-branch inventory.

## 3. Scope

### In scope
- First release supports district-operated schools only. Private-school support is a separate follow-on scope and must not be assumed by the first release.
- Teacher submits a request tied to a school, authorized class/session, date/time window, and educational purpose.
- Each request requires **both district-level approval and principal approval** before an invitation can be issued. Neither approval alone is sufficient.
- District approval may be given by the superintendent or a person to whom the superintendent has explicitly delegated this responsibility.
- The district sets the required background-check frequency and renewal schedule for **all district employees and every guest speaker**. The schedule may be set or updated by district policy; EduOS must not hard-code an annual interval. Designated district screeners verify and record each clearance. A district-level status queue tracks each person's screening status and next required action/due date. No guest-speaker waiver or bypass is permitted in the workflow.
- Designated school staff record the required visitor-verification outcome before any visit-specific access is granted.
- Approved invitations are time-bounded and revocable, and expose only minimum session logistics.
- Staff can see request status and audit history appropriate to their authority.
- Cancellation, expiry, revocation, duplicate requests, and notification failures have explicit behavior.
- Request, each approval decision, verification outcome, invitation issuance, visitor access, cancellation, expiry/revocation, and moderation are auditable.

### Out of scope
- General-purpose external accounts or district directory membership.
- Reusable public invitation links or unauthenticated browsing of school/class information.
- Visitor access to student rosters, profiles, grades, attendance, family contacts, accommodations, health/safety records, or private communications.
- Recording, streaming, photography, camera access, or student-media collection.
- Automated background-check execution, identity proofing, or claims that EduOS itself verifies legal identity. Each district selects, approves, and contracts with its own background-check agency or agencies and defines the authorized screening process for employees and guest speakers. Individual schools and principals do not independently select providers. EduOS records only the minimum completion/clearance outcome and responsible district screener.
- Volunteer management, contractor onboarding, vendor access, field-trip chaperoning, and ticketing.
- Homeschool-family guest access unless separately scoped and authorized.

## 4. Authority and approval baseline

| Action | Authority | Boundary |
|---|---|---|
| Submit request | Teacher | Only a class/session the teacher may manage |
| District approval | Superintendent or superintendent-designated delegate | Own district only; delegation must be explicitly recorded, scoped to guest-speaker approvals, and revocable |
| Principal approval | Principal of the hosting school | Own school only |
| Issue invitation | System workflow after both approvals and required verification | No manual bypass; both approvals must remain valid |
| Verify and record background-check clearance | Designated district screener | District-authorized screening verification for employees and guest speakers; EduOS does not perform the screening or independently verify the result |
| Record on-site visitor verification | Designated school staff | Records the visit/check-in outcome; does not replace district background-check clearance |
| Cancel request | Requesting teacher or authorized school/district approver | Audited |
| Revoke invitation | Authorized school or district approver; teacher may request revocation | Immediate invalidation |
| View district-wide requests | Superintendent and currently authorized delegate(s) | Own district only |
| View school-wide requests | Principal / authorized school operations role | Own school only |
| View one request | Requesting teacher and authorized approvers | No cross-school or cross-district visibility |
| Visitor access | Approved, named visitor only | Approved visit details only; no student data |

**Two-key approval rule:** A request remains pending until both an authorized district approver and the hosting school's principal approve it. The district approver is the superintendent or a delegate whose authority is explicitly granted by the superintendent. Rejection by either approver blocks the request. A request returned for changes must be resubmitted and re-evaluated under a defined policy. The implementation must prevent self-approval by the requesting teacher and must not infer district approval from principal approval (or vice versa).

**Delegation controls:** A delegated approval grant must identify the superintendent who granted it, the delegate, the district, the permitted action (guest-speaker district approval), its effective period or review/expiry rule, and its current status. Delegation must be revocable, changes must be audited, and a delegate must not further delegate unless a separate policy explicitly authorizes it. A user's general district staff role alone does not confer this approval authority. The system must validate active delegation at the time of each decision and fail closed when delegation is absent, expired, revoked, or outside district scope.

The superintendent remains accountable for granting and revoking delegation. A district system administrator records and maintains the delegation in EduOS only after the superintendent's authorization is verified; the administrator is a recorder, not the source of approval authority. EduOS must visibly identify the currently delegated person to the superintendent, the delegate, and authorized district administrators and approvers. The delegation record and approval interface must show the delegate's name/identity, granting superintendent, district, permitted action, effective dates or review/expiry status, and whether the delegation is active, expired, or revoked. The hosting principal must be able to see the identity and active authority of the district approver for a request, without gaining access to unrelated district delegation records. Changes and the administrator who recorded them must be auditable. Approval ordering and whether either approver may return a request for changes remain governance decisions. Existing teacher/principal permissions do not automatically grant district approval authority or external visitor access.

## 5. Invitation and visitor-access safety

- Bind invitation to one named visitor and one approved visit.
- Invitation material must be high-entropy, single-use for initial claim, stored server-side only as a cryptographic hash, and explicitly expire.
- Claim must not create a reusable account or grant a school role.
- No invitation may be issued until both required approvals, a passed background-check outcome for that named guest speaker, and the required visitor-verification gate are satisfied.
- District-defined background-check frequency applies to all district employees and every guest speaker. For guest speakers, missing, pending, overdue under the district's schedule, or non-cleared results block invitation issuance and visit access. No approver may override this gate. Designated district screeners—not school principals or ordinary school staff—verify and record clearance outcomes. A district status queue tracks screening state, due dates, and follow-up actions for employees and guest speakers.
- Screening is performed by an agency selected and approved at the district level, under the district's legally authorized process—not by EduOS. Provider selection, contracting, and any approved provider list are district decisions; schools cannot substitute an unapproved agency. Store only the minimum status, completion date, district-defined next-due/expiry date, district-approved provider reference, designated district screener, and audit metadata; do not store the report, findings, identity documents, or sensitive screening details in EduOS.
- Revocation, cancellation, expiry, or visit completion invalidates access.
- Visitor-facing content is limited to approved logistics such as arrival instructions, school contact channel, date/time, and permitted presentation instructions.
- No student names, class roster, student work, family details, or sensitive school records in visitor-facing content.
- No automatic extension; re-issuance requires a new authorized decision.
- Require rate limits, replay protection, CSRF for session writes, no-store responses, and safe notification content.
- School policy defines verification method and evidence; EduOS records the outcome and responsible staff member, not the underlying background-check file or identity document.

## 6. Data lifecycle and audit

Before implementation, define minimum stored fields, retention, deletion/legal-hold behavior, and readers. For background checks, EduOS must not store reports, findings, identity documents, or sensitive screening details; retain only the minimum clearance status and verification metadata needed to enforce the gate and audit it.

Audit records identify actor, authority level, school, district, request/invitation reference, action, timestamp, and non-sensitive outcome. District approval and principal approval must be separate attributable events. Delegation grants, amendments, expiry, and revocation must also be auditable. Audit payloads and notifications must not contain student names or sensitive visitor/student details.

## 7. Acceptance criteria

1. Teacher cannot submit a request for a class/session outside their authorized school and teaching scope.
2. Request cannot progress to invitation issuance unless both an authorized district approver and the hosting school's principal have independently approved it.
3. District approval is accepted only from the superintendent or a delegate with an active, explicit, guest-speaker-approval delegation for the request's district.
4. A delegate cannot approve outside the delegation's district, action scope, or effective period, and cannot further delegate by default.
5. Teacher cannot approve their own request; no approver can act outside their district/school authority.
6. Principal/approver cannot read or change requests belonging to another school or district.
7. Rejection by either required approver blocks issuance; changes/resubmission invalidate stale approval decisions according to the approved lifecycle.
8. District-defined background-check frequency applies to every district employee and guest speaker; designated district screeners verify and record each clearance, and a district status queue tracks each person's screening state and next due date. No guest-speaker invitation or visitor access before both approvals, a current passed check under the district's schedule, and the required visitor-verification outcome; missing, pending, overdue, or non-cleared guest-speaker screening fails closed and cannot be overridden.
9. Claimed invitation is bound to intended visitor and visit; replay, expired, revoked, cancelled, or already-claimed invitations fail closed.
10. Visitor responses contain no student directory, roster, grades, attendance, family contacts, or private records.
11. Unauthenticated users cannot enumerate invitation IDs, visitor names, school requests, or visit details.
12. Duplicate submissions and notification retries do not create duplicate active invitations or lose approval/revocation state.
13. Every state transition, both approval decisions, delegation lifecycle event, and visitor access attempt is auditable without sensitive payloads.
14. Cross-school, cross-district, wrong-role, stale-session, unauthorized-teacher, missing-one-approval, inactive-delegation, out-of-scope-delegation, duplicate-approval, and revoked-invitation negative tests pass using the runtime database role.
15. Web and Flutter clients, if both included, meet accessibility and native-screen requirements.
16. Route inventory, RLS coverage, runtime grants, migration-upgrade tests, and relevant client tests are updated.

## 8. Governance and implementation constraints

- Preserve forced RLS, tenant isolation, non-owner runtime access, and least-privilege grants.
- Put grants only in `db/runtime_grants.template.sql`, never migrations.
- New district-data tables require ENABLE and FORCE RLS, tenant-isolation policies, and the standard close-to-chief-of-staff helper where applicable.
- State-changing session routes require `requireSession` then `requireCsrf`; account-aware rate limiting follows session resolution.
- Never expose visitor access through a general school or teacher role.
- Do not add camera access, student media capture, facial recognition, voiceprints, or automated student profiling.
- Reuse existing audit, tenant-transaction, notification, and validation helpers.

## 9. Verification plan

| Requirement | Evidence |
|---|---|
| Request/approval lifecycle | Route and service integration tests for the two independent approvals, rejection, return-for-changes, and resubmission |
| Background-check policy and gate | Tests prove district-defined screening frequency applies to all district employees and guest speakers; a district status queue tracks each person's screening state and next due date; designated district screeners alone record verified outcomes; missing, pending, overdue, or non-cleared guest-speaker results block invitation issuance/access and cannot be overridden; no report or finding is stored |
| Teacher/district/principal authority | Positive and negative tests across roles, schools, and districts |
| Delegation lifecycle | Tests for grant, scope, effective dates, expiry, revocation, no further delegation, and audit attribution |
| Visitor claim lifecycle | Single-use, expiry, replay, revocation, cancellation, and rate-limit tests |
| Data minimization | Response-shape tests proving no student/family fields are returned |
| Database isolation | Runtime-role RLS integration tests and migration/grant tests |
| Audit and notifications | Separate attributable approval and delegation events; sensitive-content exclusion tests |
| Clients | Browser/axe smoke and Flutter analyze/tests for every shipped client |

No implementation tests have been run; this is a requirements draft only.

## 10. Decisions required before implementation

The following decisions can change authorization, data handling, or architecture and must be answered by the product/school-policy owner:

1. **School contexts — resolved:** District-operated schools only for the first release. Private schools are a separate follow-on scope.
2. **Approval model — resolved in principle:** Both district-level approval and hosting-school principal approval are mandatory. District approval authority is the superintendent or a person to whom the superintendent explicitly delegates guest-speaker approval responsibility. Delegation must be recorded, district-scoped, limited to this action, auditable, and revocable.
3. **Delegation administration — resolved:** A district system administrator records the delegation after verifying the superintendent's authorization. EduOS clearly shows the named delegate, granting superintendent, district/action scope, effective dates, and active/expired/revoked status. Every delegation has a mandatory expiry date and requires annual re-attestation before renewal. Expired or revoked delegations immediately lose approval authority. No self-service or implied delegation is permitted.
4. **Background checks — partially resolved:** The policy covers every district employee and every guest speaker. Each district sets its screening frequency and renewal schedule; EduOS must not hard-code a universal interval. Designated district screeners verify and record outcomes, and a district-level status queue tracks each person's screening status, next due date, and follow-up actions. No waiver or approver override for guest-speaker requirements. Each district selects and approves the screening agency/provider and contracts for the service; individual schools/principals cannot choose a substitute provider. The district must define the legally authorized screening standard, operational handling of a non-cleared result, and employee-specific consequences/workflow for overdue or non-cleared results. EduOS stores only minimal status/verification metadata, never reports or findings.
5. **Approval ordering and return-for-changes:** Confirm whether approvals may occur in either order and whether either approver may return a request for changes.
6. **Visitor verification:** Which school-defined process is acceptable (for example, in-person check-in on arrival versus pre-visit office verification), and who records the outcome?
7. **Visitor claim:** Must the visitor verify email control, receive a one-time code, or simply present an invitation to school staff? Confirm privacy and operational needs before choosing a channel.
8. **Family notice/consent:** Is guardian notice or consent required for classroom guest speakers, and does it vary by age, activity, or school policy?
9. **Visitor interaction:** Is digital visitor interaction needed, or is this only scheduling and staff coordination? Safest default: no visitor login or portal.
10. **Client scope:** Teacher/principal web first, or Flutter in the first release too?
11. **Retention:** How long are request, approval, verification-outcome, delegation, and audit metadata retained, and what legal-hold rules apply?

## 11. Readiness

**Not ready for implementation.** The district-first rollout and two-key approval model are recorded. Delegation recording is assigned to a district system administrator after superintendent authorization is verified, and visibility of the named delegate and authority status is required. The annual delegation expiry/re-attestation rule is resolved. Mandatory background checks are now a release gate, and provider/agency selection is a district-level decision. Each district must still define its lawful screening standard, non-cleared-result procedure, and employee-specific consequences/workflow for expired or non-cleared results. Screening frequency and renewal timing are district-defined rather than fixed by EduOS; designated district screeners verify and record outcomes, and a district-level status queue tracks employees' and guest speakers' screening status, due dates, and follow-up. Approval lifecycle, visitor verification, consent, visitor-claim, client, and data-lifecycle decisions remain open. Then assign or confirm the roadmap item in `docs/MASTER-ROADMAP.md` and sequence vertical slices under ENG-05. Do not begin schema/API work before authority and data-lifecycle decisions are settled.
