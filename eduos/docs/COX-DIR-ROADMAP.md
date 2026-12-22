# Classroom Exchange (COX) and National District Directory (DIR) roadmap

Owner roadmap recorded 21 December 2026. IDs are permanent and follow the rules at the top of
[`MASTER-ROADMAP.md`](MASTER-ROADMAP.md): never renumbered or reused; a dropped item is marked **Withdrawn**.
Every slice is one pull request branched from `main`, with least-privilege authorization, migration
compatibility, regression tests and green CI before merge (`AGENTS.md`, ENG-01 to ENG-05).

Status values here: **Merged** (the PR is on `main`), **In review**, **Next**, **Planned**, and **Needs approval**
(outside the approved scope; not built until the owner approves it separately). A merged slice is not
production enablement: Classroom Exchange stays off until a superintendent enables schools, and no
boundary release is published to production until DIR-06F5G to DIR-06F9 are complete.

## COX — Classroom Exchange

Pilot scope and data rules: [COX-01](COX-01-CLASSROOM-EXCHANGE.md).

| ID | Slice | Status |
|---|---|---|
| COX-01 | Free physical goods exchange (browser pilot, off by default) | Merged #807 |
| COX-02 | District oversight dashboard | In review [#815](https://github.com/topking80/EDUOS-REPO-001/pull/815). Branch migration number `360` conflicts with WATCH-01 on main. |
| COX-03 | Disputed and stalled pickup resolution | Planned |
| COX-04 | Staff notifications and reminders | Planned |
| COX-05 | Search, categories and filters | Planned |
| COX-06 | Saved searches and favorites | Planned |
| COX-07 | School asset-release authorization | Planned |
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
| DIR-06F5F3 | Source completeness verification | Next |
| DIR-06F5F4 | Archive verifier and CI integration | Planned |
| DIR-06F5F5 | Publication concurrency and backfill tests | Planned |
| DIR-06F5G | Controlled signed publication | Planned |
| DIR-06F6 | Authorized production provider | Planned |
| DIR-06F7 | Active release selection | Planned |
| DIR-06F8 | End-to-end geographic discovery tests | Planned |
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
