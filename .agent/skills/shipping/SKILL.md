---
name: shipping
description: Prepare an EduOS pull request for review and release without overstating readiness.
---

# Shipping playbook

1. Confirm the branch is based on current `main` and contains one roadmap item.
2. Review the complete diff, changed callers, migrations, grants, RLS, role checks, CSRF, rate-limit order, audit events, notifications, accessibility, and platform parity.
3. Run focused tests first, then relevant unit, integration, browser/axe, Flutter, lint, type, and build checks available for the change.
4. Inspect CI results on the actual commit. Distinguish local checks from CI checks and checks not run.
5. Complete the repository PR template, including callers/regression risk and not verified.
6. Request independent review where available. Resolve findings with code and tests, not unsupported explanations.
7. Confirm required checks and approvals before merge. Do not merge automatically or bypass branch protections.
8. For releases or consequential enablement, follow ENG-07 and obtain required authorization. This playbook does not authorize deployment.
9. Report the PR URL, commit/branch, check evidence, review status, and remaining blockers.
