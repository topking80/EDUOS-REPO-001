# EDUOS Agent Skills

This directory contains first-party, task-focused guidance for AI coding agents working in EDUOS.

## Authority and safety

- The repository-root `AGENTS.md` remains the governing engineering and safety standard. These skills supplement it and never override it.
- Read `AGENTS.md` and the relevant `eduos/docs/ENG-*` requirements before changing code.
- Use synthetic or sanitized fixtures only. Never place student, family, staff, or other personal data in prompts, examples, logs, or test fixtures.
- Do not weaken tenant isolation, forced row-level security, authorization, consent, retention, auditability, validation, CSRF protections, or accessibility.
- Follow `AGENTS.md` for the governing capability policy: facial recognition, student GPS tracking, off-duty or background GPS tracking of bus drivers, behavioral threat-scoring, and individual predictive profiling of minors are prohibited. No active-run bus-location feature is implemented by the current transport API; any proposal requires separate review.
- Skills do not grant authority to merge pull requests, deploy, change access, export data, or perform other privileged actions. Obtain explicit human authorization through the normal workflow.
- Prefer the smallest complete change, branch from `main`, keep one roadmap item per PR, and report only checks actually run.

## Catalog

| Skill | Use when |
|---|---|
| [Architecture audit](eduos-architecture-audit/SKILL.md) | Reviewing boundaries, dependencies, data flows, and cross-app impact |
| [Security review](eduos-security-review/SKILL.md) | Reviewing privacy, authorization, tenant isolation, and sensitive data |
| [Castle defense](eduos-castle-defense/SKILL.md) | Optional read-only ENG-02 threat modeling, authorized security-event investigation, passive deception proposals, independently reviewed defensive learning |
| [Flutter mobile](eduos-flutter-mobile/SKILL.md) | Changing Flutter apps or shared mobile code |
| [API development](eduos-api-development/SKILL.md) | Adding or changing backend routes, services, or contracts |
| [CI repair](eduos-ci-repair/SKILL.md) | Diagnosing and fixing failing GitHub Actions checks |
| [Accessibility](eduos-accessibility/SKILL.md) | Reviewing web/mobile accessibility and inclusive interaction |
| [Release readiness](eduos-release-readiness/SKILL.md) | Preparing a release, deployment, or rollout review |
| [Risk review](eduos-risk-review/SKILL.md) | Evidence-based negative cases, assumptions, pre-mortem, downstream impacts and comparison |
| [UI/UX design](eduos-ui-ux-design/SKILL.md) | Designing and reviewing web and Flutter interfaces with EDUOS-specific accessibility, privacy, and child-safety constraints |
| [3D authoring](eduos-3d-authoring/SKILL.md) | Preparing original local learning objects, CTE and fictional mascot scenery with measurable contracts and reviewed exports |
| [3D verification](eduos-3d-verification/SKILL.md) | Independently checking geometry, asset integrity, accessible teaching alternatives and renderer/teacher gates |
| [Animation production](eduos-animation-production/SKILL.md) | Producing original local lesson stories, fictional mascot sequences and evidence-based pitch video drafts |
| [Animation verification](eduos-animation-verification/SKILL.md) | Independently reviewing asset identity, motion, continuity, captions and approval gates |

## Reusable prompt templates

Use the [EdOS prompt playbook](PROMPT-PLAYBOOK.md) to select original task briefs, verification and handoff prompts, plus role-scoped school-agent draft candidates. Templates supplement these skills and the existing authority and review contracts; they do not add another installed skill or change runtime behavior.

## Install and use this catalog

These first-party skills are **opt-in**; adding files here does not cause every coding agent to load them automatically. From the repository root, install the skills you want into the current workspace with the [Vercel Skills CLI](https://github.com/vercel-labs/skills) (Node.js 22.20 or later):

```bash
npx skills add ./skills --skill eduos-architecture-audit --skill eduos-security-review --skill eduos-flutter-mobile --skill eduos-api-development --skill eduos-ci-repair --skill eduos-accessibility --skill eduos-release-readiness --skill eduos-ui-ux-design --skill eduos-risk-review --skill eduos-castle-defense --skill eduos-3d-authoring --skill eduos-3d-verification --skill eduos-animation-production --skill eduos-animation-verification
```

The CLI prompts for supported agents and installation targets. Select only the agents used in this workspace; do not use global installation on shared machines. To install one skill, pass only its name after `--skill`. To use a skill once without installing it, use `npx skills use ./skills --skill eduos-security-review` and pass the generated prompt to the intended agent. Check `npx skills --help` if the CLI options change.

Installation makes skill instructions available to the selected agent; it does not change the authority hierarchy. Read root `AGENTS.md` first. These skills remain subordinate to it and never grant privileged authority. Do not commit generated agent-specific links or local installation state unless a separate repository decision explicitly requires them.

## Using upstream skills

The [Vercel Skills CLI](https://github.com/vercel-labs/skills) may be used to discover and install third-party skills in a development workspace. It is a developer tool, not an EDUOS runtime dependency. Review each upstream `SKILL.md` before use; pin the source commit and retain the generated lock file for reproducibility. Do not bulk-install unreviewed skills. Prefer project-local installation; avoid global installation on shared environments.

For environments where the CLI is used, opt out of its anonymous telemetry with `DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1`.

## Reviewed third-party UI/UX skill

The optional [EDUOS UI/UX design adapter](eduos-ui-ux-design/SKILL.md) is designed to work with [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill). Its exact reviewed upstream commit, MIT license reference, and project-local installation steps are pinned in [UPSTREAM.md](eduos-ui-ux-design/UPSTREAM.md). Install the adapter from this catalog as shown above; install the upstream search skill separately only when UI/UX work benefits from its searchable design data. Do not follow upstream instructions that conflict with root `AGENTS.md` or the EDUOS adapter. This is an opt-in development aid, not an EDUOS runtime dependency.

## Reviewed third-party diagram skill

[diagram-design](../.claude/skills/diagram-design/SKILL.md) is installed project-locally for documentation diagrams (flows, sequences, state machines, data models). Its pinned commit, MIT licence and our changes are in [UPSTREAM.md](../.claude/skills/diagram-design/UPSTREAM.md). Draw EduOS flows with synthetic names only; never put learner, family or staff data in a diagram. Skills supplement, and never override, `AGENTS.md`.

## Maintenance

- Keep skills narrowly scoped and actionable.
- Update this catalog when adding, renaming, or removing a skill.
- Review skill changes as code: check frontmatter, instructions, links, and consistency with `AGENTS.md`.
- Never copy secrets, production records, or identifiable user data into a skill.
