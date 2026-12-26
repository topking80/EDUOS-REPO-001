# EdOS coding server: USB installer build plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans (or
> superpowers:subagent-driven-development) task by task.

**Goal:** an `EdOS-Server-amd64.iso` that installs the coding server from USB or iDRAC.

**Architecture:** the official Ubuntu Server ISO plus `autoinstall.yaml` and one setup script that runs on first
boot. No custom installer screens.

**Tech stack:** bash, `xorriso`, Ubuntu autoinstall, systemd, `node:test`.

**Spec:** [`SRV-01-CODING-SERVER-DESIGN.md`](SRV-01-CODING-SERVER-DESIGN.md)

## Global constraints

- Ubuntu Server 24.04 amd64; Node >= 24.7; Flutter 3.47.9; PostgreSQL 16 from the repository's compose files.
- No password, key or token in the ISO or the repository. No student data. The ISO is never committed.
- Every download is checked against the publisher's checksum (the Ubuntu ISO also against its signature).
- One pull request per task, branched from `main`, in this order.

## Review focus

1. No SSH key imported: password sign-in must stay usable on the console and the script must not disable SSH
   password sign-in until a key exists.
2. No network or a failed download on first boot: the service fails visibly and a rerun finishes the job.
3. Checksum or signature mismatch: the build stops and leaves no output ISO.
4. More than one disk, or a RAID volume: the storage screen is shown; nothing is erased without a choice.
5. The setup script runs a second time: it succeeds and repeats no change.

## Task 1: setup script (SRV-01a)

**Files:** create `eduos/deploy/coding-server/setup.sh`, `eduos/deploy/coding-server/README.md`,
`eduos/test/coding-server.test.js`; add the folder to `eduos/docs/CODEBASE-MAP.md`.

**Produces:** `setup.sh`, run as root, no arguments, exit 0 only when every tool is installed.
It reads the admin user as UID 1000 and installs what design step 4 and 5 list.

- [x] Test `setup.sh checks every download and turns off SSH passwords only with a key`: `bash -n` passes; each
  `curl` download has a matching `sha256sum -c` or apt signing key; `PasswordAuthentication no` sits inside a
  check for a non-empty `authorized_keys`.
- [x] Run `node --test test/coding-server.test.js`: fails (no script).
- [x] Write the script. Run the test: passes.
- [ ] On a clean Ubuntu 24.04: run it twice (both exit 0), then the unit tests and `flutter test`. (Partly done: see "Checked in virtual machines" in the design.)
- [x] Commit.

## Task 2: installer image (SRV-01b)

**Files:** create `autoinstall.yaml`, `edos-setup.service`, `build-iso.sh` in `eduos/deploy/coding-server/`;
extend the test and README.

**Consumes:** `setup.sh`. **Produces:** `build-iso.sh <output.iso>`.

- [x] Test `autoinstall keeps disk, network, user and SSH screens interactive and holds no secret`:
  `interactive-sections` is exactly `[storage, network, identity, ssh]`; `ssh.allow-pw` is `false`; there is no
  `identity`, `password` or `authorized-keys` value.
- [x] Test `a bad checksum leaves no ISO`: run `build-iso.sh` against a local fixture whose checksum is wrong;
  it exits non-zero and the output path does not exist.
- [x] Run both: fail.
- [x] Write the files. `late-commands` copies `/cdrom/edos/` into the target and enables the service; the
  service runs `setup.sh` until it has succeeded once. `xorriso ... -boot_image any replay` keeps UEFI boot.
- [x] Run the tests: pass.
- [ ] Build the real ISO and install it in a VM (design SRV-01b proof). Without that run, say "not booted". (Partly done: see "Checked in virtual machines" in the design.)
- [x] Commit. The owner writes the ISO to USB with Rufus or balenaEtcher, or mounts it in iDRAC.

## Not in this plan

A GitHub Actions runner on the Dell. The design forbids it while the repository is public. If the owner makes
the repository private and wants one, it gets its own design change first: a separate virtual machine (CI jobs
need Docker, which amounts to root), single-use registration, and `runs-on` changes. macOS and Windows jobs would
stay on GitHub's machines.
