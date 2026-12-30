# SRV-09 offline ISO acceptance evidence

[SRV-02 acceptance](SRV-02-OFFLINE-EDITION.md#acceptance) remains open. Helper tests alone cannot establish offline readiness.

Before I40, complete [I24–31 and I34–36](MASTER-ROADMAP-PR-BACKLOG.md#batch-i-offline-coding-server) and obtain owner approval for the artifact. Keep SRV-01 unchanged.
I41 requires the approved I40 image and fresh disposable VMs with synthetic data. Disk erasure requires explicit owner interaction. Dell acceptance is a separate owner-controlled run after VM proof.

| Gate | Evidence to retain | [Repository support](../deploy/coding-server/) | Status |
| --- | --- | --- | --- |
| I40 | Separate amd64 Offline Edition ISO checksum, signed and pinned manifest, signature verification and credential-free inventory. Show no WAN fetch during installation and no erase before confirmation. | `offline-manifest.py` checks inventory integrity only. No offline builder yet. | not run |
| I41 | Two receipts for the same ISO, each covering installation, first boot and the disconnected coding, test and restart journey in 1–6. | Manual VM evidence plus helpers below | not run |
| 1 | Fresh BIOS and UEFI install and first-boot logs with hypervisor network adapters disconnected throughout. | Manual capture. `build-iso.sh` builds only SRV-01. | not run |
| 2 | Preflight log for the approved manifest and sole pinned main bundle. Keep nonzero exits for missing and corrupted payload copies with no fallback fetch. | `offline-preflight.py`, `test-offline-manifest.py`, `test-offline-preflight.py` | not run |
| 3 | Offline branch, base SHA, edit diff, test report and resulting commit SHA. | `offline-worker.py`, `offline-unit.py` | not run |
| 4 | Offline npm and Flutter resolution logs and cached database/container startup logs showing image digests and no pulls. | `offline-npm-check.py` rehearses npm only. Capture full runs manually. | not run |
| 5 | Local inference and task receipts, network isolation evidence and logs showing enforced worker limits and denied host access. | `offline-model-check.py`, `offline-worker.py` | not run |
| 6 | Compare queue IDs, commits and submission counts before and after reboot. Show no lost work or duplicate submissions. | `offline-queue.py` listings, `test-offline-queue.py` | not run |
| 7 | After separate authorization, reconnect to a test repository. Record one draft PR across retries, divergence refusal and denied merge permission. | `offline-sync-dry-run.py` plans only. Live proof required. | not run |
| 8 | Owner repeats the journey on the Dell and records RAM, CPU, disk capacity, inference speed and test timings. | Manual inventory, `offline-model-check.py`, `offline-unit.py` | not run |

## Disconnected VM receipt template (blank, no results)

Copy once per firmware mode. Keep sanitized logs outside the guest before reconnecting.

- UTC date, operator, approval reference and VM ID — ___
- Exact ISO SHA-256 — ___
- Payload `manifest.json` SHA-256 — ___
- Full pinned repository commit SHA — ___
- Firmware (BIOS or UEFI), fresh disk and owner confirmation reference — ___
- Network state and hypervisor evidence from before boot through restart — ___
- Per step (repeat for 1–6), command or action, exit code, observed outcome and any skips — ___
- Logs kept, receipt paths and report digests — ___
