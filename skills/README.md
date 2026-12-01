# EDUOS Agent Skills

This directory contains first-party, task-focused guidance for AI coding agents working in EDUOS.

## Authority and safety

- The repository-root `AGENTS.md` remains the governing engineering and safety standard. These skills supplement it and never override it.
- Read `AGENTS.md` and the relevant `eduos/docs/ENG-*` requirements before changing code.
- Use synthetic or sanitized fixtures only. Never place student, family, staff, or other personal data in prompts, examples, logs, or test fixtures.
- Do not weaken tenant isolation, forced row-level security, authorization, consent, retention, auditability, validation, CSRF protections, or accessibility.
- Do not implement prohibited capabilities listed in `AGENTS.md`, including facial recognition, real-time tracking of named minors or bus drivers, behavioral threat-scoring, or individual predictive profiling of minors.
- Skills do not grant authority to merge pull requests, deploy, change access, export data, or perform other privileged actions. Obtain explicit human authorization through the normal workflow.
- Prefer the smallest complete change, branch from `main`, keep one roadmap item per PR, and report only checks actually run.

## Catalog

| Skill | Use when |
|---|---|
| [Architecture audit](eduos-architecture-audit/SKILL.md) | Reviewing boundaries, dependencies, data flows, and cross-app impact |
| [Security review](eduos-security-review/SKILL.md) | Reviewing privacy, authorization, tenant isolation, and sensitive data |
| [Flutter mobile](eduos-flutter-mobile/SKILL.md) | Changing Flutter apps or shared mobile code |
| [API development](eduos-api-development/SKILL.md) | Adding or changing backend routes, services, or contracts |
| [CI repair](eduos-ci-repair/SKILL.md) | Diagnosing and fixing failing GitHub Actions checks |
| [Accessibility](eduos-accessibility/SKILL.md) | Reviewing web/mobile accessibility and inclusive interaction |
| [Release readiness](eduos-release-readiness/SKILL.md) | Preparing a release, deployment, or rollout review |

## Using upstream skills

The [Vercel Skills CLI](https://github.com/vercel-labs/skills) may be used to discover and install third-party skills in a development workspace. It is a developer tool, not an EDUOS runtime dependency. Review each upstream `SKILL.md` before use; pin the source commit and retain the generated lock file for reproducibility. Do not bulk-install unreviewed skills. Prefer project-local installation; avoid global installation on shared environments.

For environments where the CLI is used, opt out of its anonymous telemetry with `DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1`.

## Maintenance

- Keep skills narrowly scoped and actionable.
- Update this catalog when adding, renaming, or removing a skill.
- Review skill changes as code: check frontmatter, instructions, links, and consistency with `AGENTS.md`.
- Never copy secrets, production records, or identifiable user data into a skill.
