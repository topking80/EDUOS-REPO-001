# EduOS Best-Practices Implementation Roadmap

**Plan date:** 2026-11-29  
**Target branch:** `main`  
**Status:** Proposed implementation roadmap; not a release certification  
**Scope:** Engineering process, security, privacy, UI/UX, AI, offline-first services, external capability integrations, and production delivery across EduOS web/PWA, Flutter, EDEN, federation, and role applications.

## 1. Objective

Convert the best practices evaluated during the November 2026 repository and open-source reviews into an incremental, testable implementation program. Adopt proven patterns, not entire external products by default. EduOS remains the system of record and the authority for identity, school membership, permissions, student records, consent, retention, and audit.

This roadmap is an implementation plan, not evidence that any work package is complete. Before each implementation PR, inspect current `main`, existing open PRs, and the relevant subsystem so work is not duplicated or based on stale branches.

## 2. Non-negotiable guardrails

1. Preserve district, school, homeschool-family, and private-school isolation. Enforce authorization server-side and through forced PostgreSQL RLS.
2. Use the non-owner runtime database role without `BYPASSRLS`; grant only required tables, columns, and functions.
3. Keep clinical/health records behind the separately governed Health Office service and its dedicated access model.
4. Do not introduce GPS, device-location collection, background location, geofencing, live bus tracking, GPS-derived ETAs, or route histories. Transport remains static-route and manual-check-in based.
5. Do not send student data, audio, media, prompts, or district secrets to external AI or vendors unless explicitly approved through district policy and data-flow review. No consumer AI accounts for student work.
6. No automatic grade, discipline, attendance, student-transfer, custody, or safety decisions. Human authority and review remain explicit.
7. Treat generated transcripts, AI outputs, imported content, and external service results as untrusted drafts until validated by an authorized person.
8. No compliance claim by assertion. Record evidence and obtain qualified legal/accessibility review where needed.
9. External projects are replaceable capabilities behind EduOS authorization, not alternate systems of record.
10. Minimal changes must never remove security, privacy, validation, accessibility, error handling, audit, or resilience safeguards.

## 3. Delivery strategy and dependencies

Use small PRs, one coherent work package per PR, all new branches based on current `main`. Keep documentation, architecture decisions, and implementation separate where that improves reviewability.

The documentation dependencies recorded at plan creation have since been reconciled: PRs #275, #276, and #277 are merged into `main` in order (#275 → #276 → #277). Treat their findings as research inputs, then revalidate current code, licenses, dependencies, security advisories, and data flows before implementation.

The 2026-11-28 roadmap status records the security-closure phase as largely complete, with guardian custody verification still open, and OPS-02/OPS-03 still outstanding. Revalidate those items against current code and CI before marking them complete.

## 4. Phased implementation roadmap

### Phase 0 — Establish the implementation baseline (P0)

**Purpose:** Make one reliable, current plan from the existing audits and active work.

- BP-00.1 Reconcile open PRs, branches, and merged commits against `main`; identify duplicate, stale, or dependent work.
- BP-00.2 Revalidate the 2026-11-28 roadmap status, including guardian custody verification, OPS-02 optional-integration CI, and OPS-03 authorized staging scan.
- BP-00.3 Publish a capability inventory for each app/service: owner, maturity, platform, data classification, dependencies, tests, deployment, support, and release state.
- BP-00.4 Link existing work packages rather than creating duplicates: ENG, UI, IMP, OSS, SPEECH, EDEN, app-production, and federation initiatives.
- BP-00.5 Define evidence rules: no status marked complete without a merged change or current reproducible test/operational evidence.

**Exit evidence:** reconciled PR/branch ledger; updated roadmap status; every P0/P1 item has an owner, dependency, acceptance test, and release gate.

### Phase 1 — Engineering standards and secure delivery (P0)

Adopt the useful Ponytail practices as EduOS-owned guidance; do not install agent hooks wholesale.

