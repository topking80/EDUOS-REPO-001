# SRV-01 — EdOS R520 BIOS maintenance candidate

**Status:** read-only tooling and procedure proposed; physical acceptance and all firmware
or configuration changes are **HOLD**. INF-07 (local inference evaluation) is a dependency,
not a new firmware authority. The Dell is a development machine, not Master Control,
a staging host or a production school node. Use made-up data only.

## Scope and tracking

BIOS-001–015 are tracking references for this existing SRV-01 outcome, not new roadmap IDs.
Reuse [coding-server design](SRV-01-CODING-SERVER-DESIGN.md) and
[offline acceptance](SRV-09-OFFLINE-ACCEPTANCE.md); nothing in this document changes
their gates or [LIVE-01](LIVE-01-RELEASE-CANDIDATE.md).

| Ref | Scope | Disposition of this slice |
|---|---|---|
| BIOS-001 | Model, board, BIOS | Local projection; operator confirms chassis and service tag privately |
| BIOS-002 | Processor, RAM, boot, storage | Local projection; actual configuration requires attended inspection |
| BIOS-003 | iDRAC, temperature, PSU | Numeric readable thermal sensors only; full iDRAC and PSU health remain unknown |
| BIOS-004 | Official candidate and prerequisites | Candidate pinned; exact update sequence and compatible management firmware not established |
| BIOS-005 | Package digest | User-supplied local package comparison; real package not downloaded or checked here |
| BIOS-006 | Sanitized report | Read-only CLI; synthetic fixtures, not physical acceptance |
| BIOS-007 | Configuration comparison | Operator-transcribed observations; no import of raw setup exports or profile writes |
| BIOS-008 | EdOS Balanced | Advisory candidate only |
| BIOS-009 | EdOS Performance | Advisory candidate only |
| BIOS-010 | Backup | Procedure; no live backup or restore performed |
| BIOS-011 | Attended maintenance and recovery | Procedure; no maintenance executed, recovery path unverified |
| BIOS-012 | Baseline benchmarks | Plan; not executed on Dell |
| BIOS-013 | Owner-approved official firmware update | Blocked on separate, explicit maintenance approval and prerequisites |
| BIOS-014 | Post-update verification and identical benchmark | Blocked until approved update and profile evaluation |
| BIOS-015 | Read-only Master Control integration | Separate approval and reviewed contract required; no service or permission change |

## Official firmware reference (candidate, not an instruction to apply)

| Field | Candidate |
|---|---|
| Dell system | PowerEdge R520 |
| Version | 2.9.0 (24 March 2020; Dell rates it Urgent) |
| Driver ID | V134X |
| Linux Dell Update Package | `BIOS_V134X_LN_2.9.0.BIN` |
| Published SHA-256 | `f46ba23a621c9f9b418b4dc8b1b66bf103f201981e45644243ec546e8787fe54` |

