# APP-13 — Facilities project-tracking gap audit

**Status:** Source audit only, at main `d8bde5a0b39151f0087c93fa8375cee735583879` (2026-12-26 UTC). Queue J46. APP-13 and OPS-05 remain **Partial**. No project capability is implemented or verified by this report. Release remains HOLD.

## What the existing facilities hub does

Assumed load: a school maintenance team managing its own work, with district-level oversight across many schools. This is a gap review, not a capacity benchmark. The existing queue is the source of truth; do not introduce another project-management service.

| Existing capability | Observed source | Evidence boundary |
|---|---|---|
| Work orders with assignment, status, priority, and due date | [Work-order schema](../db/027_school_operations_consoles.sql#L10-L22), [queue routes](../src/school-operations-routes.js#L10-L43), [assignment and escalation](../src/unified-school-operations-routes.js#L22-L41), [scope restrictions](../db/244_operations_queue_scope.sql#L35-L43) | [Named APP-13 integration test](../test/integration/school-operations-authz.test.js#L148-L196) passed in [main CI shard 1](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51897149918/job/160451866135). |
| Inspections and recurring work | [Inspections](../src/facility-inspection-routes.js#L19-L51), [schedule schema](../db/029_school_operations_automation.sql#L2-L25), [due-work generation](../src/school-operations-automation-routes.js#L32-L43) | [Inspection integration test](../test/integration/facility-inspections.test.js#L61-L99) passed in the same main CI shard. An inspection causing work links to one work order; a schedule identifies recurring work, not a project. |
| Parts usage and asset register | [Parts movements](../db/243_facility_parts.sql#L23-L55), [equipment fields and scope](../db/245_school_assets.sql#L8-L45) | [Parts integration](../test/integration/facility-parts.test.js#L70-L122) passed in [main CI shard 2](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51897149918/job/160451866112). [Equipment registration test](../test/integration/school-assets.test.js#L59-L107) passed in main shard 1. These are separate maintenance and inventory records. |
| Web and Flutter maintenance surfaces | [Web planning/inspection panels](../public/app/app.js#L12848-L12924), [parts and assignment](../public/app/app.js#L12928-L13024), [work queue](../public/app/app.js#L13026-L13098), [Flutter facilities navigation](../mobile/flutter/lib/ui/screens/operations_screen.dart#L168-L185) | [Main Flutter CI](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51897149918/job/160451866156) passed; existing asset widgets were exercised. This is not evidence of a project screen. |

The current [acceptance report](MASTER-ROADMAP-ACCEPTANCE.md#L74) explicitly leaves project tracking and local equipment decisions open. The [backlog](MASTER-ROADMAP-PR-BACKLOG.md#L222) asks for a gap review and one concrete missing workflow if found. Existing local equipment proposals are separate ([APP-13 / DEV-01–03](APP-13-CLASSROOM-FACILITIES-LOCAL-EQUIPMENT.md)); they are not project tracking.

## One concrete gap to register after scope approval

**Should fix: a campus maintenance project cannot be tracked as a group of existing work orders in the inspected surfaces.**

- Synthetic case: SCH-A plans a library refurbishment with two independent facilities work orders (repair shelving and install a reading-area fixture). A principal must know that both remain under review when one is completed and the other is still open.
- Current behavior: the domain queue and command center can list and assign the orders individually. The examined work-order schema and route projections have no project identity or milestone grouping; schedules create recurring work and inspection/parts links are one-purpose links. The inspected web and Flutter facilities surfaces expose the existing workflows, not a project grouping. Exact code-search probes for `facility_projects`, `facilities_projects`, and `project_id` with `school_service_work` returned no matches; search results are supporting evidence, not an exhaustive proof of absence.
- Consequence: recording a common project in free-text summaries would not yield a reliable project-level progress view, and building a parallel task system would duplicate the existing queue.
- Smallest proposed scope: one school-scoped, non-fiscal project grouping linked to existing facilities work-order IDs, with a neutral title, target date, and a derived count of open/in-progress/completed/cancelled work. Keep status changes, assignment, inspections and stock operations in their established paths. A cancelled work order is not a completed milestone; no automatic closure, procurement, payment, scheduling, device control or cross-school sharing.
- Authority **not decided**: recommend principal/vice-principal create/close grouping; maintenance staff read and update existing work only through current permissions, district reads authorized aggregates. Confirm who can attach/detach orders, whether cancellation blocks project closure, and retention/history before schema or permission work. Register one APP-13 project-grouping slice in the canonical backlog only after review; keep the audit row and application status distinct. No duplicate ID or new subsystem is authorized by this note.

## ENG-04 acceptance contract for the proposed slice (not executed)

1. Synthetic same-school project links two existing facility work orders; completion of one gives one completed and one outstanding. Cancelling an order remains separately visible and does not count as completed. No mutation of work-order, inventory, finance or safety records through project grouping.
2. A duplicate link is idempotent; concurrent divergent attachment or closure is refused or explicitly reconciled, with an audit record. No destructive deletion of work history.
3. Another school, district, wrong domain and unauthorized or revoked actor cannot read or attach orders, including direct SQL as the non-owner runtime role. Existing FORCE RLS, grants, CSRF and role restrictions are preserved. Scope and policy approval are required first.
4. The existing Web and native Flutter facilities views show the same project progress and explicit stale/error state without exposing additional roles or personal records. Include keyboard/focus, target size, contrast, scaling and reduced-motion checks; no silent optimistic closure.
5. Verify with real PostgreSQL runtime-role positive/negative integration cases, browser/axe workflow and Flutter widget tests; record exact-head CI and operational target evidence separately. No inferred completion from schema, screenshots or documentation alone.

**Verdict:** The existing maintenance foundation is not replaced. One bounded project-grouping candidate is justified by the backlog gap and inspected flow; specification/authority remains an owner decision. Do not label APP-13 Verified.

**Not checked:** This was a focused source audit with named historical and current-main CI evidence, not a full repository security audit. No fresh local PostgreSQL, browser, Flutter, physical equipment, concurrency/load, project implementation or deployment tests were run. No live school data, database writes, external integration, or policy change occurred. Main audit and backlog reconciliation remains pending until this report is independently reviewed and merged; current roadmap files are not edited because another active PR changes them.
