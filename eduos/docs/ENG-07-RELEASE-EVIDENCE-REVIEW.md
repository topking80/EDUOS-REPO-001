# ENG-07 — Final evidence and release review

## Purpose

Use this standard before approving a release, pilot expansion, production deployment, or other consequential enablement. It establishes a traceable go/no-go decision based on the exact code, artifact, configuration, and target environment being released.

ENG-07 is a release decision aid, not authorization to deploy. A merge, green CI run, or completed checklist does not independently authorize production changes. Required human approvals and change controls remain in force.

## 1. Identify exactly what is being released

Record:
- release name and version;
- source repository, target branch, and exact commit SHA;
- build workflow/run and immutable artifact identifier or digest;
- target environment, region/tenant cohort, and intended enablement scope;
- supported client/API/database version combinations;
- release owner, operator, approver, and decision timestamp.

Do not approve an ambiguous moving branch or artifact that cannot be tied to the reviewed source commit. If the artifact is rebuilt, verify that the new artifact is traceable to the intended source and rerun the checks invalidated by the rebuild.

## 2. Establish build and test evidence

Link the actual results for the exact release candidate:
- required CI workflows and protected-branch checks;
- unit, integration, end-to-end, browser/accessibility, and Flutter checks applicable to changed surfaces;
- security scanning and dependency review;
- migration, grant, RLS, and negative authorization tests for data or permission changes;
- supported-version and upgrade/rollback compatibility tests;
- known failures, flaky checks, approved exceptions, and checks not run.

A check is passing only when its result is visible and tied to the release candidate. A green run on a different commit, a skipped job, or an unverified local assertion is not release evidence.

See the [Grok Bot buildout evidence and independent review ledger](ENG-07-EVIDENCE-LEDGER.md).

## 3. Review security, privacy, and governance

Confirm the change has an accountable review of:
- authentication, authorization, role and tenant boundaries, forced RLS, and runtime database grants;
- secrets handling, configuration exposure, CSRF, rate limits, and audit events;
- student/family data minimization, purpose, consent, retention, deletion, legal holds, and access logging;
- third-party integrations, data flows, subprocessors, and approved sharing boundaries;
- dependency vulnerabilities, artifact integrity, provenance, and signing;
- accessible user flows and safe failure behavior.

Use synthetic or redacted evidence. Do not place student, family, health, counseling, safety, credential, or session data in release notes, logs, or approval records. Do not make legal or regulatory compliance claims without documented evidence and qualified review.

The release must not introduce prohibited capabilities or weaken the repository's governance rules.

## 4. Verify data and migration readiness

For database or stored-data changes, record:
- migration identifiers and exact execution order;
- preconditions, expected duration, locking and availability impact;
- backup completion and the restore point that will be used if needed;
- tested restore or recovery procedure and measured recovery expectations;
- runtime grants and RLS behavior under the real application role;
- backfill progress, validation queries, reconciliation, and data-integrity checks;
- compatibility during mixed-version operation and the point at which rollback is no longer safe.

A backup is not proven usable until restoration has been tested. Never run destructive migrations or data repair as part of a release without explicit authorization and a reviewed recovery plan.

## 5. Verify configuration and operational dependencies

Confirm target-environment configuration without exposing secret values:
- required settings exist and have been validated;
- secrets are supplied through approved secret management and rotation paths;
- external providers, domains, certificates, queues, storage, email/SMS, and network dependencies are healthy;
- quotas, capacity, rate limits, and service ownership are understood;
- feature flags and cohort controls have safe defaults and an explicit owner;
- monitoring, dashboards, logs, traces, and actionable alerts are in place.

Record the environment and timestamp for each verification. A local or staging result does not prove production configuration.

## 6. Verify client distribution and device readiness

