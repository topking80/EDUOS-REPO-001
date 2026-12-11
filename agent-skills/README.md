# EduOS agent workflow kit

A harness-neutral, Poteto-inspired set of routines for coding agents. These are original EduOS playbooks, not copies of third-party skill files. They complement the repository's existing `AGENTS.md`, ENG standards, and `skills/` catalog; they never override them.

## How to use

1. Read the root `AGENTS.md` and relevant project/domain instructions first.
2. Select the matching playbook below and follow its checklist.
3. For cross-app, role, tenant, or data-store work, use ENG-04 requirements and ENG-05 roadmap execution.
4. Keep the change small, test the actual behavior, and report evidence—not intent.
5. Use `SKILL.md` files as on-demand instructions. Cursor, Claude Code, Codex, and other compatible harnesses may map these files to their own skill discovery mechanisms. No harness-specific command is assumed.

## Playbooks

- [Mode](../.agent/skills/agent-mode/SKILL.md) — concise, evidence-led execution.
- [Feature](../.agent/skills/feature/SKILL.md) — vertical-slice feature delivery.
- [Bug fix](../.agent/skills/bug-fix/SKILL.md) — reproduce, trace, repair, regression-test.
- [Investigation](../.agent/skills/investigation/SKILL.md) — explain behavior and design rationale before changing code.
- [Verification](../.agent/skills/verification/SKILL.md) — build repeatable, app-specific verification.
- [Parallel work](../.agent/skills/parallel-work/SKILL.md) — bounded independent workstreams with integration ownership.
- [Arena](../.agent/skills/arena/SKILL.md) — compare alternatives against explicit criteria.
- [Shipping](../.agent/skills/shipping/SKILL.md) — final review, CI evidence, and PR readiness.

## Non-negotiable EduOS gates

- Student privacy, tenant isolation, forced RLS, consent, retention, and legal holds.
- No weakening of authentication, authorization, CSRF, rate limiting, audit, or validation.
- No prohibited minor profiling, facial recognition, or student location tracking.
- No claims that tests, builds, reviews, or deployments passed unless their results were observed.
- No automatic merge or deployment as part of a playbook. Follow repository permissions and explicit user direction.

## Definition of done

A change is done when the requested behavior is implemented across all affected callers and platforms, regression coverage exists, relevant checks have actually run, risks and unverified areas are disclosed, and the PR describes evidence clearly.
