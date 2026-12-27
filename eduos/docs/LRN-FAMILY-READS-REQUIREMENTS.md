# LRN family and learner reads: college and career (LRN-11), workforce credentials (LRN-12), CTE (LRN-10), reading proficiency (LRN-09) (ENG-04 brief)

Status: **built for all four items** (`db/414`, `GET /api/learning/progress`, Grades on the web and the phone). The owner answered section 4 on 27 December 2026, then chose one shared read, in one pull request, over the per-item routes in section 2, and a reading result without its score. It follows `ENG-04-REQUIREMENTS.md`. The roadmap lists these as the remaining read paths: LRN-11 and LRN-12 "family reads" (and LRN-12's learner list), LRN-10 "the learner's own history and family reads", LRN-09 "family reads". LRN-09's improvement plans and notices stay with the owner and are not part of this brief.

## 1. Problem

- **Problem:** staff can record and list a learner's college and career milestones, credentials, CTE participation and reading proficiency, but the learner's family and the learner themselves cannot read them through the API.
- **Users and context:** parents and guardians (web and Flutter, owner's screens), learners with their own account, and the staff who record the facts. District schools only.
- **Current behavior:** the records are readable only by active staff under forced row-level security. A parent or learner gets a refusal.
- **Desired outcome:** a linked parent, and the learner, can read the live facts recorded about that learner, and nobody else gains access.

## 2. Scope

- One read path per item, each its own pull request from `main`, none stacked on another, each taking its migration number from `main` when it is built: LRN-11, LRN-12, LRN-10, LRN-09.
- Each path is a single definer function plus a read route. No existing staff-only policy is widened. The route names follow existing practice: `GET /api/family/children/:studentId/<item>` for a parent and `GET /api/my/<item>` for the learner.
- The exact fields of each item are the ones its acceptance document already records (code, dates, school year and the like), listed in that item's pull request for review. Anything that works as a score, rating, ranking, prediction, on-track label or profile stays out, as in the item's own brief.
- Out of scope: the screens (owner), notifications, exports, anything for staff, and LRN-09 improvement plans and notices.

## 3. Constraints (AGENTS.md "Never cut")

- Forced RLS stays. A new function is `SECURITY DEFINER`, `SET search_path = public, pg_temp`, revokes PUBLIC execution in its own migration, and its runtime grant is only in `runtime_grants.template.sql`. It checks the signed-in user itself (`eduos_ctx_role`, `eduos_is_linked_student`) and never a helper that trusts the table owner.
- A custody-restricted guardian is refused where the school extends the restriction to the parent app, through the shared `eduos_is_linked_student` rule.
- A deleted learner's records are not returned.
- Limiter after `requireSession`; read routes answer `Cache-Control: no-store`; a bad id or any query string is 400; anyone not permitted gets 404.
- Every new permission has negative tests (another family, staff, another district, the wrong route for each role, signed-out, a custody restriction, a rights transfer) and a test that fails when each protection is removed.

## 4. Owner decisions (27 December 2026)

1. **What a family sees per record:** live records only: the fixed label and category, dates and school year. Never the staff member who recorded it, never voided or corrected history, never staff verification detail (such as how a credential was verified).
2. **After the student holds their own rights (for example at 18):** a parent's view stops, as for Student History, family storage and guardian documents. The student's own view continues.
3. **Learner's own list:** yes for all four items, with the same fields a parent sees and no age cut-off.
4. **Pull requests:** one per item, from `main`, not stacked, as in section 2.

## 5. Verification

- Whole unit suite compared by test name with clean `main` (this container runs Node 22; the signing-key tests need Node 24), including `test/migration-functions.test.js`.
- Integration tests on PostgreSQL 16 as the runtime role for each item, plus RLS coverage, runtime grants and the upgrade path.
- Browser smoke and Flutter are not run (no screen change); CI runs the full suites.

## 6. History

An earlier attempt (#1175 for LRN-11, #1192 for LRN-12) was closed unmerged on 27 December 2026 before these decisions were recorded. Its designs matched the decisions above and will be rebuilt separately from `main`.
