---
name: eduos-architecture-audit
description: Audit EDUOS architecture, boundaries, dependencies, and cross-application changes while preserving governing requirements.
---

# EDUOS architecture audit

1. Read repository-root `AGENTS.md` and relevant requirements/roadmap documents before analysis.
2. Map the affected applications, services, APIs, data stores, roles, and trust boundaries.
   For a PR, the optional local `eduos/tools/software-inspector/pr-walkthrough.js` report maps two exact commits with evidence links and literal changed-file imports. Follow its README; it is not runtime tracing, test coverage or review approval.
3. Trace ownership and data flow; identify duplicate sources of truth and hidden coupling.
4. Check tenant/school boundaries, forced RLS, audit events, retention, consent, and integration contracts.
5. Prefer existing patterns and the smallest complete change. Avoid speculative rewrites and unrelated cleanup.
6. For cross-app or ambiguous requirements, document assumptions and resolve them against the requirements process before implementation.
7. Report findings by severity with file/line references, impact, and a testable remediation. Do not claim validation that was not run.