- BP-01.1 / ENG-01 Minimal-change standard: reuse existing patterns, avoid unjustified dependencies/services/abstractions, and keep PRs focused. Explicitly preserve security and accessibility.
- BP-01.2 / ENG-02 Repeatable repository audit template: severity, file/line, exploit or failure scenario, evidence, affected roles/tenants, remediation, and regression test.
- BP-01.3 / ENG-03 PR review standard: trace callers and data flows; assess regressions; list tests, migration/rollback effects, and unverified areas.
- BP-01.4 / ENG-04 Agent-hook and tool security inventory: inspect process execution, filesystem/network access, credentials, telemetry, and prompt/data exposure. Prohibit unreviewed hooks in production containers, school nodes, and CI runners.
- BP-01.5 / ENG-05 Decide whether local developer metrics are useful. If adopted, opt-in and local-only; never collect source code, student data, prompts, or transcript contents.
- BP-01.6 Strengthen CI gates for migrations, RLS coverage, runtime-role integration tests, secrets, dependency/SBOM, CodeQL, container scanning, accessibility, and Flutter analysis.
- BP-01.7 Require reproducible test evidence and distinguish tests actually run from checks merely configured.
- BP-01.8 / GRAPH-01 Complete Graphify license, dependency/SBOM, security, and data-flow review before any use; verify the mixed Apache-2.0/MIT provenance and dependency obligations.
- BP-01.9 / GRAPH-02 Run a sanitized, developer-only Graphify proof of concept on repository source and approved technical documentation. Exclude secrets, environment files, logs, database dumps, production records, student/family content, uploaded media, and local credentials. Prefer AST-only extraction or an approved local/private model.
- BP-01.10 / GRAPH-03 Map API routes, services, database tables, migrations, and tests to support engineering impact analysis.
- BP-01.11 / GRAPH-04 Evaluate RLS and authorization dependency mapping as a review aid; verify every finding against source code and runtime-role tests. The graph is never proof that access control is correct.
- BP-01.12 / GRAPH-05 Map EDEN and Master Control architecture relationships using approved technical sources only.
- BP-01.13 / GRAPH-06 Generate an internal engineering wiki and architecture reports from reviewed source references; label generated content as derived and potentially stale.
- BP-01.14 / GRAPH-07 Evaluate local stdio MCP for developer workflows only. Keep HTTP/network MCP disabled; no student-facing MCP, no school-node or production deployment, and no unreviewed agent/git hooks.
- BP-01.15 / GRAPH-08 Define incremental updates, rebuild triggers, provenance, and stale-graph detection.
- BP-01.16 / GRAPH-09 Evaluate CI change-impact summaries only after the local proof of concept; use pinned tooling, bounded permissions, offline execution where feasible, and synthetic fixtures.
- BP-01.17 / GRAPH-10 Defer any district-approved operational knowledge-graph service to a separate architecture and privacy review (P2); it is not part of the developer-tool pilot.

**Exit evidence:** contributor/agent guidance, audit template, PR template, hook review register, and green required CI checks on a reviewed PR. Graphify pilot exit evidence: documented license/SBOM and threat review; sanitized input inventory; local-only execution; source-linked graph results; stale-data behavior; no secrets or student data; reproducible evaluation against manually verified code paths.

### Phase 2 — Close security and privacy gaps (P0 release gate)

- BP-02.1 Verify guardian custody/authority changes, invitation activation, revocation, and restored access against real authorization state.
- BP-02.2 Re-run cross-district, cross-school, cross-family, private-school, homeschool, stale-session, revoked-user, and IDOR tests.
- BP-02.3 Re-audit every table, join, attachment, export, search endpoint, background worker, webhook, and integration for forced RLS and least privilege.
- BP-02.4 Verify grade-release and assignment-submission privacy with the PostgreSQL runtime role, including negative tests.
- BP-02.5 Validate media scanning, delivery-time consent, withdrawal, signed URL expiry, retention, legal holds, and audit events.
- BP-02.6 Complete route inventory, CSRF/session-order checks, rate-limit placement, privileged-function grants, and no-store behavior for sensitive responses.
- BP-02.7 Complete OPS-02 optional-integrations-absent CI and OPS-03 authorized staging-only scan under a signed scope.
- BP-02.8 Threat-model federation, EDEN synchronization, safety, transportation, Time Capsule, and Health Office boundaries independently.

**Exit evidence:** no unresolved P0 security/privacy defects; current negative tests run as the non-owner runtime role; high-risk exceptions documented with owner, expiry, and explicit approval.

### Phase 3 — Unified EduOS design system and accessible interfaces (P1)

