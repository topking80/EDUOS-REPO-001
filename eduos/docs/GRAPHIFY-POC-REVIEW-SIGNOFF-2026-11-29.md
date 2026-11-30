# GRAPH-02 — Corpus Review and Snapshot Sign-off

**Companion:** [GRAPHIFY-POC-RUNBOOK-2026-11-29.md](GRAPHIFY-POC-RUNBOOK-2026-11-29.md)  
**Candidate manifest:** [GRAPHIFY-POC-CORPUS-ALLOWLIST-2026-11-29.md](GRAPHIFY-POC-CORPUS-ALLOWLIST-2026-11-29.md)

> **Blank template only.** No reviewer approval, secret scan, snapshot creation, package approval, or Graphify execution is represented by this file. Do not mark a gate complete without retaining its evidence in the approved restricted location.

## 1. Immutable inputs

- [ ] Source repository and commit verified: `topking80/EDUOS-REPO-001` / `73b24b42432e63fa18897403496f73605b514412`
- [ ] Candidate manifest matches the reviewed allowlist exactly (23 paths).
- [ ] Every candidate path exists at the source commit.
- [ ] No unreviewed manifest additions, substitutions, or path globs.
- [ ] Snapshot destination was newly created and empty.

**Manifest revision / blob SHA:**  
**Source commit actually used:**  
**Snapshot inventory SHA-256 digest:**  
**File count / total bytes:**

## 2. Primary reviewer — manual content review

Reviewer must inspect every candidate file at the immutable source commit, not rely only on filename, regex, or automated scanner output.

- [ ] Every file inspected in full.
- [ ] No credentials, tokens, keys, certificates, or secret values.
- [ ] No student, guardian, teacher, employee, or other personal data.
- [ ] No production records, operational secrets, incident details, or sensitive configuration.
- [ ] No uploads, user-generated content, logs, traces, dumps, backups, or media.
- [ ] Any unsafe candidate was excluded; the snapshot was rebuilt from a clean destination.
- [ ] Actual copied file list exactly matches the approved manifest after exclusions.

**Reviewer:**  
**Date (UTC):**  
**Files excluded and non-sensitive reason:**  
**Review evidence location (restricted):**  
**Decision:** PENDING / REJECTED / APPROVED FOR SECRET SCAN

## 3. Approved secret scan

- [ ] Scanner is approved for this corpus and environment.
- [ ] Scan ran against the completed snapshot, not just the source repository.
- [ ] Scanner completed successfully with no suppressed errors.
- [ ] Findings were reviewed; no secret values are copied into this sign-off or PR.
- [ ] Any positive or ambiguous finding caused the snapshot to be discarded and rebuilt.
- [ ] Machine-readable scan output and tool logs are retained in the approved restricted location.

**Scanner / version:**  
**Configuration or ruleset version:**  
**Command / execution reference:**  
**Run date (UTC):**  
**Exit status:**  
**Finding counts by severity:**  
**Evidence location (restricted):**  
**Decision:** PENDING / REJECTED / APPROVED FOR SECOND REVIEW

A zero-finding result is not proof that the corpus contains no personal or sensitive information. Manual review remains mandatory.

## 4. Independent second reviewer

- [ ] Independently checked source commit and exact manifest.
- [ ] Reviewed primary-review evidence and scanner results.
- [ ] Verified file inventory, per-file hashes, and snapshot digest.
- [ ] Confirmed exclusions and rebuilds, if any.
- [ ] Confirmed the snapshot contains only approved files and regular files (no symlinks).
- [ ] Confirmed no source history, credentials, local config, dependencies, fixtures, or unapproved content entered the snapshot.

**Second reviewer:**  
**Date (UTC):**  
**Evidence location (restricted):**  
**Decision:** PENDING / REJECTED / APPROVED SNAPSHOT FOR ISOLATED POC

## 5. Execution environment authorization

Complete only after Sections 1–4 are approved.

- [ ] Disposable, isolated container/VM created for this run.
- [ ] Outbound network blocked and independently verified.
- [ ] No credentials, cloud metadata, production API/database access, host Docker socket, privileged mode, or host PID namespace.
- [ ] Source mounted read-only; output and temporary paths separately mounted and size-limited.
- [ ] CPU, memory, process, disk, and time limits configured.
- [ ] Exact package artifact and dependency hashes approved.
- [ ] SBOM and third-party license inventory approved.
- [ ] Vulnerability scan and Bandit findings dispositioned under GRAPH-01.
- [ ] No model/provider credentials, MCP, URL ingestion, watch mode, hooks, or semantic extraction enabled.

**Environment image / immutable identifier:**  
**Network-denial verification evidence:**  
**Graphify package version and artifact SHA-256:**  
**Dependency/SBOM/license evidence location:**  
**GRAPH-01 approval reference:**  
**Execution owner:**  
**Approver:**  
**Decision:** PENDING / REJECTED / AUTHORIZED FOR AST-ONLY RUN

## 6. Final authorization

The POC may start only when all prior sections are approved and GRAPH-01's package/security prerequisites are satisfied. Any missing evidence means **NO-GO**.

**Final decision:** NO-GO / GO  
**Authorized source commit and snapshot digest:**  
**Authorized Graphify artifact digest:**  
**Approver and date (UTC):**  
**Restrictions / expiry / run identifier:**

## 7. Result and closure

After execution, complete the runbook's deliverables and quality measurements. Record the exact command, environment, logs, output inventory, manual edge sample, precision/recall, reproducibility, resource measurements, and any stop condition.

- [ ] Run report reviewed independently.
- [ ] No-egress and no-provider conditions verified from environment evidence.
- [ ] No forbidden data appeared in output.
- [ ] Graph remains a derived, untrusted engineering index.
- [ ] Recommendation recorded: REJECT / REPEAT / PROPOSE GRAPH-03.

**Results report reference:**  
**Independent reviewer:**  
**Decision and date (UTC):**

---

**Current status: TEMPLATE PREPARED — ALL APPROVAL FIELDS EMPTY.** This document does not authorize copying repository files or running Graphify. GRAPH-01 remains a separate prerequisite and adoption hold until its outstanding security and dependency evidence is resolved.
