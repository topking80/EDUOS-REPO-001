# Graphify GRAPH-01 — License, Dependency, Security and Data-Flow Review

**Review date:** 2026-11-29  
**Reviewed project:** [Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify)  
**Reviewed ref:** `v8`  
**Reviewed commit:** `5d962d2da8a9d8f50d632aaa8686d63dcf2450ff` (unsigned according to GitHub commit verification metadata)  
**Package version:** `graphifyy 0.9.123`  
**EduOS work package:** GRAPH-01  
**Review type:** Static source/configuration review plus inspection of the upstream CI run and logs. No code was imported into EduOS.

## 1. Decision

**Disposition: conditional developer-only evaluation; not approved for general adoption.**

The current source has useful local-first properties, a committed dependency lock, SSRF protections for explicit URL ingestion, and a local stdio MCP mode. However, the security pipeline does not currently provide a clean security gate. The Bandit job reported unresolved findings, and pip-audit failed before it could produce a dependency vulnerability result. The project also has no checked-in generated SBOM or complete dependency-license report in the reviewed tree.

For EduOS, GRAPH-01 is **not complete** until the outstanding evidence in §8 is produced. A tightly scoped GRAPH-02 proof of concept may proceed only with a sanitized repository-only corpus, AST-only extraction or an approved local model, outbound network blocked, and no hooks or network MCP.

This is an engineering risk assessment, not a legal opinion, penetration test, or certification.

## 2. License and provenance review

### 2.1 Project license

The reviewed `v8` tree contains:

- `LICENSE`: Apache License 2.0.
- `LICENSE-MIT`: MIT License, copyright 2026 Safi Shamsi.
- `NOTICE`: states that the product is Apache-2.0 licensed and that portions contributed before relicensing remain available under MIT.
- `pyproject.toml`: declares Apache-2.0 and includes all three files in `license-files`.

**Finding LIC-01 — mixed historical license provenance (medium).**

The top-level project declares Apache-2.0, but the repository explicitly preserves prior MIT-licensed portions. Do not assume every source file has identical provenance when copying or vendoring code. If EduOS redistributes the package or any source, preserve applicable license and attribution notices, include `LICENSE`, `LICENSE-MIT`, and `NOTICE`, and obtain a file-level provenance/dependency-license review first. Apache-2.0 does not grant Graphify trademark rights.

**Finding LIC-02 — third-party license inventory incomplete (high before redistribution).**

The source tree has no generated third-party license inventory or SBOM artifact. The 204 package records in `uv.lock` do not, by themselves, constitute a reviewed license report. Optional extras add additional packages and native components. No package or source code is approved for copying into EduOS by this review.

## 3. Dependency and SBOM review

### 3.1 Dependency structure

- Python support declared: `>=3.11.5,<3.15`.
- Package version: `0.9.123`.
- `pyproject.toml` declares 31 direct runtime dependency entries, including Tree-sitter grammars for multiple languages.
- `uv.lock` is committed and contains 204 package records. It provides a reproducible resolution and package hashes for the reviewed lock state.
- Optional extras include MCP/HTTP serving, graph databases, PDF, image/SVG, video/audio, office documents, cloud model providers, SQL/PostgreSQL, and additional language extractors.
- The `all` extra substantially increases the dependency and network/provider surface. It is not appropriate for an initial EduOS pilot.

**Finding DEP-01 — no generated SBOM or dependency-license report (high before adoption).**

No SPDX or CycloneDX SBOM, dependency-license inventory, or checked-in vulnerability report was found in the reviewed repository tree. Generate an SBOM from the exact frozen environment and selected extras, not merely from the broad project manifest. Review native libraries and optional components separately.

**Finding DEP-02 — vulnerability scan is not producing a usable result (high).**

The upstream CI workflow runs `pip-audit --strict`, but the inspected run failed with:

```text
Dependency not found on PyPI and could not be audited: graphifyy (0.9.123)
```

