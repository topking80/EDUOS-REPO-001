---
name: arena
description: Compare implementation approaches or bounded performance experiments using fixed evidence before choosing one.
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

## Measured iteration (performance work)

For a measurable bottleneck, apply the bounded experiment approach from
[Karpathy autoresearch](https://github.com/karpathy/autoresearch), not its
training stack or any instruction to disable permissions.

1. Pin main, define a single latency objective, a fixed synthetic benchmark,
   fixture and environment contract, an allowed-file list, and a time/attempt
   budget before editing. Keep all correctness and security checks unchanged.
2. Use disposable local branches or worktrees, no live data, production
   credentials, provider calls, or changes to agent instructions, CI, tests,
   permissions or scoring policy. Do not run untrusted dependencies.
3. Reproduce baseline, change one variable, run the fixed benchmark and all
   named correctness/authorization checks. Preserve every attempt, including
   failures; stop at the pre-agreed budget or any safeguard failure.
4. Record seven to thirty complete paired observations, alternating which
   version runs first, on the same idle host with the same warm-up policy.
   Do not discard outliers or cherry-pick pairs. For an existing example use
   the synthetic benchmarks in `eduos/docs/PERFORMANCE.md`. The scorer takes
   one explicitly chosen metric (milliseconds); it cannot certify that the
   supplied evidence is genuine or that other metrics improved.
5. Score the evidence with
   `node eduos/scripts/score-performance-experiment.js evidence.json`.
   The JSON contains `baseline` and `candidate` objects with these fields:
   `commit` (full 40-hex revision), `scenario` (a fixed lowercase identifier),
   `benchmarkSha256`, `fixtureSha256`, `environmentSha256` (64-hex hashes of
   retained benchmark, fixture and environment description), and
   `milliseconds` (chronological paired samples). Retain original logs,
   diffs, command lines and the environment description separately. Never put
   secrets or real personal data in the record.
6. Exit 0 means promising for manual review (at least 5% median reduction,
   at least 70% pairs faster, no worst-sample regression over 10%); 1 means
   reject; 2 means invalid evidence. It is a screening heuristic, not a
   statistical significance claim. Review unchanged inputs, other metrics,
   actual test results and the complete diff before keeping a candidate.
   No automated push, merge, deployment or model self-modification. Report
   failed attempts and unverified results alongside the best candidate.