Use REI Cedar and its tokens as design-system references, Hallmark as a theme-generation and visual QA reference, Impeccable as a controlled audit reference, and Diagram Design for branded diagrams. Do not import Vue components into the React app or adopt external styles that conflict with EduOS governance.

- BP-03.1 / UI-01 Define EduOS-owned design governance, component conventions, typography, spacing, semantic colors, density, motion, and content hierarchy.
- BP-03.2 / UI-02 Build the school/district theme generator on approved semantic tokens. District-locked tokens override school choices; private-school and homeschool contexts receive scoped themes.
- BP-03.3 / UI-03 Establish responsive and accessibility checks for web/PWA and Flutter: keyboard/focus, screen readers, contrast, reduced motion, text scaling, touch targets, and narrow/wide layouts.
- BP-03.4 / IMP-04 Add a Flutter-native audit checklist for accessibility, performance, appearance/theming, platform conformance, and adaptivity.
- BP-03.5 / IMP-05 Evaluate a pinned, offline-only design detector in CI using synthetic fixtures; no telemetry or student data.
- BP-03.6 / UI-04 Add visual review and redesign rules that preserve routes, form fields, validation, handlers, permissions, and existing workflows.
- BP-03.7 Adopt a consistent diagram language for federation, EDEN topology, data flows, and operations. Keep source diagrams diff-friendly (for example Mermaid) and export accessible SVG where useful.
- BP-03.8 Audit all role apps against the same design tokens while preserving role-specific information architecture.

**Exit evidence:** versioned design tokens and component guidance; school theme tests; web and Flutter accessibility reports; visual regression fixtures; diagrams with source and accessible exports.

### Phase 4 — Complete core role workflows (P1)

Deliver complete operational journeys rather than disconnected screens. Follow the existing App Production Plan and the three role-app audits.

- BP-04.1 Teacher Daily Operations Hub: daily schedule, class rosters, lesson/assignment workflow, grading and return controls, attendance, communication, substitute/coverage, resources, and consent-aware media.
- BP-04.2 Parent/guardian hub: child-scoped progress, schedules, attendance, communication, consent, and clear custody/authority visibility.
- BP-04.3 Student hub: learning plan, assignments, approved resources, progress, portfolio, and age-appropriate accessible navigation.
- BP-04.4 Principal/VP command center: school-scoped operations, staffing, approvals, exceptions, and audit-ready escalations.
- BP-04.5 Homeschool hub: family-controlled learning plans, attendance, work samples, reading, progress, and co-op boundaries.
- BP-04.6 Private-school hub: verified school/campus context, admissions, classes, attendance, report cards, tuition, and communications with financial dual control.
- BP-04.7 Maintenance and facilities: request-to-close lifecycle, asset inventory, inspections, preventive maintenance, and offline retry.
- BP-04.8 Transport: assigned static routes/stops, manual rider check-ins, run state, exceptions, and offline-safe replay protection; no GPS.
- BP-04.9 Nurse remains an operational shell until Health Office clinical architecture, permissions, audit, legal, and clinical review gates are passed.
- BP-04.10 SRO remains narrow and school-scoped; do not expand into dispatch, police CAD/RMS, or unrestricted student records.

**Exit evidence:** end-to-end role workflows, role/tenant negative tests, web and Flutter parity where required, accessibility review, and operational support documentation.

### Phase 5 — Governed external capabilities (P1; one capability at a time)

Use external software only after license, dependency, security, privacy, deployment, and exit-plan review. EduOS owns identity, authorization, student records, assignment links, storage policy, and audit.

- BP-05.1 Kolibri: controlled EDEN/offline-learning technical spike; prove identity mapping, content entitlements, progress reconciliation, and content-license handling.
- BP-05.2 BigBlueButton versus Jitsi: choose one governed meeting architecture after capacity, accessibility, moderation, recording-consent, retention, and license review. Do not run duplicate meeting platforms without a use-case split.
- BP-05.3 Keycloak: identity-federation comparison only. No replacement of EduOS identity or authorization without a formal architecture decision and rollback plan.
- BP-05.4 Koha: library interoperability only if native library workflows are insufficient.
- BP-05.5 Snipe-IT: asset-workflow reference only pending AGPL and deployment review; avoid creating a second authoritative asset register.
- BP-05.6 Frappe Education/RosarioSIS: workflow and data-model references, not a second SIS. GPL obligations reviewed before any code reuse.
- BP-05.7 OpenMAIC: isolated learning-engine pilot using synthetic data; tenant auth before persistence, no anonymous fallback, isolated sandboxes, quotas, egress lockdown, teacher approval, and provider controls.
- BP-05.8 Text-to-CAD: supervised STEM/CTE proof of concept in a disposable isolated runner with synthetic files, strict learner isolation, file scanning, quotas, and human safety review. No physical fabrication in the initial pilot.
- BP-05.9 Storytold Craft apps: watch WordCraft/PdfCraft/CADCraft for stable releases; do not adopt ArtCraft's external AI-provider pattern. Evaluate each package/license and its dependencies before any pilot.
- BP-05.10 Reject the Omni-HuB/Jitsi Android prototype as a production dependency; if meetings are selected, use the centrally governed meeting service rather than public meeting rooms or an unmanaged app.