The audit therefore did not provide a complete dependency vulnerability result. The failure cause was not independently resolved in this review. Adjust the audit invocation to scan the resolved third-party environment/lock while handling the local project package correctly, then publish the full result.

### 3.2 Exact upstream CI evidence

Reviewed commit: `5d962d2da8a9d8f50d632aaa8686d63dcf2450ff`.

- The Python 3.11, 3.12, 3.13, and 3.14 test jobs completed successfully.
- The skill-generation validation and Pi guard jobs completed successfully.
- The `security-scan` job's overall GitHub check conclusion is `success`, but its Bandit and pip-audit steps each exited non-zero.
- Both security steps have `continue-on-error: true`, so their failures do not fail the job.

Evidence: [upstream security-scan job and logs](https://github.com/Graphify-Labs/graphify/actions/runs/46187306547/job/141109977448).

**Finding DEP-03 — security scan is non-blocking (high).**

A green job badge is not evidence that Bandit or pip-audit passed. Do not treat this workflow as a release security gate until the underlying failures are fixed, findings are triaged, and the checks are made blocking (with narrowly documented exceptions where justified).

## 4. Static security scan findings

The Bandit run scanned approximately 90,015 lines and reported:

| Severity | Count |
|---|---:|
| High | 5 |
| Medium | 8 |
| Low | 128 |

The following are the material findings visible in the run log. They require maintainer triage; scanner severity is not proof of exploitability.

### 4.1 SHA-1 usage — five high findings

Bandit B324 flagged SHA-1 usage in identifier/minhash-related code, including:

- `graphify/_minhash.py:47`
- `graphify/extract.py:484`
- `graphify/extractors/css.py:116`
- `graphify/extractors/engine.py:31`
- `graphify/extractors/resolution.py:1196`

The inspected contexts appear to use truncated SHA-1 values for graph identifiers, selector IDs, or minhash computation rather than authentication, signatures, or password storage. That is a likely false positive for cryptographic security, but the maintainer should document the intended non-security use and mark it accordingly (for example, `usedforsecurity=False` where supported), or replace it if any use is security-sensitive. Do not blanket-suppress B324.

### 4.2 XML parsing — medium findings

Bandit B314 flagged `xml.etree.ElementTree.fromstring` on source-derived XML in:

- `graphify/extract.py:11041`
- `graphify/extract.py:11148`
- `graphify/extract.py:11227`
- `graphify/extract.py:11748`
- `graphify/manifest_ingest.py:292`

These parsers can receive untrusted repository or manifest content. Review XML entity-expansion and resource-exhaustion behavior; prefer a hardened parser such as `defusedxml` where compatible, and enforce input-size/resource limits with regression tests. The static finding alone does not establish a remotely exploitable issue.

### 4.3 Wildcard HTTP binding — medium findings

Bandit B104 flagged wildcard binding logic in `graphify/serve.py` around lines 4201 and 4289. The source supports HTTP MCP as an opt-in transport, defaults to loopback, and has an optional API key. The code itself warns that binding to `0.0.0.0` or `::` without an API key exposes the graph unauthenticated on the network.

**EduOS decision:** do not use HTTP/network MCP in the pilot. Keep MCP disabled unless a separate developer-only stdio evaluation requires it. Never expose the server on a school or production network.

## 5. Application security and data-flow review

### 5.1 Local AST extraction

The project describes code extraction through Tree-sitter as local and deterministic, without an LLM call. The security policy says source code is parsed rather than executed and that subprocess calls do not use `shell=True`.

This is a useful design property, but it does not mean the entire workflow is offline or risk-free. The tool reads files, creates derived artifacts, and can invoke optional integrations. Run it in a disposable developer workspace with resource limits.

### 5.2 Semantic extraction and external model egress

The README distinguishes local AST extraction from semantic extraction of documentation, PDFs, images, and video. The semantic path can use the coding assistant's model or a configured API/provider.

The inspected `graphify/llm.py` contains provider configuration for Anthropic, OpenAI-compatible endpoints, Gemini, DeepSeek, Azure OpenAI, and Ollama, among others. Provider endpoints and credentials can be configured through environment variables and provider configuration. The source also warns that project-local provider configuration can control where corpus content and API keys are sent; loading that local configuration requires an explicit opt-in flag.

**Finding DATA-01 — source/document content can leave the workstation during semantic extraction (high for EduOS).**

Do not assume “local tool” means “no external data transfer.” For EduOS, use AST-only mode for the first proof of concept. If semantic extraction is later needed, use only an approved local/private model endpoint, block outbound egress at the host/network layer, and document every file class and data flow. Never ingest student/family data, production records, secrets, credentials, private logs, database dumps, or uploaded media.

Secret redaction is applied to some graph labels/rationale, but pattern-based redaction is not a guarantee and does not prevent source content from being sent to a model before graph output is written. Exclusion is the primary safeguard.

### 5.3 URL ingestion and repository cloning

The security policy and `graphify/security.py` describe protections for explicit URL ingestion:

- Only HTTP and HTTPS schemes are allowed.
- Private, loopback, link-local, reserved, and known cloud metadata destinations are blocked.
- Embedded URL credentials and port 0 are rejected.
- Redirect targets are revalidated.
- Download limits are documented (50 MB binary and 10 MB text).
- DNS is validated again at connection time to reduce rebinding risk.

These are positive controls, not a reason to enable URL ingestion in EduOS. Do not use `graphify ingest`, URL capture, or remote repository cloning in the first pilot. Use a locally checked-out, reviewed repository only.

### 5.4 MCP server

- stdio is the default transport.
- HTTP is opt-in and binds to `127.0.0.1` by default.
- HTTP API-key authentication is optional.
- A wildcard bind without an API key is explicitly warned as unauthenticated network exposure.
- MCP graph path validation restricts graph paths to the `graphify-out/` directory.

**EduOS decision:** no network MCP, no learner-facing MCP, and no production/EDEN deployment. Any later developer-only MCP use must be stdio, local, and separately approved.

### 5.5 Hooks and installation side effects

The installer can write agent skill files and hook configuration into local developer settings. Optional Git hooks can rebuild the graph after commits or checkout. These are persistent changes to a developer environment and may execute on normal Git activity.

**Finding EXEC-01 — persistent developer integration hooks expand execution surface (medium).**

Do not install Graphify hooks or automatically modify EduOS agent configuration as part of GRAPH-02. Invoke a pinned CLI manually in a disposable workspace. Any future hook requires ENG-04 review, explicit opt-in, an uninstall/rollback procedure, and a narrow filesystem/process/network permission inventory.

## 6. Supply-chain and release provenance

GitHub commit metadata reports the reviewed `v8` commit as unsigned. This is not proof of compromise, but it means this review did not establish a signed commit chain for the reviewed revision.

**Finding SUPPLY-01 — unsigned reviewed commit (medium).**

Before using a published package in a controlled environment, pin the exact version and source commit, verify package publisher/provenance and release integrity independently, and record the artifact hash. Do not install from a floating branch or unpinned latest tag.

The upstream workflow uses versioned action references such as `actions/checkout@v6` and `astral-sh/setup-uv@v8.1.0`; the inspected run resolved them to commit SHAs. EduOS should pin third-party CI actions to immutable commit SHAs in its own workflows.

## 7. EduOS risk disposition

| Area | Finding | EduOS disposition |
|---|---|---|
| License | Apache-2.0 plus retained MIT portions | Do not vendor until file-level provenance and notices are reviewed |
| Dependencies | 204 locked package records; optional extras widen surface | Use only the minimal base install; generate SBOM and license report |
| Vulnerability scan | pip-audit aborted on local project package | Adoption hold until full audit result exists |
| Static scan | Bandit 5 high / 8 medium / 128 low | Triage all high/medium findings; no blanket suppression |
| XML parsing | Untrusted XML parsed with ElementTree | Require hardened parsing/resource-limit review |
| HTTP MCP | Optional wildcard bind; API key optional | Prohibit network transport in pilot |
| Semantic model | Content may be sent to configured provider | AST-only first; local/private approved model only if later authorized |
| URL ingestion | SSRF protections exist | Disabled for pilot |
| Hooks | Persistent agent/Git hooks available | Do not install |
| Provenance | Reviewed commit unsigned | Pin and independently verify artifact provenance |

## 8. GRAPH-01 exit criteria

GRAPH-01 remains **INCOMPLETE / adoption hold** until all of the following are evidenced:

1. Generate CycloneDX or SPDX SBOM from the exact frozen environment for the minimal install and each optional extra actually proposed for use.
2. Produce a third-party license inventory, including transitive/native components, and review the Apache/MIT file provenance and NOTICE obligations.
3. Correct the pip-audit invocation so it audits the resolved third-party dependencies without aborting on the local project package; retain the full machine-readable result.
4. Triage the five B324, eight medium, and 128 low Bandit findings. Resolve or document each high/medium finding with code context and a reasoned disposition. Harden XML parsing/resource limits as appropriate.
5. Make dependency and static security checks blocking after baseline cleanup; exceptions must be narrowly scoped, documented, owned, and time-limited.
6. Verify package/release provenance and pin the exact package/source artifact used for any pilot.
7. Approve a data-flow diagram and an explicit no-egress configuration for the AST-only pilot.
8. Confirm no Graphify hooks, network MCP, URL ingestion, student data, production data, secrets, or external semantic provider are enabled.

**Permitted next step:** GRAPH-02 may prepare a sanitized, repository-only AST extraction proof of concept in a disposable developer environment, without installing agent hooks, using network MCP, or sending content to an external model. This limited experiment does not mark GRAPH-01 complete and does not authorize production adoption.

## 9. Evidence reviewed

- [Graphify repository](https://github.com/Graphify-Labs/graphify)
- [Reviewed v8 commit](https://github.com/Graphify-Labs/graphify/commit/5d962d2da8a9d8f50d632aaa8686d63dcf2450ff)
- [README](https://github.com/Graphify-Labs/graphify/blob/v8/README.md)
- [SECURITY.md](https://github.com/Graphify-Labs/graphify/blob/v8/SECURITY.md)
- [LICENSE](https://github.com/Graphify-Labs/graphify/blob/v8/LICENSE), [LICENSE-MIT](https://github.com/Graphify-Labs/graphify/blob/v8/LICENSE-MIT), [NOTICE](https://github.com/Graphify-Labs/graphify/blob/v8/NOTICE)
- [pyproject.toml](https://github.com/Graphify-Labs/graphify/blob/v8/pyproject.toml), [uv.lock](https://github.com/Graphify-Labs/graphify/blob/v8/uv.lock)
- [CI workflow](https://github.com/Graphify-Labs/graphify/blob/v8/.github/workflows/ci.yml)
- [Security-scan job log](https://github.com/Graphify-Labs/graphify/actions/runs/46187306547/job/141109977448)
- [Security and URL validation implementation](https://github.com/Graphify-Labs/graphify/blob/v8/graphify/security.py)
- [Semantic provider implementation](https://github.com/Graphify-Labs/graphify/blob/v8/graphify/llm.py)
- [MCP server implementation](https://github.com/Graphify-Labs/graphify/blob/v8/graphify/serve.py)
- [Ingestion implementation](https://github.com/Graphify-Labs/graphify/blob/v8/graphify/ingest.py)
- [Installer and hook implementation](https://github.com/Graphify-Labs/graphify/blob/v8/graphify/install.py) and [Git hook implementation](https://github.com/Graphify-Labs/graphify/blob/v8/graphify/hooks.py)

### Review limitations

This review inspected repository source, manifests, lockfile, workflow configuration, and one upstream CI run. It did not independently install Graphify, run Bandit or pip-audit in a separate environment, generate an SBOM, enumerate every transitive license, perform dynamic testing, or obtain legal review. No vulnerabilities are asserted beyond the actual scanner output described above.
