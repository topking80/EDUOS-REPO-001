# ENG-06 — Independent developer review handoff

The owner uses Grok, Claude and Codex for coding; Gemini audits already-written code and looks for bugs. Gemini is not a mandatory per-PR approver. Eddy coordinates the queue and independent verification evidence. The reviewer must remain independent of the author and review the exact head. Each lane works from an exact GitHub PR revision; separate worktrees and existing PR/CI rules still apply. This is a **developer-only, opt-in** metadata checker, not an agent orchestrator, an identity system, a school feature, or merge authorization.

Inspiration: the official [Grok Build Claude Code bridge](https://github.com/xai-org/grok-build-plugin-cc) uses a separate CLI for review/critique/delegation. We keep the review pattern, but **do not install the bridge, call either provider, import chat histories, or grant extra permissions**. The existing [verification skill](../../.agent/skills/verification/SKILL.md), [ENG-06 diagnosis](ENG-06-REPRODUCTION-FIRST-DIAGNOSIS.md) and [ENG-07 release review](ENG-07-RELEASE-EVIDENCE-REVIEW.md) remain controlling.

## Workflow

1. Lead: identify one roadmap item and branch from current main. Record the acceptance criteria, changed paths, tests actually run, and outstanding findings in the usual private PR evidence, not in shared session histories.
2. Reviewer: review the exact head independently of the lead; examine source and tests, and return a clear verdict with unresolved-count. A changed head invalidates the review. Do not write to the lead's branch without authorization.
3. Verifier: independently retrieve **the actual** PR and Actions job results from GitHub. Confirm run and job ownership, event, exact head, latest attempt, and conclusion for each required check. Do not substitute another branch or merge commit's run. Required job names come from current branch policy and applicable acceptance, not from the handoff's author. Check distinct build/CodeQL workflows when required. An unsuccessful, missing, cancelled or stale required job remains a hold. A skipped optional job can be explained separately; do not add it as success or remove a required job.
4. Build a bounded JSON record locally. It has only PR/repository identity, SHA, role labels, verdicts, blocker counts and numeric GitHub run/job IDs. No code snippets, logs, secrets, prompts, session IDs, student data or provider credentials. Unresolved issues and evidence stay in existing reviewed PR materials.
5. From `eduos/`, run the checker with independently obtained current PR number, base SHA, head SHA and required job names. These placeholders are intentionally not live values:

```bash
node scripts/check-agent-handoff.js "$PR" "$BASE_SHA" "$HEAD_SHA" unit integration source-and-container-security < handoff.json
```

Additional required checks go on the command line. The example job set is illustrative only, **not** a replacement for repository branch protection or full release gates.

The optional checker still uses its original fixed participant labels (`grok` for lead, `claude` for reviewer, `eddy` for verifier). Use it only for a handoff that matches those actual participants; do not relabel another agent to make it pass. The other lanes follow the same independent review and verification requirements without this optional checker. No checker or permission change is made here.

Synthetic record shape (legacy checker labels):

```json
{
  "schemaVersion": 1,
  "repository": "topking80/EDUOS-REPO-001",
  "pr": 42,
  "base": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "head": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "lead": {"agent": "grok", "head": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "verdict": "pass", "unresolvedCount": 0},
  "reviewer": {"agent": "claude", "head": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "verdict": "pass", "unresolvedCount": 0},
  "verifier": {
    "agent": "eddy", "head": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "verdict": "pass", "unresolvedCount": 0,
    "checks": [
      {"name": "unit", "head": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "runId": 21, "jobId": 100, "conclusion": "success"},
      {"name": "integration", "head": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "runId": 21, "jobId": 101, "conclusion": "success"},
      {"name": "source-and-container-security", "head": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "runId": 21, "jobId": 102, "conclusion": "success"}
    ]
  }
}
```

The CLI caps input at 32 KiB, emits fixed diagnostic codes only and never evaluates JSON content as instructions. Exit 1 is HOLD, exit 0 is *structurally consistent for human review* — not a claim that the names are authenticated, the review was independent, the jobs really ran, the CI policy was exhaustive, or the PR should merge. Check actual GitHub evidence and compare current main immediately before any separately approved merge. Do not rely on the checker to prevent an author lying about a verdict. The original PR evidence and GitHub remain authoritative.

## Related capability candidates

The [official xAI cookbook](https://github.com/xai-org/xai-cookbook) has prompt-injection defense and read-along examples. Consider separate synthetic Christie/EDEN injection regression coverage (no untrusted input as instruction) and teacher-controlled read-along in APP-03 (approved/licensed text, captions and manual timing fallback). Both need their own source, privacy and acceptance review; no provider, voice capture, paid API or external dependency is introduced here. The Grok marketplace is an index, not a security endorsement. Pin and audit any later plugin independently rather than bulk installing it.