Sources: [Dell package and release information](https://www.dell.com/support/home/en-us/drivers/driversdetails?driverid=v134x),
[Dell R520 manual, System Profile settings](https://dl.dell.com/topicspdf/poweredge-r520_owners-manual_en-us.pdf#page=24),
[Dell firmware update guidance](https://www.dell.com/support/kbdoc/en-us/000128194/updating-firmware-and-drivers-on-dell-emc-poweredge-servers),
[Dell component update precautions](https://www.dell.com/support/kbdoc/en-us/000333712/poweredge-how-to-do-firmware-updates-for-every-important-element).
Check the official product page again in the attended window. An older BIOS, an R520-compatible
motherboard part or a matching checksum does not establish exact chassis compatibility,
supported upgrade ordering, management-firmware prerequisites, signature verification or permission to flash.
For the intended R520, the owner must confirm the exact system privately, resolve the complete
installed iDRAC/Lifecycle Controller firmware inventory and supported upgrade sequence with Dell guidance,
and review the vendor signature/validation instructions before any update. In particular,
do not infer that a direct jump from an old 1.x BIOS to this 2.x package is supported.
If any prerequisite is unknown, stop. Do not alter a signed binary or bypass any firmware validation.

## Read-only CLI (Linux, Node 24, no dependencies)

From the repository root, as the operator without elevated privileges:

```sh
node eduos/deploy/coding-server/bios-maintenance.js inspect
node eduos/deploy/coding-server/bios-maintenance.js verify-package /private/operator/BIOS_V134X_LN_2.9.0.BIN
node eduos/deploy/coding-server/bios-maintenance.js compare balanced /private/operator/before.json /private/operator/after.json
```

No firmware is fetched, executed, staged or written. No shell, network, service, iDRAC or
TPM connection is made. The checksum command accepts only the named candidate, opens a bounded
regular file read-only, rejects leaf symlinks, and returns exit 0 only when the digest matches, 1 on mismatch;
invalid commands or inaccessible/invalid files return 2 without echoing the path. A match is
not signature or compatibility validation and never authorizes applying the package. Keep the
original vendor download in a private operator-controlled directory outside Git. Recheck the exact bytes
in the attended maintenance window.

Inspect reads fixed Linux DMI, procfs, EFI indicator, PCI storage classes/vendor/device IDs and
readable hwmon temperatures. Report fields are allowlisted. Unknown, missing, unreadable or
unrecognized values are null, not normal, healthy or absent. Known R520 board part references
may be reported; other board identifiers require manual confirmation. `efi-not-present` describes
the absence of the kernel EFI interface, not approval to change boot mode. PCI results do not
establish RAID configuration or drive health; thermal counts/max are not complete platform
sensor coverage. A critical alarm is false only if every reported sensor explicitly supplies
a clear alarm flag. iDRAC revision and power health require private attended inspection.
No hostname, service tag, serial, UUID, PCI address, disk WWN, IP, location,
credential, raw logs, raw BIOS export or arbitrary sensor text enters the output. Do not upload
unsanitized receipts or hardware identifiers to public GitHub.

The comparison accepts small operator-transcribed JSON files, **not** real system-configuration
exports or vendor input formats. It compares only these normalized observations:

```json
{
  "systemProfile": "Performance Per Watt Optimized (DAPC)",
  "bootMode": "legacy",
  "storageMode": "raid",
  "tpmEnabled": true,
  "secureBootEnabled": false,
  "eccEnabled": true,
  "patrolScrubEnabled": true,
  "thermalProtectionEnabled": true,
  "virtualizationEnabled": true,
  "ioVirtualizationEnabled": true
}
```

This example is fictional, not a recommendation for these values. Omit unavailable values;
only explicitly observed boolean values are accepted for the boolean fields. Boot is
`legacy` or `uefi`; storage is `raid`, `ahci`, `ata` or `hba`. The compare result says
same, different or unknown for each protected field, and match/different/unknown for
the selected preset. Comparing these normalized flags does not establish every firmware setting,
TPM state, RAID integrity or health. The operator must compare full private records at the console;
a same flag is not authorization, and unknown must not be treated as preserved.
A successful comparison exit code indicates that the comparison ran, not that it approved
the profile or resolved a mismatch.

## Advisory EdOS profile candidates

| Candidate | Dell System Profile (candidate for operator evaluation) | Workloads / limits |
|---|---|---|
| EdOS Balanced | Performance Per Watt Optimized (DAPC), Dell documented default | First candidate for routine coding, idle service and one-job-at-a-time container or database tests; measure power, thermal behavior and latency |
| EdOS Performance | Performance | Comparison candidate for CPU-bound builds or approved local inference only; may consume more power or heat; retain Balanced unless identical tests demonstrate a real benefit within limits |

The R520 manual describes default CPU power management (System DBPM/DAPC), memory frequency
(Maximum Performance) and Turbo Boost enabled where supported. No default or profile is assumed
to be currently active; available settings depend on installed hardware and BIOS. Do not individually
change memory timings, refresh, ECC/scrub, CPU thermal protection, TPM, secure boot, virtualization,
storage controller settings or existing boot mode. A preset can change subsidiary values: compare
the whole private baseline, not merely the preset. If it alters a protected setting or the comparison
cannot establish preservation, do not apply it. No tweaks to fan control, unsupported overclocking,
power limits or firmware security. A preset cannot add RAM, cores or supported instruction sets;
[the E5-2407 specification](https://www.intel.com/content/www/us/en/products/sku/64614/intel-xeon-processor-e52407-10m-cache-2-20-ghz-6-40-gts-intel-qpi/specifications.html)
does not promise turbo speed. Device health and RAM pressure may limit testing independently of BIOS.

## Maintenance and recovery gates (not executed)

1. Obtain explicit owner approval for the exact firmware artifact and supported order, a time window,
   attended physical console, stable power, verified power/thermal/storage health and recovery media.
   No unattended flash or auto-reboot. Preserve the original authorized remote-access configuration;
   do not expose management credentials to coding agents or change their access.
2. Record installed firmware revisions, enabled protections, storage/RAID and boot mode, boot entry/order,
   and full current BIOS configuration privately at the console. Record sanitized preflight values and
   exact code commit; no service identifiers, raw exports or credentials in evidence. Preserve existing
   boot mode even if the install guide recommends UEFI for a new blank-system installation.
3. Quiesce development workloads only within the owner-approved outage. Preserve unpushed/dirty work and
   take owner-approved, verified offline backups of needed development files and synthetic databases;
   test recovery separately. Never erase disks or include real school data or production backups.
   A RAID array is not a backup. Confirm usable physical console and vendor recovery procedure, and
   that the team can recover the OS without changing array, boot, TPM or security state.
4. Verify the official package bytes, vendor signature and compatibility/order requirements. Stop on missing
   or changed evidence, resource pressure, active jobs, incorrect platform, unhealthy hardware or
   unsupported prerequisites. Resolve iDRAC/Lifecycle prerequisites as separately approved work;
   do not bundle other firmware. Only the attended operator, after approval, uses Dell's supported update
   mechanism. No force option, unsigned firmware, automatic flash or reboot is provided here.
5. After the operator's approved update/restart, independently verify current firmware, existing boot
   mode and disk/RAID/OS health, TPM/security and thermal settings, temperatures and power health,
   RAM/CPU inventory, network/SSH and authorized development worktree integrity. Confirm expected
   Docker/dev-service status through existing approved operator checks without exposing secrets.
   If it fails to boot, freezes, reports invalid hardware or changes a protected setting, stop jobs
   and use the approved Dell recovery path and verified backups. No blind firmware downgrade,
   repeated flash, TPM clear, factory defaults, boot change or array rebuild. If recovery is uncertain,
   contact Dell support before continuing. Don't retry destructive actions.

## Synthetic baseline and comparison plan

No benchmark was run on the real server by this PR. Before any approved change, use the same current
synthetic test commit, fixture data, tool versions, environment, concurrency, cache state (record cold
or warm), service state and measured resource/thermal bounds for every baseline and candidate.
One light job at a time. Follow the existing [local checks](../README.md#local-checks-on-a-shared-linux-development-machine-hive-05b),
resource admission and offline-model boundaries. Do not override admission, start a new model or
service, access credentials, share private data, install anything or use real school records.
Use hosted CI for heavy builds; that evidence is separate from Dell acceptance.

| Workload candidate | Evidence to compare |
|---|---|
| Fixed isolated web/Node test slice | Test selection/count, pass/fail/skip, wall time, CPU/RAM/swap/I/O and thermal snapshots |
| Fixed PostgreSQL synthetic fixture, only if already isolated and approved | Same database/tool version and query/test count, time, failures, memory/disk and isolation results |
| Flutter test slice, only after admission | Same files, locked tool versions/cache and test counts, time and peak memory; no iOS claim |
| Existing approved offline model fixture (INF-07/SRV-03), only if already installed and within limits | Same model hash, prompt/check set, response validity, elapsed time, peak memory and explicit egress status; no new model/provider |

Capture the same evidence after the approved firmware update **without changing profile**, then,
if separately approved, compare Balanced and Performance on the same updated firmware and hardware.
Record interruptions, offlined or skipped workloads, missing measurements and health changes; do
not substitute tests from hosted CI for a real Dell result or claim an improvement from one run.
Failing health/authorization/admission/verification stops evaluation. Owner decides whether to retain
or restore the previous verified configuration using the attended recovery procedure.
Neither timing nor a BIOS checksum changes the release gates or authorizes Master Control integration.

## Validation and next review

Run `cd eduos && node --test test/bios-maintenance.test.js` on a normal clean development checkout.
Fixtures exercise successful reads, missing/invalid values, alarm reporting, protected-setting
comparisons, wrong candidate name, digest mismatch, file limits/type/change checks and unsupported
commands. Real firmware, device access, health sensors, benchmark times and actual update compatibility
are deliberately not exercised. Future BIOS-015 may propose a separate minimal read-only, role-scoped
health projection into existing Master Control after independent security/privacy review:
no serials, credentials, arbitrary command bridge, remote firmware management or automatic action.
