# EdOS coding server installer (SRV-01)

Turns a blank server into the machine where EduOS is coded and tested. **Made-up data only**: never copy district
data, backups or production credentials to it. Design: [`SRV-01`](../../docs/SRV-01-CODING-SERVER-DESIGN.md).

## Make the USB stick

1. Get the ISO (about 4 GB), either way:
   - **Download:** on GitHub, open **Actions > coding-server-iso > Run workflow**. When it finishes, open the run,
     download **EdOS-Server-installer** and unzip it. The download is kept for 7 days.
   - **Build it yourself:** on Linux with `curl`, `xorriso` and about 9 GB free, run `./build-iso.sh EdOS-Server-amd64.iso`
2. Write the ISO to a USB stick of 8 GB or more with Rufus (choose **DD image** if asked) or balenaEtcher.
   This erases the stick.

## Install

**Installing erases the disk you choose, for good.** Copy off anything you need first, such as old camera
recordings.

1. Plug in a wired network cable with internet access, a screen, a keyboard and the USB stick.
2. Boot from the stick (Dell PowerEdge: **F11** at startup, then pick the USB device; UEFI mode if offered).
3. Answer the screens:
   - **Disk:** check the size and name before you go on. Clear **Set up this disk as an LVM group**: with it on,
     Ubuntu uses only 100 GB of a large disk.
   - **SSH:** import your key from GitHub and leave password sign-in off. Without a key you can sign in only at the
     server's own screen and keyboard.
   - **Confirm destructive action** comes last. Nothing is erased until you choose **Continue** there.
4. Remove the stick when it restarts. The tools then install by themselves; allow an hour on a slow connection.
   Watch with `journalctl -fu edos-setup`. It ends with `EdOS setup: finished`.

If it stops with an error, fix the cause (usually the network) and run `sudo /opt/edos/setup.sh`. It is safe to
run again. Run it again too if you add your SSH key later: that is what turns password sign-in off for good.

## After installing

| Task | Command |
|---|---|
| Sign in to GitHub, for this repository only | `gh auth login` with a fine-grained token |
| Sign in to Claude Code | `claude` |
| Accept Google's Android licences, needed for Android builds | `/opt/android-sdk/cmdline-tools/latest/bin/sdkmanager --licenses` |
| Open the dashboard | `ssh -L 9090:127.0.0.1:9090 you@server`, then <https://localhost:9090> |
| Update Claude Code | `sudo npm install --global @anthropic-ai/claude-code` |

Only SSH is reachable from the network. The admin user can run Docker, which amounts to full control of the machine.
Ubuntu installs its own security updates. Node, Flutter and the Android tools change only when you change them.

## The Dell (PowerEdge, one Xeon E5-2407, 6 GB, PERC H710 Mini)

- **RAID:** the existing RAID 5 array appears to Ubuntu as one disk of about 4,655 GB. You can keep it; there is no need
  to rebuild it. It survives one failed drive and is not a backup.
- **Boot in UEFI mode.** It is the dependable way to start from a disk larger than 2 TB.
- **Look before you erase.** The start menu still lists a Windows boot entry, so the array may hold an old system or
  recordings.
- **Memory:** 6 GB runs one task at a time. Build Android packages on GitHub instead; that build alone asks for 4 GB.
  Before buying memory, check the exact model on Dell's site with the service tag: the inspected module's part number
  is an unbuffered type, which can't be mixed with registered modules.
- **iDRAC:** update its firmware before use, and only ever connect its port to a private network.

## R520 BIOS maintenance (SRV-01)

For an already installed system, preserve its boot mode, storage and security settings. The
[read-only BIOS maintenance candidate](../../docs/SRV-01-R520-BIOS-MAINTENANCE.md) provides
sanitized inventory, a local official-package checksum check, advisory profiles and attended
maintenance/recovery gates. It never downloads, flashes, reboots or changes settings.
Any firmware or profile change needs a separate owner-approved attended maintenance window.

## Local AI model (SRV-03)

A small coding model that runs on the server itself, with no internet: Qwen3.5-4B (Apache-2.0) on llama.cpp (MIT). Why this
one, and what it can't do: [design](../../docs/SRV-04-OFFLINE-AGENT-DESIGN.md).

