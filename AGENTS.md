# Working on EduOS

These rules apply to every change, by a person or a coding agent (ENG-01, informed by Ponytail's practices; see `eduos/docs/ROADMAP-STATUS-2026-11-28.md`). Pull requests follow [`.github/pull_request_template.md`](.github/pull_request_template.md). Audits follow [`eduos/docs/AUDIT-STANDARD.md`](eduos/docs/AUDIT-STANDARD.md).

## Make the smallest change that works

- **Reuse what's there.** Before you write a helper, search for one: `withTenantTransaction` in `src/db.js`, `audit`, `HttpError` and `validId` in `src/role-app-util.js`, `studentVisibleSql` and `rosterSql` in `src/server.js`, `eduos_can_manage_assignment`, `eduos_is_linked_student` and `eduos_school_today` in the database. Copy the pattern of the nearest route that does the same kind of thing.
- **No new dependency, service or abstraction without a stated reason.** Say why in the PR. EduOS has no React and needs none; the web app is plain JavaScript, and the apps are Flutter.
- **One item per PR.** Fix the finding you were asked about. Note other problems you see in the PR's "Not verified" or as new findings, and don't fix them on the side.
- **Change behaviour on purpose.** If a fix changes what users see or can do, say so in the PR, even when it's the right change.

## Never trimmed

A smaller change never removes or weakens any of these:

- **Tenant isolation and row security.** Every table has forced RLS with district (or family, or private-school) isolation. New tables get `ENABLE` and `FORCE ROW LEVEL SECURITY` and a policy. A table reached only through definer functions gets no grants, and is listed in the definer-only check in `test/integration/postgres.test.js`.
- **Authorization in the database as well as the route.** Check roles and scope in the route for a clear error, and enforce them again in RLS or a definer, so another route can't get around them.
- **Validation and error handling.** Validate every input and return a 4xx with a stable error code, never a 500, for bad input.
- **Audit.** Every write to a learner's record, and every read of a sensitive one, writes an audit row in the same transaction. The audit detail says what changed (for a grade: from and to) and never holds clinical words, a custody order's basis, or a learner's free text.
- **Consent, retention and clinical separation.** Health office records stay in `ho_*`, read only through their definers (HO-00). Deletion keeps what retention requires.
- **Accessibility.** WCAG AA contrast, keyboard use, and the display preferences (high contrast, reduced motion, reading spacing).
- **The governance rules** in the PR template.

## Database changes

- **Migrations are append-only.** Add `db/NNN_lowercase_words.sql` with the next free number. Never edit a migration that has merged; replace a function with `CREATE OR REPLACE` in a new one. (An unmerged migration on your own branch may still change.)
- **Grants.** Every new function or table the runtime role uses is granted in `db/runtime_grants.template.sql` as well as in the migration. Every new `SECURITY DEFINER` function gets `REVOKE ALL ... FROM PUBLIC`.
- **Definers and owners.** Inside a definer, `current_user` is the owner and `session_user` is still the app role. A check meant to let owner-run code through uses `eduos_is_table_owner()` in a function that is *not* itself a definer.
- **Learner data.** A new table holding a learner's data uses a learner column (`student_id`, `learner_id`, ...) so record deletion reaches it (db/198), and is considered for the records export.
- **Attendance.** Read a day's status from `attendance_current` (db/197), never by counting `attendance_events`.

## Routes

- **Order.** `requireSession`, then the per-account rate limiter (its key needs `req.actor`), then `requireCsrf` on writes.
- **New routes** need a session guard, or an entry in the PUBLIC list of `test/route-inventory.test.js`.
- **Dates** are the school's own (`eduos_school_today`), not the database's or the server's.

## Tests

- **Prove the fix.** A bug fix comes with a test that fails without the fix and passes with it. Run it both ways before you open the PR.
- **Run against real PostgreSQL as the runtime role** for anything touching authorization, RLS, definers or migrations (`EDUOS_TEST_PG_URL`, `test/integration/`). Include a negative test for every permission.
- **Before a PR:** `npm test` in `eduos/`, the integration files your change touches, then the full integration run.
- **Don't weaken a test to make it pass.** If a test encodes an old rule you're deliberately changing, update it, and say so in the PR. A timing test that flakes under load gets a deadline, not a looser assertion.
