# PARENT-08 — Homeschool and private-school families in the Parent App (requirements brief)

ENG-04 brief for Parent App phase 8. The Parent App plan (2026-11-29) serves public districts, independent private schools and homeschool families from one account, each in its own isolated education context. Phases 1–4, 6 (attendance) and 7 are merged for district families. This brief covers the other two environments. Nothing here is built yet. The reviewer's decisions are recorded in §8.

## 1. Problem

- **Problem:** a parent whose child is at a private school on EduOS, or who homeschools on EduOS, can't use the native app for it. The Flutter app only knows district memberships: it switches with `POST /api/session/membership` and every tab calls district routes.
- **Users and context:** the same person may be a district parent, a private-school guardian and a homeschool owner at once, through three unrelated memberships (HSP-00 §4, "One person, several environments"). Identities are never merged across tenants.
- **Current behavior:** the backend is complete for both environments: HSP-01 to HSP-07b, db/160 to db/169. The web app already switches environment (`GET /api/session/contexts`, `POST /api/session/context`) and has views for each.
- **Desired outcome:** in the native app, the person picks an environment, and the app shows only that environment's children, records and tabs, with every request made in that environment's session.

## 2. What the server already offers

| Environment | Family-facing routes (all require that environment's session) |
|---|---|
| Private school, `guardian` role | `GET /api/private-school/learners` (own children), `/schedule` (this week, children's classes), `/learners/:id/attendance`, `/report-cards` (**published only**, own children), `/calendar`, tuition `GET /api/private-school/billing/mine` (guardians only) |
| Homeschool family: `owner`, `co_educator`, `guardian_viewer` | `GET /api/homeschool/me`, `/learners`, `/learners/:id/plan`, `/progress`, `/work`, `/attendance`, `/reading`, `/calendar`, `/learners/:id/exports`; writes for plans, goals, work, attendance, reading and the calendar, limited by **per-learner authority** (`full`, `educational` or `view`) |

District routes answer `403 district_context_required` in the other environments, and family or school tables are invisible in a district session (forced RLS on `app.family_id` and the private-school tenant).

## 3. Scope: vertical slices, each its own PR

| Slice | Outcome | Depends on |
|---|---|---|
| **P8-1 Environment switcher** | The app lists the person's environments (`GET /api/session/contexts`, labels only) and switches with `POST /api/session/context`. Each environment kind gets its own tab set. Switching clears everything held for the previous environment: the child choice (already cleared), the offline queue owner, cached lists and the PIN unlock state. | none |
| **P8-2 Private-school guardian** | Tabs: Children, This week (schedule), Attendance, Report cards (published only), Calendar | P8-1 |
| **P8-3 Private-school tuition statement** | Invoices, balance, payments and receipts (`GET /api/private-school/billing/mine`) | P8-2 |
| **P8-4 Homeschool family, read** | Learners; for each learner: plan, progress, work, attendance, reading; the family calendar. Every role sees what its authority allows. | P8-1 |
| **P8-5 Homeschool family, record** | Log attendance, work and reading from the phone (the daily tasks), for `owner` and `co_educator` within their authority | P8-4 |
| **P8-6 Pay tuition in the app** | A guardian pays an issued invoice through the school's **approved** provider, using the district checkout pattern: the provider's page opens in the browser, the app stores nothing, and EduOS records the payment only when the provider confirms it. **Needs server work first:** today only finance staff record payments (HSP-05), and the design stores no card or bank details, which stays true. This slice starts with its own design (provider checkout for invoices, webhook to recorded payment, separation of duties kept) | P8-3, a design |
| **P8-7 Homeschool learner sign-in** | A homeschool learner gets their own sign-in, created only by the family's owner, and sees only their own learning. **Needs server work first:** HSP-01 gives learners no sign-in, and invitations allow co-educators and viewers only. This slice starts with its own design: owner-initiated only; rules for young learners, including parental consent where the law requires it; what a learner sees and may do; revocation; no merging with any district identity | P8-4, a design |

**P8-4 built (24 December):** tapping a learner on the phone's homeschool home opens their courses, goals, attendance, work and reading (the last 90 days for attendance and work), read only.

**P8-5 built (24 December):** someone who teaches the learner logs attendance, adds work and adds a book from the same screen. Nothing is queued offline.

**P8-3 built (24 December):** a private-school guardian opens **Tuition and fees** on the phone's home and reads their accounts, invoices, payments, refunds and balances. Paying stays P8-6.

**Out of scope:** creating a family or a private school, inviting or revoking members, transfers between environments (HSP-06), compliance exports, co-op administration, private-school staff tools and finance-office tools. Those stay on the web, where an owner or administrator does them.

## 4. Authority

- **The server derives the role** from the membership it looks up. The app never sends a tenant ID or a role (HSP-00 §5), and hides only what the server would refuse anyway.
- **Private school:** a guardian sees only children with an active guardian link. Report cards appear only once published. Tuition is visible to guardians only.
- **Homeschool:** authority is per learner. `view` reads; `educational` reads and records learning; `full` can also export. A `guardian_viewer` never sees record buttons.

## 5. Acceptance criteria

- **Happy path:** a person with a district parent membership and a homeschool owner membership opens the app, picks the homeschool environment, sees their learners and today's plan, and logs attendance for one learner.
- **Isolation:** after switching from district to homeschool (or private school), no district child, grade, schedule, form or cached list is shown, and vice versa. Each request carries only the new environment's session.
- **Negative cases:** each of these leads to a refusal the app explains, never to data from elsewhere:
  - another family's learner ID;
  - a learner whose relationship was revoked (refused at the next request);
  - a revoked membership (the environment disappears from the switcher and an open session fails closed);
  - a `guardian_viewer` trying to record;
  - an unpublished report card;
  - a district route called from a family session.
- **Failure and recovery:** offline, writes are refused with a clear message. None of this phase's writes is queued offline, so a write can't replay into the wrong environment after a switch. A failed switch leaves the previous environment intact.
- **Data lifecycle:** this phase reads and writes nothing new. Records, retention and exports stay as the HSP designs define them.
- **User experience:** the switcher is reachable from every tab, readable by screen readers, and the current environment is always named on screen.
- **Operations:** no new audit events beyond the server's existing ones. Each slice records "Merged", and becomes "Verified" only on a real device (ENG-05).

## 6. Safety and governance

- No change to RLS or tenant boundaries; the app only uses them.
- No merging of identities across environments.
- No new third-party sharing.
- A homeschool learner isn't a district student. No district screen ever receives a family learner ID.

## 7. Verification before coding

- Widget tests for each slice, including the negative cases in §5.
- One integration test per slice against real PostgreSQL that drives the routes the app calls in that environment's session. The HSP suites already cover the server; the new test proves the app's calls stay inside one environment.
- For P8-1, a test showing that every cached value is gone after a switch.

## 8. Decisions (2026-11-30, district owner)

1. **Order:** P8-1 (switcher), then P8-2 (private school, read), then P8-4 and P8-5 (homeschool, read and record), then P8-3 (tuition statement). P8-6 and P8-7 follow, each after its design.
2. **Homeschool recording on the phone:** yes. Owners and co-educators log attendance, work and reading within their per-learner authority. Guardian-viewers only read. Nothing is queued offline.
3. **Private-school tuition:** show **and pay** (P8-3, then P8-6). Paying needs new server work and its own design, as P8-6 says.
4. **Learner sign-in:** included (P8-7). It needs new server work and its own design, as P8-7 says.