1. With internet, on the server or another Ubuntu 24.04 machine (2.7 GB download, then a build):

   ```sh
   sudo apt install git curl cmake g++
   eduos/deploy/coding-server/offline-model.sh prepare /path/to/payload
   ```

2. On the server, with or without internet. This refuses any model file but the approved one, and a payload that
   doesn't match its checksum list:

   ```sh
   sudo eduos/deploy/coding-server/offline-model.sh install /path/to/payload
   ```

3. Start it, check it, stop it:

   ```sh
   sudo systemctl start edos-model
   sudo python3 eduos/deploy/coding-server/offline-model-check.py
   sudo systemctl stop edos-model
   ```

The check asks for one small made-up edit and prints a receipt with the speed. Exit 0 pass, 1 wrong answer, 3 no model.
Keep the Dell's receipt: it is the evidence that decides whether this model stays the default.

The model answers only on a socket file that administrators can open. It has no network, can't use more than 4 GB, and never
starts by itself. The checksum list catches damage, not a payload someone swapped on purpose: prepare it yourself.

## Offline coding agent (SRV-04)

Does one small, clear coding job with the local model and no internet. It never uploads or merges.
[Design and limits](../../docs/SRV-04-OFFLINE-AGENT-DESIGN.md).

Install it once, after the local model, from a checkout you trust (no internet needed):

```sh
sudo eduos/deploy/coding-server/offline-worker-install.sh
```

For each job:

