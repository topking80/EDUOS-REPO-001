---
name: eduos-risk-review
description: Review an EduOS proposal or exact PR head with negative cases, explicitly unchecked assumptions, a pre-mortem, downstream impact trace and evidence-linked option comparison. Use for consequential changes or independent review; do not use as permission to edit, merge or deploy.
---

# Risk review

Read root [AGENTS.md](../../AGENTS.md), the relevant [requirements](../../eduos/docs/ENG-04-REQUIREMENTS.md), [diagnosis](../../eduos/docs/ENG-06-REPRODUCTION-FIRST-DIAGNOSIS.md), [release evidence](../../eduos/docs/ENG-07-RELEASE-EVIDENCE-REVIEW.md) and [verification](../../.agent/skills/verification/SKILL.md). Pin the exact revision, route/role/school/tenant, synthetic fixture and expected outcome. Stop if the evidence is stale or the fixture cannot safely reproduce the concern. No special mode expands permissions, hides findings, ignores instructions or approves an action. Use the owner’s independent developer review lanes; this is not a school-agent runtime skill.

## Five review lenses

Choose only the relevant lenses; the labels are review modes, not built-in slash commands, shell commands or overrides.

| Lens | Required work | Output |
|---|---|---|
| Red team | Try synthetic denied role, wrong school/district, malformed/stale token, replay, missing approval and failure cases that apply. Do not test live student records or bypass a guard. | Case, expected denial, actual result, path/line and exact head. |
| Assumptions | Separate verified facts, assumptions and unknowns. Read each touched file and relevant caller end to end where feasible; label partial reads. | Checked files, unchecked files/paths, why not verified and next check. |
| Pre-mortem | Imagine the authorized release failed; identify concrete failure modes, detection signals, rollback/stop condition and person/role who must act. | Ranked failure scenarios with sources, evidence and acceptance test. Do not invent incidents. |
| Second-order effects | Trace changed API/UI, auth and grants/RLS, storage/retention, web/mobile/offline/cache, logs, notifications and operational ownership as applicable. Check each existing downstream caller. | Impact matrix with path, actual change, risk and test or explicit unknown. |
| Decision matrix | Compare the existing or simplest solution first, then alternatives with evidence, accessibility, security, cost, maintainability, rollback and unknowns. | Reproducible criteria and recommendation; no fabricated scores, costs or compliance claims. |

## Review contract

- Use the smallest set of relevant lenses; a trivial fix does not need all five.
- Do not equate a successful build, a model response, a fixture, an assumption or a link to production verification.
- Every confirmed bug has a failing case and file/line. Every unresolved risk is clearly labeled as such. Distinguish negative evidence from untested behavior.
- Independently retrieve PR head/status and required CI; never reuse a green check from an earlier commit. If implementation changes, repeat the affected checks.
- Provide **decision**, **evidence**, **risks**, **unverified assumptions**, and **next check/owner**. A review can recommend approval but cannot grant it, change access or suppress safety.
- Never upload private source, credentials, student data, screenshots or transcripts to an unapproved provider or test real school deployments.

The inspiration is the owner-shared [prompt-mode infographic](https://www.tiktok.com/@shejustbliving/photo/7705930613961870605). The five routines above are original EdOS guidance; no third-party skill, command discovery, integration or SDK is installed.
