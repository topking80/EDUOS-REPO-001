# EduOS master roadmap (Phases 0–9)

This is the single authoritative roadmap for EduOS. It supersedes the phase tables in
`ROADMAP-STATUS-2026-11-28.md`, `BEST-PRACTICES-IMPLEMENTATION-ROADMAP-2026-11-29.md` and
`APP-PRODUCTION-PLAN-2026-11-27.md` for status tracking; those stay as history. Delivery follows
`ENG-05-ROADMAP-EXECUTION.md`: one roadmap ID per pull request, branched from `main`, merged (never
rebased or force-pushed).

**Baseline:** `origin/main` at `57250ca` (merge of #335), audited 1 December 2026.

## Rules for this file

- IDs are permanent. An ID is never renumbered or reused; a dropped item is marked **Withdrawn**.
- Status values:
  - **Verified**: the acceptance tests listed for the ID exist on `main` and pass in CI.
  - **Implemented — needs acceptance test**: code exists on `main`, but the listed acceptance test does not.
  - **Partial**: some of the scope exists on `main`.
  - **Planned / Missing**: nothing on `main` yet.
- An ID moves to **Verified** only in the PR that adds or names its passing acceptance test.
- Evidence must be a real path on `main`. "Pending owner spec" marks text that still has to be copied
  from the owner's 10-phase specification; it is not a guess.
- Nothing here relaxes `AGENTS.md` ("Never cut"). An item that needs a governance change says so and is
  blocked until that change is approved and merged.

## Phase map

| Phase | Families | Scope |
|---|---|---|
| 0 | `AUD-01`–`AUD-08` | Baseline audit gate |
| 1 | `APP-*` | Role applications: Parent/Guardian, Principal, Superintendent, Bus Driver (full list pending owner spec) |
| 2 | `OPS-01`–`OPS-16` | School operations (titles pending owner spec) |
| 3 | `HSP-*` | Homeschool and private school |
| 4 | `TRN-*`, `SAF-*` | Transportation and student safety |
| 5 | `FED-01`–`FED-10` | Federation and Master Control |
| 6 | `ATH-*` | Athletics |
| 7 | `LRN-*` | Learning |
| 8 | `FIN-*` | Finance and commerce |
| 9 | `INF-*` | Infrastructure, CI and release |

Phases 0, 1 and 4 are named in the owner's instructions. Phases 2–3 and 5–9 follow the order of the ID
families in that specification; confirm against it when the item titles are copied in.

---

## Phase 0 — Baseline audit

| ID | Scope | Status | Evidence on `main` | Acceptance criteria |
|---|---|---|---|---|
| AUD-01 | Full repository inventory | **Verified** (this document) | See "Inventory" below | Inventory counts match `main` at the baseline commit |
| AUD-02 | Open-PR reconciliation | **Partial** | Open PRs at audit time: #336 (Ponytail audit items 5–9), #323 (legacy reconciliation, on hold for GOV-03 `ATT-02`/`GRADE-01` extraction) | Every open PR is merged, closed, or split into single-ID PRs |
| AUD-03 | Pending owner spec | **Planned / Missing** | — | Pending owner spec |
| AUD-04 | Migration audit | **Verified**, with findings | `eduos/db/`, `src/migrate.js`, `test/migration-numbering.test.js`, `test/migration-grants.test.js`, `test/integration/migration-duplicate-order.test.js` | No new numbering duplicates; no new migration names `eduos_app`; fresh migrate applies all migrations |
| AUD-05 | Runtime grants audit | **Verified**, with findings | `eduos/db/runtime_grants.template.sql`, `test/integration/upgrade-path.test.js` | Every table the API touches is reachable only through the template; nothing extra |
| AUD-06 | Security and RLS audit | **Verified**, with findings | `test/integration/rls-coverage.test.js`, catalog check below | Every district-data table has ENABLE + FORCE RLS or a reviewed, documented exception |
| AUD-07 | CI alignment | **Verified**, with findings | `.github/workflows/*.yml` | Unit, integration, browser/axe, Flutter, Roku and CodeQL run on every PR to `main` |
| AUD-08 | Release alignment | **Partial** | `eduos/package.json`, `eduos/README.md`, `eduos/RELEASE-NOTES-37.7.4.md`, `eduos/mobile/flutter/pubspec.yaml` | One version across package, README, release notes and app builds |

### Inventory (AUD-01)

| Area | Count / location |
|---|---|
| API server | `eduos/src/server.js` (Express 5, Node 22); Master Control server `eduos/src/master-control/server.js` |
| Route modules mounted in `server.js` | **92** (`*-routes.js` plus `integrations/routes.js`, `ai/routes.js`) |
| Web app | `eduos/public/app/` (plain JavaScript), browser smoke with axe `eduos/test/browser/app-smoke.test.js` |
| Flutter | one project, `eduos/mobile/flutter/` (Android, iOS, Windows); **19** test files in `test/` |
| Roku | `eduos/clients/roku/` |
| Edge | `eduos/edge-platform/eduos/` (Python agents, Python `unittest`) |
| Tools | `eduos/tools/graphify-snapshot/`, `eduos/tools/speech-benchmark/`; `eduos/platform/edge-runtime-reference/` is marked `DEPRECATED.md` |
| Migrations | **197** files `eduos/db/NNN_name.sql`, numbered 001–205, plus `db/master-control/`, `db/upgrade/`, `db/init/` |
| Unit tests | **221** files `eduos/test/*.test.js` (1,113 tests, all passing at baseline) |
| Integration tests | **137** files `eduos/test/integration/*.test.js` |
| Workflows | 6: `ci.yml`, `codeql.yml`, `android-apk.yml`, `windows-msix.yml`, `dependency-update-validation.yml`, `speech-benchmark.yml` |

### Phase 0 audit findings

Database figures come from a fresh `src/migrate.js` run on PostgreSQL 16 (all 197 migrations applied, runtime
grants applied) followed by catalog queries as the runtime role; the rest are from the source files.

**Migrations (AUD-04)**

1. **Duplicate prefixes 083 and 086**: `083_commerce_refund_case_immutability.sql` / `083_timeline_authorization_foundation.sql`,
   `086_sis_scheduled_sync_foundation.sql` / `086_student_history_time_capsule.sql`. Already mitigated (DB-01):
   `test/migration-numbering.test.js` refuses new duplicates and `test/integration/migration-duplicate-order.test.js`
   proves both orders give the same schema. No action beyond keeping them.
2. **Numbering gaps**: 084 and 141–149 (10 numbers) are unused. Harmless; never fill them.
3. **Legacy runtime-role grants in migrations**: **33** migrations between `001_initial.sql` and
   `194_health_office_emergency_access.sql` name `eduos_app` (GRANT/REVOKE blocks). Mitigated by SEC-04: the
   template revokes everything from the runtime role before granting, `src/migrate.js` strips a stray `eduos_app`,
   and `test/migration-grants.test.js` blocks this from 195 on. Applied migrations must not be edited.
4. **Non-idempotent DDL**: about 106 files have `CREATE TABLE` without `IF NOT EXISTS` (static scan). Not a
   defect under the ledger runner (`src/migrate.js` applies each file once, in a transaction, recorded in
   `schema_migrations`); it matters only for hand replays.

**Runtime grants (AUD-05)**

5. No `ALL PRIVILEGES`, no `ON ALL TABLES` grant, no grant to PUBLIC, and no TRUNCATE for the runtime role on
   any table. `audit_events` is INSERT-only.
6. **23 tables have no direct runtime privilege** and are reached only through `SECURITY DEFINER` functions:
   `classroom_checkin_codes`, `classroom_pair_codes`, `custody_scope_settings`, `edal_heads`,
   `history_donation_counters`, `history_transfer_items`, `ho_access_grants`, `ho_care_plan_versions`,
   `ho_care_plans`, `ho_read_log`, `ho_settings`, `ho_visit_versions`, `ho_visits`, `lti_launch_replays`,
   `ps_invoice_counters`, `ps_receipt_counters`, `storage_deletions`, `student_history_contribution_documents`,
   `student_history_contribution_photos`, `student_redact_tokens`, `student_time_capsule_photos`, `tenants`,
   `webhook_delivery_slots`. This is the intended pattern for most (comments in `db/094`, `db/127`, `db/128`,
   `db/153`, `db/067`); `history_transfer_items` (`db/129_history_transfer_packages.sql:49`) has no comment
   saying so. Repair: document it or add a test.
7. The runtime role can DELETE or UPDATE four event-named tables: `attendance_events`, `school_events`,
   `school_ops_notification_ledger`, `commerce_webhook_events`. Each needs a one-line review that this is
   intended (school calendars and delivery ledgers are mutable; append-only audit logs are not).
8. **36** function overloads are executable by PUBLIC; all belong to the `pgcrypto` extension, which
   `test/integration/upgrade-path.test.js` deliberately excludes. No EduOS function is executable by PUBLIC.
   No `SECURITY DEFINER` function lacks `SET search_path`.

**Row-level security (AUD-06)**

9. 385 tables. All 379 tables with RLS have at least one policy that references district, tenant, family or private-school context or an `eduos_` scope helper (catalog check;
   not a proof each predicate is correct). 1,118 restrictive policies.
10. **14 tables lack ENABLE or FORCE RLS**, all on reviewed lists or with no district data:
    - No RLS (6): `districts`, `sessions`, `oidc_pending_logins`, `native_login_handoffs`,
      `device_sign_in_requests`, `schema_migrations` (pre-session login state, the district list, and the ledger).
    - RLS but not FORCE (8): `commerce_payments`, `commerce_provider_accounts`, `commerce_webhook_endpoints`,
      `commerce_webhook_events` (definer-only webhook path, `db/078_commerce_webhook_definer_rls.sql:10-13`),
      `users`, `memberships`, `district_users` (sign-in, read before a district is known), `webhook_delivery_slots`
      (no district column; RLS on, no policies, no direct grant, `db/067_webhook_hardening.sql:51-58`).
    `test/integration/upgrade-path.test.js:125-140` already fails CI if any table **with a `district_id` column**
    lacks ENABLE + FORCE outside an 8-table reviewed list. The runtime role owns no table, so not forcing RLS
    does not expose rows to it today.
11. **Coverage gap**: that check skips tables without a `district_id` column. `users`, `districts`,
    `oidc_pending_logins`, `device_sign_in_requests` and `webhook_delivery_slots` are outside it, and so is any
    future table scoped by another key (family, tenant). `test/integration/rls-coverage.test.js` only covers
    student-bearing tables (`student_id` / `learner_id`).
12. No real RLS defect was found on `main`: no table with district data is readable by the runtime role
    without a scoped policy.

**CI (AUD-07)**

13. `ci.yml` runs on push and pull request with 12 jobs: `prometheus-rules`, `source-and-container-security`,
    `dependency-security`, `unit`, `integration` (Postgres 16), `edge`, `e2e` (Compose stack, browser smoke, axe),
    `flutter-mobile`, `roku-channel`, `ios-simulator`, `graphify-snapshot-builder`.
    Every `uses:` is pinned to a commit SHA, and every workflow has a top-level `permissions` block.
14. **CodeQL covers `javascript-typescript` only** (`.github/workflows/codeql.yml:38`). The Python in
    `eduos/edge-platform/` and `eduos/tools/` is not scanned.
15. Required checks live in the GitHub ruleset, not the repo; `ci.yml:260` mentions "the active Bot1 ruleset".
    Read the ruleset before marking AUD-07 complete.

**Release (AUD-08)**

16. `eduos/package.json` and `eduos/README.md` say **37.7.4**, but `eduos/RELEASE-NOTES-37.7.4.md:5` still says
    "Proposed; changes are on `fix/37.7.4-weather-safety-r3`. Not deployed."
17. Flutter `eduos/mobile/flutter/pubspec.yaml:4` is **32.32.0+323200**, five minor lines behind the API.
18. There is no upgrade guide after `eduos/docs/UPGRADING-32.4.0.md` and no CHANGELOG.

### Prioritized next repair PRs

Each PR is small and independently testable.

1. **AUD-06a — RLS check for every table.** Extend the `upgrade-path.test.js` check from "tables with
   `district_id`" to every public table, with a reasoned exemption map seeded with the 14 tables in finding 10.
   Test only; no schema change.
2. **AUD-06b — record exemption reasons.** One line per exempt table in that map (sign-in, ledger, definer-only)
   so reviewers can see why each one is exempt. Pair with TRN-MANIFEST's negative test (below) if it's small enough.
3. **AUD-07a — add Python to CodeQL.** Add `python` to `codeql.yml` languages (edge-platform, tools).
4. **AUD-08a — release alignment.** Mark `RELEASE-NOTES-37.7.4.md` with its real status, bump the Flutter
   `pubspec.yaml` version to the API line, and add a current upgrade note (or document why they differ).
5. **AUD-05a — grant intent for definer-only tables.** Add a short comment (or test entry) for
   `history_transfer_items`, and review UPDATE/DELETE on the four event tables in finding 7.

---

## Phase 1 — Role applications (`APP-*`)

Item IDs and titles: pending owner spec. Known scope and owner requirements:

| ID | Application | Status | Evidence on `main` |
|---|---|---|---|
| APP-* (Parent/Guardian) | Family portal | **Partial** | `src/guardian-link-routes.js`, `src/home-routes.js`, Flutter `lib/ui/screens/` |
| APP-* (Principal) | Principal workspace | **Partial** | `src/staff-daily-workspace-routes.js`, `src/school-operations-routes.js` |
| APP-* (Superintendent) | District view | **Partial** | `src/admin-routes.js`, `src/chief-of-staff-routes.js` |
| APP-* (Bus Driver) | Driver app | **Partial** | `src/transport-routes.js`, `eduos/mobile/flutter/lib/ui/screens/driver_route_screen.dart` |

**Bus Driver app — owner requirements (acceptance criteria):**

- Records boarding and alighting at named stops (exists today).
- Shares the driver's mobile device GPS for the active run only (see `TRN-GPS`); location stops when the run ends.
- Lets the driver set preset arrival forecast notifications (for example 10 or 15 minutes away) that go to
  authorized guardians of riders at the affected stop (see `TRN-ETA`).
- Shows the driver only the manifest of routes they are assigned to.

**Parent/Guardian app — owner requirements:** sees only their own child's boarding status, bus location/ETA
for that child's run and stop, and arrival notifications; never another student on the bus (see `TRN-MANIFEST`).

**Principal and Superintendent apps — owner requirements:** authorized school staff see the full manifest and
boarding list for their school's buses; district staff see all district buses.

## Phase 2 — School operations (`OPS-01`–`OPS-16`)

Titles pending owner spec. Existing references: `OPS-02` (optional-integrations-absent CI) and `OPS-03`
(authorized staging-only scan) in `ROADMAP-STATUS-2026-11-28.md:31-32`, both open. Related code:
`src/school-operations-routes.js`, `src/unified-school-operations-routes.js`,
`src/school-operations-automation-routes.js`, `src/school-operations-notification-routes.js`,
`src/staff-management-routes.js`, `src/classroom-ops-routes.js`.

## Phase 3 — Homeschool and private school (`HSP-*`)

| ID | Scope | Status | Evidence on `main` |
|---|---|---|---|
| HSP-00 | Architecture and tenancy | Implemented — needs acceptance test | `eduos/docs/product/hsp-00-architecture-and-tenancy.md` |
| HSP-01 | Homeschool family workspace | Implemented — needs acceptance test | `db/160_hsp01_family_tenancy.sql`, `src/homeschool-routes.js`, `test/integration/homeschool.test.js` |
| HSP-02 | Homeschool learning | Implemented — needs acceptance test | `db/161_hsp02_homeschool_learning.sql`, `src/homeschool-learning-routes.js`, `test/integration/homeschool-learning.test.js` |
| HSP-03 | Private-school foundation | Implemented — needs acceptance test | `db/162_hsp03_private_school_foundation.sql`, `src/private-school-routes.js`, `test/integration/private-school.test.js` |
| HSP-04 | Private-school academics | Implemented — needs acceptance test | `db/163_hsp04_private_school_academics.sql`, `src/private-school-academics-routes.js`, `test/integration/private-school-academics.test.js` |
| HSP-05 | Private-school finance | Implemented — needs acceptance test | `db/164_hsp05_private_school_finance.sql`, `src/private-school-finance-routes.js` |
| HSP-06 | Learner and district transfers, compliance profiles | Implemented — needs acceptance test | `db/165_hsp06_learner_transfers.sql`, `db/168_hsp06b_compliance_profiles.sql`, `db/169_hsp06c_district_transfers.sql`, `src/learner-transfer-routes.js`, `src/compliance-routes.js` |
| HSP-07 | Co-ops, reading and school messages | Implemented — needs acceptance test | `db/166_hsp07_coops.sql`, `db/167_hsp07b_reading_and_school_messages.sql`, `src/homeschool-coop-routes.js`, `src/homeschool-reading-routes.js`, `src/private-school-messages-routes.js` |

Acceptance per ID: name the integration test that proves the item and its negative (cross-family /
cross-school) case, then mark it Verified.

## Phase 4 — Transportation and student safety (`TRN-*`, `SAF-*`)

Item IDs beyond those below: pending owner spec.

### Owner decisions (1 December 2026)

- Buses **use GPS from the bus driver's mobile device** for live bus location, route progress and parent
  arrival estimates and notifications.
- The bus driver can set **preset arrival forecast notifications** (for example 10 or 15 minutes away) to
  authorized guardians, driven by that GPS.
- **Manifest visibility:** authorized district and school staff can see who is on a bus (full manifest and
  boarding list); parents and guardians see **only their own child's** boarding status and bus updates, never
  other students on the bus.
- The privacy boundary stays on students: **no student-device GPS tracking, no facial recognition, no
  automatic threat scoring.**

### Governance prerequisite (blocks TRN-GPS and TRN-ETA)

`main` currently forbids what the owner has now decided, so a governance PR must land first:

- `AGENTS.md:19` lists "no GPS tracking of bus drivers" as a blocked capability.
- `eduos/test/pr-template.test.js:28` asserts the PR template contains "No GPS tracking of bus drivers".
- `eduos/src/transport-routes.js:2` (header) and `:191`, `:259` reject `lat`/`lng`/`gps`/`coords` keys.
- `eduos/test/role-apps-32400.test.js:136` ("no location columns" in `db/012`) and `:157` (web app never
  asks for location); `eduos/test/safety-32500.test.js:107`, `:118`; `eduos/Caddyfile:32`
  (`geolocation=()`, web only).
- User-facing copy: `eduos/README.md:170`, `driver_route_screen.dart:284`, `operations_screen.dart:362`.

**TRN-GOV** — amend the blocked-capability rule to "no tracking of students' own devices and no tracking of
drivers outside an active run; bus location comes only from the assigned driver's device during the run",
update the PR template and its test, and record the owner's approval. Docs and tests only. Applied
migrations keep their comments.

### Items

| ID | Scope | Status | Evidence on `main` | Acceptance criteria |
|---|---|---|---|---|
| TRN-MANIFEST | Manifest and boarding visibility | **Implemented — needs acceptance test** | Restrictive `scope_read` on `transport_rider_assignments` and `transport_checkins` (`db/012_role_apps_transport_christie_comms.sql:482`, `:502`; redefined in `db/046_vice_principal_transport.sql:14`, `:21`): staff who can see the student, the route's driver, or the linked guardian only. `test/integration/role-apps.test.js:90-118` asserts "guardian sees only their child" and that the parent role reads one check-in row | (1) School staff with transport access see their school's full manifest; district staff see every school in the district. (2) A guardian of child A on bus 1 gets **zero** rows for child B on the same bus, through the API **and** as the runtime role in SQL. (3) A driver sees only routes they drive; a driver from another school sees nothing. (4) Bus location and ETA payloads sent to guardians list no other rider. One integration test per point, including the negative cases |
| TRN-GPS | Bus location from the driver's mobile device | **Planned / Missing** (blocked by TRN-GOV) | None; location is rejected today (`transport-routes.js:191`, `:259`) | (1) Only the assigned driver's authenticated Flutter session during an open `transport_runs` row can post positions; posts after the run ends or from another user are refused (negative test). (2) Positions are stored per run/bus, never per student, with a short retention window and purge. (3) No student device reports location; the web app keeps `geolocation=()`. (4) Forced RLS + `tenant_isolation`; grants only in `runtime_grants.template.sql`. (5) Guardians read only the position/ETA for a run their own child rides; staff per TRN-MANIFEST |
| TRN-ETA | Driver preset arrival forecast notifications | **Planned / Missing** (needs TRN-GPS) | Boarding notifications already go only to that child's guardian (`test/integration/role-apps.test.js:90`, `:114`) | (1) The driver sets per-run presets (for example 10 and 15 minutes). (2) Each preset fires at most once per stop per run, computed from driver-device GPS. (3) It reaches only authorized guardians of riders assigned to that stop, through `enqueueNotifications`, and names no other rider. (4) Guardians can opt out. (5) Rate-limited after `requireSession`; CSRF on preset writes. Integration tests cover the positive case and the "other stop/other family receives nothing" case |
| SAF-* | Student safety | Pending owner spec | `src/safety-routes.js`, `src/safety-room-routes.js`, `src/pickup-routes.js`, `src/arrival-routes.js`, `src/arrival-exception-routes.js`, `src/weather-routes.js` | No facial recognition, no student-device location, no automatic threat scoring (existing guards: `test/safety-32500.test.js:107`, `test/wellbeing-37.6.test.js:43`) |

## Phase 5 — Federation (`FED-01`–`FED-10`)

| ID | Scope | Status | Evidence on `main` |
|---|---|---|---|
| FED-01 | Jurisdiction association registry | Partial | `docs/architecture/federation/jurisdiction-association-registry.md`, `registry-seed.v0.1.json`, `eduos/src/federation/` |
| FED-02 | Delegated authority | Partial | `docs/architecture/federation/fed-02-delegated-authority.md`, `eduos/src/master-control/` |
| FED-03 | Master Control | Implemented — needs acceptance test | `fed-03-master-control.md`, `eduos/db/master-control/001_master_control.sql`, `eduos/src/master-control/server.js`, `test/master-control.test.js`, `test/integration/master-control.test.js` |
| FED-04 | Identity federation | Implemented — needs acceptance test | `fed-04-identity-federation.md`, `db/master-control/002_identity_federation.sql`, `src/master-control/identity.js` |
| FED-05 | Policy distribution | Implemented — needs acceptance test | `fed-05-policy-distribution.md`, `db/157_master_control_policy_bundles.sql`, `src/policy-bundle-routes.js`, `test/policy-bundle.test.js` |
| FED-06 | Exchange gateway | Implemented — needs acceptance test | `fed-06-exchange-gateway.md`, `db/master-control/004_exchange_gateway.sql`, `src/exchange-routes.js`, `test/exchange.test.js` |
| FED-07 | Jurisdiction rules | Implemented — needs acceptance test | `fed-07-jurisdiction-rules.md`, `db/master-control/005_jurisdiction_rules.sql`, `src/jurisdiction-rules.js`, `test/jurisdiction-rules.test.js` |
| FED-08 | Security operations | Partial | `fed-08-security-operations.md`, `db/master-control/006_security_operations.sql` |
| FED-09 | Observability | Implemented — needs acceptance test | `fed-09-observability.md`, `db/158_federation_status_metrics.sql`, `src/federation-metrics.js`, `test/federation-metrics.test.js` |
| FED-10 | Resilience | Partial | `fed-10-resilience.md`, `db/master-control/007_restore_events.sql` |

## Phase 6 — Athletics (`ATH-*`)

Items pending owner spec. Related code: `db/159_athletic_association_attestations.sql`,
`src/association-attestation-routes.js`, `src/sports-eligibility-routes.js`, `src/clubs-sports-routes.js`,
`src/sports-connector-routes.js`, `src/ranking-routes.js`, `src/activity-operations-routes.js`,
`docs/architecture/federation/sport-02…sport-05`.

## Phase 7 — Learning (`LRN-*`)

Items pending owner spec. Related code: `src/learning-routes.js`, `src/christie-routes.js`,
`src/learning-resource-routes.js` (`db/171_lrh01_resource_catalog.sql`), `src/class-share-routes.js`,
`src/library-routes.js`, `src/edal-routes.js`, `src/portfolio-routes.js`, `src/day-planner-routes.js`.
GOV-03 `ATT-02` / `GRADE-01` extraction from #323 lands here or in Phase 1 once its IDs are confirmed.

## Phase 8 — Finance (`FIN-*`)

Items pending owner spec. Related code: `src/commerce-routes.js`, `src/private-school-finance-routes.js`,
`src/donation-routes.js`, `src/donation-accounting-routes.js`, `src/preservation-fund-routes.js`,
`src/marketplace-routes.js`. Commerce tables are definer-only with RLS not forced (`db/078`), a reviewed
exception to keep in the AUD-06a map.

## Phase 9 — Infrastructure (`INF-*`)

Items pending owner spec. Related code: `.github/workflows/`, `eduos/edge-platform/`, `src/edge-device-routes.js`,
`src/edge-update-routes.js`, `eduos/monitoring/`, `eduos/deploy/`, `eduos/Caddyfile`. Phase 0 repairs AUD-07a and
AUD-08a feed this phase.
