# GRAPH-03 — Fail-Closed Sanitized Snapshot Builder

**Scope:** Implement the mechanical snapshot and evidence gate for the GRAPH-02 AST-only proof of concept.  
**Pinned source:** \`topking80/EDUOS-REPO-001\` at \`73b24b42432e63fa18897403496f73605b514412\`.  
**Status:** Implementation submitted for review; no real repository snapshot has been created or approved.

## What this delivers

- A versioned JSON manifest containing the exact 23 paths from the GRAPH-02 reviewed candidate allowlist.
- A dependency-free Python 3.11+ builder with separate \`prepare\` and \`verify\` commands.
- Clean, exact Git source checks; no modified or untracked checkout content.
- Fail-closed path checks: absolute paths, traversal, symlinks, missing files, non-regular files, and unexpected destination content are rejected.
- Copy-time source and destination SHA-256 checks.
- A canonical snapshot digest and per-file inventory, stored outside the snapshot.
- A second-stage evidence gate requiring a successful zero-finding scan and a separately identified independent reviewer to approve the same source commit and snapshot digest.
- A readiness attestation stored outside the snapshot. The attestation explicitly does not authorize Graphify installation, network access, or execution.

The builder does not perform a secret scan, inspect personal information, establish reviewer identity, or prove no-egress. It validates the structure and binding of externally produced evidence. Human review and approved scanner operation remain mandatory.

## Files

- \`eduos/tools/graphify-snapshot/allowlist.v1.json\` — exact reviewed 23-path manifest.
- \`eduos/tools/graphify-snapshot/build_snapshot.py\` — builder and evidence gate.
- \`eduos/tools/graphify-snapshot/test_build_snapshot.py\` — stdlib unit tests.
- \`.github/workflows/graphify-snapshot.yml\` — path-scoped Python test workflow.

## Prepare a snapshot

Run from a trusted staging host with Python 3.11+, Git, and the repository checked out cleanly at the pinned commit. Use a disposable detached checkout. The destination must be new and outside the checkout.

\`\`\`bash
git clone --no-checkout https://github.com/topking80/EDUOS-REPO-001.git /staging/eduos-source
git -C /staging/eduos-source checkout --detach 73b24b42432e63fa18897403496f73605b514412
python eduos/tools/graphify-snapshot/build_snapshot.py prepare \\
  --source-root /staging/eduos-source \\
  --allowlist /staging/eduos-source/eduos/tools/graphify-snapshot/allowlist.v1.json \\
  --destination /staging/eduos-sanitized
\`\`\`

The checkout must be clean, including untracked files. The output is a source-only snapshot plus a sibling \`eduos-sanitized.manifest.json\`; neither is written into the repository. Any missing, modified, symlinked, or unapproved source causes a non-zero exit and no completed snapshot.

The pinned source commit is historical by design. Do not update it to a newer \`main\` commit or edit the allowlist in place. A changed source baseline requires a new manual review, manifest revision, and approval.

## Scan and independent review

Run an approved secret scanner against the completed snapshot. Retain its full machine-readable output in the restricted evidence store. Produce a small JSON summary that contains no secret values:

\`\`\`json
{
  "schema_version": 1,
  "status": "passed",
  "scanner": { "name": "APPROVED_SCANNER", "version": "PINNED_VERSION" },
  "source_commit": "73b24b42432e63fa18897403496f73605b514412",
  "snapshot_sha256": "DIGEST_FROM_INVENTORY",
  "findings": 0,
  "suppressed_errors": 0,
  "scanned_at_utc": "2026-11-29T00:00:00Z"
}
\`\`\`

A different reviewer must inspect all 23 files in full and produce an approval record bound to the same digest:

\`\`\`json
{
  "schema_version": 1,
  "approved": true,
  "reviewer": "REVIEWER_IDENTITY",
  "reviewer_role": "independent",
  "source_commit": "73b24b42432e63fa18897403496f73605b514412",
  "snapshot_sha256": "DIGEST_FROM_INVENTORY",
  "reviewed_at_utc": "2026-11-29T00:00:00Z"
}
\`\`\`

The sample values above are format examples only, not approval or evidence. Never invent reviewer identities, scanner runs, timestamps, or findings.

## Verify evidence and issue a readiness attestation

\`\`\`bash
python eduos/tools/graphify-snapshot/build_snapshot.py verify \\
  --snapshot /staging/eduos-sanitized \\
  --allowlist /staging/eduos-source/eduos/tools/graphify-snapshot/allowlist.v1.json \\
  --inventory /staging/eduos-sanitized.manifest.json \\
  --scan-report /restricted/evidence/scan-summary.json \\
  --approval /restricted/evidence/independent-review.json \\
  --attestation /restricted/evidence/snapshot-readiness.json
\`\`\`

Verification revalidates the allowlist file hash and exact 23-path set, recomputes the inventory and snapshot digest, rejects added/removed/changed files and symlinks, and requires the scanner report and independent approval to reference the exact same source commit and digest. The attestation is written outside the snapshot and records hashes of the evidence files.

The attestation status is deliberately named \`ready_for_separate_environment_gate_only\`. It is not a Graphify go decision.

## Mandatory gates still outside this tool

Before any Graphify extraction, the GRAPH-02 runbook and sign-off template still require:

1. Approved disposable container/VM with outbound network blocked and independently verified.
2. Read-only source mount; separate bounded output mount; CPU, memory, process, disk, and time limits.
3. No credentials, host Docker socket, privileged mode, host PID namespace, cloud metadata, production APIs/databases, or school network access.
4. Exact pinned Graphify artifact and dependency hashes, SBOM, third-party license inventory, vulnerability scan, and Bandit disposition.
5. GRAPH-01 security/license adoption hold resolved by its own evidence and approval.
6. Explicit execution authorization, followed by the AST-only command and manual edge/precision/recall review in GRAPH-02.

The script does not download packages, call providers, start MCP, invoke Graphify, alter hooks, or access live EduOS services. No student, family, employee, production, uploaded, log, trace, dump, or media data is permitted.

## Tests and validation

Run:

\`\`\`bash
python -m py_compile eduos/tools/graphify-snapshot/build_snapshot.py
python -m unittest discover -s eduos/tools/graphify-snapshot -p "test_*.py" -v
\`\`\`

The tests use disposable synthetic Git repositories and fixture evidence. They do not copy the actual EduOS allowlist, scan real source, or execute Graphify. CI is the validation gate for this PR.

**Current state:** builder and test workflow are implemented in this PR. Actual source snapshot, secret scan, independent reviewer approval, no-egress environment, Graphify execution, and GRAPH-01 closure remain outstanding.
