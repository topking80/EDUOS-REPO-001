# Operations queues: who sees which queue (ENG-04 brief)

Status: **decided** (section 6, 6 December): built as proposed in `db/244_operations_queue_scope.sql`.

## 1. Problem

The school operations queues hold facilities work orders, health-office tasks, counseling tasks and meal-service tasks. Two tables store them: `school_service_work` and its recurring schedules, `school_operation_schedules`.

- **Database:** both tables are limited only to the district (`db/027`, `db/029`). On direct SQL as the runtime role, any role in the district can read or change any school's queue, including the counseling and health-office items. Newer tables have school and role scope in the database too, for example the library (`db/236`); these two don't.
- **API:** each route checks roles, but two staff views list items from every queue:
  - `GET /api/teacher/dashboard` (`src/teacher-dashboard-routes.js`) shows a teacher every open item at their school that is unassigned or assigned to them, in all four queues.
  - `GET /api/staff-workspace` (`src/staff-daily-workspace-routes.js`) does the same for every staff role, including teachers, drivers, librarians and secretaries. Leads see all items.
- **Concrete case:** a wellbeing crisis alert (`db/063`, `eduos_wellbeing_open_work`) opens an urgent counseling item. When the school has two or more counselors, it is left unassigned. Every teacher at the school then sees "URGENT: crisis words in a well-being check-in. Find the student now…" on their dashboard. The item names no student, but its content belongs to counselors and leads.

## 2. Users and current behavior

| Reader | Queues it reads today (API) |
|---|---|
| `GET /api/school-operations/:domain` | Each queue's own team at its school; principals and vice principals for facilities and meal service; superintendent and IT administrator for all |
| `GET /api/school-operations/command-center` | Leads, and each team for its own queue |
| Teacher dashboard | All four queues, unassigned or assigned to the teacher |
| Staff workspace | All four queues for every staff role, unassigned or assigned to the caller |
| `src/ai/gateway.js` operations brief | Counts only, for principals, vice principals and superintendents |
| Chief-of-staff and digests (`db/186`, `db/206`, `db/218`, `db/220`) | Counts only, through definer functions |
| Wellbeing (`db/063`, `src/wellbeing-routes.js`) | Opens counseling items (definer) and updates them (counselor, principal) |

Writers: each queue's team adds items to its own queue; leads assign, escalate and close; the schedules route runs due schedules; notification dispatch reads due items.

## 3. Proposed scope (for the owner to confirm)

1. **Read:**
   - each queue's team reads its own queue at its school;
   - principals and vice principals read all four queues at their school;
   - the superintendent and IT administrator read every school;
   - anyone reads an item assigned to them.
2. **Teacher dashboard and staff workspace:** show only items assigned to the caller, plus unassigned items in queues the caller's role works. Teachers, drivers, librarians and secretaries work no queue, so they would see only items assigned to them.
3. **Write:** each team adds to its own queue at its school. Leads assign, escalate and change status. Schedules are kept by leads only, as the API does now.
4. **Counts:** counts-only digests keep using definer functions, so leads and the chief of staff still get totals.

## 4. Acceptance criteria

- **Teacher dashboard:** with two counselors at s1 and a wellbeing crisis open, a teacher at s1 doesn't see the counseling item, and a counselor and the principal at s1 do.
- **Direct SQL as the runtime role:**
  - a teacher, driver, parent or pupil reads no counseling or health-office row (since db/433 a teacher reads only the reports they filed);
  - a nurse reads no counseling row, and a counselor reads no health-office row;
  - maintenance at s2 reads no s1 row.
  - the same roles can't insert or update outside their queue and school.
- **Leads:** principals and vice principals see all four queues at their school, and the district sees every school.
- **Existing flows still pass:** `school-operations-authz`, `wellbeing`, `activity-operations`, `chief-of-staff`, `role-scope-matrix` and `teacher-dashboard`.
- **Mutation check:** removing any new policy clause makes a test fail.

## 5. Safety and governance

This narrows access only. Forced RLS, tenant isolation and the runtime role stay as they are. The new policies are restrictive, and grants don't change. No student identifiers are added to queue items.

## 6. Owner decisions needed

1. Is the read scope in section 3 right? In particular, should vice principals see the health-office and counseling queues?
2. Should teachers, drivers, librarians and secretaries stop seeing unassigned items from other queues, as proposed?
3. Should a principal be able to file a counseling or health-office item? Today the API refuses (`school-operations-authz`).

**Owner answers (6 December):** 1. Yes, vice principals see them. 2. Yes. 3. Yes.
