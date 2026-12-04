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
- The district establishes and manages state-required and district-required background screening for **all adult volunteers, faculty, staff, and guest speakers**. Each district sets screening frequency and renewal schedules consistent with applicable state requirements; EduOS must not hard-code a universal interval. Designated district screeners verify and record outcomes. A district-level status queue tracks every covered person's screening status, next due date, and follow-up actions. For a guest speaker only, a district-policy disqualification may be waived only through joint, documented approval by both the authorized district approver and hosting-school principal. No waiver may excuse a state-law requirement or an applicable state sex-offender-registry listing.
- Require two independent visitor-verification steps: (1) pre-visit proof that the named guest speaker controls the district-approved invitation delivery channel, using a one-time verification link or code; and (2) an arrival-time check by district-designated school staff that the person presenting the invitation matches the named, approved visitor. Each district defines the approved channel, acceptable arrival evidence, and authorized staff roles. Both steps must pass before visit-specific access is granted.
- After both visitor-verification steps pass, issue a digital guest pass the named visitor can display at the school (for example, on a phone). The pass is visit-specific, time-bounded, revocable, and verifiable by authorized school staff; it supports check-in and check-out so the school can account for the visitor's on-site status.
- Provide an authorized, current emergency visitor roster for evacuation/accountability that identifies every visitor with an active on-site check-in. The roster is limited to the minimum visitor and visit details needed for accountability, is available only to district-authorized emergency/school roles, and is not a substitute for the district or school's emergency-response procedures.
- Staff can see request status and audit history appropriate to their authority.
- Cancellation, expiry, revocation, duplicate requests, and notification failures have explicit behavior.
- Request, each approval decision, verification outcome, invitation issuance, visitor access, cancellation, expiry/revocation, and moderation are auditable.

### Out of scope
- General-purpose external accounts or district directory membership.
- Reusable public invitation links or unauthenticated browsing of school/class information.
- Visitor access to student rosters, profiles, grades, attendance, family contacts, accommodations, health/safety records, or private communications.
- Recording, streaming, photography, camera access, or student-media collection.
- Automated background-check execution, identity proofing, or claims that EduOS itself verifies legal identity. Each district selects, approves, and contracts with its own background-check agency or agencies and defines the authorized screening process for adult volunteers, faculty, staff, and guest speakers. Individual schools and principals do not independently select providers. EduOS records only the minimum completion/clearance outcome and responsible district screener.
- Contractor onboarding, vendor access, field-trip chaperoning, and ticketing. (Adult volunteer screening compliance is in scope; volunteer recruitment/management workflows are not.)
- Homeschool-family guest access unless separately scoped and authorized.

## 4. Authority and approval baseline

| Action | Authority | Boundary |
|---|---|---|
| Submit request | Teacher | Only a class/session the teacher may manage |
| District approval | Superintendent or superintendent-designated delegate | Own district only; delegation must be explicitly recorded, scoped to guest-speaker approvals, and revocable |
| Principal approval | Principal of the hosting school | Own school only |
| Issue invitation | System workflow after both approvals and required verification | No manual bypass; both approvals must remain valid |
| Verify and record background-check clearance | Designated district screener | District-authorized screening verification for all adult volunteers, faculty, staff, and guest speakers; EduOS does not perform the screening or independently verify the result |
| Record arrival identity verification | District-designated school staff | Confirms the arriving person matches the named approved visitor under district policy; records outcome; does not replace screening clearance or channel verification |
| Cancel request | Requesting teacher or authorized school/district approver | Audited |
| Revoke invitation | Authorized school or district approver; teacher may request revocation | Immediate invalidation |
| View district-wide requests | Superintendent and currently authorized delegate(s) | Own district only |
| View school-wide requests | Principal / authorized school operations role | Own school only |
| View one request | Requesting teacher and authorized approvers | No cross-school or cross-district visibility |
| Issue/display digital guest pass | System after both visitor-verification steps pass | Named visitor and one approved visit only; minimal details; no student data or general account access |

**Two-key approval rule:** The district-level and hosting-school principal approval gates may be completed in either order; neither must precede the other. A request remains pending until both an authorized district approver and the hosting school's principal have independently approved it. The district approver is the superintendent or a delegate whose authority is explicitly granted by the superintendent. The system must accept either valid sequence and must not infer, combine, or substitute one approval for the other. Either approver may request additional context or supporting information before deciding; the request remains paused at that approver's decision gate until the information is supplied and reviewed. Either approver may reject, which blocks the request. A request returned for changes must be resubmitted and re-evaluated, with prior decisions invalidated as required by the lifecycle policy. The implementation must prevent self-approval by the requesting teacher and must not infer district approval from principal approval (or vice versa).

