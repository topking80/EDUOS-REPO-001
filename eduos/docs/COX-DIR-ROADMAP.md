# Classroom Exchange (COX) and National District Directory (DIR) roadmap

Owner roadmap recorded 21 December 2026; statuses checked against `main` at `f1313ca8` (merge #990) on 24 December 2026. IDs are permanent and follow the rules at the top of
[`MASTER-ROADMAP.md`](MASTER-ROADMAP.md): never renumbered or reused; a dropped item is marked **Withdrawn**.
Every slice is one pull request branched from `main`, with least-privilege authorization, migration
compatibility, regression tests and green CI before merge (`AGENTS.md`, ENG-01 to ENG-05).

Status values here: **Merged** (the PR is on `main`), **Partial** (some slices merged), **In review**, **Next**, **Planned**, and **Needs approval**
(outside the approved scope; not built until the owner approves it separately). A merged slice is not
production enablement: Classroom Exchange stays off until a superintendent enables schools, and no
boundary release is published to production until DIR-06F5G to DIR-06F9 are complete.

## COX — Classroom Exchange

Pilot scope and data rules: [COX-01](COX-01-CLASSROOM-EXCHANGE.md).

| ID | Slice | Status |
|---|---|---|
| COX-01 | Free physical goods exchange (browser pilot, off by default) | Merged #807 |
| COX-02 | District oversight dashboard | Merged [#815](https://github.com/topking80/EDUOS-REPO-001/pull/815) (`362_cox_district_oversight.sql`): per-school counts in the superintendent's web view. Large-district reporting performance not measured. |
| COX-03 | Disputed and stalled pickup resolution | Merged: COX-03A pending pickup review projection merged [#827](https://github.com/topking80/EDUOS-REPO-001/pull/827) (`363_cox_pickup_review.sql`); COX-03B superintendent review screen merged [#834](https://github.com/topking80/EDUOS-REPO-001/pull/834); COX-03C1 guarded review decisions merged [#846](https://github.com/topking80/EDUOS-REPO-001/pull/846); COX-03C2 dispute resolution merged [#850](https://github.com/topking80/EDUOS-REPO-001/pull/850) (`367_cox_pickup_dispute_resolution.sql`). |
| COX-04 | Staff notifications and reminders | Merged [#860](https://github.com/topking80/EDUOS-REPO-001/pull/860). Migration 371 adds neutral notices for listing, claim and pickup changes. The first confirmation alerts district leads. After 24 hours the outstanding side and superintendents without a local decision receive reminders. Unconfirmed reservations trigger reminders in their last 12 hours. |
| COX-05 | Search, categories and filters | Merged #854: browser search and combined category/condition filters over the authorized loaded catalog; server pagination and native parity remain separate. |
| COX-06 | Saved searches and favorites | Merged: COX-06A session-only favorites [#858](https://github.com/topking80/EDUOS-REPO-001/pull/858); COX-06B web and API favorites and one filter set per account and district [#887](https://github.com/topking80/EDUOS-REPO-001/pull/887). Native parity remains for COX-09. |
| COX-07 | School asset-release authorization | Merged [#936](https://github.com/topking80/EDUOS-REPO-001/pull/936): web and API use independent publication review for release. School refusals require an audited reason. Native parity remains for COX-09. |
| COX-08 | Inventory integration | Planned |
| COX-09A | Flutter teacher screens | Planned |
| COX-09B | Flutter principal screens | Planned |
| COX-09C | Flutter superintendent screens | Planned |
| COX-10 | Exchange analytics and reporting | Planned |
| COX-11 | Retention and audit controls | Planned |
| COX-12 | Accessibility and device verification | Planned |
| COX-13 | Concurrency and security audit | Planned |
| COX-14 | Pilot administration and support tools | Planned |
| COX-15 | Production readiness audit | Planned |
| COX-16 | Controlled district rollout | Planned |

### COX future expansion (separate approval required)

Outside the approved pilot. COX-01's exclusions (no money, swaps, uploads, digital files, private schools,
homeschool workspaces or other installations) hold until each item is approved.

| ID | Expansion | Status |
|---|---|---|
| COX-17 | Wanted listings and resource requests | Needs approval |
| COX-18 | Physical item swaps | Needs approval |
| COX-19 | Licensable digital teaching resources | Needs approval |
| COX-20 | Digital resource moderation and copyright controls | Needs approval |
| COX-21 | Approved sales and financial controls | Needs approval |
| COX-22 | Private school participation | Needs approval |
| COX-23 | Homeschool participation | Needs approval |
| COX-24 | Exchange federation between EdOS installations | Needs approval |

## DIR — National District Directory and geographic discovery

Current focus: finish verified boundary ingestion and publication. The federal district list itself is
`338_federal_district_directory.sql` and `src/federation/district-directory.js`; boundaries live in
Master Control (`db/master-control/013_directory_boundaries.sql`, `015_boundary_immutability.sql`).

| ID | Slice | Status |
|---|---|---|
| DIR-06A | GIS staging | Merged #780 |
| DIR-06B | TIGER acquisition and NCES crosswalk | Merged #784 |
| DIR-06C | Geographic topology | Merged #785 |
| DIR-06D | Boundary storage and indexing | Merged #788 |
| DIR-06E | Protected boundary API | Merged #793 |
| DIR-06F1 | District discovery and manual fallback | Merged #796 |
| DIR-06F2 | SVG map rendering | Merged #797 |
| DIR-06F3 | Interactive maps | Merged #798 |
| DIR-06F4 | Protected map integration | Merged #799 |
| DIR-06F5A | Publication evidence | Merged #800 |
| DIR-06F5B | Signed approval verification | Merged #801 |
| DIR-06F5C | Transactional staging importer | Merged #803 |
| DIR-06F5D | PostgreSQL importer tests | Merged #805 |
| DIR-06F5E | Immutable boundary releases | Merged #806 |
| DIR-06F5F1 | Archive integrity | Merged #809 |
| DIR-06F5F2 | Shapefile conversion verification | Merged [#812](https://github.com/topking80/EDUOS-REPO-001/pull/812); Alaska antimeridian split-ring handling remains unsupported. |
| DIR-06F5F3 | Source completeness verification | Merged [#825](https://github.com/topking80/EDUOS-REPO-001/pull/825) as a comparison against a retained TIGERweb inventory and count. The evidence still reports `sourceCompletenessVerified: false`: independent completeness of the federal source is not established. |
| DIR-06F5F4 | Archive verifier and CI integration | Merged [#828](https://github.com/topking80/EDUOS-REPO-001/pull/828): `prepare-tiger-boundary-stage.js` stages only from verifier output that matches the reviewed inputs; the Python verifier tests run in CI. |
| DIR-06F5F5 | Publication concurrency and backfill tests | Merged [#829](https://github.com/topking80/EDUOS-REPO-001/pull/829) (`test/integration/boundary-publication-concurrency.test.js`). |
| DIR-06F5G | Controlled signed publication | Merged: G1 deterministic preflight merged [#835](https://github.com/topking80/EDUOS-REPO-001/pull/835); G2 approval bound to the persisted release and its validation evidence merged [#848](https://github.com/topking80/EDUOS-REPO-001/pull/848). G3 publication under the release lock merged [#856](https://github.com/topking80/EDUOS-REPO-001/pull/856): the evidence is rebuilt from the locked release and the approval must still match it. G4 tampering, replay and rollback tests merged [#868](https://github.com/topking80/EDUOS-REPO-001/pull/868). No real boundary release has been published. |
| DIR-06F6 | Authorized production provider | Merged [#879](https://github.com/topking80/EDUOS-REPO-001/pull/879): platform operators can query sealed, published boundaries until withdrawal. The provider fails closed and requires manual selection. F9 readiness audit and real TIGER boundary publication remain pending. |
| DIR-06F7 | Active release selection | Merged [#894](https://github.com/topking80/EDUOS-REPO-001/pull/894) (server only). Platform operators can select, switch back to or clear a sealed, published release with a reason and expected version. Lookups without an ID use only the latest choice. Withdrawal invalidates it immediately. Recording a restore clears the choice and preserves history. Synthetic tests only. No real release published or activated. |
| DIR-06F8 | End-to-end geographic discovery tests | Merged [#900](https://github.com/topking80/EDUOS-REPO-001/pull/900): end-to-end tests cover synthetic imports, signed publication, active release switching and withdrawal, candidate lookup, privacy and manual search without publishing or activating a real release. |
| DIR-06F9 | Production readiness audit | Planned |

### DIR proposed expansion (not started without owner approval)

| ID | Slice | Status |
|---|---|---|
| DIR-07 | National school directory | Needs approval |
| DIR-08 | School-to-district association | Needs approval |
| DIR-09 | School verification and ownership claims | Needs approval |
| DIR-10 | District branding and profile management | Needs approval |
| DIR-11 | School branding and mascot integration | Needs approval |
| DIR-12 | Private school directory | Needs approval |
| DIR-13 | Charter school directory | Needs approval |
| DIR-14 | Territory-specific coverage validation | Needs approval |
| DIR-15 | Annual directory refresh pipeline | Needs approval |
| DIR-16 | District consolidation and closure tracking | Needs approval |
| DIR-17 | Directory correction requests | Needs approval |
| DIR-18 | Master Control directory administration | Needs approval |
| DIR-19 | Directory data quality dashboard | Needs approval |
| DIR-20 | National directory production audit | Needs approval |
