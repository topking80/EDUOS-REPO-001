# SRV-05 / I35 — Offline security scanner readiness audit

**Status: audit only; offline security runner remains partial / HOLD.**
Source baseline `a85029994e44a07045d5513278a3854b5e893234` (25 December 2026 roadmap; evidence checked 26 December). I35 is the existing [Batch I row](MASTER-ROADMAP-PR-BACKLOG.md#batch-i-offline-coding-server), under [SRV-05](MASTER-ROADMAP.md#cross-cutting-developer-infrastructure--edos-coding-server), and depends on I24 and I28. This report adds no new roadmap ID or scanner; it does not change the online CI gate, installer, credentials, policies, migrations or runtime permissions. Consult [Offline Edition requirements](SRV-02-OFFLINE-EDITION.md) and [master acceptance evidence](MASTER-ROADMAP-ACCEPTANCE.md) before any implementation.

## SRV-05 readiness (I34 and I35)

| Acceptance area | Repository coverage and remaining work |
| --- | --- |
| Node unit runner | [Manual command](SRV-02-OFFLINE-EDITION.md#manual-node-unit-checks) covers top-level tests. From `eduos/`, `node --test test/coding-server-unit-runner.test.js` checks receipts with fixtures. |
| Integration/database | `test/integration/*.test.js` needs a prepared PostgreSQL runtime role and disconnected run evidence. |
| Browser | `node --test test/browser/app-smoke.test.js` needs a disconnected run with browser dependencies ready. |
| Flutter | `flutter test` in `mobile/flutter/` still needs offline dependency resolution and run evidence. |
| Native iOS | Linux cannot run the iOS simulator. Verify separately on supported macOS. |
| Security scanners | I35 awaits I24/I28 and owner/ENG-04 decisions on advisory age, redistribution and resource limits. |

Scanner qualification and full offline coverage remain gated. No offline or Dell result is claimed.

## Existing controls: reuse, do not replace

The source of truth is [CI](../../.github/workflows/ci.yml), not an installed scanner on a Dell node. [Exact-main run 51958010348](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348) completed successfully; relevant job logs were read separately.

| Check | Existing exact-main evidence | Offline counterpart needed |
| --- | --- | --- |
| Gitleaks | CI 43–55; action pinned by commit, executed binary 8.24.3; [source/container job](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348/job/160644647744) reports no leaks. | Same approved scanner version, full approved Git history/ref and existing ignore policy, credential-free execution, synthetic finding and clean fixture. |
| Trivy | CI 56–79, 215–219; action pinned by commit, logs report v0.70.0; source/dependency/IaC, application and edge images; preserve existing thresholds, scoped accepted risks, and exit status. | Pinned executable, applicable DBs and metadata, misconfiguration rules and local digest-pinned images; no online update required or silently attempted; prove equivalent policy with fixtures. |
| Dependency audit | CI 81–121: [dependency job](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348/job/160644647603) reports zero vulnerabilities, audit outcome success, SBOM, licenses and provenance. | Local locked install and existing inventory are necessary but not a vulnerability snapshot. Define equivalent approved advisory sources and freshness, or explicitly report online audit unavailable rather than passing it. |
| EduOS Semgrep gates | CI 472–491 pins Semgrep 1.144.0 and Pydantic 2.11.10; [job](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348/job/160644647753) reports 8 rules, 12 expected findings, 12 clean lines; [rules](../semgrep/eduos-gates.yml), [fixture checker](../scripts/check-semgrep-fixtures.mjs) and existing ignore policy remain authoritative. | Package pinned dependency closure and local rule set; run the actual fixture checker and source scan with unchanged enforcement. |
| Online CodeQL / release gate | [Exact-main CodeQL run](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958009736) passed. | Offline checks do not replace exact-head hosted independent review or release gates. |

The existing [supply-chain policy](../SUPPLY-CHAIN-33.6.md) already describes a lockfile, inventory and provenance contract. Do not add a second scanner service or infer that an npm cache contains current advisories.

## Observed gap: payload integrity is not scanner readiness

- `deploy/coding-server/offline-manifest.py:9,26–32` requires only repository bundle and nonempty apt, npm, flutter and containers categories. It hashes additional files when present; it does not require a scanner executable, rules, database metadata, signatures or freshness.
- `deploy/coding-server/offline-preflight.py:18–43` checks manifest and complete pinned main Git bundle, explicitly prints that dependency closure, artifact authenticity and installation are not verified. This is correct for the existing narrow preflight. Do not reinterpret success as a security acceptance receipt.
- The current SRV-01 [installer](../deploy/coding-server/build-iso.sh) and [setup](../deploy/coding-server/setup.sh) are not the disconnected installation. SRV-02 explicitly retains SRV-01 and requires local test/security tools and databases. The [Semgrep fixture checker](../scripts/check-semgrep-fixtures.mjs) already supplies positive and negative controls; retain instead of writing parallel rules.

**Local observed evidence:** using exact baseline copies of the five scripts in a disposable directory (Python 3.12.16, Git 2.56.1, Node 24.24.0), direct `python3 test-offline-manifest.py -v` passed 1/1; `python3 test-offline-preflight.py -v` passed 10/10, no skips/failures. Its `test_valid_payload_is_unchanged` uses synthetic Git and exactly four dummy categories, no scanner or database, and verifies a successful read-only preflight with an explicit limitation. Thus a good payload integrity receipt alone does not demonstrate I35. No new runtime test or vulnerability reproduction is claimed. Local Semgrep, Gitleaks, Trivy and Docker executables were unavailable; no downloads, installs, live scan, real secrets or network-disabled VM tests were run.

## Smallest subsequent implementation and acceptance

Keep existing manifest semantics for SRV-02/preflight and add a separately scoped I35 **security qualification** receipt only after owner/ENG-04 approval and verified I24/I28 prerequisites. Bind the receipt to exact repository SHA, existing payload manifest digest, approved scanner/dependency versions, rule/ignore and image digests, advisory database identity/time, policy version, individual result/exit state, and redacted artifact hashes. The local worker must not interpret missing/stale/unsupported checks as a security pass. No automatic exemption creation, configuration bypass, credential handling or tool network fallback. Use existing queue evidence model; distinguish unable to run from detected finding and passed checks. CI continues to run independently.

| Acceptance case (synthetic disconnected VM) | Required evidence |
| --- | --- |
| Approved package closure | Exact signed/pinned inputs and hashes, versions, licence/provenance, applicable target architecture and no hidden downloads. |
| Known scanner finding + clean control | Actual scanner results for isolated synthetic fixtures; existing Semgrep 8-rule fixture checker remains intact; per-tool exit status recorded. |
| Missing/corrupt/wrong-version or expired advisory data | Qualification fails closed or explicitly marks check unavailable; no successful security receipt or attempted online fallback. |
| No reachable network, interrupted or exhausted resources | Real VM network isolation and process/exit/timeout evidence; bounded temporary storage and clean retry; no silent pass. |
| Actual approved Git + images | Source and local images scanned with same approved policy and pinned inputs; no real school data or secrets. Compare applicable scanner outcomes with exact-head online CI, not a claim of identical results across different advisory dates. |
| Evidence handoff | Bind failure, skipped and passed receipts to exact commit in the existing queue; independent reviewer receives read-only artifacts. Offline acceptance is not permission to merge or deploy. |

**Required owner decisions:** maximum acceptable advisory age and update provenance; scanner and rule/database redistribution/licensing; resource ceiling and fail-closed status on the older Dell; which online-only controls remain required before promotion. I24 and I28 are still gated. No scanner qualified, no offline image built, no physical hardware tested, and no capability is marked Verified. Roadmap reconciliation is deliberately separate until this audit is merged and applicable evidence on main exists.
