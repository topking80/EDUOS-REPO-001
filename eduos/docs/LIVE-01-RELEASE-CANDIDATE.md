# LIVE-01 — production release candidate register

**Decision: HOLD.** Documentation audit only, 26 December 2026 (27 December UTC).
Source snapshot: [main 1e9abbb3](https://github.com/topking80/EDUOS-REPO-001/commit/1e9abbb3da1603a5e575e8b9bf0ef31a7085849c).
Candidate artifact, digest, target host, operator and approved cohort: not established.
[CI run 52054201662](https://github.com/topking80/EDUOS-REPO-001/actions/runs/52054201662) was queued when inspected; no exact-head pass claimed.

## Authority and reconciliation

The [master roadmap](MASTER-ROADMAP.md) remains authoritative for capability status, the [backlog](MASTER-ROADMAP-PR-BACKLOG.md) for implementation slices and the [acceptance report](MASTER-ROADMAP-ACCEPTANCE.md) for recorded tests. ENG-07 governs release states separately. Its Merged, Built, Validated, Approved, Deployed, Enabled, Verified and Complete states must not be inferred from one another. A capability Verified in the master roadmap is not a production Verified release.

The recorded acceptance baseline is 30 previously Verified plus 29 newly Verified of 45 reviewed built rows; 16 of those 45 remain unverified. This is historical evidence, not a current total or launch percentage. Partial/planned rows and Time Capsule were not rechecked by that report. No status promotion here.

| Finding | Disposition |
| --- | --- |
| APP-14 | Backlog 1.11 records web #1090 and phone #1091 access reviews; remove stale missing-screen assertion, retain rollout and journey acceptance. |
| APP-03 | Backlog records #1114, #1115, #1122; retain remaining phone parity and intervention/reporting work. Historical phase re-verification remains dated. |
| INF-03 | #863 private staging profile exists; national configuration is not built and no actual staging run is evidenced here. |
| INF-05 / INF-16 / INF-11 | #888 / #916 / #917 tooling is merged; real restore, rollback and district-size/target-hardware evidence remain. |
| SAFE-06 | #1142 open at query time; no credit for calendar-notice screens until merged and checked; push/SMS and private-school declaration remain gated. |
| AUD-02 | Targeted open-PR query returned #1139, #1140, #1141, #1142, #1143; not a full ancestry audit or exhaustive merge reconciliation. #1143 server bind failure fix is release-relevant; artwork PRs are independent. |

## Release sequence (integration checkpoints, not new capability IDs)

Only LIVE-01 is registered here. The following numbered checkpoints reference existing IDs; do not duplicate their implementation PRs or add them to the backlog count. Register a new permanent ID only after exact-scope collision review and owner agreement where required.

| Checkpoint | Existing scope | Evidence needed | Accountable role / blocker |
| --- | --- | --- | --- |
| 1. Baseline | AUD-01–08 | Current main ancestry, open PR disposition, exact-head CI, version and migration inventory | Maintainer; queued CI and full reconciliation outstanding |
| 2. Private staging | INF-03, INF-02 | Existing PRIVATE-STAGING preflight, isolated host, synthetic district bootstrap, TLS and second-machine isolation checks | Owner/operator; host and approval absent |
| 3. Identity and core school day | APP-01–06, APP-14, SIGN-01 | Web role sign-in/out, teacher attendance/assignment/grade, student and guardian views, office and delegated leadership; foreign role/district denials | App maintainers and school operator; partial capabilities and journey evidence |
| 4. Transport and safety | APP-11–12, TRN-*, SAFE-* | Authorized boarding/handoff, alert/room status, dismissal/reunification and contingency drill; no student GPS | Safety and transport leads; scope decisions and device evidence |
| 5. Other school operations | APP-07–10, APP-13, APP-15, OPS-*, FIN-*, HD-* | Authorized health/counseling, library, staffing, meals, maintenance, financial separation and help escalation; retention decisions | School leads and privacy/finance owners; missing slices and rollout evidence |
| 6. Recovery and capacity | INF-04–05, INF-11, INF-16–17 | Restore separate database, rollback compatibility, measured load and alert response | Operator; target environment and routing approval |
| 7. Independent review | INF-12–15, AUD-05–06 | Accessibility, penetration and architecture review, incident exercise and findings disposition | Owner and independent reviewers |
| 8. Device and federation expansion | INF-01–02, INF-06–10, HSP, federation and athletics roadmap phases | Separate hardware, signing, distribution, failover and governance evidence before inclusion | Owner; hardware, keys, Apple account and approvals |
| 9. Release decision | ENG-07, LIVE-01 | Exact artifact, approved scope, training, support, stop thresholds, rollback owner, pilot and post-deployment evidence | Accountable owner; HOLD |

## Non-negotiable first milestone

One fictional school, web only, privately rehearsed with synthetic identities and a second synthetic district for isolation checks. Follow [PRIVATE-STAGING](PRIVATE-STAGING.md): disposable approved host, loopback TLS, no public forwarding, no live providers or real records, separate restore, no destructive volume removal. Master Control is a separate service and requires separate acceptance. No school pilot, production deployment, paid hosting, credentials, external messages, or public exposure is authorized by this PR. iOS remains deferred for the initial web-only rehearsal; this is not a waiver for a future mobile release.

## Evidence and release blockers

All ENG-07 HOLD conditions remain binding: unknown or mismatched artifact; failing/missing/wrong-head checks; unresolved security/privacy/tenant/governance findings; insufficient migration/backup/restore evidence; missing configuration/signing/provider/monitoring readiness; missing pilot or human approval; unclear rollback ownership or stop criteria. No exception may waive student safety, tenant isolation, legal obligations or repository prohibitions.

Before any real pilot or production rollout, the accountable owner must record exact commit and artifact digest, target and cohort, applicable checks and reviews, recovery point, configuration validation, support and training, monitoring and stop criteria, named rollout/rollback owners, decision timestamp and next review, and post-deployment acceptance. No production evidence is supplied here. Optional artwork, themes, experimental AI and national expansion are outside the first rehearsal, not withdrawn.

## Audit boundary

Read the pinned roadmap, backlog and acceptance documents; checked repository rules, private staging, release evidence standard, open PR search and main workflow metadata. No full source/ancestry audit, local test execution, real host or deployment verification. Recheck main and open PRs before each follow-up. LIVE-01 is a plan/audit only; no runtime, permission, workflow or deployment changes.

## Reconciliation — 30 December 2026

**Production remains on HOLD.** Reconciliation base is `main` at `4c414663`. This register defines 9 integration checkpoints. No 12-checkpoint list was found in the repository. **Owner question** — Which list does “12 launch checkpoints” refer to?

The PRs below show selected merges since the 26 December snapshot. They establish no checkpoint completion, verification or approval.

| Checkpoint | Merged evidence | Remaining blockers | Status |
| --- | --- | --- | --- |
| 1. Baseline | Roadmap reconciliation #1299, budget-day test fix #1323, [evidence ledger](ENG-07-EVIDENCE-LEDGER.md) #1326 | Refresh ancestry and open PRs, exact-head CI, version and migration inventory | Open |
| 2. Private staging | No rehearsal evidence identified | Owner-approved isolated host, preflight, synthetic bootstrap, TLS and second-machine isolation checks | Blocked |
| 3. Identity and core school day | Family slips #1301, attendance date #1304, teacher handoffs #1313, offline queue session handling #1316 | Rehearse sign-in through sign-out, attendance, assignments, grades, family and delegated access, role and district denials | Open |
| 4. Transport and safety | Bus incident pages #1317, uncertain notice sends #1320 | Decide notice scope and demonstrate boarding, handoff, alerts, dismissal and reunification on devices in a contingency drill | Open |
| 5. Other school operations | Library #1303, support queue #1308, staffing #1311, inspections #1312, case notes #1315, health visits #1319 | Retention decisions and role-based rehearsals including meals, finance separation and help escalation | Open |
| 6. Recovery and capacity | [Load design](INF-11-DISTRICT-LOAD-DESIGN.md) #1334 and [recovery plan](INF-04-DISASTER-RECOVERY-ACCEPTANCE.md) #1341 | Approve recovery targets and routing. Real restore, rollback and alert drill and district-scale target-hardware run outstanding | Blocked |
| 7. Independent review | Alert triage #1324, accessibility findings #1336 and #1338, security plan #1337, architecture handoff #1339, incident scenarios #1340 | INF-12 and INF-14 reviewers unappointed. Penetration test and INF-15 exercises unrun. Findings remain open | Blocked |
| 8. Device and federation expansion | [Device matrix](INF-10-DEVICE-ACCEPTANCE-MATRIX.md) #1335 | No physical-device runs. Hardware, keys, Apple account, distribution, failover and governance approvals outstanding | Deferred |
| 9. Release decision | ENG-07 ledger #1326 records earlier merges | Missing candidate digest, approved target and cohort, pilot evidence, support, training, monitoring, stop criteria and named rollback owner | HOLD |

### Carried findings and owner decisions

- [INF-12](INF-12-ACCESSIBILITY-REVIEW.md) retains 30 serious axe `target-size` findings on the “Automatic import” summary at `app.js:14098`. Local reproduction and a passing CI scan remain unexplained.
- SRV-06 — `offline-worker.py:472` opens `spool/.lock` with `open("a")`, which follows symlinks. Owner decision pending. [Offline image acceptance](SRV-09-OFFLINE-ACCEPTANCE.md) remains separate from web staging.
- [INF-13](INF-13-SECURITY-TEST-PLAN.md) awaits owner dismissal decisions for CodeQL #269 and #259 and owner triage of `legacy-app.js:284–285`.

The [owner’s 12 milestones](#owners-12-milestones--30-december-2026) resolve the list question. The owner must authorize the private synthetic rehearsal, appoint reviewers and assign recovery and rollback responsibility. Production stays on HOLD pending the outstanding checks, drills, findings disposition and an artifact-specific ENG-07 decision.

## Owner's 12 milestones — 30 December 2026

**Production remains on HOLD.** The 9-vs-12 question is resolved. The register lists 9 integration checkpoints. Mathew supplied a separate list of 12 product milestones on 30 December 2026 at 7:19 AM EST, reproduced verbatim below.

1. Rehearse one fictional school privately.
2. Verify Master Control and EDEN separately.
3. Complete role-based school-day acceptance.
4. Verify parent-to-school communications.
5. Complete transportation and SafetyOS drills.
6. Verify school and district isolation.
7. Verify backup, restore and rollback.
8. Complete independent security and accessibility reviews.
9. Complete administrator training and support procedures.
10. Authorize a controlled pilot.
11. Complete pilot acceptance.
12. Obtain production release approval.

| Milestone | Matching checkpoint(s) | Remaining blockers |
| --- | --- | --- |
| 1 | 2. Private staging | Owner-approved isolated host, preflight, synthetic bootstrap, TLS and second-machine checks |
| 2 | no direct checkpoint | Master Control requires separate acceptance. The register records no EDEN-specific blockers. |
| 3 | 3. Identity and core school day, 5. Other school operations | Role-based rehearsals across classrooms, families, delegated leadership and school operations |
| 4 | no direct checkpoint | Family access rehearsal remains open under 3. The register identifies no specific parent-to-school communication blocker. |
| 5 | 4. Transport and safety | Notice scope and device drill covering boarding, handoff, alerts, dismissal and reunification |
| 6 | 2. Private staging, 3. Identity and core school day | Second-machine isolation checks and role and district denials. Neither checkpoint explicitly covers school-to-school denials. |
| 7 | 6. Recovery and capacity | Recovery targets, backup evidence, separate database restore and rollback drill |
| 8 | 7. Independent review | Reviewer appointments, penetration test and disposition of security and accessibility findings |
| 9 | 9. Release decision | Training and support evidence |
| 10 | 9. Release decision | Candidate digest, approved target and cohort, monitoring, stop criteria and named rollback owner |
| 11 | 9. Release decision | Pilot and post-deployment acceptance evidence |
| 12 | 9. Release decision | Outstanding checks, drills, findings and artifact-specific ENG-07 decision |

**Open owner decisions.** Authorize the private synthetic rehearsal, appoint reviewers, approve recovery targets and routing, assign recovery and rollback responsibility, and resolve the SRV-06 and INF-13 items above. Pilot and production authorization remain open.
