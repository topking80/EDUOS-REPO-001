---
name: feature
description: Implement a scoped EduOS feature as a tested vertical slice.
---

# Feature playbook

1. **Scope** — identify the user, role, school/district boundary, expected behavior, and explicit non-goals.
2. **Requirements** — for cross-role, cross-app, or ambiguous work, use ENG-04. For multi-PR initiatives, use ENG-05.
3. **Trace** — inspect current UI, API, data model, permissions, callers, mobile parity, tests, and docs. Reuse existing patterns.
4. **Plan** — list files and acceptance tests; identify migration/grant/RLS implications before coding.
5. **Implement** — one roadmap item, one focused branch/PR; complete the vertical slice without unrelated changes.
6. **Verify** — add positive and negative authorization tests; cover tenant isolation and relevant web/Flutter behavior.
7. **Review** — inspect the final diff and callers; run relevant checks; check accessibility for UI changes.
8. **Report** — map each acceptance criterion to implementation and evidence. Explicitly list unverified items.

Never infer authorization from hidden UI controls. Enforce it server-side. Never weaken a school or district boundary to make a feature pass.
