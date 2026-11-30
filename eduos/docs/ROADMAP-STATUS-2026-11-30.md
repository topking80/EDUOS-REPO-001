# EduOS roadmap status, 30 November 2026

Replaces [`ROADMAP-STATUS-2026-11-28.md`](ROADMAP-STATUS-2026-11-28.md) as the current status, which stays as the record of 28–29 November. It measures completed and tested capabilities against the 27 November audit roadmap, not merged PRs.

Status words follow ENG-05 ([`ENG-05-ROADMAP-EXECUTION.md`](ENG-05-ROADMAP-EXECUTION.md)): **Merged** is on `main` with CI green; **In PR** is open for review; **Planned** has a written brief; **Open** has neither. Nothing below is **Verified** on a real phone, tablet, TV or school node, or in a staging or production deployment: that's the release work in the last section.

Everything here was checked on 30 November against GitHub and the repository: `main` at `6414a55` (#320), its 12 check runs all successful. Where a line repeats a claim not re-checked that day, it says so.

## Summary

| Area | Status on 30 November |
|---|---|
| Phase 1, security closure | **Merged**, except guardian custody verification (open), OPS-02 and OPS-03 (open). SEC-02 to SEC-06 merged since 28 Nov (#290, #292, #296, #303, #306) |
| Release governance | **Open, critical.** See the next section |
| Native Parent App | PARENT-01 to 04, 06 (attendance acknowledgement) and 07 **merged**; PARENT-08 **planned** (#320) with P8-1 **in PR** (#322); PARENT-05 gaps and PARENT-09 **open**; lunchroom (PARENT-06) undecided |
| Engineering standards | ENG-01 to ENG-06 **merged** (`AGENTS.md`, `AUDIT-TEMPLATE.md`, the PR template, #314, #316, #318); ENG-07 **in PR** (#321) |
| Health Office (nurse) | HO-01 visits, HO-02 care plans and HO-03 emergency access **merged** (db/192–194); HO-01 follow-ups **in PR** (#323) |
| Audit follow-ups (IMP-01 to 09), time zones, district place, push, `DESIGN.md` | **In PR** (#323), 38 commits; see below |
| Transport | D-01 pre- and post-trip vehicle inspections **merged** (#312, db/199). No GPS tracking, by rule |
| Speech | SPEECH-02, 03, 09, 10 designs and SPEECH-04's approval gate **merged** (#288–#298); no transcription built |
| UI and design | UI-01 governance (#301) and UI-02 district branding locks (#302, db/197) **merged**; `DESIGN.md` and four GUI fixes **in PR** (#323) |
| Federation and Master Control | Issue #179 open. Not re-checked on 30 Nov beyond that |
| Student history, Time Capsule, NOMAD | Not re-checked on 30 Nov; the 28 Nov status and their own roadmaps stand |
| National release | **Open**: no signed store builds, no device certification, no staging or restore evidence (last section) |

## Release governance (critical)

Checked through the GitHub API: the only ruleset on `main`, **Bot1**, requires the ten CI checks and CodeQL, blocks force-pushes and deletion, but requires **0 approving reviews** and does **not** require branches to be up to date before merging. For a platform holding children's records, a change can reach `main` with nobody but its author having read it, on checks that ran against an older `main`.

**Decided (30 Nov):** one approving review from someone other than the last pusher, stale approvals dismissed, review threads resolved, and branches up to date. **Not yet applied:** the change was refused by the session's GitHub proxy, so the repository owner applies it (Settings → Rules → Rulesets → Bot1). Once on, every PR, including those an agent opens under the owner's account, needs a second person with write access to approve.

## Open pull requests

| PR | State on 30 Nov | Needs |
|---|---|---|
| #321 ENG-07 release evidence review | 3 commits ahead of `main`, **7 behind** | Merge `main` in and re-run CI before review; "mergeable" on GitHub isn't current |
| #322 PARENT-08 P8-1 environment switcher | 1 ahead, 0 behind; blocked on checks or review | Review once CI is green; it's the first PARENT-08 slice |
| #323 this ledger's branch | 38 ahead, 0 behind; CI running | Review commit by commit, or split; decide the APKs (below) |

Branches: 325 on GitHub. Not classified here; the 28 Nov ledger reviewed 43. Don't bulk-delete: some hold post-merge work (the 28 Nov list and the pasted 30 Nov audit name `feature/federation-jurisdiction-registry` and `tc/12-preservation-fund-r2`, not re-checked).

## Merged since 28 November

| Area | PRs |
|---|---|
| Security | SEC-02 secrets write-only for the runtime role (#290), SEC-03 stream write rules (#292), SEC-04 grants only in the template (#296), SEC-05/06 health audit events without learner ids (#303, #306), DB-01 duplicate migration numbers (#297) |
| Parent App | PARENT-02 child cards (#310), PARENT-03 grades (#308), PARENT-04 schedule (#309), PARENT-06 attendance acknowledgement (#311), PARENT-07 permission slips and forms (#315, #319), PARENT-08 brief (#320), stream passes (#304) |
| Engineering | ENG-04 requirements briefs (#318), ENG-05 roadmap execution (#314), ENG-06 reproduction-first diagnosis (#316) |
| Other | D-01 vehicle inspections (#312), UI-01 and UI-02 (#301, #302), GRAPH-03 (#299), speech designs (#288–#298), homeschool data custody (#305), CI actions (#317) |

## In PR #323 (not yet merged)

| Item | What it does | Migration |
|---|---|---|
| HO-01 follow-ups | A visit stays with its school; the day list is in each learner's read review; two saves don't overwrite each other; saving settings keeps what's left out | 200, 207, 208 |
| Pick-up and custody | Pick-up follows the family's standing; custody reach is the district's minimum, a school may add; adults a guardian added go back for review when the guardian loses standing | 201, 202, 210 |
| Grades | Only an assignment's managers grade; no grade lost on resubmission; co-teachers | 203, 209 |
| Attendance | One current mark per learner per day everywhere (`attendance_current`); a date window for marks and SIS imports; a corrected absence stops waiting for the family | 204 |
| Records | Deletion covers every learner table and their stored files; the export covers every learner table | 205, 206 |
| Time zones | Dates are the school's, family's, private school's or district's own, not UTC's | — |
| District place and clock | Setup asks for a location and time zone; the server clock is checked against a time server | 211 |
| Push | Phones registered per person; Apple and Google senders, or the publisher's relay; generic text only | 212 |
| Connectors | Connector and AI provider requests stop at an absolute deadline | — |
| Design | Sign-in page redesign; `DESIGN.md`; four GUI fixes found with real data | — |
| APKs | Six debug-signed APKs (~370 MB) in `eduos/mobile/apk/32.32.0/` | — |

Tested on the merged tree: 1,995 unit, integration (PostgreSQL 16, runtime role) and browser tests (axe-core) pass, 1 skipped; Flutter 195 pass, analyzer clean. **Decide before merging:** a merge commit puts the APKs in `main`'s history permanently; squash, or remove them from the branch first.

## Still open

- **Guardian custody verification.** EduOS records guardian links and custody restrictions; it doesn't verify legal custody independently, and nothing should say it does.
- **OPS-02** (CI with optional integrations absent) and **OPS-03** (an authorized staging-only scan under a signed scope).
- **PARENT-05** messaging and notification gaps (push lands with #323; device registration needs the publisher's Firebase and Apple setup); **PARENT-06** lunchroom decision; **PARENT-08** slices after P8-1; **PARENT-09** accessibility, device security and release audit.
- **Role apps:** teacher, leadership, transport and facilities workflows need end-to-end acceptance, not only screens and endpoints (from the pasted 30 Nov audit; not re-checked slice by slice).
- **Nurse:** clinical records beyond HO-01 to 03, medication and treatment stay on hold pending clinical governance.

## National release (none of it done)

| Platform | Missing evidence |
|---|---|
| Android | Production signing, Play listing, physical devices (the APKs in #323 are debug-signed) |
| iOS | Signing, provisioning, physical iPhone and iPad, distribution (CI's iOS check is an unsigned Simulator build) |
| Windows, Fire TV, Android TV, Roku | Signed builds, store validation, physical remotes and hardware |
| EDEN school nodes | Supported hardware, WAN loss, failover, handback, recovery |
| Server | Reproducible staging, encrypted backups with a tested restore, rollback, monitoring and alerts, incident exercises, named owners, pilot exit criteria |

## Recommended order

1. **Governance:** the owner applies the Bot1 review and up-to-date rules.
2. **PRs:** #321 merged up to `main` and re-run; #322 reviewed; #323 reviewed (or split) with the APK decision made.
3. **Release foundation:** the production inventory (every app, role, owner, maturity, blocker), then staging, backup and restore, monitoring and rollback evidence.
4. **Parent App:** PARENT-08 slices after P8-1; PARENT-05 gaps; PARENT-09.
5. **Role apps:** end-to-end acceptance for teacher, leadership, transport and facilities.
6. **Pilot:** one named district, trained users, support, measurable exit criteria.
7. Federation, Time Capsule and NOMAD on their own deployment and governance gates.
