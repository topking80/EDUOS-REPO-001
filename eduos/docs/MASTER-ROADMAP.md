# EduOS master roadmap (Phases 0–9)

This is the single authoritative roadmap for EduOS. It supersedes the phase tables in
`ROADMAP-STATUS-2026-11-28.md`, `BEST-PRACTICES-IMPLEMENTATION-ROADMAP-2026-11-29.md` and
`APP-PRODUCTION-PLAN-2026-11-27.md` for status tracking; those stay as history. Delivery follows
`ENG-05-ROADMAP-EXECUTION.md`: one roadmap ID per pull request, branched from `main`, merged (never
rebased or force-pushed). [`MASTER-ROADMAP-PR-BACKLOG.md`](MASTER-ROADMAP-PR-BACKLOG.md) plans the remaining
work as one pull request per row, with dependencies and acceptance tests.

**Baseline:** `origin/main` at `34f148fc` (merge of #480), audited 7 December 2026 at 07:14 Eastern. Current-main marker: `origin/main` at `d0cfb3bffd8b90f546dfe29fe4a6531972e93b30` (merge #572), 10 December 2026.
**Refresh:** targeted PR and roadmap reconciliation through #572; open PRs #570, #573 and #574 checked on 10 December 2026. The last full repository inventory remains the #406 inventory at `ab11062`; it has not been recounted. This is not a complete per-ID acceptance audit of every phase. No capability is promoted to Verified merely because its implementation PR merged. A targeted refresh on 19 December 2026 reconciled rows against origin/main at `144e6c30` (merge #700); open PR #701 (ATH-14 requirements) checked.
**Previous refresh:** `origin/main` at `0eff4e1` (merge of #397), 5 December 2026.

## Current priorities — 22 December 2026

**Checked:** [`main` at `f88b44eb`](https://github.com/topking80/EDUOS-REPO-001/commit/f88b44eb) (merge #848), against each PR's merge on GitHub and its files on `main`. A targeted reconciliation of #823–#848 (ATH-13 slice 1, #847, still open), not an acceptance audit: merged is not Verified, deployed or accepted. The 21 December table below is history.

| Workstream | Merged since 21 December | Next or blocked |
|---|---|---|
| WATCH-01 | Playback stops when the player hides [#823](https://github.com/topking80/EDUOS-REPO-001/pull/823); recorded-show screens, web and phone [#836](https://github.com/topking80/EDUOS-REPO-001/pull/836); star ratings and the New and Popular lists, server [#843](https://github.com/topking80/EDUOS-REPO-001/pull/843) and screens [#844](https://github.com/topking80/EDUOS-REPO-001/pull/844); recording cutoff, stale playback and token checks fixed [#845](https://github.com/topking80/EDUOS-REPO-001/pull/845). | Real Mux live and recorded streams, crew consent and withdrawal, purchase and refund, and device acceptance are untested. |
| Classroom Exchange | COX-02 oversight counts [#815](https://github.com/topking80/EDUOS-REPO-001/pull/815) (`362_cox_district_oversight.sql`); COX-03A pending pickup review [#827](https://github.com/topking80/EDUOS-REPO-001/pull/827) (`363_cox_pickup_review.sql`); COX-03B review screen [#834](https://github.com/topking80/EDUOS-REPO-001/pull/834). | COX-03C1 guarded review decisions merged [#846](https://github.com/topking80/EDUOS-REPO-001/pull/846). Pilot stays off until a superintendent enables schools; no sales, swaps or uploads. See the [COX/DIR roadmap](COX-DIR-ROADMAP.md). |
| District Directory | DIR-06F5F3 retained-inventory comparison [#825](https://github.com/topking80/EDUOS-REPO-001/pull/825); DIR-06F5F4 verifier-gated staging and CI [#828](https://github.com/topking80/EDUOS-REPO-001/pull/828); DIR-06F5F5 concurrency and seal backfill tests [#829](https://github.com/topking80/EDUOS-REPO-001/pull/829); DIR-06F5G1 publication preflight [#835](https://github.com/topking80/EDUOS-REPO-001/pull/835). | DIR-06F5G2 approval binding merged [#848](https://github.com/topking80/EDUOS-REPO-001/pull/848); G3 publication under lock merged [#856](https://github.com/topking80/EDUOS-REPO-001/pull/856). This PR adds G4 tampering, replay and rollback tests. No real boundary release has been published. Federal source completeness and the Alaska antimeridian case remain open. |
| Lesson Studio (APP-03) | Link-only starters for six more subjects [#830](https://github.com/topking80/EDUOS-REPO-001/pull/830); local asset-manifest check [#832](https://github.com/topking80/EDUOS-REPO-001/pull/832); teacher-authored alternatives [#833](https://github.com/topking80/EDUOS-REPO-001/pull/833); storyboard and timed preview [#838](https://github.com/topking80/EDUOS-REPO-001/pull/838). | Still teacher drafting only: no class assignment, curriculum handoff or provider integration. |
| Athletics | ATH-07 clearance requirements agreed [#839](https://github.com/topking80/EDUOS-REPO-001/pull/839); slice 1, physical clearance in eligibility [#842](https://github.com/topking80/EDUOS-REPO-001/pull/842) (`364_ath07_physical_in_eligibility.sql`). ATH-13 requirements [#840](https://github.com/topking80/EDUOS-REPO-001/pull/840); the owner chose every default on 22 December 2026, so its open questions are answered. | ATH-13 slice 1 (sanctions, record only) in review [#847](https://github.com/topking80/EDUOS-REPO-001/pull/847); ATH-07 slice 2 built (db/370). Slice 3 built (db/373, physical forms). Slice 4 built (db/384, return-to-play holds). Slice 5 built (phone screens); the learner's own phone view remains. |
| Engineering and assets | Bounded performance experiments [#826](https://github.com/topking80/EDUOS-REPO-001/pull/826); video-derived capability queue [#831](https://github.com/topking80/EDUOS-REPO-001/pull/831); evidence-gated agent verification [#837](https://github.com/topking80/EDUOS-REPO-001/pull/837); authored Rive assets for Elizabeth, Leo and the mascot [#841](https://github.com/topking80/EDUOS-REPO-001/pull/841). | External tools stay unapproved until a measured gap and a license and data review justify one. Rive assets are untested on physical devices. |
| Pilot readiness | No new evidence since 21 December. | Unchanged: one fictional school, private rehearsal of sign-in, district isolation, upgrade and restore before any launch. |

## Current priorities — 21 December 2026, 10:04 p.m. Eastern

**Checked:** [`main` at `daf978a0`](https://github.com/topking80/EDUOS-REPO-001/commit/daf978a051ba3e55d6dbaf743651751abce11eeb). This is a targeted reconciliation, not a full acceptance audit. A merge is not a deployment or a Verified status. Older dated snapshots below are historical.

| Workstream | On main | Next or blocked |
|---|---|---|
| WATCH-01 | Web/Flutter live playback ([#813](https://github.com/topking80/EDUOS-REPO-001/pull/813), [#817](https://github.com/topking80/EDUOS-REPO-001/pull/817)); web refinements ([#818](https://github.com/topking80/EDUOS-REPO-001/pull/818)); crew-only manual blur/keep-off-camera list ([#819](https://github.com/topking80/EDUOS-REPO-001/pull/819)); recorded shows API/database ([#822](https://github.com/topking80/EDUOS-REPO-001/pull/822)). | Finish [#823](https://github.com/topking80/EDUOS-REPO-001/pull/823) (hide/sign-out must stop web playback; CI running at this check). Then add recording publication and viewing screens. Test recording-specific masking, pass enforcement, expiry/withdrawal, and playback stop through the UI; no automatic facial recognition. |
| Classroom Exchange | [#807](https://github.com/topking80/EDUOS-REPO-001/pull/807): browser-only pilot for free physical resources; school opt-in, with both schools opting in for cross-district sharing. | COX-02 [#815](https://github.com/topking80/EDUOS-REPO-001/pull/815) open. Its branch adds `360_cox_district_oversight.sql`, while main already has `360_watch01_stream_blur_flags.sql`. Resolve the branch collision without changing deployed migrations, refresh the upgrade guide, and rerun checks. Sales, swaps and digital uploads are not in this pilot. |
| Directory / State Index | [#812](https://github.com/topking80/EDUOS-REPO-001/pull/812): offline TIGER conversion verification; [#786](https://github.com/topking80/EDUOS-REPO-001/pull/786): FL/NY/TX State Index sources. These are separate from publishing real district boundaries. | DIR-06F5F3 source completeness, then verifier integration and signed publication gates in the [COX/DIR roadmap](COX-DIR-ROADMAP.md). Alaska split-ring verification remains a conversion limitation. No production boundary release or live Master Control list verified. |
| Lesson Studio | [#802](https://github.com/topking80/EDUOS-REPO-001/pull/802), [#808](https://github.com/topking80/EDUOS-REPO-001/pull/808), [#810](https://github.com/topking80/EDUOS-REPO-001/pull/810), [#814](https://github.com/topking80/EDUOS-REPO-001/pull/814): teacher-side drafting, source links, practice and offline sample media. | Prioritize reviewed, rights-labeled subject collections. Course assignment and persistence need a separate teacher-controlled flow. Defer optional 3D until a specific lesson benefits. No student assignment flow or provider integration in the merged work. |
| Help Desk | [#821](https://github.com/topking80/EDUOS-REPO-001/pull/821) and the [HD-06A architecture](HD-06A-SUPERVISED-ASSISTANCE.md) are documentation on main. | Prototype one synthetic, human-controlled Help walkthrough inside HD-01. No live screen capture or provider integration; security/privacy approval remains required before provider data flow. |
| Engineering | [#820](https://github.com/topking80/EDUOS-REPO-001/pull/820) added the opt-in, local migration number check; use it against main and any fetched competing branch. | External tool candidates are not approved integrations. Require a concrete gap, a bounded test and data/license review before a dependency is proposed. |
| Pilot readiness | PR CI passed for the recording server and Help Desk architecture ([CI 50955000067](https://github.com/topking80/EDUOS-REPO-001/actions/runs/50955000067), [CI 50953563957](https://github.com/topking80/EDUOS-REPO-001/actions/runs/50953563957)). No Actions run for the pinned main commit was returned at this check. | Paid hosting deferred. Rehearse one fictional school privately: role sign-in, district isolation, upgrade and restore. No live alerts, payments, real student data, or launch clearance in this checkpoint. |

## Rules for this file

- IDs are permanent. An ID is never renumbered or reused; a dropped item is marked **Withdrawn**.
- Status values:
  - **Verified**: the acceptance tests listed for the ID exist on `main` and pass in CI.
  - **Implemented — needs acceptance test**: code exists on `main`, but the listed acceptance test does not.
  - **Partial**: some of the scope exists on `main`.
  - **Planned / Missing**: nothing on `main` yet.
- An ID moves to **Verified** only in the PR that adds or names its passing acceptance test.
- Evidence must be a real path on `main`. Do not infer evidence from a planned capability.
- Nothing here relaxes `AGENTS.md` ("Never cut"). An item that needs a governance change says so and is
  blocked until that change is approved and merged.

## Phase map

| Phase | Families | Scope |
|---|---|---|
| 0 | `AUD-01`–`AUD-08` | Repository integrity and release readiness |
| 1 | `APP-01`–`APP-15` | Complete every application |
| 2 | `OPS-01`–`OPS-16` | School and district operating system |
| 3 | `HSP-00`–`HSP-10` | Complete the homeschool and private-school ecosystem |
| 4 | `TRN-*`, `SAFE-01`–`SAFE-10` | Transportation and student safety |
| 5 | `FED-01`–`FED-10` | National education federation |
| 6 | `ATH-01`–`ATH-15` | National athletics federation |
| 7 | `LRN-01`–`LRN-16` | Learning, curriculum and educational intelligence |
| 8 | `FIN-01`–`FIN-14` | Finance, commerce and institutional services |
| 9 | `INF-01`–`INF-18` | Infrastructure and national deployment |

---

## Phase 0 — Repository integrity and release readiness

| ID | Scope | Status | Evidence on `main` | Acceptance criteria |
|---|---|---|---|---|
| AUD-01 | Full repository inventory | **Verified** (this document) | See "Inventory" below | Inventory counts match `main` at the baseline commit |
| AUD-02 | Open-PR reconciliation | **Verified** (targeted refresh through #559, 9 December 2026) | Merged history reconciled through #559 at `57c72295`; open trackers #378 (OBS integration) and #179 (federation roadmap) are issues, not PRs. Recheck after this refresh closes. | Every open PR is merged, closed, or split into single-ID PRs |
| AUD-03 | Main branch integrity | **Verified**, with a finding (6 December 2026) | Ancestry audit of `main` at `b8983db` (#411): all **380** PRs merged into `main` (#1–#411) have their merge commit on `main`'s history (`git merge-base --is-ancestor`); none is missing. #152 was stacked under #153 and merged by it (same commit `d8e05de`). Of `main`'s 385 first-parent commits, **6** are not PR merges, all before the `Bot1` ruleset was created (24 November, 14:31 UTC): the initial commit and upload (11 November) and four single-file docs commits by the owner (14–23 November); none since. **Finding:** **18** PRs were squash-merged rather than merged (#43, #51, #64, #66, #75, #80, #81, #83, #87–#89, #102, #103, #105, #107, #162, #163, #382; the latest on 4 December), against "merge, never rebase"; the repository still allows squash and rebase merging (owner setting). CI: post-merge `ci` run `47594494653` on `9db29ae` (#409, after #408) passed every job (iOS simulator skipped by change detection). `main` is protected; active `Bot1` blocks deletion and non-fast-forward updates. | All work correctly based on main |
| AUD-04 | Migration audit | **Verified**, with findings | `eduos/db/`, `src/migrate.js`, `test/migration-numbering.test.js`, `test/migration-grants.test.js`, `test/integration/migration-duplicate-order.test.js` | No new numbering duplicates; no new migration names `eduos_app`; fresh migrate applies all migrations |
| AUD-05 | Runtime grants audit | **Verified**, with findings | `eduos/db/runtime_grants.template.sql`, `test/integration/upgrade-path.test.js` | Every table the API touches is reachable only through the template; nothing extra |
| AUD-06 | Security and RLS audit | **Verified**, with findings | `test/integration/rls-coverage.test.js`, catalog check below | Every district-data table has ENABLE + FORCE RLS or a reviewed, documented exception |
| AUD-07 | CI alignment | **Verified**, with findings | `.github/workflows/*.yml` | Unit, integration, browser/axe, Flutter, Roku and CodeQL run on every PR to `main` |
| AUD-08 | Release alignment | **Verified**, with findings | `eduos/package.json`, `eduos/README.md`, `eduos/RELEASE-NOTES-37.7.4.md`, `eduos/mobile/flutter/pubspec.yaml`, `eduos/docs/UPGRADING-37.7.4.md`, `eduos/CHANGELOG.md` (package and Flutter versions remain 37.7.4 at `ab11062`; CHANGELOG added in #386; upgrade-guide migration inventory refreshed through 228 in #409; `test/release-upgrade-guide.test.js` keeps that inventory and the Flutter version in step with `db/` and the package from #412) | One version across package, README, release notes and app builds |

Exit gate: no unresolved critical security findings, broken migrations, or unverified production blockers.

### Inventory (AUD-01)

| Area | Count / location |
|---|---|
| API server | `eduos/src/server.js` (Express 5, Node 24); Master Control server `eduos/src/master-control/server.js` |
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

At the 2 December inventory point (`92c1f2bb`): **206** numbered migration files through `214_push_devices.sql`; **225** unit test files; **146** integration test files; **21** Flutter test files. At the 4 December feature inventory (`54ab569`, after #357–#373): **217** numbered migration files through `225_classroom_media_guardian_consent.sql`. At the 5 December reconciliation (`10dffc2`, after #390, #395 and #396): **220** numbered migration files through `228_meal_service_records.sql` (migrations 226, 227 and 228 added). At the 6 December full inventory (`ab11062`, after #406): **220** numbered migration files through `228_meal_service_records.sql` (none added since 5 December); **99** route modules imported in `server.js`; **232** unit test files (`npm test`: 1,180 pass, 0 fail, locally and in CI); **153** integration test files (978 tests: 978 pass locally on PostgreSQL 16 at #406's head; 977 pass / 1 fail in main CI, see AUD-03); **24** Flutter test files; the same 6 workflows; package and Flutter 37.7.4.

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
   `db/153`, `db/067`). `history_transfer_items` is documented in #345 (AUD-05a) as definer-only, with no direct
   runtime-role grant (`eduos/db/runtime_grants.template.sql`).
7. The runtime role can DELETE or UPDATE four event-named tables: `attendance_events`, `school_events`,
   `school_ops_notification_ledger`, `commerce_webhook_events`. #345 (AUD-05a) documents the UPDATE intent
   for each in `eduos/db/runtime_grants.template.sql` (school calendars and delivery ledgers are mutable;
   append-only audit logs are not).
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
    At the Phase 0 baseline, `test/integration/upgrade-path.test.js` failed CI if any table **with a
    `district_id` column** lacked ENABLE + FORCE outside an 8-table reviewed list. #345 replaced that with a
    check of every public table and a reasoned map of these 14 exceptions. The runtime role owns no table, so
    not forcing RLS does not expose rows to it today.
11. **Coverage gap (closed in #345 / AUD-06a):** the old check skipped tables without a `district_id` column.
    `test/integration/upgrade-path.test.js` now requires ENABLE + FORCE RLS and a policy on every public table,
    with a reasoned exemption map for the 14 tables in finding 10 (AUD-06b).
    `test/integration/rls-coverage.test.js` still covers student-bearing tables (`student_id` / `learner_id`).
12. No real RLS defect was found on `main`: no table with district data is readable by the runtime role
    without a scoped policy.

**CI (AUD-07)**

13. At the baseline, `ci.yml` ran on push and pull request with these jobs: `prometheus-rules`,
    `source-and-container-security`, `dependency-security`, `unit`, `integration` (Postgres 16), `edge`,
    `e2e` (Compose stack, browser smoke, axe), `flutter-mobile`, `roku-channel`, `ios-simulator`,
    `graphify-snapshot-builder`. Every `uses:` is pinned to a commit SHA, and every workflow has a
    top-level `permissions` block. **#341** limited `push` to `main` (feature branches are validated by
    `pull_request` only, so they are not run twice) and added `detect-ios-changes` so `ios-simulator`
    runs only when `eduos/mobile/flutter` or `.github/workflows/ci.yml` changes.
14. **CodeQL now covers `javascript-typescript` and `python`** (`.github/workflows/codeql.yml:29`,
    #338 AUD-07a). The baseline gap (Python in `eduos/edge-platform/` and `eduos/tools/` unscanned) is closed.
15. Required checks live in the GitHub ruleset, not the legacy branch-protection endpoint. The active `Bot1` ruleset applies to `~DEFAULT_BRANCH`, blocks deletion and non-fast-forward updates, and requires `unit`, `integration`, `e2e`, `edge`, `flutter-mobile`, `dependency-security`, `source-and-container-security`, `prometheus-rules`, `roku-channel`, and `ios-simulator`. `strict_required_status_checks_policy` is false. `Bot1` requires **zero** approving reviews and does not require review-thread resolution or last-push approval. `Bot2` contains stronger review controls (stale-review dismissal, thread resolution, and extra approval for unattributed changes) but is **disabled**. The branch endpoint reports `protected: true` while legacy protection is disabled; its detailed protection endpoint returned 403 to this integration, so only the ruleset and branch summary are evidenced here. The ruleset review is complete, with a governance finding: required CI checks are enforced, but independent approval and review-thread resolution are not.

**Release (AUD-08)**

16. Resolved in #338: `eduos/package.json`, `eduos/README.md` and
    `eduos/RELEASE-NOTES-37.7.4.md` all say **37.7.4**. The release notes status is
    "Released on main (pending production rollout)."
17. Resolved in #338: Flutter `eduos/mobile/flutter/pubspec.yaml` is **37.7.4+370704**.
18. Resolved: `eduos/CHANGELOG.md` was added in #386 and records merged-but-unreleased changes under Unreleased. `eduos/docs/UPGRADING-37.7.4.md` now lists 220 numbered migration files through `228_meal_service_records.sql` (6 December refresh), including 226–228.

### Prioritized next repair PRs

Each remaining PR is small and independently testable.

1. **AUD-06a — RLS check for every table.** Landed in #345. `upgrade-path.test.js` now checks every public
   table, with a reasoned exemption map seeded with the 14 tables in finding 10. Test only; no schema change.
2. **AUD-06b — record exemption reasons.** Landed in #345 (same PR as AUD-06a). Each exempt table in that map
   has a one-line reason (sign-in, ledger, or definer-only).
3. **AUD-07a — add Python to CodeQL.** Landed in #338. CodeQL matrix includes `python`.
4. **AUD-08a — release alignment.** Landed in #338. Package, README, release notes and Flutter are all 37.7.4;
   `eduos/docs/UPGRADING-37.7.4.md` was added. CHANGELOG exists from #386; the upgrade guide's migration inventory was refreshed through 228 on 6 December (finding 18).
5. **AUD-05a — grant intent for definer-only tables.** Landed in #345. `runtime_grants.template.sql` documents
   `history_transfer_items` and the UPDATE intent on the four event-named tables in finding 7.

### Landed since the Phase 0 baseline

Reconciled against `ab11062` (6 December 2026):

| PR | ID | What landed |
|---|---|---|
| #336 | Ponytail audit items 5–9 | Merged (`911d0e7`); no longer an open-PR blocker for AUD-02 |
| #337 | AUD-01 / this document | Authoritative `eduos/docs/MASTER-ROADMAP.md` |
| #338 | AUD-07a, AUD-08a | CodeQL `python`; 37.7.4 version alignment and `UPGRADING-37.7.4.md` |
| #341 | CI performance | `push` only on `main`; `detect-ios-changes` skips `ios-simulator` when Flutter sources are unchanged |
| #342 | TRN-GOV | GPS privacy wording in `AGENTS.md`, the PR template, policy comments and tests |
| #343 | ATT-02 | `attendance_current` view (`eduos/db/206_attendance_current.sql`) and `eduos/test/integration/attendance-current.test.js` |
| #344 | TRN-MANIFEST | Bus manifest zero-leak acceptance test (`eduos/test/integration/trn-manifest-visibility.test.js`) |
| #345 | AUD-05a / AUD-06a / AUD-06b | Full-table RLS check with reasoned exemption map; runtime-grants documentation for definer-only and event-table UPDATE intent |
| #346 | This document | `MASTER-ROADMAP.md` refresh for #336–#343 |
| #347 | GRADE-01 | Grade integrity and co-teachers (`eduos/db/207_grade_integrity.sql`, `eduos/db/208_assignment_co_teachers.sql`, `eduos/test/integration/grade-integrity.test.js`) |
| #349 | TEST-01 | Time-based webhook shared-ceiling test (`eduos/test/integration/audit-hardening.test.js`) |
| #350 | COMMS-01 | Staff contact search and paging (`eduos/src/comms-routes.js`, `eduos/test/integration/comms-contacts.test.js`) |
| #351 | HO-01F | Health Office visit-school boundary, day-list read guard and concurrent edits (`eduos/db/209`–`211`, `eduos/test/integration/health-office.test.js`) |
| #352 | UI-01 | Sign-in redesign, `DESIGN.md`, and accessibility/GUI fixes (`eduos/public/api-bridge.js`, `eduos/test/design-md.test.js`) |
| #353 | DATES-02 | Remaining school-local dates and fast `eduos_school_today` (`eduos/db/212_school_today_fast_zone_check.sql`, `eduos/test/integration/school-today.test.js`) |
| #354 | DIST-01 | District location/time zone and clock check (`eduos/db/213_district_place.sql`, `eduos/test/integration/district-place.test.js`) |
| #355 | PUSH-01 | Push device registration and APNs/FCM/relay delivery (`eduos/db/214_push_devices.sql`, `eduos/docs/PUSH.md`, `eduos/test/integration/push.test.js`) |
| #357 | TRN-GPS | Active-run, assigned-driver bus location API and database (`eduos/db/215_transport_bus_gps.sql`); Flutter driver-sharing UI remains pending |
| #358 | TRN-ETA | Per-run arrival-alert API/database (`eduos/db/216_transport_eta_alerts.sql`); driver/guardian UI remains pending |
| #359 | APP-15 / OPS-02 | Substitute pool and shift lifecycle API/database (`eduos/db/217_substitute_coverage.sql`) |
| #360 | APP-15 / OPS-02 | Web and Flutter substitute-coverage workflows and chief-of-staff digest (`eduos/db/218_coverage_digest.sql`); self-service and automated handoff-PII screening gaps remain |
| #362 | APP-08 / OPS-14 | Counselor intervention API/database (`eduos/db/219_counselor_interventions.sql`) with scoped authorization and integration coverage |
| #363 | APP-08 / OPS-14 | Counselor web/Flutter workflows and chief-of-staff digest (`eduos/db/220_counselor_digest.sql`); production rollout evidence remains pending |
| #364 | TRN-08 / SAFE-07 | School-to-bus and bus-to-guardian reunification handoff API/database (`eduos/db/221_reunification_handoff.sql`); web/Flutter UI remains pending |
| #366 | TEACH-07 | Prevent recurring course meetings from overlapping for the same teacher or room (`eduos/db/222_teacher_schedule_collisions.sql`, `eduos/src/day-planner-routes.js`, `eduos/test/integration/day-planner.test.js`) |
| #368 | TEACH-08 | Classroom-media requirements, schema design and implementation audit; documentation only |
| #369 | TEACH-08 | Server-reserved media asset IDs in the private media pipeline with focused regression tests; no upload/storage enablement |
| #370 | TEACH-08 | Classroom-media foundation (`eduos/db/223_classroom_media_foundation.sql`) and schema contract tests |
| #371 | TEACH-08 | Teacher/principal active-course roster endpoint for explicit media participant selection (`eduos/src/classroom-media-routes.js`) |
| #372 | TEACH-08 | Explicit classroom-media participant records (`eduos/db/224_classroom_media_asset_participants.sql`); no media-byte delivery |
| #373 | TEACH-08 | Guardian decisions and consent history (`eduos/db/225_classroom_media_guardian_consent.sql`); upload/storage/delivery remain out of scope |
| #374–#377 | Teacher guest-speaker requirements | Requirements-only decisions: district and hosting-principal approvals, screening/waiver boundaries, visitor verification and visit-bound digital pass; #377 also records emergency visitor accountability roster and outage requirements |
| #379 | OBS integration | Phase 0 architecture and threat-model audit; no OBS runtime integration |
| #380 | OBS integration | Phase 1 local-recording control design and mock-contract groundwork; no recording, upload or streaming enabled |
| #381 | TRN-08 / SAFE-07 | Fix guardian-release integration-test promise race; test-only, no production behavior change |
| #382 | OBS integration | Synthetic district-policy gate contract tests only; no runtime authorization change |
| #383 | OBS integration | District recording/streaming approval checklist; decision template only, no district approval implied |
| #390 | TRN-08 / SAFE-07 | Reunification centre and bus-handoff web/Flutter workflows; drivers look up verified handoff adults on their own active run (`eduos/db/226_transport_handoff_adults.sql`) |
| #391 | OBS integration | Fail-closed tests for expired or revoked district policy; no runtime recording capability enabled |
| #392 | Security gates | Semgrep security gates added to enforce EduOS security rules in CI |
| #393 | TRN-08 / SAFE-07 | Integration coverage proves `db/226` driver adult lookup boundaries; test-only |
| #394 | GRAPH-03 / GRAPH-04 | API, data and RLS dependency maps documented/generated for repository analysis |
| #395 | TRN-08 / SAFE-07 | Principal-named dismissal and transport crew API/database; learner lookup, pickup release and crew authorization (`eduos/db/227_school_dismissal_crew.sql`); crew-specific web/Flutter screens remain pending |
| #396 | OPS-09 | Meal service at the line, API/database slice: served-meal records, void reason and daily counts (`eduos/db/228_meal_service_records.sql`); see OPS-09 and OPS-10 below for subsequent slices |
| #397 | AUD-01 / AUD-02 / AUD-03 / AUD-08 | Reconciled `MASTER-ROADMAP.md` through #396; corrected migration inventory to 220 through `228_meal_service_records.sql`, recorded current audit/CI state, and preserved outstanding work classifications |
| #398 | AUD-02 / AUD-03 | Roadmap audit refresh after #397 (docs only) |
| #399 | B1 guardrails | Semgrep gate rules now fire (the SQL regexes never matched before), each rule proven by a fixture in CI (`eduos/semgrep/rule-fixtures/`, `eduos/scripts/check-semgrep-fixtures.mjs`); new rules for unawaited test requests (#381) and a function search_path/REVOKE check for migrations 208+ (`eduos/test/migration-functions.test.js`); tooling and tests only |
| #400 | Security hardening (NSA post-quantum advisory, December 2026) | Edge Caddy 2.8 → 2.10 in all three deployments: hybrid post-quantum TLS key exchange (X25519MLKEM768) by default; `dev/smoke.mjs` proves the edge negotiates it. App-level X25519/Ed25519/RS256 not yet migrated |
| #401 | Security gates (B6) | RLS coverage test extended to every `district_id` table: forced RLS, district-pinned reads and reviewed DELETE grants, each with a reviewed exception list; test-only, existing gaps listed for owner decision |
| #402 | B5 review checklist | `.coderabbit.yaml` path instructions for migrations (RLS, grants, functions), tests (floating promises, isolated actors, negatives) and Flutter (matching Dart tests); inert until the CodeRabbit app is installed (owner decision) |
| #404 | B8 family SMS/push (plan) | `eduos/docs/plans/notifications-plan.md`: finds Twilio SMS, push, consent, generic text and pickup/reunification notices already on main; plans the gaps (carrier STOP 21610 not recorded, urgent-only SMS, 10DLC, burst queueing); plan only |
| #406 | SAFE-07 / TRN-08 / FED-03 (test fixes) | Integration tests failing around UTC midnight: `reunification-handoff.test.js` and `counselor-interventions.test.js` (owner-computed dates took the UTC date because `eduos_school_today()` needs a district context; failed daily until the school's midnight) and `master-control.test.js` / `association-attestations.test.js` (a date fixed at file load went stale when a run crossed midnight); test-only |
| #403 | B7 error monitoring (plan) | `eduos/docs/plans/sentry-plan.md`: optional Sentry-compatible reporting, off unless `SENTRY_DSN` is set; allowlisted fields only (no messages, bodies, cookies, IPs or IDs), clients report same-origin through EduOS; host, retention and rollout left for owner decision; plan only |
| #405 | B9 district SSO and roster sync (plan) | `eduos/docs/plans/sso-roster-plan.md`: finds OIDC-any-provider, closed provisioning and SIS/class-roster sync already on main; plans issuer choice (subject stability), staff-account proposals approved through `canManage()`, guarded first-sign-in binding, leaver deactivation and a definer for `memberships`; plan only |
| #407 | B8 family SMS (gap 1: carrier STOP) | Twilio error 21610 (the parent replied STOP) now turns that parent's SMS off for the number it went to, keeps the consent date and the verified phone, and writes an IDs-only `notification.preference.carrier_opt_out` audit event, so later notices aren't sent; no migration. The web/Flutter settings note ("text START to resume") remains pending |
| #408 | TRN-ETA (test fix) | `transport-eta-alerts.test.js`: the audit check no longer reads the route's random UUID, which contained `-75` about 1 run in 128 and turned `main` red at `ab11062`; test only |
| #409 | AUD-01 / AUD-02 / AUD-03 / AUD-08 | Roadmap refreshed at `ab11062` through #406 with a fresh full inventory; upgrade guide lists migrations through 228 (finding 18 resolved); docs only |
| #410 | AUD-01 (Phase 1 re-verification) | Every APP ID re-checked on `main` at `9db29ae`: evidence paths exist; real-database tests, web/Flutter gaps and the acceptance test that would make each **Verified** listed; APP-13 corrected from Planned / Missing to Partial (facilities work-order queue); APP-09 found to have no real-database test; docs only |
| #411 | AUD-01 (Phase 4 re-verification) | Every TRN/SAFE ID re-checked on `main` at `f504fbc`; TRN-01–TRN-04, SAFE-06, SAFE-09 and SAFE-10 corrected from Planned / Missing to Partial; TRN-GPS/TRN-ETA found to have no web or Flutter client; AUD-03 records the green post-merge run at `9db29ae`; docs only |
| #412 | AUD-08 (release guard) | `test/release-upgrade-guide.test.js`: the upgrade guide must state the real migration count, name the newest migration and list every post-release migration, and the Flutter version must name the package release (fails on the pre-#409 guide); CHANGELOG Unreleased brought up to date through #411 |
| #413 | AUD-03 (ancestry audit) | All 380 merged PRs (#1–#411) are on `main`; 6 direct commits, all before the `Bot1` ruleset; 18 squash merges recorded as a finding (repository still allows squash and rebase merging); AUD-03 **Verified**, with a finding; docs only |
| #414 | AUD-01 (Phase 3 re-verification) | HSP-00 and HSP-02–HSP-07 **Verified** by naming their passing integration tests, each with a cross-family or cross-school negative; HSP-01 Partial (no family document/media management); HSP-10 corrected to Partial (state templates, private-school staff roles); HSP-08 and HSP-09 re-checked as Missing; docs only |
| #416 | TRN-02 (driver assignment) | `PUT /api/transport/routes/:routeId/driver` for transport managers; `db/229` guard trigger and eligibility check mirror the API; runtime UPDATE on `transport_routes` narrowed to `driver_user_id`; integration test with role, school, district, lifecycle and direct-SQL negatives |
| #417 | OPS-10 slice 1 (meal eligibility) | Confidential free/reduced/paid category per learner, ended and restarted on the school day (never edited or deleted); district sets and reads, the learner's principal reads; `db/230` row policies and guard trigger mirror the API; integration test with role, school, district, lifecycle, direct-SQL and record-deletion checks |
| #419 | TRN-03 (rider authorization) | `db/231` guard: rider rows only for an active route's own stop and a current learner of its school, created by the caller, and only revoked; runtime UPDATE narrowed to the revoke columns; API refuses deleted learners; integration test with role, school, district, CSRF and direct-SQL negatives |
| #418 | AUD-01 (PR backlog) | `docs/MASTER-ROADMAP-PR-BACKLOG.md`: the remaining roadmap as planned PRs in waves 0–10, each with scope, dependencies, acceptance test and who can take it (agent, owner, or ENG-04 first); proposed TEACH-* IDs marked unregistered; docs only |
| #420 | TRN-07 (inspections) | Real-PostgreSQL test for vehicle inspections; `db/232` guard holds the school's today, the route's bus label and the server clock on direct INSERT (a passing pre-trip could be stored for a later day) |
| #421 | OPS-10 slice 2 (meal prices) | Price per school, meal service and category, ended and restarted on the school's day (never edited or deleted); free is always 0; the district sets, the school's lunch staff and leaders read; `db/233` row policies and guard trigger mirror the API; integration test with role, school, district, CSRF, strict-input and direct-SQL negatives |
| #422 | OPS-10 slice 3a (meal accounts) | Append-only ledger: a `SECURITY DEFINER` trigger charges each served meal at the school's current price for the learner's category (lunch staff never read the category) and charges a void back; deposits by lunch staff or the district, signed corrections by the district; balance may go negative; read by the school's meal readers and the learner's family; integration test with charge, role, school, district, family, CSRF, strict-amount and direct-SQL negatives |
| #423 | OPS-10 slice 3b (meal account notice) | Neutral in-app and generic external notice to the learner's parents and guardians when a served meal moves the balance from zero or above to below zero; custody-blocked parents, the pupil and other families excluded; a definer returns recipients only to the lunch worker who served the meal; integration test with crossing, repeat, free-meal, custody and caller negatives |
| #424 | APP-09 (library, real PostgreSQL) | `library-circulation.test.js`: checkout → renew → return → overdue notice as the runtime role, with other schools, roles and districts refused. Found and fixed: loans, holds, borrower cards and overdue notices had district-only RLS (any role in the district could read a child's borrowing history by direct SQL); `db/236` adds restrictive school and role policies, a learner-renew-only guard and column UPDATE grants, and removes DELETE. Catalogue import and library requests stored `"true"` for every text field (`cleanText` validates, it does not clean). Another school's librarian now gets 404 on a loan, not 403 |
| #425 | APP-09 (1.2a, hold queue) | Staff list their school's holds; the school's library managers or the district mark a hold ready, fulfilled or cancelled in order; `db/237` guard keeps that order on direct SQL and sets the times; `UPDATE (status)` only |
| #426 | APP-09 (1.2b, family notices) | Owner decision (6 December): overdue and due-soon notices reach the learner and their parents and guardians (not custody-blocked), naming no book; `db/238` answers who to tell for the caller's school only; my-loans and family-loans return `seconds_left` for the loan-period countdown |
| #427 | TRN-02 (0.5, weekly driver outlines) | Owner decision (6 December): the school sets the weekday outline, the district approves, and it is a flexible plan, not a permanent assignment. Proposals by the school's principal, decisions by the superintendent, withdrawal by either; one open proposal and one approved outline per route and weekday (a new approval replaces the old); a driver can't be approved for two routes in the same part of a day; `db/239` guard, policies and `UPDATE (status, decided_by)` only |
| #428 | APP-09 (1.2c, reading log) | Owner decision (6 December): the school's staff, or the learner, record books the learner finished, with each library book's grade level (K–12); the school's staff, the district, the learner and their family (custody restrictions apply) see the list and a count of books per grade level. It records what was read and computes no score, level or prediction about the learner (no profiling of minors). Append-only, voided not edited, in the API and the database (`db/240`). Screens are owner items. |
| #429 | APP-14 (1.11, access reviews) | Owner decisions (6 December): staff accounts only, reviewed before the term starts and at mid-year unless asked earlier; green good standing, yellow up for review, red suspended, black cancelled or old. A district window turns green accounts yellow; the principal (not a vice principal) sets green or yellow for their school's staff and proposes red or black; the superintendent or IT administrator signs off and reviews district staff. Red and black disable the membership (sign-in and existing sessions stop); only a new standing from the district enables a red account again, and black is final, in the API and the database (`db/241`). Screens are owner items. |
| open PR | SIGN-01 (slice 1, signing verification) | Owner rule: all signings use user verification. A fresh sign-in at the moment of signing produces a single-use proof tied to the user, session and exact agreement; the database refuses a permission-slip signature without it. Other signings follow in slices. | `db/247_signing_verifications.sql`, `src/signing-routes.js`, `src/auth.js`, `docs/SIGN-01-SIGNING-VERIFICATION.md` |
| #437 | OPS-11 (slice 1, programs and enrollment) | Owner decisions recorded in the brief. A program is a school activity of kind `program` with days, times and a capacity; a parent asks to enroll their own child, the school's leads approve or decline, and the leads or the family withdraw. A full program refuses approval. The database holds the same rules. | `db/246_school_programs.sql`, `src/program-routes.js`, `test/integration/school-programs.test.js`, `db/247_field_trips.sql`, `src/field-trip-routes.js` |
| open PR | OPS-11 (slice 2a, field trips) | A field trip is a school activity of kind `field_trip` with a date, times and destination. The school's leads plan, approve or cancel it and ask a parent per child; the parent grants or declines. The database holds the same rules. | `db/247_field_trips.sql`, `src/field-trip-routes.js`, `test/integration/field-trips.test.js` |
| #435 | OPS-12 (source audit and two fixes) | The roadmap listed OPS-12 as missing; the audit found school events, tickets, attendance, results and livestreams implemented in the API, database, web and Flutter apps. It fixes renaming an event, which stored the title "true", and a 500 on an unreadable event or stream date. | `src/event-streaming-routes.js`, `test/integration/event-tickets-paid-streams.test.js` |
| #434 | OPS-06 (slice 1, asset register) | Each school's equipment and asset register: tag (unique per school), category, location, condition and status. The school's maintenance staff and principals keep it; the district reads every school. Assets are retired, never deleted, and a retired asset no longer changes. The database holds the same rules. | `db/245_school_assets.sql`, `src/school-asset-routes.js`, `test/integration/school-assets.test.js` |
| #433 | OPS queue scope (owner decisions, 6 December) | `school_service_work` and `school_operation_schedules` get school and role scope: each queue's team, the school's principals and vice principals (who may also file in every queue), the district, and the assignee. The teacher dashboard and staff workspace stop listing other queues' unassigned items. | `db/244_operations_queue_scope.sql`, `docs/OPS-QUEUE-SCOPE-REQUIREMENTS.md`, `test/integration/operations-queue-scope.test.js` |
| #431 | APP-13 (1.4, parts inventory) | Work-order assignment already exists (`POST /api/school-operations/:domain/:id/assign`). This adds each school's parts with a reorder level and an append-only stock ledger: received, used on one of the school's facilities work orders, or a count correction; stock never goes below zero. The school's maintenance staff and principals keep it; the district reads. The database holds the same rules, with one movement at a time per part. | `db/243_facility_parts.sql`, `src/facility-parts-routes.js`, `test/integration/facility-parts.test.js` |
| #430 | APP-13 (1.3a, facilities inspections) | Preventive-maintenance schedules already exist (`db/029`, `src/school-operations-automation-routes.js`). This adds inspections: maintenance staff and principals of the school record pass or needs work, and needs work opens a facilities work order. School and district read; the database holds scope, the school's date, the work-order link and append-only records. | `db/242_facility_inspections.sql`, `src/facility-inspection-routes.js`, `test/integration/facility-inspections.test.js` |
| #553 | UI-EDOS-THEMES-01 slice 3 (db/283) | A database trigger mirrors the preference API's district theme policy on direct writes: a saved theme outside the district's allowlist, or other than its forced theme, is refused; a theme that later becomes disallowed still survives an unrelated preference change. Tenant RLS and the existing own-row policy are unchanged. | `db/283_theme_preference_policy_guard.sql`, `test/theme-policy.test.js`, `test/integration/branding.test.js` |
| #554 | UI-EDOS-THEMES-01 slice 4 (db/284) | Superintendents and IT admins read and update only their own district's theme allowlist and optional forced theme through a membership-checked definer; the runtime role has no direct district update grant. | `db/284_district_theme_policy_editor.sql`, `src/branding-routes.js`, `test/theme-policy.test.js`, `test/integration/branding.test.js` |

The 6 December reconciliation at `ab11062` found #407 and #408 open. Remaining Phase 0 work:
- **AUD-03:** done (green post-merge `ci` run and the full ancestry audit). The remaining finding is an owner setting: turning off squash and rebase merging so `main` takes merge commits only.
- **AUD-07:** the governance finding on independent review approval and thread-resolution policy stays open.
- **Per-ID re-verification of Phases 1–9:** one docs PR per phase. Phase 1 is done (#410); Phase 4 is done (#411); Phase 3 is done (#414). Each checks every ID's evidence paths exist on `main` and names the acceptance test that would move it to **Verified**, separating backend, web, Flutter, integration, security and production gaps. Order: Phase 1 (APP), 4 (TRN/SAFE), 3 (HSP), 2 (OPS), then 5–9. A merged PR is never by itself evidence of completion.

---

## Phase 1 — Complete every application

Permanent APP IDs follow the owner-spec order. Status reflects the existing roadmap evidence; newly titled roles without recorded implementation evidence are **Planned / Missing** (unverified).

| ID | Application and remaining capabilities to verify or complete | Status | Evidence on `main` |
|---|---|---|---|
| APP-01 | Student — Complete learning dashboard, assignments, grades, accommodations, portfolio, calendar and notifications | Partial | `src/learning-routes.js`, `src/portfolio-routes.js`, `src/day-planner-routes.js`, `src/learner-attendance-routes.js` |
| APP-02 | Parent / Guardian — Multi-child management, custody, attendance, pickup, transportation, finances and communication | Partial | `src/guardian-link-routes.js`, `src/home-routes.js`, Flutter `lib/ui/screens/` |
| APP-03 | Teacher — Daily operations, lesson planning, gradebook, attendance, intervention, communication and reporting | Partial | `src/teacher-dashboard-routes.js`, `src/class-plan-routes.js`, `src/drafts-routes.js`, `src/materials-routes.js` |
| APP-04 | Principal — School command center, staffing, discipline, safety, attendance and performance | Partial | `src/staff-daily-workspace-routes.js`, `src/school-operations-routes.js` |
| APP-05 | Vice Principal — Delegated administration, discipline, coverage, attendance and incident management | Partial | `db/046_vice_principal_transport.sql`, `test/integration/safety-vice-principal.test.js` |
| APP-06 | Superintendent — District-wide operations, budgets, school performance, staffing and policy | Partial | `src/admin-routes.js`, `src/chief-of-staff-routes.js` |
| APP-07 | Nurse — Health office workflows, visit history, medication administration and authorized emergency information | Partial | `src/health-office-routes.js`, `db/192_health_office_visits.sql`, `db/193_health_office_care_plans.sql`, `db/194_health_office_emergency_access.sql` |
| APP-08 | Counselor — Student support plans, interventions, referrals and confidential case management | Implemented — API + DB + web UI + Flutter UI + chief-of-staff counts + generic referral-assignment notifications; remaining: production rollout evidence | `db/219_counselor_interventions.sql`, `db/220_counselor_digest.sql`, `src/counselor-interventions-routes.js`, `public/app/app.js`, `mobile/flutter/lib/ui/screens/student_support_screen.dart`, `test/integration/counselor-interventions.test.js` |
| APP-09 | Librarian — Catalog, circulation, inventory, reservations and reading programs | Partial (LIB-01: web screens for catalogue import, library requests, borrowing rules and library intelligence) | `src/library-routes.js`, `src/library-circulation-routes.js`, `src/library-intelligence-routes.js`, `public/app/app.js` (LIB-01 cards), `test/browser/app-smoke.test.js` (LIB-01) |
| APP-10 | Coach — Rosters, eligibility, physicals, schedules and team communication | Partial | `src/coach-routes.js`, `src/coaching-routes.js`, `src/sports-eligibility-routes.js` |
| APP-11 | Bus Driver — Routes, manifests, stops, student check-ins, incidents and handoff | Partial | `src/transport-routes.js`, `eduos/mobile/flutter/lib/ui/screens/driver_route_screen.dart` |
| APP-12 | SRO / Safety — Emergency coordination, incident reports and authorized safety workflows | Partial | `src/safety-routes.js`, `src/safety-room-routes.js` |
| APP-13 | Maintenance — Work orders, facilities inspections, preventive maintenance and inventory | Partial (corrected 6 December: a facilities work-order queue exists) | `src/school-operations-routes.js` (`facilities` domain: repair, cleaning, safety hazard, setup), `db/027_school_operations_consoles.sql`, web `facilities` tab, Flutter `OperationsScreen`, `test/integration/school-operations-authz.test.js` |
| APP-14 | IT Administrator — Devices, accounts, integrations, access reviews and system health | Partial | `src/device-routes.js`, `src/edge-device-routes.js`, `src/integrations/routes.js` |
| APP-15 | Unified substitute teacher and staff coverage — New application priority | Implemented — API + DB + web UI + Flutter UI + chief-of-staff digest; leads manage the pool on web; substitutes submit finished shifts and leads confirm them; handoff notes naming a learner or containing health, IEP or discipline content are refused by API and database (#443). Remaining: production rollout evidence. | `db/217_substitute_coverage.sql`, `db/218_coverage_digest.sql`, `src/substitute-coverage-routes.js`, `public/app/app.js`, `mobile/flutter/lib/ui/screens/substitute_coverage_screen.dart`, `test/integration/substitute-coverage.test.js` |

### Phase 1 re-verification (6 December 2026, `9db29ae`)

Each APP ID was re-checked on `main`: every evidence path above exists; web tabs come from `ROLE_TABS` in `public/app/app.js`, Flutter tabs from `mobile/flutter/lib/app/role_tabs.dart`. The browser smoke (`test/browser/app-smoke.test.js`) reads `ROLE_TABS`, so every web tab of every role gets the axe scan; `phase7_reliability_test.dart` checks every Flutter tab opens its native screen. No APP ID is **Verified**: none has an end-to-end acceptance test for its full scope. The one status change is APP-13 (Planned / Missing → Partial).

| ID | Real-database tests on `main` | Web / Flutter gap | Main scope gap | Acceptance test that would move it to **Verified** |
|---|---|---|---|---|
| APP-01 Student | `learner-attendance`, `learning-edal`, `learning-resources`, `student-history-portfolio`, `day-planner` | — | accommodations exist only in the learning core (`db/014`); no student-facing accommodations view | one learner's day: schedule, assignment submit, grade visible, notification, with another learner denied |
| APP-02 Parent | `custody-scope`, `guardian-revocation`, `pickup-family-guards`, `family-attendance-acknowledge`, `trn-manifest-visibility`, `wallet` | Flutter has no `activities` tab | multi-child finances only through wallet/commerce | two children at two schools: attendance, pickup, bus, messages; a non-custodial guardian denied |
| APP-03 Teacher | `teacher-dashboard`, `class-plans`, `collab-drafts`, `grade-integrity`, `day-planner`, `classroom-ops` | Flutter has no `activities` or `network` tab | intervention and reporting; TEACH workstreams below | plan → teach → register → grade → report for one course, with a co-teacher and an unassigned teacher denied |
| APP-04 Principal | `school-operations-authz`, `staffing`, `role-scope-matrix`, `safety-rooms`, `dismissal-crew` | Flutter has no `apps`, `history`, `activities`, `network` or `devices` tab | no discipline module (no `discipline` route on `main`); performance views | school command view across staffing, attendance, safety and pickup, with another school's principal denied |
| APP-05 Vice Principal | `vice-principal-authority`, `safety-vice-principal` | web gives a VP its `operations` tab plus every principal tab (`tabsFor`); Flutter's `tabsFor` gives only the VP's own six tabs (no `overview`, `pickup`, `transport` and the other principal tabs) | discipline (as APP-04) | delegated actions a VP may and may not take, against the principal's |
| APP-06 Superintendent | `chief-of-staff`, `role-scope-matrix`, `district-transfers` | Flutter has no `history` or `followups` tab | budgets (Phase 8), performance | district-wide read across two schools, with a school-scoped role denied |
| APP-07 Nurse | `health-office`, `health-office-care-plans`, `health-office-emergency` | — | no medication-administration record ("medication" is only a visit reason) | visit → care plan → emergency access with read logs, with a non-nurse denied |
| APP-08 Counselor | `counselor-interventions` | — | production rollout evidence | (named) `counselor-interventions` plus rollout evidence |
| APP-09 Librarian | `library-circulation.test.js` (circulation, school scope, direct-SQL negatives) | — | reservations, reading programs | reservations workflow, reading programs |
| APP-10 Coach | `coach-workspace`, `coaching-plans`, `sports-eligibility-slips` | — | physicals, team communication | roster → eligibility → schedule, with a coach of another team denied |
| APP-11 Bus Driver | `transport-bus-gps`, `transport-eta-alerts`, `trn-manifest-visibility`, `reunification-handoff`, `dismissal-crew` | — | incidents; crew screens (TRN-08) | an active run: manifest, boarding, GPS, ETA notice, handoff; GPS refused off-run |
| APP-12 SRO / Safety | `safety-rooms`, `safety-displays`, `safety-pickup`, `reunification-handoff` | — | incident reports | emergency → room status → reunification, with a non-crew SRO denied |
| APP-13 Maintenance | `school-operations-authz` (facilities queue) | — | inspections, preventive maintenance, inventory | work order open → assign → close, with a non-maintenance role denied |
| APP-14 IT Administrator | `edge-devices`, `classroom-devices`, `integrations`, `device-sign-in` | Flutter has only `nodes` and `library`; no `apps`, `devices` or `integrations` | access reviews | device enrolment → integration link → access review, with a principal denied |
| APP-15 Substitute coverage | `substitute-coverage` | — | submit and handoff refusal screens now exist (#443); production rollout evidence remains | submit → lead-confirm journey; API and DB refuse sensitive handoff notes |

Roles with no APP ID: `lunch_staff` (meal service, OPS-09), `school_secretary` (gift accounts) and `chief_of_staff` (COS-01). The last two have no Flutter tabs and get `WebFallbackScreen` only.

**Suggested order** (one ID per PR, each closing with its acceptance test): APP-09 library integration test (the one app with no real-database test); APP-05, APP-14 and APP-04 Flutter parity; APP-07 medication administration (needs requirements under ENG-04 first: health data); APP-04/APP-05 discipline (ENG-04 first: discipline data about minors).

### Teacher application workstreams reconciled through #383

These workstreams are recorded under the existing Teacher application (APP-03); they do not create or renumber permanent roadmap IDs.

| Workstream | Current main status | Evidence and remaining boundary |
|---|---|---|
| TEACH-07 — schedule collision prevention | Implemented; integration acceptance test added | #366: `db/222_teacher_schedule_collisions.sql`, `src/day-planner-routes.js`, `test/integration/day-planner.test.js`. Prevents recurring course meetings from overlapping for the same teacher or room. Unified weekly views, activity/duty integration, substitute self-service and change fan-out remain follow-up work. |
| TEACH-08 — classroom media | Partial foundation; not a media-delivery release | #368–#373: `docs/TEACH-08-CLASSROOM-MEDIA.md`, `docs/TEACH-08-CLASSROOM-MEDIA-SCHEMA-DESIGN.md`, `docs/TEACH-08-IMPLEMENTATION-AUDIT.md`; migrations `223_classroom_media_foundation.sql` through `225_classroom_media_guardian_consent.sql`; `src/classroom-media-routes.js`; focused schema, roster and consent tests. Includes server-derived active-course roster, teacher-selected participants, and guardian approve/deny/withdraw decisions with history. Upload bytes, storage integration, scanning, signed delivery and publication remain disabled/out of scope. |
| Guest speakers and visitor accountability | Requirements only; implementation not started | #374–#377: `docs/TEACHER-GUEST-SPEAKER-REQUIREMENTS.md`. Requires independent district and hosting-principal approvals (either order), district-managed screening for adult volunteers/faculty/staff/guest speakers, and narrowly limited waivers: state-law requirements and applicable state sex-offender-registry exclusions are never waivable. Visitor verification uses two independent checks and then a visit-bound, opaque, revocable, time-bounded digital pass. |
| Emergency visitor accountability | Requirements only; no live roster implementation claimed | #377 requires a current roster of visitors checked in and not checked out, minimum collected visitor/visit details, access limited to district-designated emergency and school staff, updates on check-in/check-out, and audit of access/exports. It must not infer physical location or assembly point. A district-defined network/device outage contingency is required. The roster supplements, not replaces, evacuation and roll-call procedures. |
| OBS Studio integration | Architecture/design and synthetic policy tests only; runtime capability remains blocked | #379–#383: `docs/OBS-STUDIO-INTEGRATION-PHASE-0.md`, `docs/OBS-STUDIO-INTEGRATION-PHASE-1-DESIGN.md`, `docs/OBS-DISTRICT-APPROVAL-CHECKLIST.md`, `test/fixtures/obs-mock-state.js`, `test/obs-mock-state.test.js`. The design is local teacher-controlled recording only, with district/purpose-specific approval and fail-closed policy gates. No OBS connection, recording, upload, streaming, playback or publication is enabled; the checklist is not itself district approval. |
| OpenBoard teacher whiteboard | Evaluated; runtime integration not established by the audit | #438 evaluates OpenBoard as a teacher whiteboard through the app catalog. Treat this as an evaluated integration option, not proof of a deployed or connected OpenBoard runtime. |

**Bus Driver app — owner requirements (acceptance criteria):**

- Records boarding and alighting at named stops (exists today).
- Shares the driver's mobile device GPS for the active run only (see `TRN-GPS`); location stops when the run ends.
- Lets the driver set preset arrival forecast notifications (for example 10 or 15 minutes away) that go to authorized guardians of riders at the affected stop (see `TRN-ETA`).
- Shows the driver only the manifest of routes they are assigned to.

**Parent/Guardian app — owner requirements:** sees only their own child's boarding status, bus location/ETA for that child's run and stop, and arrival notifications; never another student on the bus (see `TRN-MANIFEST`).

**Principal and Superintendent apps — owner requirements:** authorized school staff see the full manifest and boarding list for their school's buses; district staff see all district buses.

Every application needs equivalent web and Flutter workflows where appropriate, role-specific permissions, accessibility testing and end-to-end tests.

## Phase 2 — School and district operating system

OPS titles use the owner specification. The older `ROADMAP-STATUS-2026-11-28.md` OPS-02/OPS-03 CI and scan references are legacy IDs; remap those items under `INF-*`, not these owner-spec OPS IDs.

| ID | Capability | Status | Evidence on `main` |
|---|---|---|---|
| OPS-01 | Master school-day command center | Partial | `src/school-operations-routes.js`, `src/unified-school-operations-routes.js` |
| OPS-02 | Substitute staffing marketplace and coverage | Implemented — API + DB + web UI + Flutter UI + chief-of-staff digest; leads manage the pool on web; substitute self-completion is not offered and handoff PII screening is not automated | `db/217_substitute_coverage.sql`, `db/218_coverage_digest.sql`, `src/substitute-coverage-routes.js`, `public/app/app.js`, `mobile/flutter/lib/ui/screens/substitute_coverage_screen.dart`, `test/integration/substitute-coverage.test.js` |
| OPS-03 | Employee onboarding and offboarding | Partial (#458, #555): API/database plus web and Flutter checklist screens; checklists record steps only and never grant or remove access | `db/262_employee_checklists.sql`, `src/employee-checklist-routes.js`, `test/integration/employee-checklists.test.js`, `public/app/app.js` (staffing workspace), `mobile/flutter/lib/ui/screens/employee_checklists_screen.dart`, `test/browser/app-smoke.test.js`, `mobile/flutter/test/operations_screens_test.dart` |
| OPS-04 | Staff credentials and certification tracking | Partial (#459, #462, #556): API/database, neutral expiry reminders, and web + Flutter credential screens; operational acceptance remains | `db/263_staff_credentials.sql`, `db/264_credential_reminders.sql`, `src/staff-credential-routes.js`, `src/credential-reminders.js`, `test/integration/staff-credentials.test.js`, `test/integration/credential-reminders.test.js` |
| OPS-05 | Facilities management | Partial | `src/school-operations-routes.js` |
| OPS-06 | Equipment and asset inventory | Partial (#434, #558): API/database plus web and Flutter asset-register screens; broader inventory workflows and operational acceptance remain | `db/245_school_assets.sql`, `src/school-asset-routes.js`, `test/integration/school-assets.test.js`, `public/app/app.js`, `mobile/flutter/lib/ui/screens/school_assets_screen.dart`, `mobile/flutter/test/operations_screens_test.dart`. Classroom devices EduOS controls stay in the device registry (`db/108`); parts stock is APP-13 (`db/243`). |
| OPS-07 | Purchasing and procurement | Partial (#563–#565) | FIN-13-backed request foundation (#563), district vendor directory (#564), concurrent idempotency fix (#565), and immutable same-district vendor selection (#OPS-07c). Quote/line-item capture (#571) and purchase-order issuance (#576) are on main; slice 2 screens in review: web `VIEWS.purchasing` and Flutter `purchasing_screen.dart` (request, approve/reject or cancel, quote, budget line, purchase order, invoices). Follow-up: invoice payment controls (approve or reject, mark paid with a reference, reconcile) on the existing FIN-13 routes, hidden from the recorder (approve) and from the recorder or approver (reconcile); they record only and move no money. End-to-end distinct-actor acceptance and rollout evidence remain. |
| OPS-08 | School supply and resource management | Partial (#481, #523, #577) | `db/270`, `db/275_school_supply_delegations.sql`, `db/278_school_supply_settings.sql`, `src/school-supply-routes.js`, `test/integration/school-supply-requests.test.js`; staff request, delegated active vice principals decide and fulfil, manual purchasing link; web screens merged (#960) and phone screens in review (Supply requests card, `supplyRequestsCard` in `public/app/app.js`); phone screens follow |
| COX-01 | Classroom Exchange for teachers and schools | First web slice: opt-in free physical lots and campus pickup. Cross-district sharing requires both schools to opt in and publishes fixed resource details only. No student information, sales or uploads. | [First-slice contract and pilot check](COX-01-CLASSROOM-EXCHANGE.md); COX-02 onward in [COX and DIR roadmap](COX-DIR-ROADMAP.md) |
| OPS-09 | Cafeteria point-of-sale and meal operations | Partial — slice 1: meal service at the line (lunch staff record served meals per learner per service on the school day, one reimbursable meal per learner per service per day in API and DB, void with reason, daily counts; principals and district leads read). Web and Flutter provide the register and read-only daily counts. Production rollout evidence remains. See OPS-10 for prices, accounts and eligibility. | `db/228_meal_service_records.sql`, `src/meal-service-routes.js`, `test/integration/meal-service.test.js` |
| OPS-10 | Nutrition eligibility and meal accounting | Partial — slice 1 (#417): a learner's confidential free/reduced/paid category with history; the district (superintendent, IT admin) sets and reads it, the learner's principal or vice principal reads it, nobody else (API and RLS); reads audited, no audit row names the category. Acceptance: `test/integration/meal-eligibility.test.js`. Slice 2 (#421): prices per school, meal service and category, with history, set by the district and read by the school's lunch staff and leaders; a free meal is 0 (API and `db/233`). Acceptance: `test/integration/meal-prices.test.js`. Slice 3a (#422): an append-only ledger per learner; the database charges each served meal at the current price for the learner's category and charges a void back; deposits by the school's lunch staff or the district, corrections by the district; the balance may go negative; read by the school's lunch staff and leaders, the district and the learner's family (`db/234`). Acceptance: `test/integration/meal-accounts.test.js`. Slice 3b (#423): when a served meal takes the balance below zero, the learner's parents and guardians who aren't custody-blocked get a neutral notice (no name, amount or category; `db/235`), tested in the same file. Web and Flutter now show balances, account activity and current school prices. Families have read-only accounts. Lunch staff and district staff can record deposits, and district staff can record signed corrections. Slice 4 (claim counts and how categories were determined), eligibility screens and price editing remain. | `db/230_meal_eligibility.sql`, `db/233_meal_prices.sql`, `db/234_meal_accounts.sql`, `db/235_meal_balance_notice.sql`, `src/meal-service-routes.js` |
| OPS-11 | Before-school and after-school programs | Partial: slices 1, 2a, 2b, 3a, 3b, 4, 5a, 5b-1 and 5b-2a (programs and enrollment; field trips and parent permission; fees and waivers as records; the day's roll; missing-child notices, parent reply and escalation; drop-off and pick-up; volunteer role, certifications, assignments, restricted roster/access log, roll and drop-off API). Remaining: collecting fees through commerce, volunteer eligibility from grades/age, volunteer pick-up, club-only movement controls and web/Flutter screens. Field trips and programs have web screens (in Clubs & Sports: the school's leads run them; a parent answers a trip with a fresh sign-in, and asks for or withdraws a program place; staff and leads mark the day's roll; a parent answers a missing-child alert; a school's principal or vice principal certifies, assigns and ends volunteers; a volunteer sees their assigned lists and marks today's roll and drop-offs); fees and pick-up have none, on the phone a principal or superintendent approves or cancels planned trips and answers program requests, and on the phone a parent answers trips and missing-child alerts and asks for or withdraws program places and the volunteer's list, roll and drop-offs and the staff roll are there too (planning trips and programs and certifying volunteers are web only) | `docs/OPS-11-PROGRAMS-REQUIREMENTS.md`, `db/246_school_programs.sql`, `db/255_activity_day_roll.sql`, `db/256_activity_movements.sql`, `db/257_missing_child_alerts.sql`, `db/258_program_fees.sql`, `db/259_volunteer_role.sql`, `db/260_volunteer_roster.sql`, `db/261_volunteer_roll.sql`, `src/volunteer-routes.js`, `test/integration/volunteer-role.test.js`, `src/program-fee-routes.js`, `src/missing-child.js`, `src/missing-alert-routes.js`, `src/program-routes.js`, `src/day-roll-routes.js`, `src/activity-movement-routes.js`, `test/integration/school-programs.test.js`, `test/integration/activity-day-roll.test.js`, `test/integration/activity-missing-alerts.test.js`, `test/integration/program-fees.test.js` |
| SIGN-01 | User verification for signings | Partial: slices 1 to 6 (fresh sign-in proof; permission-slip signatures; field-trip permission answers; club, sport and classroom media approvals; wellbeing, sports-sharing and association consents; eligibility attestations; retention purge; a guardian's yes on the ATH-14 district sports slip, `db/372`). The phone app's fresh sign-in returns to the app and its family forms sign there (`db/395`). The phone also answers field trips and lets the athletic director certify eligibility to the association. Remaining: a media approvals screen (no app has one; TEACH-08 is gated) | `docs/SIGN-01-SIGNING-VERIFICATION.md`, `db/249_signing_verifications.sql`, `db/250_trip_permission_verification.sql`, `db/251_media_consent_verification.sql`, `db/252_family_consent_verification.sql`, `db/253_attestation_verification.sql`, `db/254_signing_verification_retention.sql`, `db/372_sports_slip_signing_verification.sql`, `src/signing-routes.js` |
| OPS-12 | School event and activity management | Implemented (found in the 6 December source audit) — API + DB + web UI + Flutter UI: school events standalone or for a club or team (draft, published, cancelled), tickets and door check-in, event attendance and results, and livestreams with passes; school scope in RLS (`db/056`). The audit fixed a stored title of "true" on renaming an event and a 500 on an unreadable date. Remaining: production rollout evidence | `db/051_clubs_sports_multimedia.sql`, `db/154`, `db/156_event_tickets_paid_streams.sql`, `src/clubs-sports-routes.js`, `src/event-streaming-routes.js`, `src/activity-operations-routes.js`, `public/app/app.js`, `mobile/flutter/lib/ui/screens/clubs_sports_screen.dart`, `test/integration/event-tickets-paid-streams.test.js`, `test/integration/activity-operations.test.js` |
| OPS-13 | Student discipline and behavior workflows | Planned / Missing (unverified) | — |
| OPS-14 | Intervention and support team management | Implemented — API + DB + web UI + Flutter UI + chief-of-staff counts + generic referral-assignment notifications; remaining: production rollout evidence | `db/219_counselor_interventions.sql`, `db/220_counselor_digest.sql`, `src/counselor-interventions-routes.js`, `public/app/app.js`, `mobile/flutter/lib/ui/screens/student_support_screen.dart`, `test/integration/counselor-interventions.test.js` |
| OPS-15 | District budgeting and financial reporting | Partial — slice 1 (#OPS-15): a read-only district budget report for one fiscal year, district-wide superintendent only, with per-school budgeted/committed/invoiced cents and status counts (`GET /api/finance/district-budget-report`). The web and Flutter Budgets screens show it to the district superintendent. Remaining: any further reporting slices | `src/school-budget-routes.js`, `test/integration/district-budget-report.test.js` |
| OPS-16 | School-level operational analytics | Partial (#483, #526, #535) | `src/operations-analytics-routes.js`, `src/school-supply-routes.js`, `db/278_school_supply_settings.sql`, `test/integration/operations-analytics.test.js`; counts of facilities and meal-service queues, plus supply requests after each school's configured minimum (5 by default, principal may raise to 50); web and Flutter counts screens merged (#624); more sources remain; no health or counseling counts |

## Phase 3 — Complete the homeschool and private-school ecosystem

HSP-00–HSP-07 keep their existing scope; their status was re-verified on 6 December (#414). The remaining work is mapped onto those IDs where it fits; HSP-08 onward is assigned only to uncovered capabilities. **HSP-08 onward assignment:** new IDs cover homeschool resource marketplace, family storage/billing, state-specific templates and private-school employee management.

| ID | Scope | Status | Evidence on `main` |
|---|---|---|---|
| HSP-00 | Architecture and tenancy | **Verified** (#414) | `eduos/docs/product/hsp-00-architecture-and-tenancy.md`; acceptance: `test/integration/homeschool.test.js` ("every district has a tenant row; every family table has forced RLS", "a district session can't reach a family route…", "switching opens a family session that can't reach any district route", "two families are isolated… as the runtime role") and `test/integration/private-school.test.js` ("every private-school table has forced RLS; a district session can't reach a school route") |
| HSP-01 | Homeschool family workspace, family-managed records and family document/media management | Partial (#414): workspace, members, per-learner authority and records **verified**; family document/media management is not on `main` | `db/160_hsp01_family_tenancy.sql`, `src/homeschool-routes.js`; acceptance: `test/integration/homeschool.test.js` ("authority is per learner…", "two families are isolated, a forged family ID changes nothing… as the runtime role", "the owner deletes a learner's records… others can't") |
| HSP-02 | Homeschool learning, learning plans, portfolios, transcripts and parent-authored work | **Verified** (#414) | `db/161_hsp02_homeschool_learning.sql`, `src/homeschool-learning-routes.js`; acceptance: `test/integration/homeschool-learning.test.js` (plans, portfolios, transcripts; "another family reaches none of it, and the database enforces it as the runtime role") |
| HSP-03 | Private-school foundation, enrollment/admissions automation and multi-campus administration | **Verified** (#414) | `db/162_hsp03_private_school_foundation.sql`, `src/private-school-routes.js`; acceptance: `test/integration/private-school.test.js` (campuses and roles; "another school, a family and a district reach none of it, also as the runtime role"), admissions in `test/integration/private-school-academics.test.js` ("admissions: inquiry through offer, waitlist and decline, into enrollment; only valid steps") |
| HSP-04 | Private-school academics | **Verified** (#414) | `db/163_hsp04_private_school_academics.sql`, `src/private-school-academics-routes.js`; acceptance: `test/integration/private-school-academics.test.js` (report cards visible to guardians only once published; "another school and a district reach none of it, as the runtime role too") |
| HSP-05 | Private-school finance: tuition, scholarships, refunds and reconciliation | **Verified** (#414) | `db/164_hsp05_private_school_finance.sql`, `src/private-school-finance-routes.js` (scholarships are `aid`/`discount` invoice lines approved by a second admin); acceptance: `test/integration/private-school-finance.test.js` (refunds, reconciliation, aid approval; "billing tables have forced RLS; only finance and the school admin reach billing"; "another school and a district reach none of it, as the runtime role too") |
| HSP-06 | Learner and district transfers, compliance profiles and controlled family-to-school record transfers | **Verified** (#414) | `db/165_hsp06_learner_transfers.sql`, `db/168_hsp06b_compliance_profiles.sql`, `db/169_hsp06c_district_transfers.sql`, `src/learner-transfer-routes.js`, `src/compliance-routes.js`; acceptance: `test/integration/learner-transfers.test.js` ("others see none of it; the runtime role only reads…"), `compliance-profiles.test.js` ("other families, schools and districts see none of it"), `district-transfers.test.js` ("a guardian under a custody restriction can't release") |
| HSP-07 | Co-ops, reading, school messages, scheduling, activities and moderated collaboration | **Verified** (#414) | `db/166_hsp07_coops.sql`, `db/167_hsp07b_reading_and_school_messages.sql`, `src/homeschool-coop-routes.js`, `src/homeschool-reading-routes.js`, `src/private-school-messages-routes.js`; acceptance: `test/integration/homeschool-coops.test.js` (invite-only co-ops, sessions, moderated posts; "a family can't claim another family's co-op…" as the runtime role), `reading-and-school-messages.test.js` ("…other families don't"; hidden-not-deleted messages) |
| HSP-08 | Homeschool curriculum and resource marketplace, including approved tutors | Planned / Missing (re-checked #414) | `src/marketplace-routes.js` is the district vendor marketplace (school request, district approval), not a family marketplace; nothing for homeschool families or tutors |
| HSP-09 | Family storage quotas, usage and billing visibility | Planned / Missing (re-checked #414) | The TC-11 storage dashboard (`src/family-storage-routes.js`, `test/integration/family-storage.test.js`) covers a district student's history for their guardians, not a homeschool family workspace; no homeschool quota or billing |
| HSP-10 | State-specific homeschool planning templates and private-school employee management | Partial (corrected #414) | State templates: reviewed, sourced compliance templates adopted by homeschool families (`src/compliance-template.js`, `src/compliance-routes.js`, `test/integration/compliance-profiles.test.js`). Employees: private-school members with staff roles, role change and revoke that ends sessions (`src/private-school-routes.js`, `test/integration/private-school.test.js`). HR records: see slice 1 below. Slice 1 (#696, `db/329_hsp10_employee_records.sql`, `src/private-school-employee-routes.js`, `test/integration/private-school-employees.test.js`): private-school employee credentials with expiry dates, contracts, and onboarding/offboarding checklist. Slice 2 web screens in review (`public/app/app.js` `psEmployees()`, browser smoke `test/browser/app-smoke.test.js`): the managers' Staff records card (staff list, expiring credentials, one person's record, record, approve or reject a credential, record a contract, tick a step; the HR representative switch for the school administrator) and every staff member's My record with Add a credential for approval. Slice 3 phone screens in review (`mobile/flutter/lib/ui/screens/private_school_employees_screen.dart`, `test/private_school_employees_test.dart`): the same Staff records and My record from a staff member's private-school Home, never queued offline. Reminders in the app only (`db/397_hsp10_private_school_notices.sql`, `src/ps-credential-reminders.js`, `test/integration/private-school-notices.test.js`): the person and the school's administrators and HR representatives get a neutral notice when an approved credential is 60 days or less from expiring and when it has expired, in a Notices card on the web and phone Home. Document upload, retention of the records and district oversight are not built. |

Acceptance per ID: name the integration test that proves the item and its negative (cross-family / cross-school) case, then mark it Verified.

**Phase 3 re-verification (6 December 2026, `7d27b2c`, #414):** all 25 evidence paths exist. Each test named above passes in CI on `main` (run on `9db29ae` and later) and includes a cross-family or cross-school negative, most also as the runtime role, so HSP-00 and HSP-02–HSP-07 move to **Verified**. HSP-01 is Partial (no family document/media management), HSP-10 is corrected to Partial, and HSP-08 and HSP-09 stay Missing. Web (`public/app/app.js`) and Flutter (`family_member` and `private_school_member` tabs) both have homeschool and private-school screens, and the browser axe smoke signs in as those roles.

## Phase 4 — Transportation and student safety

Transportation remains subject to the 1 December 2026 owner decisions below. The TRN-GOV governance change landed in #342. TRN-MANIFEST acceptance landed in #344. TRN-GPS and TRN-ETA are implemented in the API (Flutter driver sharing and driver/guardian UI pending). `TRN-01` onward numbers the other owner-spec transportation items in order, aliasing existing manifest, GPS and ETA IDs instead of duplicating them.

### Owner decisions (1 December 2026)

- Buses **use GPS from the bus driver's mobile device** for live bus location, route progress and parent arrival estimates and notifications.
- The bus driver can set **preset arrival forecast notifications** (for example 10 or 15 minutes away) to authorized guardians, driven by that GPS.
- **Manifest visibility:** authorized district and school staff can see who is on a bus (full manifest and boarding list); parents and guardians see **only their own child's** boarding status and bus updates, never other students on the bus.
- The privacy boundary stays on students: **no student-device GPS tracking, no facial recognition, no automatic threat scoring.** These decisions supersede the spec's general phrase “no unnecessary GPS tracking.”

### Governance prerequisite (TRN-GOV)

**TRN-GOV** is **Verified** in #342 (`9c63f0d`). The blocked-capability rule now forbids student-device GPS
and off-duty or background GPS tracking of bus drivers. Active-run bus-level GPS (TRN-GPS) is limited
to the bus and active run, posted only by the assigned driver's EduOS phone app, stored per run and
never per student, and cleared when the run ends. Any change requires separate review; driver-controlled
preset arrival notices (TRN-ETA) build on it. No background collection or tracking outside an active run.

Evidence on `main`:

- `AGENTS.md:19` states the active-run bus-level GPS boundary and the separate TRN-ETA review requirement.
- `.github/pull_request_template.md:72` and `eduos/test/pr-template.test.js:28`, `:37` lock that wording.
- `eduos/src/policy.js` and the header of `eduos/src/transport-routes.js` match the same boundary.
- Check-ins and inspections still reject location keys; the TRN-GPS endpoints are the only location path.
- `eduos/test/role-apps-32400.test.js:136` ("no location columns" in `db/012`) and `:157` (web app never asks for location); `eduos/test/safety-32500.test.js:107` (no location columns in safety migrations), `:118`; `eduos/Caddyfile` (`geolocation=()`, web only).
- The README describes the limited bus position; Flutter copy remains unchanged because driver sharing is pending.

| ID | Scope | Status | Evidence on `main` | Acceptance criteria |
|---|---|---|---|---|
| TRN-01 | Bus route and schedule administration | Partial (#464, #525, #557) | `POST`/`GET /api/transport/routes` in `src/transport-routes.js`; edit and retire API with history (`db/265`); coverage audit and outline guard (`db/277`, `GET /api/transport/driver-schedules/coverage`); managers add, retire and reorder stops with history (`db/285`, `test/integration/transport-stop-editing.test.js`). Slice 2 screens in review: web Transport tab "Routes and stops" card and Flutter `route_stops_screen.dart` ([acceptance](TRN-01-STOP-EDITING-REQUIREMENTS.md)) | Route and schedule administration |
| TRN-02 | Route assignment and driver scheduling | Partial (assignment Verified, #416) | **Assignment:** `PUT /api/transport/routes/:routeId/driver` (transport managers) assigns, reassigns or clears the driver; the driver must be an active driver at the route's school, the route active, and today's run not in progress. `db/229` enforces the same on direct SQL, and route updates are narrowed to the driver column. Acceptance: `test/integration/transport-driver-assignment.test.js` (other roles, schools and districts refused; ineligible drivers; mid-run; direct-SQL negatives). **Outlines (0.5):** the school's principal proposes a weekly driver outline per route and weekday, the superintendent approves or declines, either withdraws; a driver isn't outlined on two routes in the same part of a day; an outline never changes the route's driver (owner decision, 6 December). `db/239` enforces the same; acceptance `test/integration/transport-driver-schedules.test.js`. **Screens (0.6, #581):** web Transport tab and Flutter "Manage bus drivers" for assignment, weekly plans and the counts-only coverage check; they call the existing API only. **Missing:** a mid-run handover | Authorized assignments and driver schedules |
| TRN-03 | Student-to-route authorization | Verified (#419) | `POST`/`DELETE /api/transport/routes/:routeId/riders` (transport managers; stop required; learner at the route's school, records not deleted); `transport_rider_assignments` RLS per TRN-MANIFEST, and `db/231` refuses on direct SQL another school's or a deleted learner, another route's stop, a retired route, another creator, and any change but revoking. Acceptance: `test/integration/transport-rider-authorization.test.js` (other roles, schools, districts, no CSRF, direct-SQL negatives) | Authorized students only |
| TRN-MANIFEST | Bus manifests and attendance | **Verified** (#344) | Restrictive `scope_read` on `transport_rider_assignments` and `transport_checkins` (`db/012_role_apps_transport_christie_comms.sql:482`, `:502`; redefined in `db/046_vice_principal_transport.sql:14`, `:21`): staff who can see the student, the route's driver, or the linked guardian only. Acceptance: `eduos/test/integration/trn-manifest-visibility.test.js` (staff and assigned drivers see the route; a guardian of A gets zero rows for B on the same bus via API and runtime-role SQL). `test/integration/role-apps.test.js:90-118` also asserts "guardian sees only their child". | School staff see their school's full manifest; district staff see district buses; guardian of A gets zero rows for B on same bus via API and runtime-role SQL; driver sees only assigned routes; guardian payloads name no other rider; negative tests for each boundary |
| TRN-04 | Substitute driver coverage | Partial (slice 1) | Migration 344 and `transport-routes.js` link assigned bus driver shifts to a route for one school day. `transport-substitute-handoff.test.js` covers access and run operations. | Web and Flutter handoff controls |
| TRN-05 | Transportation incident reporting | Partial (slice 1, 7 December) | `db/268`, `src/transport-incident-routes.js`, `test/integration/transport-incident-reports.test.js` | Report and follow up incidents; operational incidents only, no student or location. Web and Flutter incident screens merged (#617); student behaviour and injury reports and notifications are not built |
| TRN-ETA | Parent notifications and arrival estimates where safely supported | **Implemented — API + DB; Flutter driver/guardian UI pending; phone sharing plan in review** (`docs/TRN-GPS-DRIVER-SHARING-REQUIREMENTS.md`) | `db/216_transport_eta_alerts.sql`, `PUT /api/transport/runs/:runId/arrival-alerts`, evaluation in `POST /api/transport/runs/:runId/bus-location`, `GET`/`PUT /api/transport/arrival-alerts/preference` in `src/transport-routes.js`, `test/integration/transport-eta-alerts.test.js` | Driver sets per-run presets (e.g. 10/15 minutes); each fires at most once per stop per run from GPS; only authorized guardians at that stop receive it through `enqueueNotifications`; no other rider named; guardian opt-out (web switch on Account → Notifications, `notificationsCard`, NTF-01); limiter after `requireSession`, CSRF on writes; positive and negative tests |
| TRN-06 | Transportation eligibility and authorization | Built: all five slices (rules and decisions; the closed home address; guardian requests and the second look; server; web and Flutter screens in review) | [TRN-06 requirements](TRN-06-TRANSPORTATION-ELIGIBILITY-REQUIREMENTS.md); `db/386` rules and append-only decisions behind definers, `/api/transport/eligibility/*` (superintendent sets rules; the school's principal or vice principal, or the superintendent, decides), warn or `eligibility_required` at TRN-03 rider assignment (API and the db/231 guard), the "riding without current eligibility" list. Acceptance: `test/integration/transport-eligibility.test.js`. `db/388` the learner's home address, one current per learner, behind definers: `GET`/`PUT /api/transport/eligibility/students/:studentId/home-address` for the linked guardian (never under a custody restriction), the school's principal or vice principal and the superintendent; replacing deletes the old row; leaving the school or records deletion removes it; never in the export, manifest, audit or notices. Acceptance: `test/integration/transport-home-address.test.js`. `db/389` guardian requests (address through `db/388`, program, note; one open per child per school year; paper requests by the principal or vice principal), answered by the manager's decision, and one second look per "not eligible" decision, decided only by the superintendent, through `/api/transport/eligibility/students/:studentId/requests`, `/api/transport/eligibility/requests` and `/api/transport/eligibility/second-looks`; neutral notices; no rider added or removed. Acceptance: `test/integration/transport-requests.test.js`. Web screens (slice 4, in review): the managers' Transport eligibility card in Transport (rules, waiting requests, decisions, the home address, paper requests, the list, and putting a learner on a bus or taking them off through TRN-03's routes, with the district's warning or refusal), the superintendent's second looks, and the family's "Ask for the bus" and answer in Arrival; browser smoke with axe. Flutter screens (slice 5, in review): the family's "Ask for the bus", Received, the answer and one second look per child in Arrival, never queued offline; a read-only Transport eligibility view in Transport for the principal, vice principal and superintendent (requests waiting, riding without current eligibility, a learner's decisions). Acceptance: `mobile/flutter/test/bus_eligibility_test.dart` | Eligibility and authorization |
| TRN-07 | Vehicle inspections and maintenance | Partial (inspections Verified, #420) | **Inspections:** `db/199` (append-only, checklist CHECKs, out-of-service run gate) and `db/232` (today's school date, the route's bus, server clock); `src/transport-routes.js` inspection routes. Acceptance: `test/integration/transport-vehicle-inspections.test.js` (other drivers, roles, schools, districts, no CSRF; checklist and post-trip rules; out-of-service gate; direct-SQL negatives) and `test/driver-vehicle-inspections.test.js`. **Maintenance:** bus work orders (`db/399`, `src/transport-maintenance-routes.js`), opened and closed once by the school's principal or vice principal, or the superintendent, with a card on the web Transport screen; acceptance `test/integration/transport-work-orders.test.js`. **Missing:** a phone screen | Inspection and maintenance records |
| TRN-08 | School-to-bus and bus-to-guardian handoff | Implemented: API + DB + web UI + Flutter UI, plus a principal-named dismissal and transport crew (SROs, counselors, school secretaries: learner lookup, pick-up desk, bus boarding, reunification) in API + DB; crew screens in web and Flutter (backlog 0.9, #582), and the pick-up line on the Safety screen at reunification (#583); remaining: production rollout evidence | `db/221_reunification_handoff.sql`, `db/226_transport_handoff_adults.sql`, `db/227_school_dismissal_crew.sql`, `src/reunification-handoff-routes.js`, `src/dismissal-crew-routes.js`, `public/app/app.js`, `mobile/flutter/lib/ui/screens/reunification_screen.dart`, `test/integration/reunification-handoff.test.js`, `test/integration/dismissal-crew.test.js`, `test/reunification-ui.test.js`, `mobile/flutter/test/reunification_screen_test.dart` | Verified handoff across both transitions |
| TRN-09 | Emergency student accountability | Partial (7 December) | During a live incident a school leader reads, for each in-progress run at the school, how many riders are expected, boarded, dropped off and on board: counts only, no names, stops, times or location (`GET /api/safety/incidents/:incidentId/transport-accountability`, `src/transport-accountability-routes.js`, `test/integration/transport-accountability.test.js`). Web and Flutter counts card merged (#623). Rider names for reunification are not built and need an owner decision | Account for riders during emergencies |
| TRN-10 | Accessible transportation accommodations | Planned / Missing (unverified) | — | Authorized accommodations supported |
| TRN-GOV | Governance for active-run bus-level GPS | **Verified** | #342 (`9c63f0d`); `AGENTS.md:19`, `.github/pull_request_template.md:72`, `eduos/test/pr-template.test.js:28`, `:37` | Blocked-capability rule permits only a separately reviewed, bus-level, driver-device, active-run proposal; student-device GPS and off-duty driver tracking stay forbidden |
| TRN-GPS | Bus location from the driver's mobile device | **Implemented — API only; Flutter driver sharing pending; phone sharing plan in review** (`docs/TRN-GPS-DRIVER-SHARING-REQUIREMENTS.md`) | `db/215_transport_bus_gps.sql`, `POST` and `GET /api/transport/runs/:runId/bus-location` in `src/transport-routes.js`, `test/integration/transport-bus-gps.test.js` | Only assigned driver's authenticated Flutter session during an open run can post; reject after run end/other user; positions per run/bus, never student, short retention and purge; no student device location; web `geolocation=()`; forced RLS + tenant isolation; grants only in runtime template; guardian sees only own child's run; staff per TRN-MANIFEST |
| SAFE-01 | Room status during an emergency | **Verified** | `src/safety-room-routes.js`, `test/integration/safety-rooms.test.js`, `docs/SAFETY-ACCEPTANCE.md` | Emergency room status |
| SAFE-01b | Vice principals lead alerts | **Verified** | `test/integration/safety-vice-principal.test.js` | Vice principals lead alerts |
| SAFE-02 | Classroom displays follow alerts | **Verified** | `src/safety-model.js`, `test/integration/safety-displays.test.js` | Displays follow authorized alerts |
| SAFE-03 | Severe weather / shelter areas / hazard audience | **Verified** | `src/safety-routes.js`, `test/integration/safety-weather.test.js` | Severe-weather alerts target shelter areas and appropriate audiences |
| SAFE-04 | National Weather Service prompts | **Verified** | `src/weather-routes.js`, `test/integration/safety-nws.test.js` | Prompt on NWS alerts |
| SAFE-05 | Refresh authoritative NWS fields | **Verified** | `db/131_weather_alert_refresh.sql`, #145, `test/integration/safety-nws.test.js`, `docs/SAFETY-ACCEPTANCE.md` | Refresh authoritative NWS fields |
| SAFE-06 | Emergency communication across all roles | Partial (#552, #593, #693) | `src/safety-routes.js` and `src/safety-model.js` provide school alerts; `db/282_district_safety_alerts.sql`, `src/district-alert-routes.js`, `test/integration/district-safety-alerts.test.js` add district alerts to chosen schools or all schools with a named safety lead. Broader owner-approved communication scope remains. Slice 2 (#593, db/296) and slice 3 (#693, `db/328_district_alert_recipients.sql`: neutral in-app notice to staff and, for live alerts, linked guardians) merged; school notice screens #607 and district alert screens #632 merged. | Emergency communication across all roles |
| SAFE-07 | Reunification center operations | Implemented: API + DB + web UI + Flutter UI, plus a principal-named dismissal and transport crew (SROs, counselors, school secretaries: learner lookup, pick-up desk, bus boarding, reunification) in API + DB; crew screens in web and Flutter (backlog 0.9, #582), and the pick-up line on the Safety screen at reunification (#583); remaining: production rollout evidence | `db/221_reunification_handoff.sql`, `db/226_transport_handoff_adults.sql`, `db/227_school_dismissal_crew.sql`, `src/reunification-handoff-routes.js`, `src/dismissal-crew-routes.js`, `public/app/app.js`, `mobile/flutter/lib/ui/screens/reunification_screen.dart`, `test/integration/reunification-handoff.test.js`, `test/integration/dismissal-crew.test.js`, `test/reunification-ui.test.js`, `mobile/flutter/test/reunification_screen_test.dart` | Reunification operations |
| SAFE-08 | Emergency contact verification | Partial (#473, #524, #541, #559) | Append-only checks; source changes lapse checks using the school's date (`db/267`, `db/276`, `db/279`); one neutral in-app reminder per lapsed staff verification goes to active school principals and vice principals (`db/286`, `src/emergency-contact-check-reminders.js`, reminder/lapse integration tests). Family confirmations are not reminded. Web and Flutter screens merged (#618) | Verify emergency contacts |
| SAFE-09 | Incident documentation and follow-up | Partial (corrected 6 December) | Emergency incidents only: `safety_incidents` and the append-only `safety_events` log for the debrief (`db/013_safetyos_pickup.sql`). No general incident report or follow-up workflow | Document incidents and follow-up |
| SAFE-10 | Drill scheduling, compliance evidence and school-specific emergency response plans | Partial (#470, #480, #519) | A drill can be run as an incident with `is_drill` (`db/013_safetyos_pickup.sql:39`), with roll call and the event log. Drill schedule, completion evidence and a counts-only report (`db/266`); versioned school plans and independent leader approval (`db/269`, `db/274_safety_plan_approvals.sql`, `src/safety-plan-routes.js`, `test/integration/safety-school-plans.test.js`). Web and Flutter screens merged (#619); counts report is not compliance certification | Schedule drills, retain compliance evidence and maintain school-specific plans |

### Phase 4 re-verification (6 December 2026, `f504fbc`)

Every evidence path in the Phase 4 table exists on `main`. Seven IDs listed as Planned / Missing were corrected to **Partial** above (TRN-01–TRN-04, SAFE-06, SAFE-09, SAFE-10); no ID changed to **Verified**. Other findings:

- **TRN-GPS / TRN-ETA have no client.** No web or Flutter code calls `bus-location` or `arrival-alerts`; the Flutter driver screen still says "it does not use GPS" (`driver_route_screen.dart:292`). Next: the Flutter driver sharing and guardian ETA view, under the TRN-GOV boundary.
- **Route administration has no UI.** Routes, drivers and riders are set only through the API.
- **TRN-07** inspections now have a real-database test (#420), which found that a direct INSERT could store a passing pre-trip for a later day; `db/232` closes it. Maintenance records remain missing.
- **TRN-09** was Missing (SafetyOS roll call is per class, not per bus run); slice 1 adds a per-run, counts-only view during a live incident.
- **SAFE-08** was Missing: emergency contacts can be read in the Health Office (`eduos_ho_emergency_contacts`, `db/194`), but nothing verified them; slice 1 (`db/267`) now records who verified or confirmed them and when.
- **SAFE-01–SAFE-05** each have a real-database test (`safety-rooms`, `safety-vice-principal`, `safety-displays`, `safety-weather`, `safety-nws`); `docs/SAFETY-ACCEPTANCE.md` names those tests against each ID's acceptance criterion, so the six IDs (SAFE-01, 01b, 02, 03, 04, 05) are now **Verified**.

**Suggested order** (one ID per PR): TRN-03 negative test (done in #419); TRN-02 driver reassignment API with a negative test (done in #416; schedules remain); TRN-07 real-database test (done in #420); then the TRN-GPS/TRN-ETA Flutter client, which needs the Flutter scope reopened.

Existing safety guards include `test/safety-32500.test.js:107` and `test/wellbeing-37.6.test.js:43`; no facial recognition, student-device location or automatic threat scoring.

## Phase 5 — National education federation

National District Directory and geographic discovery (DIR-06A onward) is tracked in [COX and DIR roadmap](COX-DIR-ROADMAP.md).

The owner-spec titles are authoritative; older architecture document titles may differ. Additional national capabilities are nested under FED-01 (jurisdiction coverage/onboarding/reporting) and FED-07 (controlled cross-state exchange); no new FED IDs are assigned. Education federation remains separate from athletics.

| ID | Scope | Status | Evidence on `main` |
|---|---|---|---|
| FED-01 | State, district and school registry | Partial (registry foundation verified; source review of the 50 states pending) | `docs/architecture/federation/jurisdiction-association-registry.md`, `registry-seed.v0.1.json`, `eduos/src/federation/`, `test/federation-registry.test.js`, `docs/FED-01-ACCEPTANCE.md`; includes all 50 states, DC, Puerto Rico, US Virgin Islands, American Samoa, Guam and Northern Mariana Islands; state authority configurations; district/school onboarding; jurisdiction and national aggregate reporting (unverified) |
| FED-02 | Delegated authority and governance | **Verified** (engine and Master Control; EduOS role mapping not built) | `docs/architecture/federation/fed-02-delegated-authority.md`, `eduos/src/master-control/`, `test/federation-authority.test.js`, `docs/FED-02-ACCEPTANCE.md` |
| FED-03 | Master Control administration | **Verified** (documented gaps) | `fed-03-master-control.md`, `eduos/db/master-control/001_master_control.sql`, `eduos/src/master-control/server.js`, `test/master-control.test.js`, `test/integration/master-control.test.js`, `docs/FED-03-ACCEPTANCE.md` |
| FED-04 | National identity federation | **Verified** (documented gaps) | `fed-04-identity-federation.md`, `db/master-control/002_identity_federation.sql`, `src/master-control/identity.js`, `test/integration/master-control.test.js`, `docs/FED-04-ACCEPTANCE.md` |
| FED-05 | Signed policy distribution | **Verified** (one documented gap) | `fed-05-policy-distribution.md`, `db/157_master_control_policy_bundles.sql`, `src/policy-bundle-routes.js`, `test/policy-bundle.test.js`, `test/integration/policy-bundles.test.js`, `test/integration/master-control.test.js`, `docs/FED-05-ACCEPTANCE.md` |
| FED-06 | Interoperability gateway | **Verified** (documented gaps) | `fed-06-exchange-gateway.md`, `db/master-control/004_exchange_gateway.sql`, `src/exchange-routes.js`, `test/exchange.test.js`, `test/integration/exchange.test.js`, `test/integration/master-control.test.js`, `docs/FED-06-ACCEPTANCE.md` |
| FED-07 | Jurisdiction and data residency | **Verified** (documented gaps) | `fed-07-jurisdiction-rules.md`, `db/master-control/005_jurisdiction_rules.sql`, `src/jurisdiction-rules.js`, `test/jurisdiction-rules.test.js`, `test/integration/jurisdiction-rules.test.js`, `docs/FED-07-ACCEPTANCE.md`; includes state/district policy acknowledgments and controlled cross-state student record exchange (unverified) |
| FED-08 | National security operations | Partial | `fed-08-security-operations.md`, `db/master-control/006_security_operations.sql` |
| FED-09 | Service catalog, entitlements and cost allocation | Partial — API/DB slice 1; Master Control console screen merged (#622) | `fed-09-observability.md`, `db/158_federation_status_metrics.sql`, `src/federation-metrics.js`, `test/federation-metrics.test.js`. `db/master-control/008_service_catalog.sql`, `src/master-control/service-catalog.js`, `docs/FED-09-ACCEPTANCE.md`. Owner-spec title is authoritative; older architecture doc title differs (Observability). |
| FED-10 | Resilience and recovery | Partial | `fed-10-resilience.md`, `db/master-control/007_restore_events.sql` |

## Phase 6 — National athletics federation

| ID | Capability | Status | Evidence on `main` |
|---|---|---|---|
| ATH-01 | National athletics governing body | Partial | `db/159_athletic_association_attestations.sql`, `src/association-attestation-routes.js` |
| ATH-02 | Autonomous state athletic associations | Partial | `docs/architecture/federation/sport-02-governance-lifecycle.md`, `sport-03-rules-eligibility-classification.md`, `sport-04-competition-structure.md`, `sport-05-eligibility-attestations.md` |
| ATH-03 | District and school membership | Partial (slice 1, API and database, **#595**) | Districts can record school association membership. Web and Flutter screens merged (#620). |
| ATH-04 | Conference, league, region and division structures | Partial (slice 1, API and database, **#596**; web and Flutter screens merged (#691)) | District competition groupings and time-bound school placements, with web and Flutter screens (`competition_placements_screen.dart`). |
| ATH-05 | Sport-specific rulebooks | Partial (slice 1, API and database; web and Flutter screens merged (#697)) | District rulebook editions and local modification approvals, with web and Flutter screens (`rulebooks_screen.dart`). |
| ATH-06 | Eligibility and transfer verification | Partial | `src/sports-eligibility-routes.js` |
| ATH-07 | Physical and medical clearance workflows | Partial: requirements agreed 22 Dec 2026; slice 1 built (db/364: the latest physical counts in sports eligibility, superintendent's block/warn/off rule and physical length); slice 2 built (db/370, nurse and trainer recording and annual expiry). Slice 3 built (db/373, physical forms). Slice 4 built (db/384, return-to-play holds). Slice 5 built (Flutter: coach Not cleared and Removed from play, nurse and trainer holds and steps, guardian status and steps). The learner sees their own status and expiry on web and phone (`GET /api/my/sports-clearance`) | [ATH-07 requirements](ATH-07-PHYSICAL-CLEARANCE-REQUIREMENTS.md), `db/152_activity_attendance_physicals.sql`, `db/364_ath07_physical_in_eligibility.sql`, `src/sports-eligibility.js`, `src/activity-operations-routes.js` |
| ATH-08 | Officials registration and assignment | Partial (slice 1, API and database; web and Flutter screens merged (#698)) | District credentials and school contest assignments, with web and Flutter screens (`officials_screen.dart`). |
| ATH-09 | Team registration | Partial (slice 1, API and database; web and Flutter screens in review) | Seasonal school team registration with ATH-03 membership validation and district approval, with web and Flutter screens (`team_registrations_screen.dart`). |
| ATH-10 | Competition schedules and results | Partial (slice 1, API and database; web and Flutter screens in review) | `db/302_ath10_contest_results.sql`, `src/athletic-contest-routes.js`, PostgreSQL integration tests, and web and Flutter screens (`contests_screen.dart`) |
| ATH-11 | State championships | Partial (slice 1, API and database; web and Flutter screens merged) | Migration 303 and runtime-role tests cover qualified school entries, district confirmation, championship contests and final placements; web and Flutter screens (`championships_screen.dart`). |
| ATH-12 | National championships | Partial (slice 1, API and database; web and Flutter screens merged) | Migration 304 and runtime-role tests cover state qualification, district confirmation and national placements; web and Flutter screens (`championships_screen.dart`, national mode). |
| ATH-13 | Sanctions and appeals | Partial: slice 1 built (db/369: the member list, sanctions issued, amended, rescinded and closed by the association's athletics and admin groups, delivered signed to the district's copy, read by the superintendent, the school's principal and athletic director and the named coach on web and phone, and forfeits through ATH-10 corrections); slice 2 built (db/383: the superintendent or the sanctioned school's principal files and withdraws an appeal with its grounds by the appeal date, the association's athletics and admin groups set the hearing date, only the admin group decides and never the version's issuer, a decision amends or rescinds through slice 1's paths, an amendment closes an open appeal, every step signed both ways and kept on both sides, on web and phone). The public page (slice 3) not built | [ATH-13 sanctions and appeals requirements](ATH-13-SANCTIONS-APPEALS-REQUIREMENTS.md) |
| ATH-14 | Athletic director dashboards | Partial: part A dashboard merged (web Clubs & Sports dashboard, Flutter `athletic_dashboard_screen.dart`); part B slice 1 in review (open challenges and games between districts on one deployment, signed exchange; web and Flutter) and slice 3 in review (the other team's roster as name and eligible only, when the sending district's superintendent shares eligibility; receiving athletic director only); part C in review (medical action cards for traveling teams: only the HO-02 card's four plain fields, for athletes whose guardian signed the season's district sports slip; the home nurse or trainer sends, the host athletic director and the trainer they assign read and mark treated; web, with the trainer's reading and the guardian's signature on the phone; a trainer also reads its own school's athletes' shared cards, web and phone, db/353); slices 2 and 4 planned; shared table reviewed 20 December 2026: no-go as a table districts share, conditional go only for a facts-only state hub with slice 4; state association accounts: slice 1 merged (accounts, vouching, page, roles, district chairs; db/355), slice 2 merged (state-overseen games and the association's name, school, grade and eligible roster; db/357), slice 3 in review (playoff mark on the oversight; the association's officials list and its officials assigned to the playoff games it oversees, each change signed to both districts; the host's own ATH-08 assignment refused on such a game; db/359; web and Flutter); the shared table waits on the owner's answers | [ATH-14 requirements](ATH-14-ATHLETIC-DIRECTOR-DASHBOARD-REQUIREMENTS.md), [shared table security review](ATH-14-SHARED-TABLE-SECURITY-REVIEW.md), [state association accounts](ATH-14-STATE-ASSOCIATION-ACCOUNTS-REQUIREMENTS.md) |
| ATH-15 | Participation and safety reporting | Partial (API slice 1; web and Flutter screens in review) | `src/athletic-participation-report-routes.js`, `test/integration/athletic-participation-reports.test.js`, web and Flutter screens (`participation_report_screen.dart`). |

State athletic associations retain appropriate independent governance and decision-making authority.

## Phase 7 — Learning, curriculum and educational intelligence

| ID | Capability | Status | Evidence on `main` |
|---|---|---|---|
| LRN-01 | National curriculum resource catalog | Partial (API/DB slice 1: standards alignment; slice 2 screens in review) | [LRN-01 acceptance and API contract](LRN-01-ACCEPTANCE.md). Web Library and Courses tabs and Flutter `standard_resources_screen.dart`. |
| LRN-02 | State standards mapping | Partial (API/DB slice 1; slice 2 screens in review) | [Acceptance and API contract](LRN-02-ACCEPTANCE.md). Web Curriculum tab and Flutter `state_standards_screen.dart`. |
| LRN-03 | Curriculum alignment | Partial (API/DB slice 1: course alignment and coverage; slice 2 screens in review) | [LRN-03 acceptance and API contract](LRN-03-ACCEPTANCE.md). Web course page card and Flutter `course_coverage_card.dart`. |
| LRN-04 | Curriculum authoring and publishing | Built (API, web and Flutter) | `db/332`, `db/334`, `db/335`, `db/341`, `src/curriculum-unit-routes.js`, `test/integration/curriculum-units.test.js`; PRs #712, #717, #725, #727 and the tag picker PR. Course managers write units, the school principal reviews, the district publishes; units are tagged with standards from the course's approved LRN-03 sets. Teachers may submit a syllabus or unit outlines unless the district asks for full units. |
| LRN-05 | Lesson and assessment libraries | Partial (API/DB slice 1: assessment item bank; slice 2 screens in review) | [LRN-05 acceptance and API contract](LRN-05-ACCEPTANCE.md). Web question bank on Courses and Curriculum, and Flutter `question_bank_screen.dart`. |
| LRN-06 | Differentiated instruction | Built: slices 1 to 3 (db/374 course groups and assignment versions; web screens for groups, a new assignment and versions; Flutter groups and versions for staff) | [LRN-06 requirements](LRN-06-DIFFERENTIATED-INSTRUCTION-REQUIREMENTS.md). `db/374_lrn06_course_groups.sql`, `src/course-group-routes.js`, `test/integration/lrn06-course-groups.test.js`; web: `courseGroupsCard`, `newAssignmentCard` and `assignmentVersionsCard` in `public/app/app.js`, covered in `test/browser/app-smoke.test.js`; Flutter: `lib/ui/screens/course_groups_screen.dart`, covered in `test/course_groups_test.dart`. Follow-ups in `test/integration/lrn06-followups.test.js` (a family's assignments list shows each child's own version; the records export gives each piece of work its own version; `db/376_lrn06_followups.sql` gives the gradebook each learner's version due dates in one query). The course's teacher places learners by hand; learners and families see only their own version. |
| LRN-07 | Special education and accommodation workflows | Partial | `src/learning-routes.js` |
| LRN-08 | Intervention tracking | Partial (API/DB slice 1: progress monitoring; slice 2 screens in review) | [LRN-08 acceptance and API contract](LRN-08-ACCEPTANCE.md). Web Student support plans and Flutter `support_plan_measures.dart` on the student support screen. |
| LRN-09 | Reading proficiency programs | Partial (API/DB slice 1; slice 2 screens in review) | [LRN-09 acceptance and API contract](LRN-09-ACCEPTANCE.md). Web Curriculum tab and Student support, Flutter `reading_programs_screen.dart`. Family reads, improvement plans and notifications remain. |
| LRN-10 | Career and technical education | Partial (API/DB slices 1 and 2; slice 1 and 2 screens in review) | [LRN-10 acceptance and API contract](LRN-10-ACCEPTANCE.md). Web Curriculum tab and Student support view, Flutter `cte_programs_screen.dart`. |
| LRN-11 | College and career readiness | Partial (API/DB slice 1; slice 2 screens in review) | [LRN-11 acceptance and API contract](LRN-11-ACCEPTANCE.md). Web Student support view and Flutter `readiness_screen.dart`. Family reads remain. |
| LRN-12 | Workforce credentialing | Partial (API/DB slice 1; slice 2 screens in review) | [LRN-12 acceptance and API contract](LRN-12-ACCEPTANCE.md). Web Student support view and Flutter `workforce_credentials_screen.dart`. |
| LRN-13 | Continuing education | Partial (API/DB slice 1; slice 2 screens in review) | [LRN-13 acceptance and API contract](LRN-13-ACCEPTANCE.md). Web Staffing tab and Flutter `continuing_education_screen.dart`. |
| LRN-14 | Approved AI teaching assistants | Planned / Missing (unverified) | — |
| LRN-15 | Learning analytics with explainable evidence | Partial | `src/edal-routes.js`, `src/portfolio-routes.js`, `src/day-planner-routes.js` |
| LRN-16 | Project NOMAD: offline learning-resource library | Planned / Missing (unverified) | `eduos/edge-platform/` (offline platform evidence only; item requires architecture approval and license review) |

## Phase 8 — Finance, commerce and institutional services

| ID | Capability | Status | Evidence on `main` |
|---|---|---|---|
| FIN-01 | District financial administration | Partial | `src/commerce-routes.js` |
| FIN-02 | School budgets | Partial (API/DB slice 1 and web/Flutter screens) | `db/320_fin02_school_budgets.sql`, `src/school-budget-routes.js`, `public/app/app.js`, `mobile/flutter/lib/ui/screens/school_budgets_screen.dart`, `test/integration/school-budgets.test.js`, `test/web-school-budgets.test.js`, `mobile/flutter/test/school_budgets_screen_test.dart`. |
| FIN-03 | Vendor management | Partial | `src/commerce-routes.js` |
| FIN-04 | Purchase orders | Partial (API/DB slice 2: budget line required for school purchase orders) | `db/321_fin04_purchase_budget_lines.sql`, `db/323_fin04_require_budget_line.sql`, `src/purchase-request-routes.js`, `src/school-budget-routes.js`, `test/integration/purchase-budget-lines.test.js`. Purchase-order issuance and FIN-13 approval already exist (OPS-07e); slice 1 encumbers an approved budget line, slice 2 refuses to issue a school purchase order without one (district-level requests stay exempt). Slice 2 screens in review: the web and Flutter purchasing screens link the budget line (requester only), issue the order and show the 409 refusal in plain words. Follow-up: `GET /api/purchasing/requests` and `/:id` carry the linked `budgetLine` (id, and its number, category and amount where FIN-02 lets the caller read the budget); the screens show it and hide the link control (`purchase-budget-lines.test.js` proves another school, another district and non-purchasing roles see none). |
| FIN-05 | Accounts payable and receivable | Partial (Payables screens and private-school tuition aging API/CSV plus server-side receipt matching) | `db/322_fin05_vendor_invoices.sql`, `src/purchase-request-routes.js`, `src/school-budget-routes.js`, `public/app/app.js`, `mobile/flutter/lib/ui/screens/payables_screen.dart`, `test/integration/purchase-order-invoices.test.js`, `test/integration/accounts-payable-aging.test.js`. Slice 1 records an immutable vendor invoice against an issued purchase order and its FIN-13 vendor_payment action; slice 2 reports open invoices by age per vendor and school, plus a CSV export; slice 3 adds the web and Flutter screens for principals, vice principals and the superintendent. Slice 4 adds private-school tuition aging in `src/private-school-finance-routes.js`, covered by `test/integration/private-school-receivables-aging.test.js`. Migration 379 adds server-side receipt matching (#22). Web and Flutter receivables and receiving screens remain. The owner must decide whether to block payment. |
| FIN-06 | Tuition and payment processing | Partial | `src/private-school-finance-routes.js` |
| FIN-07 | School store | Partial | `src/marketplace-routes.js` |
| FIN-08 | Event tickets | Planned / Missing (unverified) | — |
| FIN-09 | Fundraising | Partial | `src/donation-routes.js`, `src/donation-accounting-routes.js` |
| FIN-10 | Athletics commerce | Planned / Missing (unverified) | — |
| FIN-11 | Grants and funding administration | Partial (API/DB and web/Flutter screens) | Slice 1 (#699, `db/330_fin11_grants_administration.sql`, `src/grants-routes.js`, `test/integration/grants.test.js`): district and school grant awards, separate approver, spending limited to the active award. Slice 2 adds web and Flutter Grants tabs for filtering awards, reviewing details, creating drafts, activating and closing grants, and recording expenditures. |
| FIN-12 | Financial audit trails | Partial | `src/donation-accounting-routes.js` |
| FIN-13 | Separation of duties | Partial: FIN-13a contract and FIN-13b district DB/API foundation merged (#560); FIN-13c private-school third-person checks merged (#641, #644) | `docs/FIN-13-SEPARATION-OF-DUTIES.md`, `db/287_financial_separation_of_duties.sql`, `src/financial-control-routes.js`, `test/integration/financial-separation-of-duties.test.js`, `db/318_fin13c_private_school_refund_reconciliation.sql`, `db/319_fin13c_private_school_aid_provider_verification.sql` |
| FIN-14 | Reconciliation and financial exports | Partial | `src/private-school-finance-routes.js` |

Commerce tables are definer-only with RLS not forced (`db/078`), a reviewed exception to keep in the AUD-06a map.

## Phase 9 — Infrastructure and national deployment

| ID | Capability | Status | Evidence on `main` |
|---|---|---|---|
| INF-01 | Multi-region deployment architecture | Planned / Missing (unverified) | `eduos/deploy/` |
| INF-02 | Automated district provisioning | Planned / Missing (unverified) | — |
| INF-03 | National configuration management | Planned / Missing (unverified) | — |
| INF-04 | Disaster recovery | Partial | `eduos/db/master-control/007_restore_events.sql` |
| INF-05 | Database backup verification | Partial — synthetic restore rehearsal delivered, owner environment drill pending | [Procedure](MIGRATIONS.md#restore-rehearsal-inf-05), `test/integration/restore-drill.test.js` |
| INF-06 | Regional failover | Planned / Missing (unverified) | — |
| INF-07 | EDEN hardware validation | Partial | `eduos/edge-platform/` |
| INF-08 | Android production signing | Planned / Missing (unverified) | `.github/workflows/android-apk.yml` |
| INF-09 | iOS production builds | Planned / Missing (unverified) | `.github/workflows/ci.yml` |
| INF-10 | Flutter device testing | Planned / Missing (unverified) | `eduos/mobile/flutter/` |
| INF-11 | Performance and load testing | Partial: single-school load run; not yet run at district size or on production-like hardware | `test/integration/load.test.js` (`npm run test:load`), `test/integration/performance-paths.test.js`, `docs/PERFORMANCE.md` |
| INF-12 | Accessibility certification evidence | Planned / Missing (unverified) | `eduos/test/browser/app-smoke.test.js` (axe smoke only) |
| INF-13 | Security penetration testing | Planned / Missing (unverified) | — |
| INF-14 | Independent architecture review | Planned / Missing (unverified) | — |
| INF-15 | Incident response exercises | Planned / Missing (unverified) | — |
| INF-16 | Deployment rollback | Partial: procedure and schema-compatibility rehearsal; not yet exercised on a real deployment | `docs/ROLLBACK.md`, `test/integration/rollback.test.js` (`npm run rollback:rehearsal`) |
| INF-17 | Production monitoring and service-level objectives | Partial | `eduos/monitoring/` |
| INF-18 | Read-only source inspection and feature reconstruction tooling | Partial | Slices A–D: `eduos/tools/software-inspector/` (read-only inventory, import map, route and SQL map, feature report), `eduos/test/software-inspector.test.js`. Slice E not built. Scope: `eduos/docs/EDUOS-SOFTWARE-INSPECTOR.md` |
| SEC-09 | Quantum-safe signatures and key exchange | Built: slices 1 (Node 24), 2 (Flutter 3.47.9, quantum-safe app connection), 3 (school nodes: ML-DSA-65 and ML-KEM-768 beside the older keys), 4 (Master Control signs with ML-DSA-65 beside Ed25519), 5 (so do district reports, eligibility attestations and athletics messages), 6 (so do student history files and teacher packages; drive files use ML-KEM-768 beside X25519), 7 (ML-DSA viewer passkeys and import approvals) 8 (wallet credentials checked against the school's record) and 9 (files signed only the older way are refused after 31 December 2027). Certificates, app stores and other sign-ins depend on other companies | [Plan](SEC-09-QUANTUM-SAFE-REQUIREMENTS.md), `eduos/Dockerfile` |

### Definition of finished

EduOS is not nationally complete until every role has a working application; features have owners and acceptance criteria; tenant boundaries are independently tested; integrations have documented permissions and data-sharing rules; supported mobile platforms have production-tested builds; national jurisdictions have verified configurations; state associations retain governance; offline operations and disaster recovery are tested on actual hardware; deployment, rollback and support are rehearsed; and independent security and accessibility reviews are complete.


## Current-main reconciliation (6 December 2026, #446)

This is a targeted refresh of the relevant rows, not a replacement for the outstanding full Phase 2 and Phase 5–9 audits.

### Merged since the previous #406 baseline

| PR | Roadmap area | Reconciliation |
|---|---|---|
| #416 | TRN-02 | Driver reassignment API and database guard; web/Flutter workflows remain. |
| #417, #421–#423 | OPS-10 | Meal eligibility, district-set prices, append-only meal accounts/deposits/charges and neutral low-balance notices; web and Flutter meal accounts are implemented. Slice 4 (claim counts and category determination), eligibility screens and price editing remain. |
| #419 | TRN-03 | Rider assignment/revocation negative authorization tests. |
| #420 | TRN-07 | Real PostgreSQL vehicle inspection tests and database guard; maintenance work orders remain. |
| #424–#428 | APP-09 | Library PostgreSQL integration, holds/reservations, family notices and reading log; Flutter media-center parity remains. |
| #427 | TRN-02 | Weekly driver outlines with school proposal and district approval; assignment screens remain. |
| #429 | APP-14 | Staff access-review API and database rules; device/integration/access-review screens remain. |
| #430–#431 | APP-13 | Facilities inspections and parts inventory; screens and complete role acceptance remain. |
| #432–#433 | OPS queues | School/role scoping for service work and operation schedules. |
| #434 | OPS-06 | School asset register API/database; web and Flutter screens implemented on `feat/ops-06-asset-screens` (merged in #558); broader inventory workflows remain. |
| #435 | OPS-12 | Events/tickets/attendance/results/livestream source audit; two event-route defects fixed; rollout evidence remains. |
| #436–#437 | OPS-11 | Requirements and program/enrollment slice 1. |
| #438 | APP-03 | OpenBoard evaluated through app catalog; no runtime connection claimed. |
| #439 | OPS-11 | Field-trip slice 2a and parent permission workflow. |
| #440, #444–#446 | SIGN-01 | Fresh sign-in verification and trip, media, and family-consent verification slices. Eligibility attestations (#448) and the retention purge are in; the native-app return remains. |
| #441 | TRN-ETA | Arrival exception-note correction; driver/guardian screens remain. |
| #442 | ENG-04 / OPS-13 / APP-07 | Discipline/medication requirements brief; open questions remain and no feature implementation is claimed. |
| #443 | APP-15 | Substitute shift submission, lead confirmation and API/database handoff-note screening. |

### Updated capability boundaries

- **APP-15:** substitute self-completion and handoff screening are no longer missing; #443 landed the submit-to-confirm workflow. Production rollout evidence remains.
- **OPS-11:** program enrollment and field trips/parent permission are implemented slices 1 and 2a. Fees/waivers, roll and missing-child escalation, drop-off/pickup, volunteers and screens remain.
- **SIGN-01:** a permanent roadmap ID, now Partial. Fresh re-authentication is tied to exact agreement terms; denial and withdrawal do not require it.
- **OPS-13 / APP-07:** #442 is requirements, not implementation. Resolve open ENG-04 questions before discipline or medication code.
- **TRN-ETA:** #441 is a focused correction, not completion of the driver/guardian experience.
- **APP-09, APP-13, APP-14 and OPS-06:** backend work has advanced; client screens and role-level acceptance evidence remain. OPS-06 web/Flutter register screens are now in review on `feat/ops-06-asset-screens`.

### Audit limits

The Phase 1 re-verification at #410 predates #443; its APP-15 acceptance row is updated above using the #443 evidence. Phase 2 has not had a complete per-ID source/acceptance audit after OPS-11 and SIGN-01. Phase 4's detailed audit predates #441 and #427. Phase 5–9 remain due for per-ID audits. The #406 inventory counts are historical, not current #446 counts.

## Current-main reconciliation (7 December 2026, #480)

This targeted refresh supersedes the #446 status snapshot below. `main` is at `34f148fc` (merge #480, 7 December 2026 at 07:14 Eastern). The last full repository inventory remains #406 at `ab11062`; no current migration, route, test or workflow counts are claimed. Merge status is not production rollout or complete role-level acceptance.

### Merged PRs since #446

| PR | Roadmap area | Reconciliation |
|---|---|---|
| #447 | AUD-01 / AUD-02 | Previous documentation reconciliation through #446. Superseded by this refresh. |
| #448–#449 | SIGN-01 | Eligibility-attestation signing requires fresh verification; retention purge removes expired unused proofs and used proofs no longer referenced by signed records. Native-app return remains. |
| #450–#453 | OPS-11 | Daily attendance roll, drop-off/pick-up linked to school release checks, missing-child alerts/parent replies/escalation, and fee/waiver records (no payment collection). |
| #454, #466 | OPS-11 tests | Deterministic integration-harness clock fixes; test reliability only. |
| #455–#457 | OPS-11 | Volunteer role/certifications/assignments, limited roster and access log, volunteer roll and drop-off API. Volunteer eligibility and pickup remain. |
| #458 | OPS-03 | Staff onboarding/offboarding checklists; no automatic access provisioning/removal and no screens. |
| #459, #462 | OPS-04 | Staff credentials, expiry and neutral reminder job; screens remain. |
| #460–#461, #463, #465, #467–#469, #471–#472, #475, #477 | Documentation/tooling | Diagram-design skill and architecture, school-site, migration, data-flow, schema, dependency, deployment, integration and role-permission diagrams; docs/tooling only. |
| #464 | TRN-01 | Route/stop rename, bus-label/time changes, retirement and history; adding/removing/reordering stops and screens remain. |
| #470, #480 | SAFE-10 | Drill scheduling/completion evidence and counts-only report (#470), plus versioned school emergency plans (#480). Plan approval and web/Flutter screens remain; report is not compliance certification. |
| #473 | SAFE-08 | Append-only leader verification and family confirmation of emergency contacts; contact-change lapse logic, reminders and screens remain. |
| #474 | Dependencies | Production patch updates for `jose` and `sharp`; no roadmap capability completed. |
| #478 | TRN-09 | Counts-only per-run rider accountability during an active/reunification incident; no names, stops, times or location. Screens and owner decision on reunification names remain. |
| #479 | TRN-05 | Operational bus incident report, follow-up and close API; no student names or locations. Neutral notifications and web/Flutter screens remain; student behaviour/injury reporting is outside this slice. |

### Updated capability boundaries

- **OPS-11:** backend slices 1, 2a, 2b, 3a, 3b, 4, 5a, 5b-1 and 5b-2a are merged. Fee collection through commerce, volunteer eligibility from grades/age, volunteer pickup, club-only movement controls and screens remain.
- **OPS-03 / OPS-04:** checklist, credential and reminder API/jobs exist; web/Flutter screens and end-to-end operational acceptance remain. Checklists do not themselves grant or revoke access.
- **SIGN-01:** slices 1–6 include eligibility attestations and retention purge; the phone's native return is built (`db/395`); media approvals have no screen yet.
- **TRN-01:** route editing/retirement/history is partial; stop add/remove/reorder and client screens remain.
- **TRN-05:** operational incident reporting/follow-up/close is partial; notifications and screens remain; student injury/behaviour scope needs separate owner decision.
- **TRN-09:** counts-only emergency accountability API is partial; rider names are deliberately not exposed; reunification-name scope needs owner decision.
- **SAFE-08:** verification and family confirmation are partial; contact-change invalidation, reminders and screens remain.
- **SAFE-10:** drill scheduling and versioned school plans are partial; plan approval and screens remain; counts report is not a compliance certification.
- **Documentation diagrams:** documentation artifacts, not runtime integration or independent architecture/security certification.

### Audit limits and next work

Phase 2 and Phase 4 rows reflect the listed merged slices, but a complete per-ID source/acceptance re-audit has not been performed across either phase. Phases 5–9 remain due. AUD-01 inventory counts remain historical at #406. No production rollout evidence is inferred from a merge.

## Current-main reconciliation (8 December 2026, #514)

This targeted reconciliation supersedes the 7 December #480 snapshot above. Latest merged PR: #514, merge commit `218b27046ab54698a1e8bbd138d967f745ecf388`. PR #515 is open and is not part of `main`. The last full repository inventory remains the #406 inventory at `ab11062`; counts have not been refreshed. This is a targeted merge-history and PR-scope reconciliation, not a fresh exhaustive source audit of every roadmap ID. A merge is not production rollout evidence.

### Merged since #480

| PR | Roadmap area | Reconciliation |
|---|---|---|
| #481 | OPS-08 | School supply request workflow merged (request, decision, fulfilment and cancellation; `db/270`). Web/Flutter screens and purchasing/cost linkage through OPS-07 remain. |
| #483 | OPS-16 | First school-operations analytics slice merged: aggregate facility and meal-service queue counts. Additional sources, dashboards and acceptance remain. |
| #484, #488, #491 | Security | Per-account rate limiting extended across safety, transport, pick-up, guardian invite, flow-event and webhook administration paths; associated tests merged. |
| #485 | SAFE-01–SAFE-05 | Existing safety acceptance tests mapped to each criterion in `docs/SAFETY-ACCEPTANCE.md`; these IDs are **Verified** against the mapped integration tests and CI. |
| #486 | FED-05 | Acceptance coverage added for policy-release start date and promotion override; retain broader FED-05 status pending full per-ID re-audit. |
| #487 | FED-06 | Acceptance coverage added for end date and future-dated reports; retain broader FED-06 status pending full per-ID re-audit. |
| #489–#490 | Governance / audit | Owner decisions recorded; audit hardening, plan-version cap and limiter tests merged. Requirements and guardrails, not standalone application completion. |
| #492–#493 | API authorization | Route tests added for pick-up, SafetyOS and eight main-API controls; improved evidence, not full application completion. |
| #494 | FED-03 / Master Control | Route tests for revoke, close, sign-out, logout, datasets and health; broader federation acceptance remains. |
| #495 | ATH / HSP | Route tests for sports results/media and private-school controls; not completion of athletics federation or private-school ecosystem. |
| #497 | TRN-ETA | Tests for arrival-exception acknowledgement, assignment and history merged; user-facing screens remain. |
| #500 | FED-03 / Master Control | A second revoke of the same assignment is refused; focused lifecycle guard only. |
| #502–#505, #514 | Cross-cutting UI | Contrast, 44px targets, Windows high-contrast/forced-colors, typography/form rendering and hover states improved. Independent accessibility certification remains. |
| #506 | HSP | Homeschool owner-control tests merged. |
| #507 | ENG-04 / HSP-04 | Requirements brief for homeschool resources and syllabus; requirements groundwork only. |
| #508 | HSP-04 | Homeschool resources and syllabus API/database slice merged. |
| #509 | HSP-04 | School-approved outside-learning-sites API/database slice merged. |
| #510 | HSP-04 | Learner-screen outside-sites/syllabus card merged. |
| #512 | HSP-04 | Provider student-name screening and serialized syllabus edit/archive/grade operations merged. PostgreSQL integration, unit, E2E, security and other applicable CI checks passed. |
| #513 | HSP-04 | School-facing approved-outside-sites card merged; completes the registered HSP-04 backend and web slices with #508–#510 and #512. |
| #557 | TRN-01 slice 3 (db/285) | Managers add, retire and reorder route stops; web and Flutter screens remain with owner. |
| #559 | SAFE-08 slice 3 (db/286) | One neutral in-app reminder per lapsed staff verification, sent to active school leaders through the existing outbox; screens remain. |

PRs #498, #499, #501 and #511 closed without merge as superseded/abandoned attempts; they are not completion evidence. #476 is also superseded.

### Status changes and remaining boundaries

- **HSP-04 — Verified for the registered outside-learning-sites and syllabus scope.** Evidence: #506–#510, #512–#513 and their merged acceptance tests. This does not complete HSP-01, HSP-08, HSP-09 or HSP-10, and does not imply production rollout.
- **OPS-08 — Partial.** School supply requests are implemented; purchasing integration, screens and broader inventory/resource workflows remain.
- **OPS-16 — Partial.** Aggregate facility and meal-service queue counts exist; additional operational sources, dashboards and end-to-end role acceptance remain.
- **SAFE-01–SAFE-05 — Verified.** #485 names the existing real-PostgreSQL integration tests against acceptance criteria. This is not certification of all emergency operations or SAFE-06–SAFE-10.
- **FED-05 / FED-06 — acceptance coverage advanced.** #486–#487 add named date/override cases. Do not promote the whole IDs without a complete per-ID acceptance audit.
- **TRN-ETA — Partial.** #497 adds arrival-exception acknowledgement, assignment and history tests; user-facing guardian/driver ETA screens remain.
- **Cross-cutting security and accessibility — improved.** #484 and #488–#491 add per-account limiting; #502–#505 and #514 improve UI accessibility and interaction states. Independent accessibility certification and a full security review remain outstanding.
- **OPS-03/04, APP-09, APP-13/14/15, OPS-10/11/12, TRN-01/02/03/05/07/09 and SAFE-08/10** retain the partial boundaries recorded in the #480 reconciliation; no broader completion is inferred from these newer PRs.

### Open PRs and audit limits

- **#515 — Fix blank pages when printing reports:** open against `main`; not merged and not counted as complete. Track separately until its root cause and affected report paths are audited.
- Open OBS integration (#378) and federation architecture (#179) remain separate trackers.
- Phases 1–4 and 5–9 still require full per-ID source, API, database, web, Flutter and acceptance-test reconciliation. These notes are targeted updates, not a declaration that phase audits are complete.
- The #406 inventory counts remain historical. No current route, migration, test-file or Flutter-test totals are claimed.

## Current-main reconciliation (9 December 2026, #559)

This targeted update supersedes the 8 December #514 snapshot above. `origin/main` is at
`57c72295` (merge #559). Merged PR history and relevant code in `eduos/db`, `eduos/src` and
`eduos/test` were checked through #559. The #406 full inventory remains historical; this is not a
fresh per-ID source or acceptance audit. A merge is not production rollout evidence.

### Merged since #514

| PR | Roadmap area | Reconciliation |
|---|---|---|
| #515 | Reporting UI | Print-layout fix merged in `public/app/app.css`; this is no longer an open PR. |
| #519 | SAFE-10 | Independent leader approval for the newest school plan version merged (`db/274`, `src/safety-plan-routes.js`); web/Flutter screens remain. |
| #521, #527–#531 | FED-01–FED-07 | Acceptance documents and focused route, signing-key, invitation, rule-combination and registry tests advanced; this does not complete a full re-audit of all federation IDs. |
| #523 | OPS-08 | Active vice-principal delegation for supply decisions and fulfilment merged (`db/275`); supply screens and purchasing/cost integration remain. |
| #524, #541 | SAFE-08 | Contact-check lapse handling merged and corrected to use the school's date and midnight (`db/276`, `db/279`); later reminder slice follows in #559. |
| #525, #557 | TRN-01 | Coverage audit and approval guard (#525, `db/277`), then stop add, retirement and reorder with history (#557, `db/285`); web/Flutter screens remain. |
| #526, #535 | OPS-16 | Supply-request aggregate counts and a school-configurable minimum merged (`db/278`); more sources and screens remain. |
| #532, #552 | SAFE-06 | Requirements brief (#532) and district alerts to chosen schools or all schools (#552, `db/282`) merged; broader owner-approved communication scope remains. |
| #533 | HSP-10 | Private-school employee-record requirements brief merged; implementation remains. |
| #537, #539 | Product / school branding | Avatar-creator brief and safe school-avatar model/SVG renderer merged; no new permanent roadmap ID is inferred. |
| #543, #549 | PHOTO-01 | Profile-photo requirements and the student-photo slice 1 merged (`db/280`); the wider all-person profile and display scope remains. |
| #545, #547, #551, #553–#554 | UI-EDOS-THEMES-01 | Theme requirements/catalogue, governed preference API/database, direct-write policy guard and district policy editor merged; web/Flutter picker and rendering remain. |
| #555–#556, #558 | OPS-03/04/06 | Web and Flutter checklist, credential and asset-register screens merged; role-level CI and operational acceptance remain. |
| #559 | SAFE-08 | One neutral reminder per lapsed staff verification to active school leaders merged (`db/286`); family confirmations are not reminded and screens remain. |
| #562 | AUD-01 | Docs-only refresh of headers, statuses and remaining-work lists through #559. |
| #517–#518, #534, #538, #540, #542, #544, #546, #548 | Cross-cutting UI/tooling | Design guidance, session tooling, school-workspace links, artwork and display polish merged; these do not complete an application roadmap ID or independent accessibility certification. |

### Current status and remaining boundaries

- **OPS-03, OPS-04 and OPS-06 — Partial.** Screens merged in #555, #556 and #558 respectively; broader operational acceptance remains. OPS-03 checklists still do not grant or revoke access.
- **OPS-08 — Partial.** Requests and delegated vice-principal decisions are in #481 and #523; screens and purchasing/cost integration through OPS-07 remain.
- **OPS-16 — Partial.** Slices 1–3 (#483, #526, #535) cover facility, meal-service and thresholded supply counts; more sources and screens remain.
- **TRN-01 — Partial.** Coverage and stop editing are in #525 and #557; client screens remain.
- **SAFE-06 — Partial.** District alerts to chosen schools or all are in #552; remaining communication scope needs owner decisions.
- **SAFE-08 — Partial.** School-date lapse behavior (#524, #541) and neutral reminders (#559) are implemented; screens remain.
- **SAFE-10 — Partial.** Plan approval is in #519; web/Flutter screens remain, and counts are not compliance certification.
- **UI-EDOS-THEMES-01 — Partial.** Slices 1–4 are merged (#545, #547, #551, #553–#554); picker/rendering remains owner work.
- **FED-01–FED-07** have focused acceptance evidence from #521 and #527–#531, but no whole-ID promotion is made without full per-ID review.
- **#515** is merged. Open issue trackers #378 and #179 remain separate from PR status. Phases 1–4 and 5–9 still need full per-ID source and acceptance reconciliation; #406 inventory counts remain historical.



## Current-main reconciliation (10 December 2026, OPS-07c)

- #563 established immutable FIN-13-backed purchasing requests; #564 added the district procurement vendor directory; #565 fixed concurrent idempotent submissions and passed all applicable CI jobs.
- OPS-07c adds immutable active-vendor selection on a request, constrained to the same district and included in the FIN-13 terms. This is not quote capture or purchase-order issuance.
- Remaining OPS-07: quote/line-item capture, purchase-order issuance, web and Flutter screens, and complete role-level acceptance. OPS-08 cost/purchasing linkage remains a subsequent slice.


## Current-main OPS-07 continuation (10 December 2026, #568 / #567)

- **#568 / OPS-07c:** immutable active-vendor selection linked to the purchase request and FIN-13 terms.
- **#567 / HSP-03b.1:** private-school operator registry and explicit school associations merged; operator membership does not grant school-record access.
- **OPS-07d (this PR):** adds append-only quote and line-item capture for the already selected vendor. Deferred database checks require line totals to equal the request amount; capture is allowed only while the FIN-13 action remains submitted. CI acceptance is pending.
- Remaining OPS-07: purchase-order issuance, owner-built web and Flutter screens, and full role-level acceptance. OPS-08 cost/purchasing linkage remains a later slice.


## Cross-cutting Help Desk and AI support — 10 December 2026

| ID | Scope | Status | Evidence / next work |
|---|---|---|---|
| HD-00 | Role-aware Help Desk, searchable approved articles, guided walkthroughs and phased support workflow | **Open requirements PR #573** | Documentation-only; preserve the existing pupil Help safety guidance. Merge and then build HD-01. |
| HD-01 | Help home, article catalogue/search and walkthrough player (web + Flutter) | Planned | Requires HD-00; preserve age-appropriate pupil help and approved resource boundaries. |
| HD-02–HD-05 | Ticket API/persistence, requester clients, school/district queues, notifications and operational controls | Partial: HD-03 web and Flutter requester screens (Account → Help requests); HD-04 web and Flutter staff queue; HD-02 and HD-04 server (`db/375`, `db/380`, `test/integration/support-*.test.js`), HD-05 notices and counts (`db/381`); no screens, retention or holds | Separate bounded PRs with forced RLS, tenant negatives, privacy-safe notifications and retention evidence. |
| HD-06 | Dedicated Help Desk Agent, separate from Christie AI | **Open specification PR #574** | Plan-only. Distinct identity, tools, UI and audit; no consequential writes or unrestricted student-data access. |
| HD-06A–F | Threat/data-flow review, read-only knowledge gateway, web/Flutter agent UI, ticket escalation and controlled rollout | Planned / gated | No model-provider integration until security, privacy, residency, retention and data-flow approvals are explicit. |

The Help Desk Agent is a separate support specialist, not a Christie mode. It provides grounded help and user-confirmed troubleshooting, drafts support requests for user review, and escalates to a human. It cannot perform account, academic, finance, safety, health, discipline or permission changes.


## Current-main OPS-07 continuation — OPS-07e implementation slice

- **#571 / OPS-07d:** immutable quote and line-item capture is merged on main; #570 was closed unmerged as a duplicate implementation attempt.
- **#576 / OPS-07e (open PR):** issue one immutable purchase order from an existing quote only after its FIN-13 purchasing action is approved. The order is tied to the exact request, quote, selected vendor, currency and total; the order number is generated by the database. Repeated requests with the same issuer and idempotency key return the existing order.
- FIN-13 remains the sole approval, execution and reconciliation lifecycle. Purchase-order issuance does not mark a financial action executed or reconciled.
- Remaining OPS-07: complete browser and Flutter requester/approver/order workflows, end-to-end role acceptance and rollout evidence. OPS-08 cost/purchasing linkage follows the OPS-07 purchase-order and client slices.


## Current-main reconciliation — 10 December 2026 (#573, #574, #576, #577)

Current main is `cd1e708e2be421556d4f8d1aa832e125040065ec` (merge #577). This
targeted reconciliation supersedes earlier open/blocked statements above for
these PRs. The repository open-PR listing was empty at this refresh.

| PR | Roadmap area | Confirmed result | Remaining boundary |
|---|---|---|---|
| #573 | HD-00 | Requirements foundation merged (documentation only). | Help home, article search and guided walkthrough implementation remain owner work. |
| #574 | HD-06 | Dedicated Help Desk Agent specification merged (documentation only); separate from Christie AI. | No model/provider integration is authorized until HD-06A data-flow, threat-model, privacy, residency and retention decisions are explicitly approved. |
| #576 | OPS-07e | Immutable purchase-order issuance merged, tied to the exact captured quote, vendor, amount/currency and approved FIN-13 request. | Browser/Flutter purchasing workflows and full role-level acceptance remain. FIN-13 remains the only approval/execution/reconciliation lifecycle. |
| #577 | OPS-08 slice 3 | Immutable manual link from an approved supply request to a separately created, same-school submitted FIN-13 purchasing request merged. | Web/Flutter supply-to-purchasing experience remains owner work; OPS-08 stays Partial until the complete workflow is accepted. |
| #570 | OPS-07d duplicate | Closed unmerged; #571 is the merged source of quote/line-item capture. | No unique outstanding implementation is tracked in #570. |
| #593 | SAFE-06 slice 2 (db/296) | School messages, weather expiry, same-district school-to-school notices, and snow-day/in-service notices. | Screens, push/SMS delivery, private-school declaration and retention changes remain out of scope. |

### Updated capability boundaries

- **OPS-07:** request, vendor, quote/line-item and purchase-order API/database slices are on main (#563–#565, #568, #571, #576). Purchasing web/Flutter screens, end-to-end distinct-actor role acceptance and rollout evidence remain. Do not mark OPS-07 complete based only on these backend merges.
- **OPS-08:** supply requests, decisions/delegation and the manual FIN-13 purchasing association are on main (#481, #523, #577). Supply and purchasing screens and end-to-end operational acceptance remain.
- **OPS-16 source audit:** `src/operations-analytics-routes.js` and `test/integration/operations-analytics.test.js` currently expose only facilities, meal-service and thresholded supply-request aggregates. The existing privacy floor is five requests, raised per school up to 50; health-office and counseling counts are intentionally excluded. No additional source category or minimum-count policy is specified, so another source slice needs an owner-approved source and privacy threshold before implementation.
- **HD-00 / HD-06:** #573 and #574 are merged specifications, not shipped Help Desk or agent functionality. HD-06A remains an owner/security/privacy approval gate; no provider data flow or agent build may bypass it.
- **Pull-request status is not capability status.** Permanent roadmap IDs remain Partial until their full web, Flutter, API, database and named acceptance criteria are satisfied on main.

### ATH-03 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-03 slice 1 (db/297, **#595**) | API and database for school athletic directors to request time-bound association memberships, superintendents to approve them, and either to withdraw them with a reason. Membership history stays in the district. | Web and Flutter screens merged (#620). |

### ATH-04 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-04 slice 1 (db/298, **#596**) | District superintendents record and retire association groupings. School athletic directors request placements, and district superintendents approve them after verifying full-period ATH-03 membership. Either may withdraw a placement with a reason. | Web and Flutter screens merged (#691). |

### ATH-05 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-05 slice 1 (db/300) | District superintendents record and retire association rulebook editions by sport and season. Active editions for the same association and activity have disjoint periods. The activity’s school athletic director or a district superintendent can propose and withdraw short local modifications. A different district superintendent can approve while the rulebook is active and unexpired. The district stores edition references, short summaries and lifecycle history. | Web and Flutter screens merged (#697). |

### ATH-08 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-08 slice 1 (db/299) | District superintendents record and retire association credentials. Recertification creates a new record to preserve history. Hosting school athletic directors request assignments to existing sports events. A different superintendent approves after checking certification on the host's local contest date, current date, schedule overlap and active staff membership at the host. School events identify the host only. Either authority can withdraw with a reason. Approved assignments must be withdrawn before changing the event's sport or times. | Web and Flutter screens merged (#698). |

### ATH-09 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-09 slice 1 (db/301) | School principals and athletic directors register existing sport teams for an association, competitive level and season. Requests and district approvals require active ATH-03 membership covering the team and season. A different district superintendent approves with evidence before the season expires. Either authority can withdraw with a reason. Registrations preserve history and reference existing activities and optional ATH-04 placements and assigned coaches. Rosters remain in the existing athletics records. | Web and Flutter screens. |

### ATH-10 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-10 slice 1 (db/302) | Host principals and athletic directors link existing sport events to approved ATH-09 team registrations. A contest names a same-district opponent registration or an outside school by name. The host reports after the event ends, and a different user acting as district superintendent verifies with evidence. Corrections supersede the current result and require verification again. The school scoreboard remains independent in `activity_event_results`. | Web and Flutter screens. ATH-11 can consume the current verified result for championship workflows. |

### ATH-11 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| ATH-11 slice 1 (db/303) | A district superintendent records the association's published championship with source evidence. The exact school sport title identifies the activity across schools, and approved ATH-09 registration dates establish season coverage. School principals, athletic directors and district superintendents enter qualified teams before the school-local start date. A different district superintendent confirms each entry with evidence and can record its immutable final placement after the school-local end date. Championship contests use existing ATH-10 schedules and require confirmed entries from both schools. Appeal evidence cites the association's approved decision for district review. | Web and Flutter screens. ATH-12 and ATH-15 can consume confirmed entries, championship contests and placements. |

### ATH-12 implementation log

| Slice | Delivered | Remaining |
| --- | --- | --- |
| ATH-12 slice 1 (db/304) | A district superintendent records the national association's published championship. Each school can enter one team using a confirmed ATH-11 entry for the same sport title and level. A state finish requires a recorded final placement. The association publication and independent district confirmation document which ranks qualify. At-large bids and appeal decisions require evidence. Entry closes on the school-local start date. Final placements are distinct and immutable after the school-local end date. | Web and Flutter screens depend on this API. |


### ATH-15 implementation log

| Slice | Delivered | Remaining |
| --- | --- | --- |
| ATH-15 slice 1 | District superintendents can read district totals and a school breakdown. Principals and athletic directors can read their own school's totals. The API counts approved team registrations, distinct active roster members, sanctioned contests and verified outcomes, approved officials coverage, and confirmed state and national entries and placements. It suppresses participant cells below 10 and hides the district participant total whenever a school participant cell is suppressed. [Report contract and source limits](UPGRADING-37.7.4.md#ath-15-participation-and-safety-reports). | Web and Flutter screens depend on this API. |

### LRN-03 implementation log

| Slice | Delivered | Remaining |
| --- | --- | --- |
| LRN-03 slice 1 | Migration 307 and the course curriculum API add district-scoped set approval and report coverage through approved state mappings. | Web and Flutter screens. |

### LRN-05 implementation log

| Item | Shipped in slice | Remaining work |
|---|---|---|
| LRN-05 slice 1 | Migration 309 and the assessment bank API add district item review and copying into authorized quizzes. | Web and Flutter screens. |
| LRN-05 slice 2 | Web question bank on the teacher and principal Courses tab (principals gain that tab) and the superintendent Curriculum tab, an "Add a question from the bank" picker on each quiz, and Flutter `question_bank_screen.dart`. | None for the screens. |

### LRN-08 implementation log

| Item | Shipped in slice | Remaining work |
|---|---|---|
| LRN-08 slice 1 | Migration 310 and the intervention API add measurable goals, dated observations and target summaries to MTSS plans. | Web and Flutter screens. |
| LRN-08 slice 2 | Web Student support: each support plan the server lets the reader see shows its measures with baseline, target and a table of dated values; the plan's lead, team members and managers add measures, record values and retire a measure with a reason. Flutter `support_plan_measures.dart` shows the same on the student support screen and records a value. | Adding and retiring measures on the phone. |

### LRN-09 implementation log

| Work | Delivered | Follow-up |
|---|---|---|
| LRN-09 slice 1 | Migration 314 and the learning API define district reading programs and benchmark bands and retain school-scoped screening results. | Web and Flutter screens, family reads, improvement plans and notifications. |
| LRN-09 slice 2 | Web Curriculum tab: the superintendent adds programs, sets draft bands, publishes and retires. Web Student support: principals, vice principals, counselors and the superintendent list a program's results with the band label, record and void them. Flutter `reading_programs_screen.dart`, from the Staffing tab, lists programs with bands and a program's results with void. | Results are recorded on the web only. Family reads, improvement plans and notifications. |

### LRN-10 implementation log

| Item | Shipped in slice | Remaining work |
|---|---|---|
| LRN-10 slice 1 | Migration 311 and the learning API add district CTE programs with National Career Clusters, ordered course sequences and retained publication history. | Delivered in #625. |
| LRN-10 slice 2 | Migration 312 and the learning API record and retain student participation and report concentrator status from posted final course grades. | Web and Flutter screens. |
| LRN-10 screens (slices 1 and 2) | Web Curriculum tab: the superintendent adds programs, edits a draft's course sequence, publishes and retires with a reason. Web Student support: principals, counselors and the superintendent start, complete and withdraw participation and list a program's participants with completed-course and concentrator counts. Flutter `cte_programs_screen.dart`, from the Staffing tab, reads programs, sequences and participants. | Participation is changed on the web only. A student's own history view, family reads and notifications. |

### LRN-11 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| LRN-11 slice 1 | Migration 315 and the learning API support district milestones selected from approved codes and staff-confirmed student completions. | Web and Flutter screens and family reads. |
| LRN-11 slice 2 | Web Student support view: the superintendent keeps the milestone catalog; the superintendent, principals, vice principals and counselors record, list (by school and school year) and void completions. Flutter `readiness_screen.dart` reads the catalog and a milestone's records and voids one. | Recording on the phone; family reads. |

### LRN-12 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| LRN-12 slice 1 | Migration 316 and the learning API support district workforce credentials from approved codes and staff-confirmed student attainments. | Web and Flutter screens. |
| LRN-12 slice 2 | Web Student support view: the catalog, which the superintendent keeps, and each credential's records, which school leaders, counselors and the superintendent record, filter and void. Flutter `workforce_credentials_screen.dart` reads the catalog and records and voids one. | Recording on the phone, a student's own credential list, family reads and notifications. |

### LRN-13 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| FIN-13c slice 1 | Migration 318 and the private-school billing API require a third person to confirm an approved refund payout on the existing HSP-05 row. | Other finance workflows. |
| FIN-13c slice 2 | Migration 319 and the private-school billing API require independent verification of aid and discounts before invoice issue and of payment providers before payment recording. | Other finance workflows. |
| LRN-13 slice 1 | Migration 317 and the staff API support a fixed-code district continuing-education catalog and manager-confirmed staff completions with school-year credit totals. | Web and Flutter screens. |
| LRN-13 slice 2 | Web Staffing tab: own credits for staff, and the catalog with completions for district managers. Flutter `continuing_education_screen.dart` shows own credits. | Managers record completions on the web only. |

### FIN-02 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| FIN-02 slice 1 | Migration 320 and the school budget API add per-school fiscal-year budgets and lines with draft, submitted, approved and returned states. A school's principal or vice principal prepares; district finance approves; the preparer and submitter cannot approve; approved lines are locked. | Web and Flutter screens. |
| FIN-02 slice 2 | The web Budgets tab lets principals and vice principals create draft budgets, add/edit/remove lines, and submit draft or returned budgets; a district-wide superintendent can approve or return a submitted budget with a reason. Actions follow API/state role gates; no API or DB change. | Flutter school-budget screens. |
| FIN-02 slice 3 | The native Flutter Budgets tab mirrors the web flow: principals and vice principals create draft budgets, add/edit/remove lines and submit; a district-wide superintendent sees school names and can approve or return with a reason. Availability is read for the first 5 lines, cached across renders and refetched after line edits; the preparer or submitter never sees decision actions. No API or DB change. | — |

### FIN-04 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| FIN-04 slice 1 | Migration 321 links a purchase request to one approved same-school budget line. The initiator links while the FIN-13 action is submitted; the database locks the line and refuses a purchase larger than the remaining amount, so concurrent links cannot overspend. Rejected and cancelled requests free their amount. Approval guard: the immutable, lock-checked encumbrance is sufficient, because approved line amounts and request amounts cannot change afterwards. Budget link optional in slice 1; requiring it before approval/PO is a later slice. | Web and Flutter screens; quote/PO linkage remains from OPS-07. |
| FIN-04 slice 2 | Migration 323 and the purchasing API now require that link before a purchase order is issued for a school-level request (`purchase_requests.school_id IS NOT NULL`): 409 `purchase_order_requires_budget_line` in the API, checked before the insert, and the replaced `eduos_purchase_order_guard` raises 23514 on a direct insert. District-level requests stay exempt because they cannot link to a school budget line at all, so requiring one would make every district order impossible. Orders already issued are untouched: the guard only runs on INSERT and orders are immutable. A school request approved before this migration but never linked is not stranded: `eduos_purchase_budget_link` is replaced to accept a `submitted` or `approved` action while no purchase order exists yet for that request, keeping the line-then-request/action lock order, the recheck under those locks, and a ceiling that still counts approved, executed and reconciled actions. | Web and Flutter screens; district-level purchase orders still carry no budget line. |
| FIN-04 / OPS-07 screens follow-up | The purchase request read carries its linked budget line from `purchase_request_budget_lines` (migrations 321/323), with the line's number, category and amount only where the caller can read the school budget; the web and Flutter purchasing screens show it and drop the link control once linked. The invoice read adds the FIN-13 `approvedBy` and `executedBy`, and the screens add approve/reject, mark paid (a cheque or finance-system reference) and reconcile (a statement or ledger reference) on the existing `/api/finance/controls` routes. The recorder gets no approve and the recorder or approver no reconcile; the database still refuses them. No migration or grant change. | Paying a vendor stays outside EduOS; no payment provider is called. |

### FIN-05 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| FIN-05 slice 1 | Migration 322 adds immutable vendor invoices against an issued purchase order. Recording an invoice creates the matching FIN-13 `vendor_payment` action; the database locks the order and refuses invoices whose live total exceeds the order total, so concurrent invoices cannot overspend. Rejected and cancelled actions free their amount; approved, executed and reconciled invoices still count. The recorder cannot approve their own vendor payment. | Reconciliation exports beyond the FIN-13 lifecycle remain. |
| FIN-05 slice 2 | `GET /api/finance/accounts-payable/aging?asOf=YYYY-MM-DD` reports open vendor invoices, meaning their FIN-13 `vendor_payment` action is still submitted or approved. Ages run from `received_at` read in the district's own time zone (the same zone `eduos_district_today` uses) to `asOf` (default: the district's today) into current 0-30, 31-60, 61-90 and over-90 buckets; an invoice whose district-local received day is after `asOf` is left out, so a historical `asOf` never ages an invoice backwards. Totals, per-vendor and per-school rows are keyed by currency, and the JSON open-invoice list stops at 200 rows while the CSV exports them all. `GET /api/finance/accounts-payable/aging.csv` exports the same open invoices with a header row, quote escaping and formula neutralization. Read-only: no migration, no new grants; forced RLS limits a superintendent to the district and a principal or vice principal to their school, while non-finance callers are refused before any read. Both reads are audited with money and counts only. | Web and Flutter receivables and receiving screens remain. |
| FIN-05 slice 3 | The web Payables tab and the native Flutter `PayablesScreen` show the aging report to principals, vice principals and the superintendent. The as-of field starts blank and the server uses the district's today; a typed day must be a real `YYYY-MM-DD` date, and a bad day is refused on screen before any request. Each currency gets its own four bucket totals, and vendor and school rows stay keyed by currency, so different currencies are never added together. The open-invoice list shows the 200-row cap and can download the CSV for the date shown; the Flutter app says CSV download is on the web app because it has no export/share pattern yet. Read only: no API, migration or grant change. | Paging beyond the 200-row list stays CSV-only. |
| FIN-05 slice 4 | Private-school finance and school administrators can read `GET /api/private-school/billing/receivables/aging` or download `aging.csv`. Both accept a real `asOf=YYYY-MM-DD` and default to school today. Include invoices issued by that day and still unvoided then, with positive frozen total less payments received plus refunds approved through that day. Issue, void and decision dates use the school's current time zone (UTC fallback). Migration 319 freezes issued terms. Backdated receipts can change historical balances. Age runs from the due date or local issue day. Current includes future dues through 30 days, followed by 31–60, 61–90 and over 90. USD totals, billing account totals and CSV include every open invoice. Only JSON invoice detail stops at 200. Audit records the date, counts and totals. District commerce is prepaid, program fees collect no money and meal balances lack due dates. | Web and Flutter receivables screens and district family aging if a dated receivables ledger is added. |
| FIN-05 receipt matching | Under `/api/purchasing/requests/:id`, POST `/receipts` with position, quantity and idempotencyKey. POST `/receipts/:receiptId/reversal` with quantity, reason and idempotencyKey. GET `/receipts` lists signed movements. GET `/invoices` allocates receivedCents (net quantities × immutable quote unit prices) by invoice received_at then id, oldest first. Full, partial and zero allocation give matchStatus `matched`, `partly_received` and `not_received`, including zero left after earlier invoices. Rejected and cancelled invoices are `not_counted` and consume nothing. | Server only. Web and Flutter screens remain. Payment is unchanged pending an owner decision. |

### OPS-15 implementation log

| Slice | Delivered | Remaining |
|---|---|---|
| OPS-15 slice 1 | `GET /api/finance/district-budget-report?fiscalYear=YYYY-YY` answers a district-wide superintendent with one row per school in their district: approved budgeted cents, committed cents, invoiced cents, remaining cents and draft/submitted/approved/returned budget counts, plus the district total. Committed and invoiced cents use the same rule as `eduos_purchase_budget_committed` and `eduos_purchase_order_invoiced`, so a rejected or cancelled FIN-13 action frees its amount. Read only: no migration, no new grants, no learner rows; forced RLS already limits every row to the caller's district and role, and every read is audited. | Web and Flutter show it on the Budgets screen; further reporting slices (variance, trends, exports) remain. |

## Current-main reconciliation — 19 December 2026 (#700)

Current main is `144e6c30e471e7818e0ee6e7652340afcc13ffc0` (merge #700). This targeted reconciliation supersedes earlier statements above that describe the items below as open, in review, or remaining. Open PR at this refresh: #701 (ATH-14 requirements, plan only; not merged).

| PR | Roadmap area | Confirmed result | Remaining boundary |
|---|---|---|---|
| #700 | Safety | Incident status changes serialized (concurrency fix). | No roadmap status change. |
| #699 | FIN-11 slice 1 | Grants API and database (`db/330`). | Web and Flutter screens remain. |
| #698 / #697 / #691 | ATH-08 / ATH-05 / ATH-04 | Web and Flutter screens merged. | — |
| #696 | HSP-10 slice 1 | Private-school employee records (`db/329`). | Screens and the items in the HSP-10 requirements brief remain. |
| #695 | I18N-01 slice 2 | Language card on the Account page (web). | Translated end-to-end guardian flows remain. |
| #694 | SEC | CodeQL fixes across API, legacy web and tests. | — |
| #693 | SAFE-06 slice 3 | Neutral notices when a district alert starts (`db/328`). | Broader owner-approved scope remains. |
| #692 / #690 / #685 / #635 / #633 | PHOTO-01 slices 6 / 5 / 4 / 3 / 2 | Slices merged. | Wider all-person profile and display scope remains. |
| #689 / #686 / #683 / #680 | ART-2 | State and territory artwork sheets and linking merged. | — |
| #688 / #734 / #737 | WATCH-01 | Requirements, viewer accounts (`db/336`) and passkeys (`db/337`) merged; slice 2 (public streams and catalog, `db/340`, #744) merged; slice 3 (viewer purchase, `db/350`, #760) merged; slice 4 (access check for viewers, `db/351`, #775) merged; slice 5 web screens (#779) merged; phone sign-in for viewers (`db/354`, #782) merged; Flutter viewer screens (#789) merged; slice 6 signed playback (`db/356`, #791) merged; web video player (#813) merged; phone video player (#817) merged; slice 7 crew blur flag (`db/360`, #819) merged; slice 7 recorded shows server/API (`db/361`, [#822](https://github.com/topking80/EDUOS-REPO-001/pull/822)) and screens (#836) merged; slice 8 star ratings and the New and Popular lists (`db/365`, #843, screens #844) merged; slice 9 per-sale breakdown record (#849) and refund helpers (`db/368`, helper asks, principal confirms) in review. | Recording publish, browse, and playback screens remain, followed by slices 8 and 9. |
| #641 / #644 / #560 | FIN-13c / FIN-13a/b | FIN-13c slices and FIN-13a/b foundation merged. | Earlier "not merged" statements are obsolete. |
| #620, #616-#619, #622-#624, #587-#589 | ATH-03, APP-14, TRN-05, SAFE-08, SAFE-10, FED-09, TRN-09, OPS-16, APP-13, TRN-08 secretary tabs | Screens merged that older rows called "in review". | — |
| #515 | Reporting UI | Print-layout fix merged. | Earlier "open" statements are obsolete. |

Pull-request status is not capability status; no ID is promoted to Verified by this refresh.
