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
