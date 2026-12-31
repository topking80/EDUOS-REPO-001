# SRV-02 — Offline coding server readiness

Status: Partial — local payload/evidence/selection helpers merged; no offline installation or local model performance verified. [Master roadmap](MASTER-ROADMAP.md#cross-cutting-developer-infrastructure--edos-coding-server) and [numbered Batch I backlog (23–41)](MASTER-ROADMAP-PR-BACKLOG.md#batch-i-offline-coding-server) are the canonical status and remaining-work register. This file defines the scope and acceptance gates.

Keep SRV-01 online installer unchanged. Offline Edition is a separate, manually built amd64 artifact. Build on a connected trusted machine; installation and normal coding must not require WAN. Use synthetic data only.

## Delivery sequence

- SRV-02: cache manifest, repository bundle, package and container cache, offline preflight.
- SRV-03: pinned local inference runtime and separately selected licensed model; CPU fallback; benchmark on actual Dell before selecting default.
- SRV-04: unprivileged local coding worker, one approved roadmap task per isolated worktree; no credentials, production data, Docker socket or host root access.
- SRV-05: offline unit, database, browser and security tests; record skipped checks explicitly.
- SRV-06: durable local queue with task ID, base SHA, branch, commit SHA, test evidence and state; atomic updates and restart recovery.
- SRV-07: separate credential-bearing sync process; push only approved task branches, no force push, create draft PR idempotently, stop on divergence; never merge.
- SRV-08: independent online review, normal CI and human approval. The merged local review handoff checks exact branch/base/commit, check set and report digest only; review remains pending.
- SRV-09: assemble the separate pinned offline ISO, exercise a fresh disconnected BIOS/UEFI virtual-machine installation and record owner-controlled Dell evidence.

## Offline artifact contract

Pin Ubuntu image and tool versions; verify hashes and upstream signatures where available. Include apt dependency closure, Node/npm cache, Flutter SDK and pub cache, Android SDK packages and accepted licenses where redistribution permits, browser, PostgreSQL/container images by digest, Git bundle of an approved repository revision, and local test/security tools and databases. Keep models as separately checksummed optional payloads with license notices. Do not embed tokens, SSH private keys or production records. Fail closed on missing payloads; never silently fetch during offline installation. Preserve explicit disk-erasure confirmation. Publish checksum and manifest with artifact; split payloads if artifact limits require it.

## Optional trusted payload delivery evaluation (SRV-02)

For faster setup and recovery across approved school/district infrastructure, evaluate resumable block transfer of **immutable, approved installation artifacts only**, never a live data mesh. [Syncthing](https://github.com/syncthing/syncthing) (MPL-2.0) and its [device identity documentation](https://docs.syncthing.net/dev/device-ids.html) are references for explicit peer approval and content-block reconciliation. Device identity and transport encryption establish the configured peer, not publisher authenticity or authorization to install an artifact. Evaluate on a private disposable network with individually approved peers, restricted endpoint access and no external discovery/relay, automatic enrollment or WAN fallback. Do not synchronize database files, school backups, secrets, user profiles, Git working directories or student/staff records. A revoked or unrecognized peer must not obtain any payload.

[Cosign](https://github.com/sigstore/cosign) (Apache-2.0) is a candidate signature verification tool, in addition to the existing manifest/hash preflight, not a substitute. Evaluate a pinned version using preloaded trusted roots or explicitly approved verification keys and a bundled signature; verify signer identity, issuer/authority, exact artifact and release revision offline. A self-consistent checksum list is insufficient if an attacker can replace both files. No signing service, key generation, transparency-log publication or token is required or authorized for this document.

Acceptance design: compare approved manual USB/bundle transfer with a synthetic disconnected/reconnected transfer of the same pinned files; interrupt, resume, corrupt a block, send an unapproved artifact, replay an old release and revoke a test peer. Receive into a separate bounded quarantine directory; validate full digest, signature and expected revision before any operator-approved import. Preserve the existing sole-main-ref and Git integrity checks. Measure bytes transferred, elapsed time, disk/inodes, CPU/RAM and retry/restart behavior; missing artifacts remain unavailable rather than silently fetched. Reject altered, stale or partially verified packages and keep failure evidence. Transfer is never installation, automatic update, rollout or backup; no peer gets wider permissions. Separate approval for packages, exact license/dependency review, host limits and an actual isolated trial remains required. No network service, dependency, key or deployment was changed or tested here.

## Signed receive into quarantine (SRV-02)

For a payload carried by hand (USB or a bundle), with a public key already on the receiving machine by a route you trust:

```sh
python3 eduos/deploy/coding-server/offline-receive.py /media/payload /srv/quarantine/release \
  --public-key publisher.pub --signature payload.sig --revision <40-character commit> --max-bytes <limit>
```

The publisher signs the payload's `manifest.json` on their own machine (`openssl pkeyutl -sign -inkey <key> -rawin -in manifest.json -out payload.sig`, Ed25519) and keeps the private key off the payload and off the receiver. The command copies the payload into a new quarantine directory within the size limit, refusing links (also anywhere in the payload's own path, so give the real path, without `..`), non-regular files and a public key taken from the payload (each file and folder also counts 4096 bytes against the limit), then checks the signature over the manifest, the expected revision, and the payload preflight below, all on the copy. A refused payload stays in quarantine as evidence. Nothing is imported or installed.

The manifest lists files only, so an added empty folder is not noticed. A key elsewhere on the same media can't be detected, so keep the key on the receiving machine. Choosing and protecting the signing key, revoking it, resuming an interrupted transfer, network or peer transfer, and measurements on the real target are not covered. No key was generated for real use; the tests make throwaway ones.

## Payload preflight (SRV-02d)

On a trusted local payload, after the existing manifest and repository bundle have been prepared, run:

```sh
python3 eduos/deploy/coding-server/offline-preflight.py /path/to/payload
```

Requires Python 3, Git and enough temporary disk space to unpack the repository. No install, checkout, remote, root access or WAN is needed. The command verifies the existing manifest and all cache categories, checks the pinned commit and sole main ref, fetches the bundle into an empty disposable bare repository and runs Git integrity checks. It refuses missing, altered, incremental or damaged payloads. Keep the source media unchanged during verification.

This checks byte integrity and the self-contained Git bundle, not authenticity, apt/npm/Flutter/container dependency closure, or the offline installer itself. Those gates still need testing. The synthetic regression suite is run by `eduos/test/coding-server.test.js`.

## Node/npm cache rehearsal (SRV-02d)

On the trusted connected build machine, collect the pinned Node/npm distribution separately and populate a dedicated npm cache from the approved repository's lockfile using `npm ci --ignore-scripts --no-audit --no-fund --cache /path/to/prepared-cache` in a disposable checkout. Do not include the user's home directory, npm configuration, credentials or logs in the payload. Package the cache's `_cacache` directory under the manifest's npm category. Repeat for each required lockfile.

After verifying the payload manifest and Git bundle, rehearse the locked install on the intended Linux platform, in a disposable environment with networking disabled:

```sh
python3 eduos/deploy/coding-server/offline-npm-check.py /path/to/trusted/checkout/eduos /path/to/prepared-cache
```

This copies only the two package manifest files and the prepared npm content cache into a temporary directory. It uses npm's offline mode with lifecycle scripts, audit and funding lookups disabled and empty configuration paths. The source checkout and cache remain unchanged. Missing required cached packages fail the rehearsal. The test fixture in `eduos/test/coding-server.test.js` creates a synthetic local tarball, installs from its prepared cache and checks that missing content fails, with no registry download.

This is a cache-install rehearsal for the trusted registry-based lockfile, not an air-gap or authenticity proof. It needs a separately pinned, installed Node/npm binary, temporary disk space for a copy of the cache, and the intended network-disabled environment. npm can omit optional packages; native/lifecycle builds, platform-specific optional dependencies, the full EdOS lockfile cache and Node distribution provenance still need actual target acceptance. It does not collect packages or enable the offline installer.

## Manual Node unit checks

From the root of a clean, trusted checkout, use a disposable Linux environment with networking already disabled, Git, Python 3, Node 24.7 or later in the 24 series and the locked dependencies prepared. The [runner](../deploy/coding-server/offline-unit.py) neither installs dependencies nor isolates the host. Choose fresh output paths outside the checkout for each run.

```sh
python3 eduos/deploy/coding-server/offline-unit.py > ../unit.json 2> ../unit.tap
```

For a deadline, insert `--timeout-seconds N` before the redirections. Choose a positive whole number of seconds. Only the Node test phase is timed. Setup and checkout checks are outside the budget. There is no default deadline or approved Dell limit.

Keep the JSON receipt and stderr log together. The receipt covers top-level `eduos/test/*.test.js` and records the commit, elapsed time and child exit when available. Read the outcome before recording evidence.

- `pass` (0) means the unit tests passed.
- `fail` (1) includes a deadline stopping the test process group. Check `timed_out` and retain any partial TAP.
- `skip` (2) includes skipped or todo tests. Invalid arguments also exit 2 with usage text and no receipt.
- `unavailable` (3) means a prerequisite or reliable evidence was missing.

[Queue recording](../deploy/coding-server/README.md#offline-task-queue-srv-06) is separate and manual. Update older readers before using `unavailable`. Both skipped and unavailable checks keep an attempt incomplete unless a failure takes precedence. No receipt authorizes handoff, synchronization or merge.

Hosted evidence at reconciliation: the [main unit log at a25321b](https://github.com/topking80/EDUOS-REPO-001/actions/runs/52021335515/job/160846171418) shows the durable queue test and three Node runner regressions passing. The [deadline merge’s main unit job at 3a8d5b6](https://github.com/topking80/EDUOS-REPO-001/actions/runs/52029153541/job/160871134997) was pending at this check. Hosted PR checks do not establish disconnected installation, full offline coverage or Dell performance.

## Acceptance
Use the [SRV-09 evidence checklist and disconnected VM receipt](SRV-09-OFFLINE-ACCEPTANCE.md) to record each run.

1. Fresh BIOS and UEFI VM installation with WAN disconnected, including first boot.
2. Verify manifest and repository bundle; reject missing or corrupted payload.
3. Create branch, edit, test and commit with network disabled.
4. Run npm and Flutter dependency resolution offline and start cached database/container fixtures without pulling.
5. Demonstrate local inference and task execution with no cloud fallback; enforce worker resource limits and isolation.
6. Reboot with queued work; verify no loss or duplicate submissions.
7. Reconnect in a test repository and create a draft PR once; prove divergence stops synchronization and no merge is possible.
8. Repeat on actual Dell; record RAM, CPU, disk capacity, inference speed and test timings.

Until these gates pass, do not label the ISO offline-ready. Linux cannot provide native iOS simulator testing; leave that to a supported online/macOS environment.
