---
name: eduos-ci-repair
description: Diagnose and repair EDUOS GitHub Actions failures with minimal, evidence-based changes.
---

# EDUOS CI repair

1. Confirm the PR head SHA and inspect the current failed or cancelled checks; do not diagnose from stale runs.
2. Identify the first failing step and read its logs before changing code.
3. Separate code failures, flaky infrastructure, queue delays, configuration errors, and cancelled jobs.
4. Reproduce the narrowest relevant check when practical; make the smallest targeted fix.
5. Never skip, weaken, or silently make security, test, lint, or build checks optional to obtain a green result.
6. Re-run affected checks and verify their result against the current head SHA.
7. Summarize root cause, changed files, checks actually run, and any remaining blockers.

## Catch migration collisions before opening a PR

From the repository root, after committing your migration locally:

```sh
git fetch origin main
node eduos/scripts/check-migration-collisions.js
(cd eduos && node --test test/release-upgrade-guide.test.js test/migration-grants.test.js)
```

The first check compares committed `HEAD` with local `origin/main`. Pass a
fetched teammate branch as the sole argument to compare with a parallel PR
before either branch lands. A clean result covers only the ref checked, not
every open PR. The command does not read uncommitted changes, fetch anything,
connect to PostgreSQL, or change either branch. Exit 1 means a collision;
exit 2 means the comparison could not run. District and Master Control
migration numbers are independent. Do not renumber an already-applied file.
