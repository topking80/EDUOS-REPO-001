# GRAPH-02 — Sanitized Repository-Only Knowledge Graph Proof of Concept

**Date:** 2026-11-29  
**Candidate:** Graphify-Labs/graphify `v8`, pinned source commit `5d962d2da8a9d8f50d632aaa8686d63dcf2450ff`, package `graphifyy==0.9.123`  
**Prerequisite:** GRAPH-01 review is documented in `GRAPHIFY-SECURITY-REVIEW-2026-11-29.md` but remains incomplete / adoption hold. This runbook defines a bounded experiment; it does not waive GRAPH-01 or authorize adoption.

## 1. Purpose and scope

Test whether Graphify's deterministic code-only extraction can produce useful, source-traceable relationships across a sanitized EduOS engineering corpus.

Questions to answer:

1. Can it map selected API modules, database migrations, tests, and technical docs into a useful graph?
2. Can engineers trace a route, service, database table, migration, and tests without relying on generated semantic claims?
3. Are graph edges and file/line references accurate when checked against the actual source?
4. Is the output reproducible, bounded, and safe to keep as a disposable developer artifact?

This is an engineering evaluation only. It does not add Graphify to EduOS runtime, build, CI, deployment, EDEN, Master Control, or student-facing applications.

## 2. Hard safety boundary

The pilot must run in a disposable developer-controlled container or VM with:

- outbound network disabled at the container/VM network layer;
- no host Docker socket, privileged mode, host PID namespace, or broad host mounts;
- source snapshot mounted read-only;
- a separate, size-limited output mount;
- no credentials, environment secrets, SSH agents, cloud metadata access, or production credentials mounted;
- no access to PostgreSQL, Redis, production APIs, school networks, or connected applications;
- CPU, memory, process, disk, and wall-clock limits;
- package and dependency artifacts pre-staged from an approved internal cache and verified by SHA-256 before the no-egress run.

**Do not** run this against a live developer checkout or a production clone. Do not install Graphify hooks, Git hooks, editor/agent hooks, or auto-refresh integrations. Do not start MCP, especially HTTP/network MCP. Do not use URL ingestion, repository cloning, remote model providers, Gemini, cloud AI APIs, or semantic extraction.

## 3. Corpus construction and sanitization

Create a clean, detached source snapshot from an explicitly reviewed EduOS commit. Do not point Graphify at the original working tree.

### Include only

- selected first-party API/server source files;
- selected database schema and migration files;
- matching automated tests and fixtures that contain synthetic data only;
- technical architecture documents that have been reviewed for secrets and personal data;
- selected first-party web/mobile source needed for the traceability questions.

Use a written allowlist of exact directories and file extensions. Keep the first pass small enough for manual review.

### Exclude absolutely

- all `.env*`, credentials, certificates, private keys, tokens, signing material, and local config;
- all database exports, snapshots, backups, SQL dumps, production logs, telemetry, crash reports, and request traces;
- all student, guardian, teacher, employee, applicant, or other personal data, even if believed to be test data;
- uploaded files, images, videos, audio, documents, attachments, and user-generated content;
- generated build output, caches, package stores, `node_modules`, virtual environments, and compiled artifacts;
- Git metadata and history (`.git/`), untracked files, local agent settings, and developer home directories;
- third-party vendored source unless separately approved.

Run secret scanning and a manual file inventory on the sanitized snapshot before Graphify sees it. Any secret or personal-data hit is a stop condition; remove the file, rebuild the snapshot, and repeat the scan. Do not rely on Graphify's graph-output redaction as a substitute for corpus exclusion.

Record the source commit, allowlist, exclusion rules, file count, byte count, secret-scan tool/version, scan result, and reviewer approval in the experiment report. Do not commit the source snapshot or raw graph output to the EduOS repository.

## 4. Pinned and offline installation

Do not install from a floating branch or resolve dependencies during the pilot.

1. Obtain the exact Graphify release artifact and its dependency wheel set through an approved internal artifact process.
2. Verify the package version, source commit/release provenance, artifact hashes, and dependency lock against the GRAPH-01 evidence.
3. Generate a CycloneDX or SPDX SBOM and dependency-license inventory for the exact installed environment before execution.
4. Transfer only the verified wheelhouse into the isolated environment.
5. Install with package-index access disabled, using the approved wheelhouse only. Example shape (replace paths with the reviewed, verified locations):

```bash
python -m pip install --no-index --find-links=/opt/approved-wheelhouse \
  'graphifyy==0.9.123'
python -m pip check
python -m pip freeze --all > /tmp/graphify-poc-installed-packages.txt
```

If the exact wheel, dependency set, SBOM, or license review is not available, **do not install or run**. Do not use a network-enabled `pip install` as a workaround.

## 5. AST-only extraction

Graphify's upstream tests document `graphify extract --code-only` as the path that skips semantic extraction and succeeds without a model key. The initial run must use that exact mode; do not use the full `graphify <path>` skill pipeline.

Example command inside the isolated container:

```bash
graphify extract /input/eduos-sanitized \
  --code-only \
  --no-cluster \
  --output /output/graphify-ast
```

Before running, verify the installed CLI help for the pinned version confirms the arguments. Run with no model credentials in the environment, no MCP flag, no watch mode, and no provider configuration. Preserve the stdout/stderr, exit code, elapsed time, peak resource use, input inventory, and output inventory. A request for a model/provider, any attempted outbound connection, or unexpected file access is a stop condition.

