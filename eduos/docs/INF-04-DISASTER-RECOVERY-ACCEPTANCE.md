# INF-04 disaster recovery acceptance

This plan coordinates the recovery portion of [LIVE-01 checkpoint 6](LIVE-01-RELEASE-CANDIDATE.md).
The owner’s real-environment drill remains outstanding. No drill results are recorded here.
INF-04 remains Partial and production remains on **HOLD**.

## Existing evidence and limits

| Component | Procedure or test | What a pass establishes | What remains open |
| --- | --- | --- | --- |
| INF-05 restore | [Restore rehearsal](MIGRATIONS.md#restore-rehearsal-inf-05), [restore drill](../test/integration/restore-drill.test.js), [backup and restore](../test/integration/backup-restore.test.js) | Synthetic CI checks a restored copy, including API isolation on a second cluster | Recoverability of protected backups and actual recovery times |
| INF-16 rollback | [Rollback](ROLLBACK.md), [compatibility test](../test/integration/rollback.test.js) | Synthetic CI rehearses the supported floor against the current schema | Exact deployment pair and operational rollback |
| Master Control restore events | [Migration 007](../db/master-control/007_restore_events.sql), [Master Control tests](../test/integration/master-control.test.js) | An append-only record identifies a reported restore and version skip | Whether the backup restored correctly |
| Master Control after restore | [Handler](../src/master-control/after-restore.js), [boundary selection test](../test/integration/boundary-active-release.test.js) | Audited event and selection clearing in synthetic tests | Current publication authority and acceptance by deployed districts |
| INF-17 monitoring | [Completion gates](SLOS.md#inf-17-completion-evidence-release-hold), [SLO tests](../monitoring/eduos-slo.test.yml) | CI evaluates SLO rules on synthetic series | Target coverage, alert delivery and human response |

## Acceptance sequence

Use trusted synthetic fixtures on an owner-approved, private disposable target. Keep traffic and live providers disconnected.
The commands below refer to the linked rehearsals. CI results cannot fill the real-environment column.
Keep one restricted, sanitized evidence record per attempt. Exclude credentials, dumps and personal data.

| Stage | Entry | Procedure or check | Exit and evidence to retain | Real environment |
| --- | --- | --- | --- | --- |
| 1. Prepare isolated target | Owner approves scope, operators, recovery objectives and stop thresholds | Apply INF-05 prerequisites and the cluster identity check in the backup and restore test | Record approvals, commit, artifact digest and distinct source and target cluster IDs. A [Compose copy](../scripts/compose-restore-drill.sh) alone stays on one cluster. | Not run |
| 2. Capture recovery point | Isolation verified and source agreed | INF-05 `npm run db:restore-drill -- snapshot` | Record UTC recovery point, backup reference and digest linked to the protected manifest. | Not run |
| 3. Restore separate database | Trusted snapshot matched to the approved target | INF-05 `npm run db:restore-drill -- restore` | Confirm a fresh database on the second cluster and successful restore step. Keep target reference and report. | Not run |
| 4. Verify integrity and tenant isolation | Copy created, still offline | Review the same command’s verification checks against INF-05 | Require exit 0, complete passing integrity and runtime isolation checks, including cross-district denial. Retain report and timings. | Not run |
| 5. Check rollback compatibility | Copy verified and release pair identified | [INF-16 rehearsal](ROLLBACK.md#before-an-upgrade) on separate scratch PostgreSQL using `npm run rollback:rehearsal` | Record both commits, passing result and coverage limits. Retain separate target rollback evidence. | Not run |
| 6. Check monitoring | Compatibility passed and private routing approved | Follow INF-17 alert pipeline and operator response checks using an isolated sink | Keep firing, receipt, acknowledgement and resolution times with reviewer confirmation of recovery. | Not run |
| 7. Reconcile | Restore, rollback and alert records available | Compare INF-05 report and recovery point with the exercise timeline and approved objectives | Record measured recovery time and data loss window, account for intervening changes and resolve discrepancies. | Not run |
| 8. Sign off | Evidence complete and objectives met | Human review under [ENG-07](ENG-07-RELEASE-EVIDENCE-REVIEW.md) | Operator and accountable owner record names, UTC decision time, scope, decision and evidence links. | Not run |

Master Control requires separate acceptance. Only after a separate Master Control restore, run
`npm run mc:after-restore` once before serving, as directed by INF-05. Keep the event ID, audit sequence
and version skip. Reconcile current publications and withdrawals before any reselection or explicit release use.

## Stop rules and owner decisions

Stop at the first failed or missing check, isolation doubt, unexpected egress or threshold breach.
Keep the copy offline, preserve sanitized failure evidence and record the blocker. Retry on a fresh target
after correction. On incompatibility follow [INF-16 failure guidance](ROLLBACK.md#if-it-fails).
Prefer a forward fix. Restoring over later writes requires an explicit district decision.

The owner still needs to approve the environment, recovery objectives, routing and rollback responsibility,
then supply protected-backup, target recovery, rollback and alert-response evidence. Drill sign-off alone
cannot clear checkpoint 6. [INF-11 capacity evidence](INF-11-DISTRICT-LOAD-DESIGN.md) and release approval remain separate.
