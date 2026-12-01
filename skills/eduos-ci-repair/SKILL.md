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
