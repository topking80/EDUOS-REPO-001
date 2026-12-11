---
name: bug-fix
description: Diagnose and fix EduOS defects using reproduction-first engineering.
---

# Bug-fix playbook

1. Capture the exact symptom, expected result, environment, affected role, and sanitized evidence.
2. Follow ENG-06 reproduction-first diagnosis. Reproduce before choosing a cause; do not guess from a screenshot alone.
3. Trace the complete path: UI action → route → middleware/authorization → service → tenant transaction → database → response/rendering.
4. Search every caller of the implicated shared function and inspect adjacent tests and fixtures.
5. Identify the root cause and add a regression test that fails before the fix.
6. Make the smallest root-cause correction. Preserve validation, error handling, audit, and access controls.
7. Run the focused regression test, relevant suite, and applicable integration/browser/mobile checks.
8. Inspect the diff for collateral changes and report exact commands/results.

If the bug cannot be reproduced, report that plainly and continue with a clearly labeled investigation—not a claimed fix. Do not close or merge a PR solely because a patch was pushed.
