# Working on EduOS (people and coding agents)

EduOS = school-district platform: Node 22 / Express 5 API on PostgreSQL 16 with forced row-level security, plain-JavaScript web app (`eduos/public/app/`), Flutter apps (`eduos/mobile/flutter/`). Users: children, families, school staff. Treat every change as one that could expose child's data.

This file is ENG-01 (minimal-change standard). `eduos/docs/AUDIT-TEMPLATE.md` is ENG-02 (audits); PR template headings are ENG-03 (reviews). "Smallest complete change" and "Reviewing" sections adapt [Ponytail](https://github.com/DietrichGebert/ponytail)'s rules (MIT, see `eduos/docs/THIRD-PARTY-NOTICES.md`).

Optional first-party agent skills catalog in `skills/README.md`. Read this file first; install selected skills only when useful for task. Skills supplement, never override, this standard.

## Never cut

These come before everything else in file, including "smallest change":

- **Tenant and school boundaries.** Forced RLS on every table holding district data. Runtime role not table owner. Nothing widens existing policy without test proving who gains access.
- **Validation at trust boundaries**, CSRF on every state-changing route, per-account rate limits that run **after** `requireSession`.
- **Error handling that prevents data loss**, audit events, read logs where they exist (Health Office).
- **Accessibility**: labels, keyboard, focus, contrast, reduced motion. Browser smoke test runs axe. Before UI change read [`DESIGN.md`](DESIGN.md) (colours, type, 44px targets, display preferences, words) and run its checklist.
- **Consent, retention and legal holds** for media, history, health, anything family controls.
- **The governance rules**: no vendor gets unrestricted student-data access; no external grade changes without district authorization; no weakening RLS or school boundaries; no automatic student transfers; no unapproved third-party data sharing; no compliance claims without documented evidence and review.
- **The blocked capabilities**, never built or framed as features: facial recognition, real-time location tracking of named minors (student GPS tracking is strictly forbidden), off-duty or background GPS tracking of bus drivers, AI behavioural threat-scoring of minors, individual predictive analytics or profiling of minors. Includes voiceprints or speaker identification. Active-run bus-level GPS (TRN-GPS) is limited to the bus and its active run: only assigned driver's EduOS phone app posts it, stored per run never per student, cleared when run ends; any change to it must be separately reviewed; driver-controlled preset arrival notices (TRN-ETA) build on it. No background collection or tracking outside active run.

## Before you write

- For initiatives spanning multiple PRs, applications, or staged releases, use `eduos/docs/ENG-05-ROADMAP-EXECUTION.md` to define vertical slices, dependencies, integration gates, completion evidence. Keep routine single-PR work lightweight.

- For work that is ambiguous or crosses applications, roles, data stores, or school boundaries, use `eduos/docs/ENG-04-REQUIREMENTS.md` to agree on problem and acceptance criteria before implementation. Keep routine self-contained fixes lightweight; ENG-04 is scoping aid, not paperwork gate.
- Read task and code it touches. List every place change must reach: callers, tests, fixtures, migrations, grants, web app, Flutter app, docs. That's scope. Extra features aren't.
- Check what change could break for users: data it could expose or destroy, role that loses or gains access, caller that stops working.
- One roadmap item per PR, branched from `main`. Merge, never rebase or force-push.

## The smallest complete change

Take first option that fully works:

1. **Does it need to exist?** Skip options and flexibility nobody asked for, say so in one line.
2. **Is it already in the codebase?** Use helper, pattern or component surrounding code uses: `withTenantTransaction`, `role-app-util.js` (`audit`, `one`, `rows`, `HttpError`), `enqueueNotifications`, `historyMedia()` storage and ClamAV, web app's `h()`, `reasonForm` and `safe()`, Flutter `Loader`/`SectionCard`/`toast`.
3. **Does the standard library or platform do it?** Use it.
4. **Does an installed dependency do it?** Use it. Never add dependency for few lines. New app dependency needs stated reason in PR.
5. **Otherwise**, write least code that works.

- Be lazy about solution, never about change: finish every part it needs, including callers, tests, fixtures it breaks.
- Add no abstraction, wrapper, option or "for later" code nobody asked for. Keep structure codebase already has.
- Comment only the why code can't show, in a line.
- **Fixing a bug:** grep every caller of function first, then fix root cause once in shared code.
- **Diagnosing a bug (ENG-06):** use `eduos/docs/ENG-06-REPRODUCTION-FIRST-DIAGNOSIS.md`: capture sanitized evidence, reproduce safely before hypothesizing, trace full caller/auth/tenant/database/output path, add regression coverage, report only checks actually run.
- **Release review (ENG-07):** use `eduos/docs/ENG-07-RELEASE-EVIDENCE-REVIEW.md` before release, pilot expansion, production deployment, or consequential enablement. Tie go/no-go decision to exact commit, artifact, target environment, approvals, rollback plan, post-deployment evidence. Standard does not itself authorize deployment.
- Moved code keeps its validation and error handling.
- Between options of equal size, take one correct on edge cases.
- New non-trivial logic leaves test that fails when it breaks. Every new permission gets **negative** test (who must not get in).
- Shortcut with known limit gets comment: `shortcut: <the limit>, <when to upgrade>`.

## EduOS patterns that have bitten before

- **Migrations** are `eduos/db/NNN_name.sql`. Grants go **only** in `runtime_grants.template.sql`, never in migration: template revokes everything from runtime role and PUBLIC first, then grants, so it's one place to read who can do what. Every new table and function needs its grant there (functions included: nothing executable until granted). `test/migration-grants.test.js` fails on new migration naming `eduos_app`.
- **New tables** get `ENABLE` and `FORCE ROW LEVEL SECURITY`, `tenant_isolation` policy, and `eduos_close_to_chief_of_staff('<table>')` when that helper exists. `test/integration/rls-coverage.test.js` checks this.
- **`SECURITY DEFINER` functions** use `SET search_path = public, pg_temp`. They run as table owner, so `eduos_is_table_owner()` is **true** inside them. Never call owner-trusting helper from inside definer (e.g. `eduos_safety_lead()`), or it opens access to everyone. Test roles directly with `eduos_ctx_role()`. `eduos_can_manage_course()` safe: uses `session_user`.
- **`INSERT … ON CONFLICT DO UPDATE`** also applies SELECT policy, so fails when row not visible yet. Use UPDATE, then INSERT. **`SELECT … FOR UPDATE`** needs UPDATE policy's USING clause. **A row the caller can't update** must be fully written in its INSERT.
- **Rate limiters** keyed on `req.actor` go after `requireSession`; before it, every caller shares one counter. `test/limiter-order.test.js` guards this.
- **A public route** needs PUBLIC entry and CHECKS kind in `test/route-inventory.test.js`; handler must check input before first database call.
- **The web app** never uses `prompt`, `confirm`, `alert`, `localStorage` or camera. Use `reasonForm`, keep state in memory, upload files.
- **Flutter**: every role tab needs native screen (`phase7_reliability_test.dart`). Never put health and other sensitive writes in offline queue.
- **Notifications** to families or staff about health, safety or discipline carry no sensitive words. Keep details in EduOS.

## Running the tests

From `eduos/`:

- Unit: `node --test $(ls test/*.test.js)`
- Integration (real PostgreSQL as runtime role): `EDUOS_TEST_PG_URL=postgres://… node --test --test-concurrency=4 test/integration/*.test.js`
- Browser smoke with axe: `node --test test/browser/app-smoke.test.js`
- Flutter (in `mobile/flutter`): `flutter analyze` and `flutter test`

Report what you actually ran, separately from what CI will run.

## Reviewing (ENG-03)

Review like person paged when it breaks. In order: correct, safe, holds under load, tested, fast, lean.

- Read code change touches, not just diff: callers of every changed function, what it calls, tests. Trace data from entry to where stored and shown.
- Give every finding concrete case ("this input leads to this wrong result"). No case, no finding. Re-read lines before reporting.
- For EduOS, always check:
  - which roles, schools, districts can now read or write what;
  - runtime role, not owner;
  - CSRF and limiter order;
  - grants;
  - notifications and logs for sensitive words.
- Propose smallest fix that works; prefer fixes that delete code.
- Put result in PR template's **Callers and regression risk** and **Not verified** sections.