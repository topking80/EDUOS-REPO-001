# Help Desk and guided walkthroughs — HD-00

**Status:** HD-00, HD-02, HD-03 and HD-04 built; HD-01 is a synthetic teacher guide on web and Flutter; HD-05 lacks retention and legal holds. What is left is counted in the [PR backlog](MASTER-ROADMAP-PR-BACKLOG.md#cross-cutting-help-desk-hd)  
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

## HD-01 follow-up: preview a walkthrough before starting

**Status:** The synthetic teacher walkthrough for accessibility settings ([#861](https://github.com/topking80/EDUOS-REPO-001/pull/861)) supports preview (#941) and local title and step search (#1176) on the web. Flutter Account Help lets teachers preview and manually rehearse the web steps (#1210) and search the title and steps locally (#1322). Rehearsal opens no screens and changes no settings. Production remains on HOLD.

**Reference:** [Freefall](https://github.com/walidboulanouar/freefall#safety), reviewed 22 December 2026. Adapt its preview-before-action, visible guidance and immediate stop pattern, not its desktop controller. The upstream app can capture and send screen/audio/accessibility data to model providers; it is not an approved dependency, installer or provider for EduOS.

**Web preview scope:** In the existing synthetic teacher Account → Help → Show me how → Find accessibility settings journey, offer **Preview steps** before starting. Show the published guide title/version, ordered manual steps, target labels, and what the guide will not do. The person chooses Start or Cancel; no target highlighting, navigation, or setting change occurs in the preview. The same reviewed guide is then used by the existing player, with a visible Stop and keyboard-accessible Escape. If the role, school, district, guide version or live-incident context changes between preview and Start, discard the preview and refuse stale Start. No new route, data store, provider or permissions in the synthetic slice.

**Acceptance:** One browser journey through the actual Account/Help entry on desktop and 390px phone:

- Preview lists the same registered steps as the active guide; Cancel preserves current screen, focus and preferences.
- Start requires a fresh explicit user click and current role/school/district/catalog context; denied pupil/guardian, stale profile/version and active safety incident cannot start.
- No click simulation, arbitrary selectors, external navigation, capture, microphone, clipboard, desktop access, background clicking, provider requests, local/session storage writes or save-setting calls; the user performs normal EduOS actions.
- Visible Stop/Escape, keyboard and axe checks, reduced-motion/high-contrast text fallback, missing-target behavior and no late callbacks after stop/route change; preserve existing pupil safety Help.
- Verify actual changed paths and exact-head CI; label synthetic-only until reviewed. Physical accessibility verification, authorized published catalog and production enablement remain separate gates.

The roadmap keeps HD-06A's provider/privacy review and the existing dedicated Help Desk Agent contract intact. A preview is never an action approval and must not become a background or Drive mode.

## HD-02 as built

`/api/support/requests` (`src/support-request-routes.js`, `db/375`, `test/integration/support-requests.test.js`): create, list, read, reply and close, for one's **own** requests in the school context they were made in. Category is `account`, `accessibility`, `teaching`, `family`, `school_operations`, `finance`, `technical` or `other`; impact is `blocked`, `degraded` or `question`. Every adult role except volunteer, chief of staff and athletic trainer (closed by default); never pupils. District accounts only: homeschool and private-school contexts are not covered. Text only; at most 200 replies a request. The list puts unresolved requests first and is paged, 100 a page.

## HD-04 as built

`/api/support/queue` (`db/380`, `test/integration/support-queue.test.js`): the school's principal and vice principal triage (with a priority of `low`, `normal`, `high` or `urgent`), assign, reply to, ask for clarification, resolve, reopen (with a reason the requester sees) and close their school's requests. The superintendent and IT admin work district staff's own requests, and a school's only once the school escalates it (one way). Closed is final. A requester's answer moves `waiting_on_requester` back to `in_progress`, and they can reopen for 14 days after it is resolved. Staff reads are audited. There are no internal staff notes.

Defaults chosen here, open to the owner: escalation as the only route from a school to the district, and the 14-day reopen window.

## HD-03 as built

Account → **Help requests** in the web app (`VIEWS.support` in `public/app/app.js`) and in the Flutter app
(`lib/ui/screens/support_screen.dart`): a person lists their own requests, sends one, reads replies, answers,
reopens a resolved one and closes it. The screen says it is not for emergencies and asks for no student, health,
discipline or money details. Roles without a help desk (pupil, volunteer, chief of staff, athletic trainer) don't
see it. A TV (view-only) session can read but not write. Nothing is queued offline: a failed send keeps the text
on screen.

Account → **Support queue** in the web app (`VIEWS.supportqueue`): the school's principal and vice principal, the
superintendent and IT admin filter their queue, read a request, reply, set priority and assignee, move the status
along the steps `db/380` allows, reopen with a reason, and (principals) send it to the district. The Flutter app
has the same queue (`SupportQueueScreen`).

## HD-03 emergency routing audit (Batch J60)

**Finding — open, owner decision required.** The existing warning is useful, but it does not meet HD-00's routing acceptance case. This is an audit of the exact source at [main a84e8a14](https://github.com/topking80/EDUOS-REPO-001/tree/a84e8a14af559cfc4bcff953988f8a49c8310df6), not a change to the response process.

- **Web:** `public/app/app.js:14776–14824` constructs the direct 911/school-plan warning in the requester view, but awaits the request list or detail before returning it. `go()` (around lines 1409–1452) displays only Loading while waiting and replaces the entire view with a generic Retry on HTTP failure. The warning disappears when the request service is slow or unavailable. A normal signed-in requester can also submit explicitly urgent language through the same four-field form.
- **Flutter:** `mobile/flutter/lib/ui/screens/support_screen.dart:43,65–91,117–151,189–230` puts the same warning inside the success builder for both list and detail. `lib/ui/widgets.dart:11–70` shows a spinner or generic error instead on cold load/failure; this placement is source evidence, not an executed device test. The form sends the same four fields and never queues them offline.
- **Server:** `src/support-request-routes.js:26–35,87–104,121–133,143–145` validates categories/impact/length, performs the ordinary tenant-scoped insert or reply, and enqueues a neutral support notice. There is no separate explicit emergency-intent field or handoff at this boundary. `db/375` and `db/380` describe ordinary support authorization/lifecycle; a staff queue's "urgent" priority is not a confirmed emergency response. No new grants or persistence are proposed here.
- **Pupil Help is separate:** `public/app/app.js:14456–14485` and `mobile/flutter/lib/ui/screens/student_help_screen.dart:41–84` provide direct adult-contact and 911/988 guidance with school resources; the ticket view and API exclude pupils. Existing Web SafetyOS preemption in `go()` sends users to the incident view when an incident is already active; do not change that behavior. The Flutter pupil guidance also depends on the initial optional loaders settling, which needs a separate native fault-mode check. Do not confuse support routing with initiating or ending a safety incident.

**Synthetic evidence:** Node 24.24.0, exact unchanged requester/queue view definitions and `go()` extracted from the audited main, minimal in-memory DOM/API/navigation doubles. The existing `test/web-support-requests.test.js` suite passed 6/6 on the exact extracted definitions. Six additional scratch diagnostic cases reproduced the current behavior: (1) successful list shows emergency warning; (2) pending list shows only Loading until data returns; (3) list HTTP 503 renders Retry without warning; (4) detail HTTP 503 renders Retry without warning; (5) a fictional tabletop title indicating immediate danger is submitted to the ordinary support endpoint with no separate routing; (6) an already-active incident redirects to the existing safety view without calling the ticket API. All 6 diagnostic assertions passed (they describe the gap, not acceptance of the gap). No real incident, external calls, database writes, browser/device check or emergency dispatch occurred.

**Smallest follow-up, subject to ENG-04 and owner safeguarding approval:** first keep the existing direct human-help guidance reachable on the list/detail loading and error states without requiring a ticket response; retain safe pupil Help and live-incident precedence. Then agree on an explicit, user-selected immediate-danger route to the school's already authorized human process. Do not classify student behavior or infer an emergency from text, do not launch SafetyOS/dispatch automatically, do not add a new general pupil ticket path, and do not imply that any contact has been reached. The owner must define the reachable school human contact/process for each adult role and out-of-hours/failure fallback, without weakening existing access or sharing confidential ticket text.

**Required acceptance before closing HD-03:** with synthetic test accounts, assert the direct contact guidance is visible during pending/503/offline list and detail, and screen-reader/keyboard accessible at 390px and desktop and Flutter with scaling. An explicit immediate-danger selection must lead to the approved human-help path without silently creating a routine ticket, issuing any emergency command or sending external notifications. Ordinary create/reply/reopen remain unchanged; pupil/closed-role refusals and existing SafetyOS preemption remain intact. Prove denied cross-school and pupil requests with the real non-owner PostgreSQL role and FORCE RLS; no live alert, call or SMS in the test harness. Run the browser/axe and Flutter fault-mode tests after the owner approves the flow. Keep status partial until those artifacts are on main; audit completion alone is not release acceptance.

## HD-05 slice 1 as built

In-app (and any configured external) notices of kind `support`: staff hear of a new request, a requester's answer or reopen (the assignee if one can still work it, else everyone who can), an assignment and an escalation; the requester hears of a staff reply and of `waiting_on_requester`, `resolved`, `closed` or a staff reopen. Titles are fixed and carry no request text, and nobody is told of their own action. `GET /api/support/queue/summary` gives counts by status and category of the caller's own queue, nothing else.

Monitoring: `/metrics` reports requests still marked new (`eduos_queue_jobs{queue="support"}` and the oldest's age, `db/394`), `monitoring/eduos-alerts.yml` warns after two days, and `docs/OPERATIONS-QUEUE-ALERTS.md` says what to do.

Still to do in HD-05: retention and legal holds (needs the owner's retention period).

Left for later slices: sending anyone who reports immediate danger to the emergency process (today the HD-03 screens say to call 911 and follow the school's plan); retention and legal holds (HD-05).

## Support request lifecycle

`new → triaged → assigned → waiting_on_requester | in_progress → resolved → closed`

A requester may reopen a recently resolved request; staff may reopen with a reason. Invalid transitions are rejected by the API and covered by tests. Priority is based on service impact and urgency, not student characteristics. Safety emergencies are directed to the existing emergency process, not placed in an ordinary ticket queue.

Attachments are optional and disabled until secure upload, malware scanning, access controls, retention, deletion and legal-hold behavior are implemented. The first release should accept text only rather than invent an unsafe attachment path.

## Delivery slices

| ID | Outcome | Dependencies | Exit evidence |
|---|---|---|---|
| HD-00 | Requirements and phased plan | None | Scope, roles, boundaries and testable sequence reviewed |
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