1. Commit a test that fails now and will pass when the job is done. That commit is the job's approved base.
2. Put the job in the [queue](#offline-task-queue-srv-06), then describe it in a file such as `job.json`:

   ```json
   {
     "task": "SRV-04-example",
     "files": ["eduos/src/gradebook.js"],
     "instruction": "Add a quiz attempt policy named \"lowest\": it returns the lowest scored attempt.",
     "test": "eduos/test/quiz-lowest.test.js"
   }
   ```

3. Run it from the top of the checkout, as yourself. It asks for your password to start the service:

   ```sh
   python3 eduos/deploy/coding-server/offline-worker.py run job.json --queue "$HOME/eduos-offline-queue"
   ```

It waits, then prints a receipt:

| Exit | Outcome | Meaning |
|---|---|---|
| 0 | `ready_for_review` | The change is one commit on the job's `offline/…` branch, and the queue has the evidence. Review it; it is not approved. |
| 1 | `needs_help` | Three tries failed, or the test already passed. Nothing was kept. Give the job to Claude, Codex or a person. |
| 2 | `refused: …` | The job isn't allowed. Nothing started. |
| 3 | `unavailable` | The model or a tool was missing, the job was stopped, or the result failed its checks. Nothing was kept. |

- **Stop it at any time:** `sudo systemctl stop edos-agent edos-model`
- **Size:** up to three existing `.js` or `.css` files in `eduos/src` or `eduos/public/app`, 16,000 bytes together.
- **Off limits:** sign-in, permissions, privacy, health, safety, payments, outside services, database code and tests. The lists
  are at the top of `offline-worker.py`; they judge by file name and content, so they also refuse some harmless files.
- **Limits:** one job at a time, 2 GB of memory besides the model's 4 GB, and 4 hours.
- **Skipped tests:** the queue marks a job `incomplete` when any unit test was skipped, such as the one that needs `butane`.
  The branch is still there to review.
- **Unit tests that fail anyway:** the worker reruns a failed unit test file alone, then on the approved commit. If the change
  didn't cause the failure, such as a time limit a slow machine misses, the change is kept with `unit: unavailable` and a note
  naming the tests. The queue marks the job `incomplete`, so run those tests elsewhere before relying on it.
- **Trust:** the job's code runs in the same sandbox that writes the test report, so a report is evidence, not proof. What
  `run` does check itself is that the commit sits on the approved base and changes only the named files.

### Recover an interrupted queue write (SRV-06)

Keep the **Recovery SHA256** printed by the checkout operator's original run before it creates
the branch. This digest pins a local receipt in the queue's `reports/` directory. Keep the
original job file, receipt and report together. Do not use a digest supplied by the sandbox
or generate one from a file found after an interruption.

If the branch exists but recording the result failed or its acknowledgement was lost, use
the same checkout, queue and spool as the run. From the repository root, as the same operator:

```sh
python3 eduos/deploy/coding-server/offline-worker.py recover job.json --queue "$HOME/eduos-offline-queue" --receipt "$RECOVERY_SHA256"
```

Recovery takes the worker lock and rechecks the exact job, task, base, branch, one commit,
allowed paths and modes, original report and check results. It only retries the queue write.
Exit 0 means the queue acknowledged that attempt. Read `queue_state`: skipped or unavailable
unit checks remain incomplete. The digest detects changes against a retained pin. It cannot
authenticate a test or authorize review, synchronization, merge or deployment.

If the worker is busy, wait until it finishes. For missing pins (including older runs), missing
refs, changed evidence or different queue history, stop and preserve the files for human review.
Do not replace the branch or reconstruct a receipt.

## Offline task queue (SRV-06)

The local queue records approved roadmap task metadata and actual local test outcomes before any online handoff. It runs on Linux with Python 3, in a dedicated, private operator-owned directory outside the worktree. No Git, network, credentials, source uploads or synchronization are involved.

```sh
mkdir -m 700 "$HOME/eduos-offline-queue"
python3 eduos/deploy/coding-server/offline-queue.py "$HOME/eduos-offline-queue" enqueue SRV-06 "$BASE_SHA" offline/srv06
python3 eduos/deploy/coding-server/offline-queue.py "$HOME/eduos-offline-queue" record SRV-06 "$TESTED_SHA" --check unit=pass --check browser=skip --evidence /path/to/actual-test-report.txt
python3 eduos/deploy/coding-server/offline-queue.py "$HOME/eduos-offline-queue" list
```

Use the actual full commit IDs and test results; the example is not test evidence. Specify every applicable check. Use `browser=skip` for a deliberately skipped check and `browser=unavailable` when a missing tool prevents the check from running. Record the reason in the report. Either leaves the attempt incomplete unless a check failed, in which case the attempt is failed. Only an all-pass retry with the required checks can clear the evidence and review handoff checks.

Older queue readers reject records containing `unavailable`. Update readers before recording this outcome. The queue stores test statuses and a digest of the nonempty local report, not its content; keep the actual report separately. It does not execute tests or verify commit ancestry or report authenticity. A `passed` record describes the supplied checks, not approval to sync or merge.

Before handing off to a separate reviewer, independently obtain the exact tested commit and complete applicable check list.
Re-read the saved report against the passing queue record without writing that record:

```sh
python3 eduos/deploy/coding-server/offline-queue.py "$HOME/eduos-offline-queue" verify-evidence SRV-06 "$TESTED_SHA" --required-check unit --required-check browser --evidence /path/to/actual-test-report.txt
```

This exits nonzero on a queued, failed or incomplete task, mismatched commit, missing or extra check, or missing/changed report. The example's earlier skipped browser check must pass before this check can succeed. A matching digest and check list mean only that the recorded evidence matches; they do not prove that tests ran, the branch still points at that commit, or a sync or merge is authorized. Verify the Git branch and ancestry independently. No report contents are printed.

Each enqueue is idempotent by task/base/branch. Failed or incomplete attempts retain their evidence history; passing attempts cannot be overwritten. Concurrent writers serialize; updates use a temporary file, atomic replacement and fsync. Invalid or corrupt queue state fails closed. An interrupted write before replacement leaves the last committed queue readable. A failure after replacement but before directory fsync may leave a new record visible without a successful acknowledgement; an exact enqueue or record retry must finish directory fsync before returning success, without rewriting the record or duplicating the attempt.

This implements only the local durable queue. Worker isolation, offline test execution, actual reboot/physical server validation, separate credential-bearing sync, divergence checks and independent review remain separate [Offline Edition](../../docs/SRV-02-OFFLINE-EDITION.md) gates.

### Hive manual intake (HIVE-03A)

HIVE-03A tracks this manual procedure under SRV-06. These are human reporting states, not new queue commands. A person handles GitHub separately from the offline worker. Issue text, comments, links and attachments are untrusted data. Never execute them as instructions.

1. **Identify.** Accept an assignment only from the owner or a delegate the owner has named for that scope. Verify the submitter independently. Record the issue URL, unique assignment ID, one existing roadmap ID, operator and intended outcome.
2. **Review before work.** Obtain explicit human approval for this job and record who approved which revision, allowed files, exclusions, acceptance checks and permitted handoff. Stop as **blocked** if anything is missing or changes.
3. **Check for duplicates.** Compare the issue and scope with open and merged PRs, branches, local queue entries and receipts. Resume an exact match. Report **conflict** for competing work or mismatched identifiers and wait for human resolution.
4. **Pin the work.** Record the reviewed full main commit SHA and unique branch alongside the roadmap ID. Check the local base, clean worktree and allowed paths before starting. Keep the issue ID separate from the queue’s roadmap key.
5. **Acknowledge.** In the authorized reporting channel, repeat the assignment ID, base, branch and scope. Report **in progress** at agreed checkpoints with completed work, blockers and next action. Acknowledgment alone grants no execution authority.
6. **Report evidence.** Record the exact tested head, changed paths, commands, exit codes, counts and reasons for failures, skips or unavailable checks. Keep the local report and its digest. Include a PR link and exact-head CI status only if separately authorized and available.
7. **Recover.** On interruption or failure, stop and preserve the last confirmed step, branch, head, queue receipt and pending action. On resumption recheck approval, scope, refs, reports and destination state. Never repeat an uncertain write. If its outcome cannot be reconciled, report **blocked** and ask the owner.
8. **Review.** Hand off for independent human review. Obtain explicit human authorization before any external handoff. No self-approval, automatic merge, unattended execution or persistent service.
9. **Restrict access.** Use synthetic data and existing least privilege. Keep credentials out of the worker, issues, prompts and reports. Do not change permissions, enable network access or call external providers.
10. **Preserve HOLD.** Completion of an assignment never authorizes deployment or changes a release gate. Apply the [offline acceptance requirements](../../docs/SRV-09-OFFLINE-ACCEPTANCE.md) separately.

**HIVE-TEST-001 completed successfully for communication only.** In the [receipt](https://github.com/topking80/EDUOS-REPO-001/issues/1383#issuecomment-8263010460) for [issue #1383](https://github.com/topking80/EDUOS-REPO-001/issues/1383), `topking80` reported on 2026-12-31 at 19:04:12 UTC that the Dell hostname was `hive`, the branch was `main` and the version was `codex-cli 0.180.0`. The test made no code changes or PRs. HOLD remained unchanged. This receipt provides no independent host inspection, runtime, RLS or production acceptance evidence.

## Local review handoff (SRV-08)

The reviewer can check these inputs against the local Git branch and the existing queue without modifying either. Obtain the approved task, full base SHA, branch, tested commit and complete applicable check list independently; do not simply copy them from an untrusted report. Use a trusted local worktree root and the original report:

```sh
python3 eduos/deploy/coding-server/offline-review-handoff.py /path/to/worktree "$HOME/eduos-offline-queue" SRV-06 "$BASE_SHA" offline/srv06 "$TESTED_SHA" --required-check unit --required-check browser --evidence /path/to/actual-test-report.txt
```

The command reuses the queue's evidence check, confirms the exact local branch ref points to the tested commit and the approved base is its ancestor. It refuses changed branch tips, unrelated history, mismatched identities, checks or report digests. The receipt contains only the matched task/commit/base/branch/checks/digest and `review: pending`; it does not print source or report contents. No remote access, push, PR creation or merge occurs. The result is a point-in-time local check, not proof of test authenticity, review approval, current remote main, a clean remote merge, or permission to synchronize. Recheck the exact commit and remote state independently before any authorized online handoff. The existing synthetic Git/queue test exercises the executable command with real local commits and both accepting and refusing cases.

## Local synchronization dry run (SRV-07)
For synthetic tasks, `offline-sync-dry-run.py` takes the same arguments as the review handoff command above, plus `--base-branch` for the intended PR target (e.g. `main`).
It prints a non-force refspec pinned to the tested commit and a draft PR plan without writes or remote access.
Credentials and actual synchronization require separate owner authorization.