When web, mobile, or device software is included, record the applicable evidence:
- web asset/build identity and cache compatibility;
- Android/iOS version, build number, signing identity, and artifact digest;
- signing and store/distribution validation, including staged rollout controls;
- supported OS/device matrix and smoke-test results;
- minimum API compatibility and behavior when clients are on older supported versions;
- operator and user communication, upgrade guidance, and support ownership.

Do not claim a mobile release is available because a Flutter build succeeded. Signing, distribution approval, publication, and user availability are separate states.

## 7. Define rollout, monitoring, and rollback

Before rollout, document:
- rollout stages, cohorts, timing, and explicit approval gates;
- health indicators and baseline values;
- named owners watching the release and responding to alerts;
- stop/hold thresholds and who can halt rollout;
- rollback, disablement, or containment steps and their prerequisites;
- data compatibility constraints, backup/restore dependencies, and actions that cannot be reversed;
- user, school, district, and support communications where needed.

For irreversible or data-affecting changes, define a forward-recovery plan when rollback is not safe. Do not assume reverting application code reverses schema or data changes.

## 8. Confirm pilot and operational acceptance

Where a pilot or operational workflow is in scope, record:
- participating environment and authorized cohort;
- acceptance scenarios and observed results;
- accessibility and role-specific workflow feedback;
- incident, support, and defect disposition;
- training, runbooks, escalation paths, and operational ownership;
- explicit acceptance or documented hold from the accountable owner.

Do not use real student data in test evidence unless separately authorized and protected under the applicable data-handling process.

## 9. Make an explicit go/no-go decision

A release decision must include:
- **GO / NO-GO / HOLD** and the decision owner;
- exact commit, artifact, environment, and rollout scope;
- links to required evidence;
- approved exceptions, each with owner, rationale, expiry, and compensating control;
- unresolved risks and deferred items;
- rollout and rollback owners;
- decision timestamp and next review point.

Hold the release when any of the following applies:
- source commit or artifact identity is unknown or mismatched;
- required checks are failing, missing, or tied to another candidate;
- a security, privacy, tenant-isolation, or governance concern is unresolved;
- migration, backup, restore, or recovery evidence is insufficient for the risk;
- required signing, configuration, provider, monitoring, or operational readiness is absent;
- pilot acceptance or required human approval is missing;
- rollback/containment ownership or stop criteria are unclear.

An exception must never waive a legal obligation, student-safety boundary, tenant-isolation requirement, or explicit repository prohibition.

## 10. Track release state honestly

Use distinct states:
- **Merged:** source change is on the target branch.
- **Built:** a specific artifact was produced from a known source commit.
- **Validated:** applicable automated and manual checks passed for that candidate.
- **Approved:** the accountable decision owner authorized the defined release.
- **Deployed:** the artifact/configuration was applied to the named target environment.
- **Enabled:** the intended users or cohort can access the capability.
- **Verified:** post-deployment checks and operational acceptance confirm expected behavior.
- **Complete:** rollout is finished, evidence is recorded, and required follow-up is closed.

Never infer a later state from an earlier one. In particular, merge is not deployment, deployment is not enablement, and CI success is not production verification.

## Compact release decision record

- **Release / version:**
- **Source commit:**
- **Artifact identifier / digest:**
- **Target environment and cohort:**
- **Build and CI evidence:**
- **Security / privacy / governance review:**
- **Migration / backup / restore evidence:**
- **Configuration / dependency checks:**
- **Client signing / distribution evidence:**
- **Monitoring / rollout / rollback plan:**
- **Pilot / operational acceptance:**
- **Known risks / exceptions / deferred items:**
- **Decision (GO / NO-GO / HOLD), owner, timestamp:**
- **Post-deployment verification and outcome:**

## Completion rule

A release is verified only when the exact approved artifact is deployed to the named environment, post-deployment checks pass, the intended workflow is confirmed, monitoring is healthy, and the evidence is recorded. If deployment or target-environment evidence is unavailable, report the precise earlier state and leave the release unverified.

**Rule:** release decisions follow evidence for the exact candidate and target—not assumptions based on merged code or green CI.