The command is based on the upstream `tests/test_extract_code_only_cli.py` coverage for `graphify extract --code-only`, `--no-cluster`, and `--output`. See [the pinned upstream test](https://github.com/Graphify-Labs/graphify/blob/v8/tests/test_extract_code_only_cli.py).

## 6. Evaluation scenarios

Use a fixed, manually authored set of traceability questions. Examples:

1. Identify the API route and handler for a selected domain operation.
2. Trace the handler/service to the data-access layer and relevant table/model.
3. Identify the migrations that define or alter that table.
4. Identify tests that exercise the handler and relevant authorization behavior.
5. Trace references to a selected RLS policy or tenant-isolation boundary.
6. Identify import/dependency relationships for a selected module.
7. Identify cycles, disconnected clusters, and unexpected high-degree nodes.

The graph is only a navigation aid. Every answer must be independently checked against the source file and line range. The graph must not be used to declare an RLS policy secure, infer authorization from naming, or certify privacy/compliance.

## 7. Quality measurements

Record results for each scenario:

| Measure | Required evidence |
|---|---|
| Source traceability | Every returned node/edge has a real source file and valid line/range where supported |
| Precision | Correct relationships / all sampled relationships returned |
| Recall | Correct relationships returned / relationships manually known in the sample |
| False edges | Count and examples of incorrect inferred/structural relationships |
| Missing edges | Count and examples of expected relationships not found |
| Reproducibility | Repeat extraction from the same snapshot; compare stable IDs, node/edge counts, and output differences |
| Coverage | Included files vs files with extracted entities; explain unsupported languages/file types |
| Resource bounds | Runtime, peak memory, CPU, disk output, and process count |
| Safety | No egress, no model/provider invocation, no forbidden corpus files, no unexpected filesystem writes |

Manually inspect at least 30 sampled relationships across API, migration, test, and authorization paths, or all relationships if fewer than 30 are produced. Report numerator and denominator for precision/recall; do not substitute a qualitative statement.

## 8. Acceptance criteria

GRAPH-02 is successful only if all are true:

- the corpus was approved and secret-scanned before extraction;
- execution occurred in the documented disposable, no-egress environment;
- only the pinned verified package and approved dependencies were installed;
- the CLI ran in `--code-only` mode with no model, network, MCP, or hook activity;
- no excluded data or secret was present in the input or output;
- the same snapshot produces materially reproducible structural results;
- at least 30 sampled relationships (or all if fewer) are checked and precision/recall are reported;
- source paths/line references are accurate enough to help engineering review;
- all incorrect/misleading edges and unsupported-language gaps are documented;
- the graph remains a derived, untrusted index and is not made a source of truth.

**Suggested evaluation threshold:** at least 90% precision in the manually checked sample, with no fabricated source references and no false authorization/security conclusions. Recall is reported rather than used as a sole pass/fail threshold; important missing paths must be disclosed.

## 9. Stop conditions

Stop immediately and preserve logs if:

- any network egress is observed or attempted;
- any model/provider is invoked;
- the package hash, lock, SBOM, or license inventory differs from approval;
- any secret, credential, personal data, production record, or user upload appears in the corpus or output;
- the process accesses paths outside the read-only source snapshot and designated output/temp locations;
- the process exceeds resource limits or spawns unexpected subprocesses;
- the tool attempts to install hooks, alter agent settings, or start an MCP listener;
- source references are systematically wrong or results imply authorization without source evidence.

Do not retry by relaxing a control. Record the event and return to security review.

## 10. Deliverables

The experiment owner should create a separate, sanitized results report containing:

- source commit, allowlist, exclusions, corpus inventory, and approvals;
- package and wheel hashes, SBOM, dependency-license report, and install manifest;
- exact command, container/VM profile, network policy, and run logs;
- output inventory and graph size;
- manual traceability sample with source citations, precision/recall, and false/missing edges;
- reproducibility comparison and resource measurements;
- all stop conditions, deviations, limitations, and reviewer sign-off;
- recommendation: reject, repeat with changes, or proceed to GRAPH-03.

Keep raw graph files and source snapshot outside the repository unless a separate review explicitly approves a sanitized, non-sensitive artifact for version control.

## 11. Current status

**GRAPH-02: RUNBOOK PREPARED — EXECUTION NOT PERFORMED.**

This document is a safe execution plan, not evidence that Graphify was installed or run. No package was installed, no EduOS repository corpus was generated, no graph was built, and no tests/builds were run by this change.

GRAPH-01 remains incomplete and adoption hold. GRAPH-02 results cannot close GRAPH-01; the dependency/license/security evidence and findings must be resolved independently.

## 12. Upstream references

- [Graphify v8 code-only extraction test](https://github.com/Graphify-Labs/graphify/blob/v8/tests/test_extract_code_only_cli.py)
- [Graphify v8 CLI implementation](https://github.com/Graphify-Labs/graphify/blob/v8/graphify/cli.py)
- [Graphify v8 security policy](https://github.com/Graphify-Labs/graphify/blob/v8/SECURITY.md)
- [GRAPH-01 EduOS security review](GRAPHIFY-SECURITY-REVIEW-2026-11-29.md)
