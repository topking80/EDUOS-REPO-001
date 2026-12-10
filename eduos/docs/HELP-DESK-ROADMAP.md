# Help Desk and guided walkthroughs — HD-00

**Status:** Planned / requirements and delivery plan only  
**Target:** EduOS web and Flutter apps; district, school, homeschool and private-school contexts  
**Owner:** EduOS product and engineering owner

## Outcome

A role-aware Help Desk that helps a person solve common EduOS tasks through searchable help, accessible step-by-step walkthroughs, and an accountable support-request workflow. It must work consistently on desktop, mobile web and Flutter (Android, iOS and Windows), respect the active school context, and never expose another learner, family, school or district's information.

The existing pupil Help screen is a learner-safety and school-resource surface, not a general support-ticket system. HD-01 must preserve its age-appropriate emergency guidance and school-approved resource boundaries while introducing the broader Help Desk for authorized roles.

## Product areas

1. **Help home:** Search, suggested topics, recently viewed guides, contact/support options, and a clear route to urgent safety help. Search results are scoped to the signed-in user's role and active school context.
2. **Guided walkthroughs:** Interactive, numbered steps with short instructions, screenshots/illustrations, progress, previous/next, restart, and exit. Where possible, launch the real EduOS screen and highlight the relevant control without executing an action on the user's behalf. Walkthroughs must not use production student records; demos use synthetic data. Users can pause and resume without storing sensitive form contents.
3. **Knowledge articles:** Versioned articles with audience, product area, supported app/version, owner, review date, accessibility text, and links to related walkthroughs. Only reviewed/published content is visible; school-specific additions remain scoped to that school unless explicitly approved for wider publication.
4. **Support requests:** Create, view, reply to, and close a request; category, impact, description, optional sanitized attachment, status, timestamps, and assignment. Show a confirmation and a human-readable request reference. No sensitive student details in email, push, SMS, or notification previews.
5. **Support work queue:** Authorized school and district support staff triage, assign, prioritize, request clarification, respond, resolve and reopen requests. School support cannot see another school's queue. District support access is explicit and audited. EduOS platform support receives only the minimum technical diagnostics approved for transfer; no unrestricted student-data access.
6. **Contextual help:** A Help action on a page can open articles and walkthroughs relevant to that feature, passing only a safe feature identifier—not the page's student, family, health, finance or discipline data.
7. **Feedback and analytics:** Helpful/not helpful feedback and aggregate counts by article/category/status. Do not create individual student profiles, behavioral scores, or staff performance rankings from help usage.

## Role and tenancy rules

- Pupil: age-appropriate help, approved learning resources, and permitted school-contact instructions. No general staff ticket queue, peer messaging, or access to internal support notes.
- Parent/guardian: help for their own account and authorized linked family context only. Never expose a child's private records in support previews or cross-family searches.
- Teacher/staff: help articles and support requests in the active school context; staff-only content only when authorized.
- Principal/vice principal and school administrators: school-scoped triage and reporting, subject to their existing role permissions.
- District/superintendent: district-scoped oversight and support where explicitly granted; no implicit access to unrelated district or private-school tenants.
- Homeschool/private-school users: isolated organization/family context; no leakage into district queues or content.
- EduOS platform support: separate, explicit, time-bounded, audited access to approved technical metadata. No standing broad access to student records.

All authorization is enforced server-side. Client filters are presentation only. Every new tenant-owned table must ENABLE and FORCE RLS, have a tenant-isolation policy, and be covered by runtime-role negative tests. Runtime grants belong only in `runtime_grants.template.sql`.

## Walkthrough catalogue (initial)

| Area | Walkthrough | Audience |
|---|---|---|
| Getting started | Sign in, choose the right school/profile, understand the home screen | All roles |
| Account | Update profile, password recovery, accessibility and display settings | All roles, with role-specific limits |
| Family | Link a guardian, switch between authorized children, find school messages | Parent/guardian |
| Teaching | Open a class, take attendance, create an assignment, review work | Teacher |
| School operations | Manage staff access, review queues, use school dashboards | Authorized school leaders |
| District operations | Switch school context, review district-wide operational views | Authorized district roles |
| Homeschool/private school | Configure organization, invite approved members, manage learning | Authorized organization roles |
| Finance | Find invoices, understand purchase requests and approval status | Finance-authorized roles |
| Safety | Find the safety center and understand approved procedures | Role-specific; never substitute for emergency response |

Walkthroughs are instructional. They must not initiate financial approvals, change grades, send messages, alter custody or health records, or perform other consequential actions automatically. The user performs and confirms each real action.

## Support request lifecycle

`new → triaged → assigned → waiting_on_requester | in_progress → resolved → closed`

A requester may reopen a recently resolved request; staff may reopen with a reason. Invalid transitions are rejected by the API and covered by tests. Priority is based on service impact and urgency, not student characteristics. Safety emergencies are directed to the existing emergency process, not placed in an ordinary ticket queue.

Attachments are optional and disabled until secure upload, malware scanning, access controls, retention, deletion and legal-hold behavior are implemented. The first release should accept text only rather than invent an unsafe attachment path.

## Delivery slices

| ID | Outcome | Dependencies | Exit evidence |
|---|---|---|---|
| HD-00 | Requirements and phased plan (this PR) | None | Scope, roles, boundaries and testable sequence reviewed |
| HD-01 | Help home, article catalogue/search, and walkthrough player; no ticket backend | HD-00 | Web + Flutter tests; role/content filtering; keyboard, axe and screen-reader coverage |
| HD-02 | Ticket create/list/detail/reply API and persistence | HD-01 contracts | Migration/grants; forced RLS; runtime-role cross-tenant and cross-role negative tests; CSRF, validation, rate limits, audit |
| HD-03 | Requester ticket screens on web and Flutter | HD-02 | End-to-end create/reply/status and offline/error states |
| HD-04 | School/district support queue and assignment workflow | HD-02 | Positive/negative authorization tests for each support role and tenant |
| HD-05 | Safe notifications, reporting, retention and operational controls | HD-02–04 | Neutral notification tests, retention/hold tests, aggregate-only reporting, monitoring and runbook |

Each slice is one roadmap item and one PR from `main`. Recheck the live repository and dependencies before each slice; do not assume planned work has merged.

## HD-00 acceptance criteria

- This document distinguishes the existing pupil Help surface from the proposed cross-role Help Desk.
- Role, tenant, data-minimization, governance and accessibility boundaries are explicit.
- Walkthrough behavior is instructional and never silently executes consequential actions.
- Tickets are routed to the existing emergency process when the user indicates immediate danger.
- The delivery plan separates the help/learning experience from ticket persistence and staff queues.
- No application code, schema, permissions, or runtime behavior changes in HD-00.

## Verification and limitations

- Documentation-only change; no application tests are claimed.
- HD-01 must read the repository's current `DESIGN.md` and `AGENTS.md`, use existing UI patterns, and include web and Flutter clients.
- Before implementation, trace the existing Help tab and page routing for each role. Preserve the pupil's existing safety guidance and school-approved resource behavior.
- No production deployment or support-team staffing model is implied by this plan.
