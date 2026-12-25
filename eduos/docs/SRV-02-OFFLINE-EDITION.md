# SRV-02 — Offline coding server readiness

Status: proposed; no offline installation or model performance verified.

Keep SRV-01 online installer unchanged. Offline Edition is a separate, manually built amd64 artifact. Build on a connected trusted machine; installation and normal coding must not require WAN. Use synthetic data only.

## Delivery sequence

- SRV-02: cache manifest, repository bundle, package and container cache, offline preflight.
- SRV-03: pinned local inference runtime and separately selected licensed model; CPU fallback; benchmark on actual Dell before selecting default.
- SRV-04: unprivileged local coding worker, one approved roadmap task per isolated worktree; no credentials, production data, Docker socket or host root access.
- SRV-05: offline unit, database, browser and security tests; record skipped checks explicitly.
- SRV-06: durable local queue with task ID, base SHA, branch, commit SHA, test evidence and state; atomic updates and restart recovery.
- SRV-07: separate credential-bearing sync process; push only approved task branches, no force push, create draft PR idempotently, stop on divergence; never merge.
- SRV-08: independent online review, normal CI and human approval.

## Offline artifact contract

Pin Ubuntu image and tool versions; verify hashes and upstream signatures where available. Include apt dependency closure, Node/npm cache, Flutter SDK and pub cache, Android SDK packages and accepted licenses where redistribution permits, browser, PostgreSQL/container images by digest, Git bundle of an approved repository revision, and local test/security tools and databases. Keep models as separately checksummed optional payloads with license notices. Do not embed tokens, SSH private keys or production records. Fail closed on missing payloads; never silently fetch during offline installation. Preserve explicit disk-erasure confirmation. Publish checksum and manifest with artifact; split payloads if artifact limits require it.

## Payload preflight (SRV-02d)

On a trusted local payload, after the existing manifest and repository bundle have been prepared, run:

```sh
python3 eduos/deploy/coding-server/offline-preflight.py /path/to/payload
```

Requires Python 3, Git and enough temporary disk space to unpack the repository. No install, checkout, remote, root access or WAN is needed. The command verifies the existing manifest and all cache categories, checks the pinned commit and sole main ref, fetches the bundle into an empty disposable bare repository and runs Git integrity checks. It refuses missing, altered, incremental or damaged payloads. Keep the source media unchanged during verification.

This checks byte integrity and the self-contained Git bundle, not authenticity, apt/npm/Flutter/container dependency closure, or the offline installer itself. Those gates still need testing. The synthetic regression suite is run by `eduos/test/coding-server.test.js`.

## Acceptance

1. Fresh BIOS and UEFI VM installation with WAN disconnected, including first boot.
2. Verify manifest and repository bundle; reject missing or corrupted payload.
3. Create branch, edit, test and commit with network disabled.
4. Run npm and Flutter dependency resolution offline and start cached database/container fixtures without pulling.
5. Demonstrate local inference and task execution with no cloud fallback; enforce worker resource limits and isolation.
6. Reboot with queued work; verify no loss or duplicate submissions.
7. Reconnect in a test repository and create a draft PR once; prove divergence stops synchronization and no merge is possible.
8. Repeat on actual Dell; record RAM, CPU, disk capacity, inference speed and test timings.

Until these gates pass, do not label the ISO offline-ready. Linux cannot provide native iOS simulator testing; leave that to a supported online/macOS environment.
