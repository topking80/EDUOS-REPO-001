# SRV-01 — EdOS coding server (design)

**Status:** Approved by the product owner, 2026-12-24. Scripts and image built; not yet installed on the Dell. [Build plan](SRV-01-BUILD-PLAN.md).
**Name:** "EdOS Server". It is not **Master Control**, which is the existing federation admin console (FED-03).

## Problem and outcome

A Dell server with no operating system should become the machine where EduOS is coded until production.
Outcome: boot one installer image, answer a few questions, and get a machine that runs the repository's server,
web and Android work, managed remotely.

## Decisions (product owner, 2026-12-24)

- Coding server for the main system until production. **No student data.**
- Ubuntu installer image with automatic setup (approach 1 below).

## Approaches

| Approach | Trade-off | Result |
|---|---|---|
| 1. Official Ubuntu Server 24.04 ISO plus an autoinstall file | One boot-and-go image; keeps Ubuntu's installer screens | **Chosen** |
| 2. Manual Ubuntu install, then a setup script | Least work; not a single image | Not chosen (its script is what approach 1 runs) |
| 3. Reuse the Fedora CoreOS edge platform | Built-in OS rollback; coding tools would have to run in containers | Not chosen |

Ubuntu 24.04 matches the `ubuntu-24.04` runners in CI.

## Design

1. **Image.** A build script downloads the official Ubuntu Server 24.04 amd64 ISO, checks its published
   signature and SHA-256, and adds `autoinstall.yaml`. Output: `EdOS-Server-amd64.iso`. The ISO is a build
   product and is never committed.
2. **Install.** Boot from USB or iDRAC virtual media. The storage, network, user and SSH screens stay
   interactive, so the owner picks and confirms the disk to erase and imports their SSH key. The image holds
   no password, key or token. The base ISO is pinned by the SHA-256 from Ubuntu's signed list, checked when pinned.
3. **First boot.** A one-time service runs the setup script and logs the result. It can be run again safely.
4. **Tools.** Git and `gh`, Node 24, Docker Engine with Compose (PostgreSQL 16 runs from the repository's compose
   files), Flutter 3.47.9 with the Android SDK, Google Chrome for the browser
   tests (as CI uses), and Claude Code. Versions match CI;
   direct downloads are checked against published checksums.
   Claude Code also gets the [Impeccable](https://github.com/pbakaus/impeccable) design skill (Apache 2.0) for UI work,
   pinned to commit `3c761b6` (skill 4.13.20) without its automatic hooks. Its launcher downloads and runs a prebuilt
   program, checked against checksums in that repository. [`DESIGN.md`](../../DESIGN.md) still governs EduOS screens.
5. **Access.** SSH keys only; password sign-in off; firewall allows SSH only; automatic security updates.
   Web dashboard: Ubuntu's Cockpit, reached through an SSH tunnel. iDRAC stays on a private network.
6. **Sign-ins.** GitHub and Claude are signed in by the owner after install, with access to this repository only.

## Rules for this machine

- Synthetic data only. No district export, backup or production credential is ever copied to it.
- It is not a school node, a Master Control host or a staging or production server.
- It is not registered as a GitHub Actions self-hosted runner. The repository is public, so a stranger's pull
  request could run code on it. CI stays on GitHub's runners.
- Code is kept on GitHub. The server itself is not backed up in the first release, so unpushed work and
  local settings are lost if its disk fails.

## Out of scope (first release)

EdOS Gold installer screens, server role profiles, a recovery partition, signed EdOS updates, the DEV-AI agent
roadmap, outside AI reviewers, local AI models and GPU setup, a custom dashboard. Each needs its own design.
iOS builds still need a Mac and Windows MSIX builds still need Windows.

## Slices (one pull request each, in order)

| Slice | Delivers | Proof |
|---|---|---|
| SRV-01a | Setup script | On a clean Ubuntu 24.04: unit and integration tests and `flutter test` pass; a second run succeeds |
| SRV-01b | ISO build script and autoinstall file | A virtual machine installs from the ISO; password SSH is refused; only the SSH port is open; no secret is in the image |
| SRV-01c | Install on the Dell | Disk, network and iDRAC work; the same checks pass; results recorded |

## Checked in virtual machines (2026-12-24)

Fully emulated processor of the Dell's generation, four cores.

- **The real image** starts in BIOS and UEFI modes, shows the disk, network, user and SSH screens, and asks before
  erasing, with "No" preselected. The test stopped there; nothing had been written to the disk.
- **An automatic test copy** (same setup script, test answers) installed fully. Only the SSH port was open and
  password sign-in was refused.
- **Setup at 6 GB:** succeeded with 5.0 GB still available at the lowest point and no swap used. Two copies started
  together both succeeded; the second waited.
- **Unit tests (at 8 GB):** 1,782 passed, 3 skipped, 1 failed. **Flutter tests (at 6 GB):** 572 passed, 2 failed, at
  least 4.1 GB available. All three failures are time limits; the same tests pass on a faster machine.
- **Not run there:** the integration tests, Android builds and browser tests.

## Not verified

- The server, as the owner reported on 2026-12-24: Dell PowerEdge (R520 by its chassis type), one Xeon E5-2407 (four
  cores, no AVX2), 6 GB of memory, a PERC H710 Mini with six 1 TB drives in RAID 5. The array stays as it is. Drive
  health and what is on the drives are not known.
- Installation needs a wired internet connection.
- The real image has not been taken past the erase confirmation, and nothing has run on the Dell.
