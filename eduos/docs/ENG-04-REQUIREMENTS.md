# ENG-04 — Requirements brief

Use this brief before implementation when a task is ambiguous or crosses applications, roles, data stores, integrations, or school boundaries. It is a short agreement about **what must change and how we will know it works**—not a design document and not a substitute for the pull-request template.

For a routine, self-contained bug fix or documentation correction, do not create a separate brief. Record the expected behavior and regression case in the issue or PR instead.

## 1. State the problem

- **Problem:** What is wrong or missing? Describe the user-visible or operational consequence.
- **Users and context:** Which people and school contexts are involved (district, homeschool family, or private school)?
- **Current behavior:** What happens today, and where is the source of truth?
- **Desired outcome:** What should be observably different when the work is complete?

Avoid prescribing an implementation before the problem is understood.

## 2. Define scope

- **In scope:** The specific workflows, roles, applications, routes, data, and integrations that must change.
- **Out of scope:** Adjacent features explicitly not being changed.
- **Dependencies:** Existing capabilities, decisions, migrations, external services, or other roadmap items that must land first.
- **Authority:** Who is allowed to initiate, approve, view, change, export, or revoke each relevant action?

Do not assume that a role's access in one school context carries into another. Homeschool family records, private-school records, and district records remain distinct.

## 3. Set acceptance criteria

Write criteria that can be demonstrated or tested. Include the relevant items below; omit those that do not apply.

- **Happy path:** Given a stated user and context, when they perform the workflow, then the expected result occurs.
- **Authorization:** Allowed roles can perform only the intended actions at the intended scope.
- **Negative cases:** Another school, district, family, unauthorized adult, revoked invitation, stale session, or restricted guardian cannot access or change the data.
- **Failure and recovery:** Validation errors, unavailable dependencies, retries, duplicate requests, partial failure, and recovery do not expose data or silently lose writes.
- **Data lifecycle:** Identify data created, read, updated, exported, retained, deleted, or placed under legal hold; specify consent and retention authority.
- **User experience:** Identify affected web, Flutter, mobile, desktop, kiosk, or other clients; include accessibility and responsive behavior where relevant.
- **Operations:** State any audit events, notifications, monitoring, support, migration, rollback, or operator actions required.

Use concrete examples and measurable outcomes. “Works correctly” is not an acceptance criterion.

## 4. Record safety and governance constraints

Before implementation, explicitly check the applicable boundaries:

- Forced row-level security, tenant isolation, non-owner runtime access, and least-privilege grants remain intact.
- No vendor receives unrestricted student-data access; no unapproved third-party sharing occurs.
- No external grade changes without district authorization; no automatic student transfers.
- Consent, retention, deletion, and legal holds remain under the proper authority.
- Do not introduce blocked capabilities: facial recognition, named-minor real-time location tracking, bus-driver GPS tracking, voiceprints or speaker identification, behavioural threat scoring, or individual predictive profiling of minors.
- Do not add camera access to school app workflows.

If a requirement conflicts with these constraints, stop and resolve the conflict before implementation.

## 5. Choose verification before coding

For each acceptance criterion, name the evidence that will prove it:

| Requirement | Verification evidence |
|---|---|
| Expected workflow | Unit, integration, API, browser, or client test |
| Permission boundary | Positive and negative test using the runtime role and realistic tenant contexts |
| Data and migration behavior | Migration/grant checks and populated-database upgrade test |
| Client behavior | Relevant browser/axe and Flutter tests |
| Operational behavior | Audit, notification, recovery, or monitoring test |

Identify tests that cannot run locally and which CI checks are expected to run. Never describe planned or CI tests as locally completed.

## 6. Ready-to-implement check

Implementation can start when:

- [ ] The problem and desired outcome are clear.
- [ ] Affected users, school contexts, roles, and authority are identified.
- [ ] Scope, non-goals, and dependencies are stated.
- [ ] Acceptance criteria are testable, including relevant negative cases.
- [ ] Data lifecycle and governance constraints are addressed.
- [ ] Verification evidence is identified.

If one of these is unknown and could change the architecture, authorization, or data handling, ask for clarification rather than guessing.

## 7. Handoff

Keep the brief with the issue or feature documentation and link it from the PR. The PR must still use the repository's required template, report actual test results, and follow ENG-01 through ENG-03. One roadmap item per PR; branch from `main`.

**Rule:** ENG-04 defines the outcome and proof. ENG-01 governs the smallest safe implementation. ENG-02 audits the result. ENG-03 reviews the change.