**Exit evidence:** architecture decision record per selected capability; license/SBOM and threat model; data-flow diagram; tenant isolation tests; deployment/rollback plan; named service owner; pilot exit criteria.

### Phase 6 — Speech and accessibility platform (P0 design, P1 pilot)

Whisper is a candidate transcription engine, not a decision system or an end-user speech platform by itself.

- BP-06.1 / SPEECH-01 Design a district-hosted Speech Service with authentication, consent, queues, media storage, access control, retention, audit, and review.
- BP-06.2 / SPEECH-08 Define recording consent, no always-on listening, access scopes, retention, deletion/legal hold, and state-law review before implementation.
- BP-06.3 / SPEECH-02 Evaluate local Whisper inference and alternatives; record model size, hardware, latency, language and accent accuracy, and CPU/EDEN feasibility.
- BP-06.4 / SPEECH-10 Establish per-language accuracy and safety thresholds before offering a language.
- BP-06.5 Pilot staff dictation and approved lesson-media captions with human correction/review.
- BP-06.6 Add learner speech-to-text only as an accessibility/accommodation workflow with appropriate family/student consent and district controls.
- BP-06.7 Evaluate EDEN offline inference and translation drafts after the first pilot.
- BP-06.8 No speaker identification, voiceprints, emotion/personality inference, attendance, grading, discipline, or other consequential decisions from voice/transcripts. No external transcription provider by default.

**Exit evidence:** approved service design and consent model; local-only prototype; language benchmark; human-review UX; retention and deletion tests; no outbound network calls by default.

### Phase 7 — EDEN, federation, and offline resilience (P1)

- BP-07.1 Define signed node identity, device enrollment, key rotation, revocation, and node recovery.
- BP-07.2 Specify sync ownership, event provenance, idempotency, conflict resolution, replay protection, queue limits, and recovery after long outages.
- BP-07.3 Verify local authentication and authorization behavior during WAN loss; cached access must expire and respect revocation policy.
- BP-07.4 Keep policy distribution signed and versioned; enforce aggregate-only federation egress by default.
- BP-07.5 Validate offline media, content rights, local storage quotas, encryption, backups, restore, and secure deletion.
- BP-07.6 Run outage, clock-skew, partial-sync, power-loss, corrupted-queue, and failback drills on supported hardware.
- BP-07.7 Evaluate Kolibri and local speech only as replaceable services with documented resource envelopes.

**Exit evidence:** repeatable node provisioning; signed policy verification; sync/recovery test suite; hardware qualification matrix; measured offline and failback behavior.

### Phase 8 — Production operations and release gates (P0/P1)

- BP-08.1 Maintain app-by-app production readiness; a green demo or one passing suite does not certify the platform.
- BP-08.2 Define staging/pilot/production parity, secrets management, migration order, rollback/forward-fix, backup and restore, and disaster recovery.
- BP-08.3 Add structured logs, metrics, traces, alert ownership, privacy-safe diagnostics, and incident runbooks.
- BP-08.4 Define support ownership, escalation, vulnerability response, dependency patch SLAs, and release communication.
- BP-08.5 Run load, concurrency, accessibility, browser/device, offline, and restore tests per app.
- BP-08.6 Pilot by district/school cohort with explicit entry/exit criteria and a rollback decision owner.
- BP-08.7 Publish release notes and a signed capability matrix showing what is live, pilot-only, disabled, or not implemented.

