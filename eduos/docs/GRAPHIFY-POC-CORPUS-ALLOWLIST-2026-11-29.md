# GRAPH-02 — Candidate Corpus Allowlist and Snapshot Checklist

**Companion to:** [GRAPHIFY-POC-RUNBOOK-2026-11-29.md](GRAPHIFY-POC-RUNBOOK-2026-11-29.md)  
**Repository baseline reviewed:** `main` at `73b24b42432e63fa18897403496f73605b514412`  
**Status:** Candidate file list prepared from the Git tree; **not yet approved, sanitized, scanned, or executed**.

## 1. Scope decision

Use one narrow, first-party code slice: the Student History / Time Capsule authorization and privacy path. This provides a useful cross-layer traceability sample (route modules → migrations → tests → security documentation) without ingesting the entire EduOS repository.

This allowlist is a starting manifest, not permission to copy the listed files automatically. A reviewer must inspect every candidate file at the selected commit for embedded secrets, personal information, production-like records, or other excluded content before creating the snapshot. If a file contains any such content, exclude it and record the omission; do not attempt to redact and reuse it in the first pass.

## 2. Exact candidate allowlist

All paths below were confirmed to exist in the reviewed `main` tree. This manifest was corrected after checking each path against the recursive Git tree; do not substitute similarly named files. Copy only these files, preserving their relative paths.

### First-party source

- `eduos/src/student-history-capsule-routes.js`
- `eduos/src/student-history-contribution-routes.js`
- `eduos/src/student-history-portfolio-routes.js`
- `eduos/src/student-history-teacher-routes.js`
- `eduos/src/history-privacy-routes.js`
- `eduos/src/media-delivery-authorization.js`

### Database migrations

- `eduos/db/083_timeline_authorization_foundation.sql`
- `eduos/db/086_student_history_time_capsule.sql`
- `eduos/db/087_student_history_guardian_contributions.sql`
- `eduos/db/088_student_history_relationship_rls.sql`
- `eduos/db/090_history_teacher_contributions.sql`
- `eduos/db/091_time_capsule_lifecycle.sql`
- `eduos/db/118_history_privacy_controls.sql`

### Tests — source code only

- `eduos/test/history-preservation.test.js`
- `eduos/test/integration/student-history-privacy.test.js`
- `eduos/test/integration/history-media.test.js`
- `eduos/test/integration/guardian-revocation.test.js`
- `eduos/test/integration/history-privacy.test.js`
- `eduos/test/integration/rls-coverage.test.js`

Test fixtures are **not** included by default. If a selected test imports a fixture, inspect it independently and add it only through a separately reviewed allowlist amendment; synthetic-looking data must not be presumed synthetic.

### Technical documentation

- `eduos/docs/API-ROUTE-INVENTORY.md`
- `eduos/README-32.0.51-TENANT-ISOLATION-CONTRACT.md`
- `eduos/docs/AI-PRIVACY-GOVERNANCE.md`
- `docs/TIME-CAPSULE-THREAT-MODEL.md`

Documentation is included only after manual content review. Exclude any document containing incident details, real identifiers, operational secrets, or production-specific configuration.

## 3. Explicit denylist

Do not copy any other repository content. In particular, exclude:

- the entire `.git/` directory, commit history, refs, tags, and untracked working-tree files;
- every `.env`, `.env.*`, credential, key, certificate, token, signing file, local configuration, or secret store;
- all database data, exports, dumps, backups, snapshots, production logs, telemetry, traces, crash reports, and audit-event payloads;
- all uploads, media, attachments, student/guardian/teacher/employee records, user-generated content, and real or potentially real personal data;
- all package manifests/lockfiles and dependency caches for this initial source-only graph (dependency inventory is a separate GRAPH-01 deliverable);
- `node_modules/`, virtual environments, build output, generated files, caches, coverage output, compiled artifacts, and temporary files;
- local IDE, agent, MCP, Git hook, and developer-home configuration;
- vendored or third-party code, generated API clients, and copied external repositories.

Do not use broad globs such as `eduos/**` or `eduos/test/**`. The snapshot builder must fail closed if it encounters a path not listed in Section 2.

## 4. Snapshot construction checklist

Perform these steps in the disposable, no-egress environment described in the runbook, or prepare the snapshot in a controlled staging area and transfer it into that environment through the approved process.

- [ ] Confirm the source commit is exactly `73b24b42432e63fa18897403496f73605b514412`, or record a separately reviewed replacement commit and revalidate every path.
- [ ] Check out a clean detached source tree; do not use a developer working directory.
- [ ] Create a new empty destination directory.
- [ ] Copy only the exact Section 2 paths while preserving relative paths.
- [ ] Verify every allowlisted path exists and is a regular file; fail if missing, symlinked, or unexpected.
- [ ] Verify the destination contains no path outside the exact manifest.
- [ ] Inventory file count, total bytes, file types, and SHA-256 per file.
- [ ] Manually inspect all copied files for secrets, identifiers, personal data, production values, and sensitive operational details.
- [ ] Run an approved secret scanner against the destination and retain tool/version and machine-readable results outside the corpus.
- [ ] Have a second reviewer inspect the manifest, inventory, and scan findings.
- [ ] If any secret or personal-data finding occurs, discard the entire snapshot, revise the allowlist, rebuild from clean source, and repeat every check.
- [ ] Mount the approved snapshot read-only for Graphify; mount output separately with a strict size limit.
- [ ] Record reviewer approval and snapshot digest before Graphify execution.

**No scan has been run and no reviewer approval is implied by this document.**

## 5. Traceability questions for this corpus

Use these fixed questions during the manual evaluation:

1. Which selected route modules expose Student History / Time Capsule operations?
2. Which authorization and media-delivery helpers do those route modules import or call?
3. Which migrations establish the timeline, guardian-contribution, relationship-RLS, teacher-contribution, lifecycle, and privacy-control schema?
4. Which tests exercise privacy, media, preservation, guardian revocation, and RLS behavior?
5. Can a reviewer trace a route → helper → migration → test relationship to real source paths and line ranges?
6. Which relevant relationships are absent because the corpus intentionally omits server bootstrap, shared auth modules, package manifests, fixtures, or other dependencies?

The final question is important: a graph built from this bounded slice is necessarily incomplete. Do not interpret missing edges as missing controls in the actual application.

## 6. Reporting requirements

Attach the following to the GRAPH-02 results report:

- source commit and immutable snapshot digest;
- this exact allowlist version and any approved amendments;
- per-file hashes, file count, byte count, and file-type inventory;
- secret-scan tool/version, results, and reviewer sign-off (do not put secret values in the report);
- any excluded file and reason, without copying its sensitive content;
- graph coverage gaps caused by this narrow scope;
- manual edge sample and precision/recall calculations required by the runbook.

Keep the snapshot and raw graph output outside the EduOS repository. Commit only a separately reviewed, sanitized results report if a later review explicitly approves it.

## 7. Current status

**Candidate allowlist prepared — snapshot not built.** All listed paths were checked for existence against the reviewed Git tree. A lightweight pattern scan of fetched source found no email-like strings, private-key markers, credential literals, or phone-like strings in the selected files; this is not a secret scan, PII review, or approval. No source files were copied, installed, or executed as part of preparing this manifest. Manual review and an approved secret scan are still required. GRAPH-01 remains incomplete / adoption hold. This document does not authorize Graphify adoption or use of any student, family, production, or uploaded data.
