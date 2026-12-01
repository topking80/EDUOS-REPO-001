---
name: eduos-ui-ux-design
description: Design, implement, and review EDUOS web and Flutter interfaces using pinned UI UX Pro Max guidance while preserving EDUOS accessibility, privacy, role, and safety requirements.
---

# EDUOS UI/UX design

Use this skill only for visual and interaction work: pages, navigation, components, responsive layouts, typography, color, design tokens, charts, and accessibility-focused interface reviews. It supplements root `AGENTS.md`; it never overrides it.

## Required order

1. Read repository-root `AGENTS.md` first and follow its authority and safety rules.
2. Inspect the target app, existing design tokens, component library, routes, platform conventions, and relevant tests before proposing changes. Detect the actual stack; do not assume one.
3. If the pinned upstream UI UX Pro Max skill is installed at `.claude/skills/ui-ux-pro-max/SKILL.md` (or the equivalent path selected for the current agent), read it and use its local search data as design guidance. The pinned source and installation procedure are recorded in `UPSTREAM.md`.
4. Select the smallest relevant search: a design-system query for a new product-wide visual direction, one UX/style domain for a focused issue, or the detected stack for implementation guidance. Verify the result is relevant before applying it. Treat recommendations as advisory, not authoritative.
5. Map recommendations onto existing semantic tokens and components. Do not create a parallel design system or rewrite unrelated screens.
6. Implement one coherent vertical slice, preserving business logic, API contracts, authorization, data flows, and role-specific navigation.
7. Verify responsive behavior, keyboard and screen-reader operation, focus visibility, contrast, text scaling, reduced motion, loading/empty/error states, and touch targets. Add or update focused tests and report exactly what was and was not run.

## EDUOS-specific design constraints

- The product serves children, families, educators, and school staff. Design for clarity, predictability, dignity, and age-appropriate comprehension; do not use manipulative engagement loops, streak pressure, shame, public student rankings, or coercive gamification.
- Never place real student, family, or staff information in prompts, search queries, generated examples, screenshots, logs, or fixtures. Use synthetic or sanitized content only.
- Do not add facial recognition, voiceprints/speaker identification, named-minor location tracking, behavioral threat scoring, or individual predictive profiling of minors.
- Never expose information across district, school, family, or role boundaries. Client-side visibility is not authorization; preserve server-enforced access controls and tenant isolation.
- Keep accessibility requirements from `AGENTS.md` and the existing app standards. Do not treat a generic upstream checklist as proof of conformance or make compliance claims without evidence.
- Prefer native platform patterns. For Flutter, follow the existing theme, navigation, state management, and widget conventions. For the web app, use existing components and styling conventions.
- Do not introduce runtime dependencies, analytics, external fonts, remote assets, or third-party data sharing solely to match a visual recommendation. Ask for approval when a material dependency or external service is genuinely needed.
- Keep motion purposeful and optional; respect reduced-motion preferences and avoid animation that delays essential tasks.
- Charts and status indicators must not rely on color alone. Provide labels, legends, accessible names, and useful empty/error states.

## Scope and authority

This is a UI/UX skill, not authorization to change backend behavior, student-data policy, roles, permissions, retention, consent, or deployment configuration. Escalate cross-boundary requirements through the repository's ENG-04/ENG-05 process. Human approval remains required for privileged actions, merges, and deployments.