**Guest-speaker screening waiver rule:** A waiver is limited to a district-policy screening disqualification for a named guest speaker; it is not a waiver of completing screening or of any applicable state-law requirement. Both the authorized district approver and the hosting-school principal must independently approve the same documented waiver before it takes effect. The record must state the non-sensitive rationale, applicable district-policy criterion, scope, conditions, effective period/expiry, and each approver's identity and decision. A person listed on an applicable state sex-offender registry is categorically ineligible for a waiver and cannot be approved for the visit. No single approver may waive a screening result. This guest-speaker waiver process does not create an employee or volunteer waiver process; any such exception policy must be separately authorized and must remain within state law.

**Delegation controls:** A delegated approval grant must identify the superintendent who granted it, the delegate, the district, the permitted action (guest-speaker district approval), its effective period or review/expiry rule, and its current status. Delegation must be revocable, changes must be audited, and a delegate must not further delegate unless a separate policy explicitly authorizes it. A user's general district staff role alone does not confer this approval authority. The system must validate active delegation at the time of each decision and fail closed when delegation is absent, expired, revoked, or outside district scope.

The superintendent remains accountable for granting and revoking delegation. A district system administrator records and maintains the delegation in EduOS only after the superintendent's authorization is verified; the administrator is a recorder, not the source of approval authority. EduOS must visibly identify the currently delegated person to the superintendent, the delegate, and authorized district administrators and approvers. The delegation record and approval interface must show the delegate's name/identity, granting superintendent, district, permitted action, effective dates or review/expiry status, and whether the delegation is active, expired, or revoked. The hosting principal must be able to see the identity and active authority of the district approver for a request, without gaining access to unrelated district delegation records. Changes and the administrator who recorded them must be auditable. Either approver may request additional context/supporting information and pause their own decision gate pending review. District and principal approvals may be completed in either order; the formal return-for-changes/resubmission and stale-decision lifecycle remains a governance decision. Existing teacher/principal permissions do not automatically grant district approval authority or external visitor access.

## 5. Invitation and visitor-access safety

- Bind invitation to one named visitor and one approved visit.
- Invitation material must be high-entropy, single-use for initial claim, stored server-side only as a cryptographic hash, and explicitly expire. After successful channel-control and arrival identity verification, issue a separate visit-bound digital pass (preferably a scannable QR backed by an opaque, non-guessable, revocable server-side reference); do not expose personal or student data in the QR payload.
- Claim must not create a reusable account or grant a school role. Initial claim requires proof of control of the district-approved invitation delivery channel through a single-use code or link; channel verification alone does not grant visit access.
- No invitation may be issued until both required approvals, completion of the required screening for that named guest speaker, a current result under the district's schedule, and any required dual-approved district-policy waiver are satisfied. Visit-specific access additionally requires both channel-control verification and arrival-time identity matching by district-designated school staff.
- District-managed screening requirements apply to all adult volunteers, faculty, staff, and guest speakers and must meet applicable state requirements. Each district sets its frequency and renewal schedule; no universal interval is hard-coded. Designated district screeners—not school principals or ordinary school staff—verify and record outcomes. A district status queue tracks each covered person's screening state (including pending, cleared, non-cleared, and overdue), next due date, and follow-up actions. For guest speakers, missing, pending, overdue, or non-cleared screening blocks invitation issuance and visit access unless a district-policy disqualification is covered by a waiver independently approved by both the authorized district approver and hosting-school principal. No waiver can excuse a state-law requirement or an applicable state sex-offender-registry listing; registry listing is an absolute no-waiver exclusion.
- Screening is performed by an agency selected and approved at the district level, under the district's legally authorized process—not by EduOS. Provider selection, contracting, and any approved provider list are district decisions; schools cannot substitute an unapproved agency. Store only the minimum status, completion date, district-defined next-due/expiry date, district-approved provider reference, designated district screener, waiver decision metadata where applicable, and audit metadata; do not store the report, findings, identity documents, or sensitive screening details in EduOS.
- Digital pass is valid only for the named visitor, approved school, and visit window; it must not function as a general account credential or reusable invitation. Authorized staff can validate it at arrival, record check-in, and record check-out/departure. The school view must clearly distinguish expected, verified, checked-in, checked-out, cancelled, expired, and revoked states so staff can account for who is currently on site. Provide a safe manual lookup/check-in fallback if a visitor cannot display the pass or scanning is unavailable; fallback must preserve staff authorization and audit logging.
- Provide an emergency visitor roster showing all visitors whose visit records are currently checked in and not checked out. Include only the visitor's name, approved visit/school reference, check-in time, and other district-approved accountability details that are actually collected; do not infer a visitor's physical location or assembly point. The roster must update as check-in/check-out state changes, be restricted to district-designated emergency and school staff, and log access and any export. It supports, but does not replace, official emergency procedures and roll-call/accountability protocols. Define an operational fallback for temporary network/device unavailability under district policy.
- Revocation, cancellation, expiry, or visit completion invalidates access; check-out closes the on-site visit record but does not restore or extend pass validity.
- Visitor-facing content is limited to approved logistics such as arrival instructions, school contact channel, date/time, and permitted presentation instructions.
- No student names, class roster, student work, family details, or sensitive school records in visitor-facing content.
- No automatic extension; re-issuance requires a new authorized decision.
- Require rate limits, replay protection, CSRF for session writes, no-store responses, and safe notification content.
- Districts select the invitation delivery channel and define acceptable arrival-time identity evidence and authorized school staff roles. The two independent checks are mandatory: channel-control verification before the visit and staff-recorded identity matching at arrival. EduOS records verification outcomes and responsible actors, not copies of identity documents or underlying background-check files.

