---
name: parallel-work
description: Split complex EduOS work into independent, reviewable workstreams.
---

# Parallel work playbook

Use parallel work only when tasks are genuinely independent and integration cost is lower than the time saved.

1. Decompose by bounded vertical slice or read-only concern. Avoid multiple workers editing the same files.
2. Give each worker: objective, exact scope, allowed files, constraints, expected evidence, and a stop condition.
3. Keep shared contracts and migrations under one owner. Do not parallelize coupled schema/API changes without an agreed interface.
4. Require each workstream to return changed paths, decisions, tests run, results, and unresolved questions.
5. Integrate deliberately: inspect every diff, reconcile assumptions, run cross-slice tests, and resolve conflicts.
6. The primary agent owns security review, end-to-end verification, final PR, and final report.
7. Never claim parallel execution unless the harness actually dispatched workers. If no subagent capability exists, perform the slices sequentially.

EduOS privacy, RLS, authorization, and governance constraints apply to every worker.
