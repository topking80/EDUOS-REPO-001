---
name: arena
description: Compare competing implementation approaches before choosing one.
---

# Arena playbook

1. Use only when two or more plausible approaches have meaningful trade-offs.
2. Define the same task, constraints, and acceptance tests for each candidate.
3. Compare correctness, security, maintainability, migration risk, accessibility, performance, and total diff size.
4. Prefer evidence from tests, prototypes, benchmarks, and repository conventions over stylistic preference.
5. Reject any option that weakens tenant isolation, authorization, privacy, auditability, or governance—even if it is faster.
6. Select one approach and record why. Do not merge multiple approaches just to preserve every idea.
7. Delete throwaway prototypes and verify the selected implementation.
8. If there is no meaningful uncertainty, skip the arena and implement the simplest correct approach.