## 6. Data lifecycle and audit

Before implementation, define minimum stored fields, retention, deletion/legal-hold behavior, and readers. For screening of adult volunteers, faculty, staff, and guest speakers, EduOS must not store reports, findings, identity documents, or sensitive screening details; retain only the minimum status and verification metadata needed to enforce district policy and applicable state requirements and to audit it.

Audit records identify actor, authority level, school, district, request/invitation reference, action, timestamp, and non-sensitive outcome. District approval and principal approval must be separate attributable events. Delegation grants, amendments, expiry, and revocation must also be auditable. Audit payloads and notifications must not contain student names or sensitive visitor/student details.

## 7. Acceptance criteria

1. Teacher cannot submit a request for a class/session outside their authorized school and teaching scope.
2. Request cannot progress to invitation issuance unless both an authorized district approver and the hosting school's principal have independently approved it.
3. District approval is accepted only from the superintendent or a delegate with an active, explicit, guest-speaker-approval delegation for the request's district.
4. A delegate cannot approve outside the delegation's district, action scope, or effective period, and cannot further delegate by default.
5. Teacher cannot approve their own request; no approver can act outside their district/school authority.
6. Principal/approver cannot read or change requests belonging to another school or district.
7. Rejection by either required approver blocks issuance; changes/resubmission invalidate stale approval decisions according to the approved lifecycle.
8. District-managed screening requirements meeting applicable state requirements cover all adult volunteers, faculty, staff, and guest speakers. Each district sets the screening frequency and renewal schedule. Designated district screeners record outcomes, and the district status queue tracks each covered person's status, next due date, and follow-up. Guest-speaker invitations/access fail closed for missing, pending, overdue, or non-cleared screening unless a district-policy disqualification is covered by a documented waiver approved independently by both the authorized district approver and hosting-school principal. No waiver may excuse state-law requirements or an applicable state sex-offender-registry listing; that listing is an absolute exclusion.
9. Claimed invitation is bound to intended visitor and visit; replay, expired, revoked, cancelled, or already-claimed invitations fail closed. Access is denied unless the visitor first proves control of the approved delivery channel and district-designated school staff separately verify the arriving person matches the named visitor. After both checks pass, the visitor receives a visit-bound digital pass to display at school. Authorized staff can validate the pass and record check-in and check-out; school staff can see who is currently on site. Passes reveal no student data and cannot grant general account access.
10. Digital pass and visitor responses contain no student directory, roster, grades, attendance, family contacts, or private records; the pass contains only minimum visitor/visit details and an opaque validation reference.
11. Unauthenticated users cannot enumerate invitation IDs, visitor names, school requests, or visit details.
12. Duplicate submissions and notification retries do not create duplicate active invitations or lose approval/revocation state.
13. Every state transition, both approval decisions, requests for additional context, screening waiver request/decision and conditions, delegation lifecycle event, and visitor access attempt is auditable without sensitive payloads.
14. Cross-school, cross-district, wrong-role, stale-session, unauthorized-teacher, missing-one-approval, inactive-delegation, out-of-scope-delegation, duplicate-approval, and revoked-invitation negative tests pass using the runtime database role.
15. Web and Flutter clients, if both included, meet accessibility and native-screen requirements.
16. Emergency roster includes every active checked-in visitor exactly once, excludes visitors not currently on site, reflects check-out promptly, enforces designated-role access, and audits access/export; it does not expose student data or claim uncollected location information.
17. Route inventory, RLS coverage, runtime grants, migration-upgrade tests, and relevant client tests are updated.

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
| Request/approval lifecycle | Route and service integration tests for the two independent approvals, requests for context, rejection, return-for-changes, waiver review, and resubmission |
| Background-check policy and gate | Tests prove state-compliant, district-managed screening covers adult volunteers, faculty, staff, and guest speakers; the district queue tracks status, next due date, and follow-up; designated district screeners alone record outcomes; guest-speaker screening blocks fail closed except for a jointly approved district-policy waiver; state-law requirements and applicable state sex-offender-registry listings are never waivable; no report or finding is stored |
| Teacher/district/principal authority | Positive and negative tests across roles, schools, and districts |
| Delegation lifecycle | Tests for grant, scope, effective dates, expiry, revocation, no further delegation, and audit attribution |
| Visitor claim, dual verification, and digital-pass lifecycle | Single-use channel code/link, channel mismatch, arrival identity mismatch, pass issuance/validation, forged or replayed pass, expiry, revocation, check-in/check-out, manual fallback, and rate-limit tests |
| Emergency visitor accountability | Active on-site roster completeness and uniqueness, immediate check-out removal, role-based access denial, access/export audit, minimal-field response, and documented network/device fallback tests |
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
4. **Background screening — partially resolved:** District-managed screening meeting applicable state requirements covers all adult volunteers, faculty, staff, and guest speakers. Each district sets frequency and renewal schedules; designated district screeners verify and record outcomes; and a district-level queue tracks every covered person's status, next due date, and follow-up. Each district selects and contracts approved providers. For guest speakers, both the authorized district approver and hosting-school principal may jointly waive a district-policy disqualification only; no waiver may excuse state-law requirements or an applicable state sex-offender-registry listing. The district must still define its legally authorized screening standard, handling of non-cleared results, and employee/volunteer consequences and workflow for overdue or non-cleared results. EduOS stores only minimum status/verification and waiver metadata, never reports or findings.
5. **Approval ordering and context requests — partially resolved:** District and principal approvals may occur in either order; both remain independently required. Either approver may request context/supporting information and pause their own decision until it is supplied. The exact resubmission/stale-decision rules remain to be defined.
6. **Visitor claim, dual verification, and digital pass — resolved in principle:** Require two independent checks: the named visitor proves control of the district-approved invitation delivery channel before the visit (single-use link or code), then district-designated school staff verify the arriving person matches the named visitor. After both checks pass, issue a visit-bound digital pass (for example, a scannable QR) for the visitor to display at school. Authorized staff validate the pass and record check-in and check-out; school staff need a current on-site view to account for the visitor. The pass is opaque, non-guessable, revocable, time-bounded, and limited to one named visitor and one visit; it contains no student data and grants no general account access. Provide an audited manual fallback if scanning/display is unavailable. Each district selects the delivery channel, acceptable arrival evidence, and authorized staff roles. EduOS stores verification and attendance outcomes, not identity-document copies. The exact channel and evidence remain district configuration decisions.
7. **Emergency visitor accountability — resolved in principle:** Provide a live roster of all checked-in visitors not yet checked out for authorized emergency/school roles. Show only minimum visitor/visit accountability details; do not infer physical location or assembly point. Audit access/export, support district-defined offline contingency procedures, and treat the roster as an aid—not a replacement—for official emergency-response procedures.
8. **Family notice/consent — district-defined:** Each district determines whether guardian notice or consent is required for guest-speaker visits and defines the applicable rules, including any variation by student age, activity, school, or other district policy. EduOS must support and enforce the district's configured requirements; it must not impose a universal notice/consent rule or silently treat an unset policy as approval. The district must define the required notice/consent evidence and timing before implementation.
10. **Client scope:** Teacher/principal web first, or Flutter in the first release too?
11. **Retention:** How long are request, approval, verification-outcome, delegation, and audit metadata retained, and what legal-hold rules apply?

## 11. Readiness

**Not ready for implementation.** The district-first rollout, two-key approval model, context requests, and jointly approved guest-speaker district-policy waiver rule are recorded. A waiver cannot excuse state-law requirements or an applicable state sex-offender-registry listing. District-managed screening covers all adult volunteers, faculty, staff, and guest speakers; each district sets schedules, designated district screeners record outcomes, and a district queue tracks status, due dates, and follow-up. Delegation recording/visibility and annual re-attestation are resolved. Each district must still define its lawful screening standard, non-cleared-result procedure, and employee/volunteer consequences/workflow for overdue or non-cleared results. District configuration of the delivery channel and arrival evidence, notice/consent configuration and evidence, client, and data-lifecycle decisions remain open; emergency visitor accountability is required in principle, with role access and audit controls; the exact resubmission/stale-decision rules also remain to be defined. Then assign or confirm the roadmap item in `docs/MASTER-ROADMAP.md` and sequence vertical slices under ENG-05. Do not begin schema/API work before authority and data-lifecycle decisions are settled.