**Exit evidence:** app-specific release checklist; signed go/no-go; tested recovery; monitoring and support owner; no unresolved release-blocking P0/P1 findings.

## 5. Prioritization

| Priority | Work | Reason |
|---|---|---|
| P0 now | BP-00 baseline and PR reconciliation | Prevent duplicate or stale implementation |
| P0 now | BP-01 engineering standards and CI evidence | Make every subsequent change safer and reviewable |
| P0 controlled | GRAPH-01 to GRAPH-04 sanitized local knowledge-graph pilot | Improve engineering traceability without exposing student or production data |
| P0 now | BP-02 remaining privacy/security verification | Release blocker |
| P0 design | BP-06 speech service and consent architecture | Prevent unsafe audio collection or vendor egress |
| P1 next | BP-03 design system/accessibility | Establish consistent, accessible foundations |
| P1 next | BP-04 role workflow completion | Complete the core operating system |
| P1 controlled | BP-05 external capability pilots | Add value without duplicating systems of record |
| P1 controlled | BP-07 EDEN/federation resilience | Verify local continuity and governed exchange |
| P0/P1 ongoing | BP-08 operations and release readiness | Ensure sustainable production support |

## 6. PR execution rules

Every implementation PR must state:

- The exact work-package ID(s) and one measurable outcome.
- Apps, services, routes, endpoints, migrations, tables, and authorization rules affected.
- Tenant/school/family boundaries and negative tests.
- Tests actually run, results, and checks not run.
- Accessibility, offline, observability, and rollback impact.
- External dependencies, licenses, SBOM changes, data flows, and telemetry.
- Release dependencies and explicit out-of-scope items.

Do not combine unrelated work packages merely to reduce PR count. Do not create a branch from a feature branch unless the PR is an explicitly documented dependency chain. New independent work starts from current `main`.

## 7. Definition of done

A work package is complete only when:

1. Its code and documentation are merged into `main`.
2. Required CI checks pass on the merge commit.
3. Security-sensitive behavior has focused positive and negative tests, using the real PostgreSQL runtime role where relevant.
4. Authorization, tenant boundaries, consent, retention, and audit behavior are verified.
5. Web and Flutter behavior is tested where both platforms are in scope.
6. Accessibility and offline behavior are tested where applicable.
7. Deployment, monitoring, support, and rollback ownership are documented.
8. The roadmap status links the merged PR and its evidence.

A research assessment, open PR, design mockup, or passing unit test alone does not satisfy completion.

## 8. Explicit non-adoption decisions

- Do not wholesale import external SIS, identity, meeting, or learning platforms.
- Do not import Vue-only REI Cedar components into the React UI; use design-system patterns and independently governed tokens.
- Do not enable Impeccable live mode, unreviewed agent hooks, or telemetry-connected design workflows.
- Do not enable third-party AI providers for student data by default.
- Do not deploy student-facing MCP or unrestricted local agent execution.
- Do not deploy Graphify to production, EDEN school nodes, or learner devices; do not ingest student/family records, uploads, logs, secrets, or production data.
- Do not expose Graphify over HTTP/network MCP or install unreviewed Graphify hooks; do not treat its derived graph as an authorization source or security certification.
- Do not send EduOS source or documentation to an external semantic-model provider without explicit security, privacy, and district approval.
- Do not adopt the Omni-HuB prototype or public Jitsi rooms as a school meeting system.
- Do not enable ArtCraft's consumer-account AI provider integrations.
- Do not enable physical CAD fabrication from the initial Text-to-CAD pilot.
- Do not add GPS or background location to transportation workflows.

## 9. Related repository plans and evaluations

This roadmap is an implementation index and does not replace the existing documents:

- `eduos/docs/APP-PRODUCTION-PLAN-2026-11-27.md`
- `eduos/docs/ROADMAP-STATUS-2026-11-28.md`
- `eduos/docs/EXTERNAL-OPEN-SOURCE-CAPABILITY-EVALUATION-2026-11-27.md`
- `docs/RUFLO-BUGHUNTER-CAPABILITY-AUDIT.md`
- `docs/HEALTH-OFFICE-ARCHITECTURE.md`
- Existing ENG, UI, IMP, OSS, SPEECH, EDEN, federation, and role-app work packages referenced by those plans.

External evaluations are research inputs. Recheck repository state, release version, license, dependencies, security advisories, and data flows before implementation.
