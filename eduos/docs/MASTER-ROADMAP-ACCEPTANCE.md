# Master roadmap: acceptance check

This file shows why a roadmap row is **Verified**, or what it still needs. It covers the 45 rows of the [master roadmap](MASTER-ROADMAP.md) that were built but not Verified on 25 December 2026. 25 passed and 20 did not. ATH-07 passed later the same day, once its last piece was merged (#1006), LRN-04 passed after #1022, and LRN-06 and SEC-09 passed after #1050, so 29 rows are Verified here and 16 are not. The 30 rows that were already Verified, and the Partial and Planned rows, were not checked again here.

**Run:** every test named below, apart from ATH-07's, LRN-04's, LRN-06's, SEC-09's and the later TRN-GPS and TRN-ETA evidence in their rows, passed, with none skipped, in the [`ci` run 51685320042](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51685320042) on `main` at `514cea54`. The four integration jobs ran 1,922 tests against real PostgreSQL as the runtime role: 1,922 passed, 0 failed, 0 skipped. The browser smoke ran in the unit job with Chrome and axe required, and the Flutter job ran on Linux.

**ATH-07's run:** its tests passed in the [`ci` run 51714176912](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51714176912) on `main` at `b1226fc9`, which includes #1006. The four integration jobs passed 1,932 tests, with 0 failed and 0 skipped. The browser smoke with axe and the Flutter job passed too.

**LRN-04's run:** the [CI run 51809660075](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51809660075) on `main` at `dd1c2e8b6027` includes #1022. The four integration shards passed 1,934 tests with no failures or skips; the curriculum-unit suite passed in shard 3. The named browser test passed with Chrome and axe in the unit job, and the curriculum test passed in the Linux Flutter job. The optional MarkItDown benchmark remains an idea, not an LRN-04 delivery criterion.

**LRN-06's and SEC-09's run:** their tests passed in the [`ci` run 51883989105](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51883989105) on `main` at `83454bc2`, which includes #1050. That covers the four integration jobs on real PostgreSQL, the browser smoke with axe, and the Flutter job.

## What a row had to show

1. No planned slice is left in the [backlog](MASTER-ROADMAP-PR-BACKLOG.md).
2. Each criterion written for the row, in the roadmap, its acceptance file or its requirements file, has a test on `main`. That includes a real-database test where the wrong role, another school and another district are refused.
3. Each web and phone screen that the row names is opened by a test.
4. The row names nothing else that is still to be done, such as rollout evidence or a person's review.

## Verified in this check

Integration files are in `test/integration/`, Flutter files in `mobile/flutter/test/`. "Browser" is `test/browser/app-smoke.test.js`, where a comment with the row's ID marks its block unless another name is given.

| ID | What the tests prove | Integration | Web | Flutter |
|---|---|---|---|---|
| APP-09 | Loans, holds, notices, the reading log, requests, catalogue import, borrowing rules and insights stay within the school | `library-circulation.test.js`, `route-gaps.test.js` (library policy, requests and intelligence) | Browser (APP-09, LIB-01) | `library_holds_test.dart`, `library_management_test.dart`, `reading_log_test.dart` |
| TRN-01 | Routes and stops are added, changed, reordered and retired with history; the coverage audit gives counts only | `transport-route-editing.test.js`, `transport-stop-editing.test.js`, `transport-coverage-audit.test.js` | Browser | `route_stops_test.dart` |
| TRN-02 | Only an eligible driver is assigned, never during a run; weekly plans are proposed and approved by different people | `transport-driver-assignment.test.js`, `transport-driver-schedules.test.js` | Browser (the controls are shown for each role, not pressed) | `operations_screens_test.dart` |
| TRN-04 | A substitute takes one route for one school day, and the handoff can be ended or revoked | `transport-substitute-handoff.test.js` | Browser (inside the TRN-01 block) | `operations_screens_test.dart`, `staff_screens_test.dart` |
| TRN-06 | Every criterion in [its requirements](TRN-06-TRANSPORTATION-ELIGIBILITY-REQUIREMENTS.md): rules, decisions, the closed home address, guardian requests and the second look | `transport-eligibility.test.js`, `transport-home-address.test.js`, `transport-requests.test.js` | Browser | `bus_eligibility_test.dart` |
| SAFE-08 | Staff verify and families confirm; a changed contact lapses the check; one neutral reminder is sent | `emergency-contact-checks.test.js`, `emergency-contact-check-lapse.test.js`, `emergency-contact-check-reminders.test.js` | Browser | `emergency_contact_check_test.dart` |
| SAFE-10 | Drills are scheduled and completed with evidence; school plans need a second leader's approval | `safety-drill-schedule.test.js`, `safety-school-plans.test.js`, `rls-coverage.test.js` (the drill table's district boundary) | Browser | `safety_drills_screen_test.dart` |
| FED-09 | Every criterion in [its acceptance file](FED-09-ACCEPTANCE.md) | `master-control.test.js` (FED-09), with `test/service-catalog.test.js` | `test/master-control-console.test.js` (FED-09) | No phone screen is planned |
| ATH-03 | Association membership is requested, approved and withdrawn | `athletic-association-memberships.test.js` | Browser | `association_memberships_test.dart` |
| ATH-04 | Groupings and time-bound school placements | `athletic-competition-groupings.test.js` | Browser | `competition_placements_test.dart` |
| ATH-05 | Rulebook editions and approval of local changes | `athletic-rulebooks.test.js` | Browser | `rulebooks_test.dart` |
| ATH-07 | Every criterion in [section 8 of its requirements](ATH-07-PHYSICAL-CLEARANCE-REQUIREMENTS.md): forms and dates, the physical in eligibility, return-to-play holds and steps, who sees only a status, and the notice 30 days before a physical expires. Other districts and the association get `eligible` only | `physical-forms.test.js`, `return-to-play.test.js`, `physical-expiry-notices.test.js`, `activity-operations.test.js`, `sports-eligibility-slips.test.js`, `athletic-challenges.test.js`, `state-association-oversight.test.js` | Browser (ATH-07, ATH-07B), `test/ath07-physical-eligibility.test.js`, `test/ath07-return-to-play.test.js` | `return_to_play_test.dart`, `learner_physical_test.dart`, `athletic_dashboard_test.dart` |
| ATH-08 | Officials' credentials and contest assignments | `athletic-officials.test.js` | Browser | `officials_test.dart` |
| ATH-09 | Seasonal team registration, checked against membership and approved by the district | `athletic-team-registrations.test.js` | Browser | `team_registrations_test.dart` |
| ATH-10 | Contests, results and their confirmation | `athletic-contests.test.js` | Browser | `contests_test.dart` |
| ATH-11 | Qualified entries, district confirmation, championship contests and placements | `athletic-championships.test.js` | Browser | `championships_test.dart` |
| ATH-12 | State qualification, district confirmation and national placements | `athletic-national-championships.test.js` | Browser | `national_championships_test.dart` |
| ATH-15 | Participation and safety counts, with counts under 10 hidden | `athletic-participation-reports.test.js` | Browser | `participation_report_test.dart` |
| LRN-02 | Every criterion in [its acceptance file](LRN-02-ACCEPTANCE.md) | `state-standards-mapping.test.js` | Browser | `state_standards_test.dart` |
| LRN-03 | Every criterion in [its acceptance file](LRN-03-ACCEPTANCE.md) | `course-curriculum-alignments.test.js` | Browser | `course_coverage_test.dart` |
| LRN-04 | Draft, submit, school review and independent district publication; versions, standards, syllabus/outline policy, reviewed lesson handoff and cross-role/school/district denials | `curriculum-units.test.js` | Browser (LRN-04 curriculum units open from Courses for staff, not pupils; #1022) | `teacher_screens_test.dart` (courses: a teacher sends a curriculum unit for review and can't publish) |
| LRN-05 | Every criterion in [its acceptance file](LRN-05-ACCEPTANCE.md) | `assessment-bank.test.js` | Browser | `question_bank_test.dart` |
| LRN-06 | Every criterion in [section 8 of its requirements](LRN-06-DIFFERENTIATED-INSTRUCTION-REQUIREMENTS.md), with a learner's extra time on their own version of a timed quiz | `lrn06-course-groups.test.js`, `lrn06-followups.test.js` | Browser (LRN-06) | `course_groups_test.dart` |
| LRN-08 | Every criterion in [its acceptance file](LRN-08-ACCEPTANCE.md) | `intervention-progress.test.js` | Browser | `support_plan_measures_test.dart` |
| LRN-13 | The contract and retention rules in [its acceptance file](LRN-13-ACCEPTANCE.md) | `continuing-education.test.js` | Browser | `continuing_education_test.dart` |
| FIN-02 | Budgets are drafted, submitted and decided by different people | `school-budgets.test.js` | Browser, `test/web-school-budgets.test.js` | `school_budgets_screen_test.dart` |
| FIN-04 | A school purchase order needs an approved budget line, and only those allowed see the line | `purchase-budget-lines.test.js`, `purchase-requests.test.js` | Browser (OPS-07) | `purchasing_screen_test.dart` |
| FIN-11 | Awards need a separate approver, and spending stays within the active award | `grants.test.js` | Browser (Grants tab), `test/web-grants.test.js` | `grants_screen_test.dart` |
| SEC-09 | Every requirement in [section 8 of its plan](SEC-09-QUANTUM-SAFE-REQUIREMENTS.md): both signatures needed, older files still open and say so, sealed packages need both keys, upgrades keep data | `master-control.test.js`, `policy-bundles.test.js`, `history-import.test.js`, `approved-storage.test.js`, `association-attestations.test.js`, `eden-decn.test.js`, `key-rotation.test.js`, `wallet.test.js`, `viewer-passkeys.test.js`, `upgrade-path.test.js`, with the unit tests `key-ring`, `policy-bundle`, `exchange`, `history-transfer`, `portfolio-package`, `portfolio-file`, `eden-crypto-32700` and `webauthn` | Browser (older signature on a teacher's package and on an incoming history file) | The CI step that connects the app's own HTTP client to a server accepting only quantum-safe key exchange |

### Documented gaps in these rows

These steps work through the API and have no screen, or have one on the web only. No criterion asks for the missing screen, so the row is Verified with the gap written down.

- **ATH-07:** uploading a physical form and lifting a hold are on the web only. Two staff recording a physical at the same moment has no test of its own; records are only ever added, and the tests show that the latest one counts.
- **ATH-08:** linking an official to a staff account has no screen.
- **ATH-09:** naming the head coach has no screen.
- **ATH-10:** naming a registered opponent and marking a championship game have no screen.
- **ATH-11:** scheduling a championship game has no screen.
- **LRN-06:** a version's own quiz questions and new assignments are on the web only.
- **LRN-08:** adding and retiring a measure is on the web only.
- **LRN-13:** the catalogue and recording other people's credits are on the web only.
- **SEC-09:** the words "signed with the older method" are on the web only, because the phone app has no screen for signed history files or teacher packages.

## Not Verified, and why

| ID | What is missing |
|---|---|
| APP-13 | **Backlog review left.** The named work-order open → assign → close test, with role/school/district refusals, is now on main (#1021): [`school-operations-authz.test.js`](../test/integration/school-operations-authz.test.js), [CI shard 3 on `dd1c2e8b`](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51809660075/job/160171520312). The facilities project-tracking gap review and local equipment decision gates remain in the backlog. Do not advance the full application to Verified until the planned scope is reconciled. |
| LRN-01 | **Review left.** The district's review of the resource manifest (#886) and its checksums are outstanding. The criteria in its acceptance file pass. |
| APP-08, OPS-14 | **Rollout evidence.** `counselor-interventions.test.js` passes. |
| APP-15, OPS-02 | **Rollout evidence.** `substitute-coverage.test.js` and `coverage-submit-handoff.test.js` pass. |
| OPS-07 | **Rollout evidence**, and an end-to-end check with separate people. `purchase-requests.test.js` passes. |
| OPS-08 | **Operational acceptance.** `school-supply-requests.test.js` passes. |
| OPS-09 | **Rollout evidence.** `meal-service.test.js` passes. |
| OPS-12, FIN-08 | **Rollout evidence.** `event-tickets-paid-streams.test.js` and `commerce.test.js` pass. |
| TRN-08, SAFE-07 | **Rollout evidence.** `reunification-handoff.test.js` and `dismissal-crew.test.js` pass. |
| TRN-GPS | **Implemented phone sharing; not Verified.** [#992](https://github.com/topking80/EDUOS-REPO-001/pull/992), [#1005](https://github.com/topking80/EDUOS-REPO-001/pull/1005), [#1010](https://github.com/topking80/EDUOS-REPO-001/pull/1010) and [#1045](https://github.com/topking80/EDUOS-REPO-001/pull/1045) are merged. Main `a85029994e44a07045d5513278a3854b5e893234`, [CI 51958010348](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348): [shard 4](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348/job/160644647667) passed all seven named runtime-role cases, including assigned phone only, no family read, malformed/unauthorized requests, cross-run/direct SQL boundaries, past-day refusal, three-hour refusal and completion clearing. [Unit job](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348/job/160644647654) passed the three foreground-only static checks. [Flutter job](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348/job/160644647732) passed `bus_location_sharing_test.dart` cases including start, finish, server refusal, substitute refusal, permission decline, no-signal drop/no queue, screen/lock pause, and phone/server three-hour limits (740 passed, two unrelated skips overall). The conditional iOS simulator job was skipped. These are synthetic runtime and fake-location widget/static checks, not physical-device proof. [Requirements section 13](TRN-GPS-DRIVER-SHARING-REQUIREMENTS.md#13-what-cant-be-verified-without-a-real-device): real Android/iOS permission/lock behavior, movement accuracy, battery, store review and operational acceptance remain; any location change still requires separate owner review. No live rider, position or deployment evidence. |
| TRN-ETA | **Implemented screens; not Verified.** [#1015](https://github.com/topking80/EDUOS-REPO-001/pull/1015), [#1016](https://github.com/topking80/EDUOS-REPO-001/pull/1016) and [#1043](https://github.com/topking80/EDUOS-REPO-001/pull/1043) are merged; [requirements step 3](TRN-GPS-DRIVER-SHARING-REQUIREMENTS.md#owners-answers-24-december-2026). Main `a85029994e44a07045d5513278a3854b5e893234`, [CI 51958010348](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348): [shard 1](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348/job/160644647632) passed all four named arrival-alert runtime-role cases (scoped opted-in notices, duplicate/retry, input and role refusals, retention and distance-only read); [shard 2](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348/job/160644647594) passed both named stop-location editor/history cases including direct SQL denial; [unit/browser job](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348/job/160644647654) passed the required headless Chrome/axe all-role smoke, whose TRN-ETA and TRN-01 blocks test preset save/clear/refusal and typed stop forms; [Flutter job](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51958010348/job/160644647732) passed with the named preset, stop-editor and parent-preference tests (740 passed, two unrelated skips). Native real-device and operational delivery evidence are not verified; separate owner review and backlog reconciliation remain. No live provider, real rider, coordinate or deployment claims. |
| COX-01 | **Work left.** It is a first web slice, tracked in the [COX and DIR roadmap](COX-DIR-ROADMAP.md), which has no Verified status. `classroom-exchange.test.js` passes. |

The eleven rows that wait only for rollout evidence or operational acceptance need a real deployment. More tests in this repository would not move them.

## What this check does not cover

- iOS and Windows builds, real devices, real payment or message providers, and a live deployment. The `ios-simulator` job was skipped in this run.
- The security of the features beyond what their tests assert. This is a check of evidence, not a new review or a compliance claim.
- The twelve Partial rows of the [Time Capsule roadmap](../../docs/STUDENT-HISTORY-TIME-CAPSULE-PR-ROADMAP.md). Each names work that is left, so none could be Verified; whether that list is current was not checked.
