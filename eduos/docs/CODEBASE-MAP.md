# EduOS codebase map

A plain-language map of what each part of the repository does and how the parts connect, for people and
coding agents who are new to the code. Checked against `main` at `bd9eeb8` (package version 37.7.4) on
12 December 2026. Counts drift as work merges; the folders and the order of checks change rarely.
`AGENTS.md` asks every pull request that adds, moves or removes a part described here to update this map in
the same pull request.

The working rules are in [`AGENTS.md`](../../AGENTS.md) and the UI rules in [`DESIGN.md`](../../DESIGN.md).
Read those before changing anything.

## The big picture

See the [INF-14 internal review preparation](INF-14-ARCHITECTURE-DEPENDENCY-REVIEW.md) for trust boundaries, dependency counts and questions for the independent reviewer.

EduOS is one API server and one PostgreSQL database, with three apps on top: the web app, the Flutter phone
and desktop app, and a Roku TV channel. Everything that runs lives in `eduos/`. It serves three kinds of
school through one sign-in: districts, homeschool families and private schools. The database keeps each one
apart. People outside all three (a grandparent watching a school stream) get a viewer account (WATCH-01,
`src/viewer-auth.js`): they sign in with Google, Apple or Microsoft, or a passkey (`src/webauthn.js`), at `/watch/`, and a viewer
session reaches only `/api/viewer`. A viewer buys stream passes through the district's own checkout (`src/viewer-passes.js`, db/350) and watches with it through the district's own stream gate (`src/viewer-watch.js`, db/351), both from the same `/watch/` page. The phone app signs a viewer in through the system browser and a single-use handoff (db/354), then shows the same events, passes and Watch in `mobile/flutter/lib/ui/viewer_home_screen.dart`. When the district connects Mux, the stream gate's answer carries Mux's signed playback address (`src/stream-playback.js`, db/356), for families and viewers alike, and the web pages play it in the browser's own video player, the phone app with `video_player` (`mobile/flutter/lib/ui/stream_player.dart`). A principal flags students the stream crew must blur or keep off camera by hand (db/360); EduOS never looks at faces. After the event, the principal can offer the service's recording of it (db/361); it is watched with the same passes through the same gate until withdrawn or its last day, from Recorded shows on `/watch/`, the family Tickets page and both phone screens. Pass holders give a show 1 to 5 stars (db/365), from `/watch/`, the family Tickets page and both phone screens; viewers see averages and New and Popular lists. A principal names refund helpers who ask for a viewer's refund, which the principal confirms (db/368).

| Part | Where | What it does |
| --- | --- | --- |
| API server | `eduos/src/` | Node 24 and Express 5. Signs people in, checks roles, reads and writes the database |
| Database | `eduos/db/` | Numbered PostgreSQL migrations plus the grants template |
| Web app | `eduos/public/app/` | Plain JavaScript, installable on a phone at `/app/`; includes artwork-backed state/territory picker, territory home and Select a District screens (sheets 132-144) routed to closest real pages |
| Flutter app | `eduos/mobile/flutter/` | Native app for Android, iOS and Windows |
| Artwork design references | `eduos/artwork/chatgpt-library/`, `eduos/artwork/batch-e/` | Existing source sheets and proposed editable artwork designs; [Batch E registry](../artwork/batch-e/ART-ROADMAP.md). Reference-only, not runtime screens. |
| Synthetic browser evidence | [ENG-06 screenshot index](screen-evidence/2026-12-28/README.md) | Original web captures grouped by CI run, with dimensions and checksums. |
| Roku channel | `eduos/clients/roku/` | Look-only TV app for Time Capsules |
| School node (EDEN) | `eduos/src/eden/`, `eduos/deploy/school-node/` | A full EduOS for one school that keeps working offline |
| Manual local checks | `eduos/scripts/local_checks.py` | [Linux web, Flutter and Android development checks](../README.md#local-checks-on-a-shared-linux-development-machine-hive-05b) with resource checks and timing. |
| Coding server installer | `eduos/deploy/coding-server/` | Builds the USB image for the machine EduOS is coded on; offline payload manifest, repository bundle, preflight, locked npm cache rehearsal, durable local task queue, local AI model (`offline-model.sh`, `edos-model.service`) and offline coding agent (`offline-worker.py`, `edos-agent.service`); read-only BIOS maintenance evidence (`bios-maintenance.js`); made-up data only |
| Master Control | `eduos/src/master-control/` | Separate server that runs the federation across districts |
| Private staging | `eduos/docker-compose.staging.yml`, `eduos/scripts/private-staging-preflight.js` | Opt-in loopback-only synthetic rehearsal; optional Keycloak test sign-in (`docker-compose.staging-idp.yml`, `deploy/staging-idp/`), checked by the `staging-signin` CI job; [operator guide](PRIVATE-STAGING.md) |
| School device OS | `eduos/edge-platform/eduos/` | Fedora CoreOS-based OS for school devices: enrollment, update and health agents |
| Tests and CI | `eduos/test/`, `.github/workflows/` | Unit, integration on real PostgreSQL, browser, Flutter and security checks |
| Rules and plans | `AGENTS.md`, `DESIGN.md`, `eduos/docs/`, `skills/`, `agent-skills/` with `.agent/skills/`, `.cursor/skills/verify-eduos/` | How work is done and what comes next |

## How a request moves through the parts

Every request is checked in the server, then again in the database.

```mermaid
flowchart LR
  subgraph Apps
    WEB[Web app<br/>public/app/app.js]
    FLU[Flutter app<br/>mobile/flutter]
    ROKU[Roku channel<br/>clients/roku]
  end
  subgraph API["API server (src/server.js)"]
    S1[Edge checks<br/>headers, body size, IP limits] --> S2[Sign-in<br/>requireSession sets req.actor]
    S2 --> S3[CSRF and account limits<br/>on every change]
    S3 --> S4[Permission check<br/>policy.js: role and school]
    S4 --> S5[Route handler<br/>*-routes.js]
  end
  subgraph DB["PostgreSQL (db/)"]
    D1[Tenant context<br/>withTenantTransaction sets app.district_id] --> D2[Runtime role<br/>not the table owner]
    D2 --> D3[Row policies<br/>tenant_isolation on every district table]
    D3 --> D4[Tables]
  end
  WEB --> S1
  FLU --> S1
  ROKU --> S1
  S5 --> D1
  EDEN[School node EDEN<br/>full EduOS for one school,<br/>sends only aggregate counts up] -- sync --> API
  MC[Master Control<br/>own server and database,<br/>signed policy bundles] --> API
```

A tap in any app reaches the server, passes sign-in, CSRF and the role check, and only then reaches a route.
The route opens a tenant transaction, and PostgreSQL checks the same request again with its row policies
before any row comes back.

## The API server

The server is one Express app started from `src/server.js`. It loads about 130 route files named
`*-routes.js` and registers about 1,050 `/api` addresses. It has eight dependencies: express, pg, helmet,
compression, express-rate-limit, jose, qrcode and sharp.

Every request passes the same layers in `server.js` before any route runs:

1. Security headers and the content security policy (`helmet`, `src/csp.js`).
2. Metrics, compression and a size limit on the request body.
3. A request id and a no-store cache header on `/api`, `/auth` and `/lti`.
4. Rate limits per network address and per account.

Then each route adds its own checks, in this order:

- **Sign-in:** `requireSession` in `src/auth.js` finds the session and sets `req.actor` (user, role, district,
  school). It tries district, homeschool family, private school and then viewer sessions (`viewer_sessions`,
  db/336); a session guard keeps each kind to its own routes.
- **CSRF:** `requireCsrf` on every change.
- **Per-account limits:** limiters keyed on `req.actor`, which only work after sign-in
  (`test/limiter-order.test.js` guards this).
- **Permission:** `requirePermission(resource, action)` and `requireSchoolScope` in `src/policy.js`.

`src/policy.js` lists what each of the 19 roles may do: superintendent, IT admin, chief of staff, principal,
vice principal, teacher, coach, counselor, nurse, librarian, school secretary, SRO, bus driver, maintenance,
lunch staff, volunteer, athletic trainer, parent and pupil. The volunteer and the athletic trainer are closed
by default in the database (db/259, db/347). A vice principal acts with the principal's authority
(`authorityRole` in `src/auth.js`).
The district office’s existing `/api/cos/overview` also derives a read-only Morning Brief in `src/school-morning-brief.js`; it adds no permissions.

Handlers share helpers from `src/role-app-util.js`: input checks (`validId`, `cleanText`), `audit`, `one`,
`rows` and `HttpError`.

| Folder in `src/` | What it holds |
| --- | --- |
| `ai/` | The AI gateway; outside AI is off unless the district allows it |
| `christie/` | The Christie tutor, approved content only |
| `agent-day-closeout.js` | Pure ENG-06 school-agent end-of-day review model; no runtime scheduler, persistence or dispatch |
| `integrations/` | SIS sync: OneRoster, PowerSchool, Ed-Fi, Canvas, a scheduler |
| `commerce/`, `wallet/`, `marketplace/` | Payments, credentials wallet, app catalog |
| `sports-adapters/` | Links to outside sports systems |
| `federation/` | Signing and checks shared by districts and Master Control: policy bundles, exchange reports, the district directory, the key ring |
| `eden/` | The offline school node and its district hub |
| `master-control/` | The federation server (runs on its own) |
| `locales/` | Translations |

`athletic-official-routes.js` handles district credentials and assignments to existing sports events.
Migration `299_ath08_officials.sql` enforces approval rules and keeps assignment history.
`athletic-rulebook-routes.js` handles district rulebook editions and local modifications.
Migration `300_ath05_rulebooks.sql` enforces edition periods and preserves approval and withdrawal history.
`athletic-team-registration-routes.js` handles seasonal association registrations for existing school sport teams.
Migration `301_ath09_team_registrations.sql` checks membership coverage and preserves registration history.
`athletic-contest-routes.js` handles sanctioned schedules, reports, verification and corrections.
Migration `302_ath10_contest_results.sql` links contests to existing sport events and preserves result history separately from the school scoreboard.
`athletic-championship-routes.js` handles state championships, school entries and final placements.
Migration `303_ath11_state_championships.sql` enforces qualification, district confirmation and links to sanctioned contests.
`athletic-national-championship-routes.js` handles published national championships, school entries and final placements.
Migration `304_ath12_national_championships.sql` checks ATH-11 qualification, active staff membership and entry limits.
`sports-eligibility.js` decides each athlete's eligibility by district rule on every read (`sports-eligibility-routes.js`, the coach workspace, association attestations and both roster senders use it). Migration `364_ath07_physical_in_eligibility.sql` (ATH-07 slice 1) adds the superintendent's physical rule (block, warn or off) and physical length to `sports_eligibility_policy` and the latest physical clearance dates to `eduos_sports_eligibility_inputs()`; a missing or expired physical is a "Current physical" reason or warning, and leaves the district only as `eligible: false`.

ATH-07 slice 2 (`370_ath07_trainer_recorder_auth.sql`) scopes clearance recording to active school nurses and trainers. `activity-operations-routes.js` uses definer functions for the school sports list, team and student status, and recording. Trainers can access only active athletes on published sports teams. `sports-eligibility-routes.js` accepts an optional annual cutoff for new clearances.

ATH-07 slice 3 (`373_ath07c_physical_form_files.sql`) keeps scanned forms and one-use links in definer-only Health Office tables. `activity-operations-routes.js` handles upload, review and logged download. `health-office-routes.js` sets retention. The feature sweep in `retention.js` commits purges before draining `storage_deletions`.

ATH-07 slice 4 (`384_ath07d_return_to_play_holds.sql`) keeps return-to-play holds, concussion steps and clearance notes in definer-only Health Office tables. `activity-operations-routes.js` places, reads, steps and lifts holds (the lift reuses slice 3's scan and storage path) and sends the plain notices; `health-office-routes.js` sets the district's steps and credentials; `sports-eligibility.js` counts an open hold as "Not medically cleared".

ATH-07 slice 5 (Flutter): `mobile/flutter/lib/ui/screens/activity_ops_screens.dart` holds the team physicals list (the coach's "Removed from play"), the nurse's and trainer's team list and `ReturnToPlayScreen` (place a hold, record a step; lifting is web only), and the guardian's `SportsClearanceCard`, shown in Health office, Traveling teams and Family Forms.
`athletic-challenge-routes.js` handles open challenges and games with other districts on the same deployment (ATH-14 part B); `federation/challenge.js` signs and checks each message between districts.
Migration `345_ath14b_cross_district_challenges.sql` keeps each district's challenges and games under its own RLS, delivers signed messages only between opted-in districts and holds no student data. Migration `421_ath14b_game_scores.sql` adds the host's verified game score as one more signed message (`game_score`) and the nightly purge of closed challenges (`eduos_retention_feature_athletic_exchange`).
Migration `346_ath14b_cross_district_rosters.sql` (slice 3) adds the superintendent's eligibility-sharing switch and the latest roster another district sent for an agreed game, each athlete as only `name` and `eligible`, readable by the receiving school's athletic director alone; `POST`/`GET /api/athletics/cross-district-games/:id/roster` send and read it.
`district-sports-slip-routes.js` and `athletic-medical-card-routes.js` handle ATH-14 part C. Migration `347_ath14c_athletic_trainer_role.sql` adds the `athletic_trainer` school role, closed by default; `348_ath14c_district_sports_slips.sql` holds the superintendent's season district sports slip and each guardian's signature per child (definer-only), and `372_sports_slip_signing_verification.sql` makes a guardian's yes carry a SIGN-01 fresh sign-in proof (signing kind `district_sports_slip`; declining needs none); `349_ath14c_traveling_medical_cards.sql` lets the traveling school's nurse or trainer send the HO-02 action card's four plain fields (signed kind `medical_card`) for an agreed game, only for athletes with a signed slip, to the host athletic director and the trainer that director assigns, deleted the day after the game unless marked treated, then when the home nurse marks the log updated. `353_ath14c_home_athlete_cards.sql` lets a trainer read the same four fields of its own school's athletes' shared cards (active sports rosters there, active trainer membership; `GET /api/athletics/medical-cards/home`, logged).

`state-association-routes.js` handles ATH-14 state association accounts (slice 1). Migration `355_ath14_state_associations.sql` keeps associations (UIL, TAPPS...) outside every district tenant in owner-only tables reached only through `eduos_state_association*` definers: a district's superintendent or district IT proposes one (`/api/district/associations`) and vouches, the third district's vouch or `scripts/activate-state-association.js` (run as the owner) activates it, its staff are viewer accounts under `/api/viewer/associations` (admin group: page, titles mapped to the fixed role groups, staff invites, district chairs), and the public page (`/api/associations/:id`) shows a contact only once that person turns it on. No student data.

Slice 2 (`357_ath14_association_oversight.sql`, the same routes file and `athletic-challenge-routes.js`) adds state-overseen games: the superintendent links the district to active associations (`/api/district/association-links`, district-tenant `district_association_links`; unlinking deletes the association's copies of that district's rosters at once), the host school's athletic director marks a scheduled game between districts overseen by an association both link to (`/api/athletics/cross-district-games/:id/oversight`, `overseen_by` on both game rows), and each side's athletic director sends its own team's roster (`.../send-association-roster`) as the signed kind `association_roster`: each athlete exactly name, school, grade and eligible, only athletes whose guardian granted the district sports slip (db/348), pending ones left out. The association keeps them in owner-only `state_association_games` and `state_association_rosters`; its Eligibility and admin groups read them (`/api/viewer/associations/:id/overseen-games`), and `eduos_retention_feature_association_rosters` deletes them the day after the game.

Slice 3 (`359_ath14_association_officials.sql`, the same two routes files and `federation/challenge.js`) adds playoff officials: the host's oversight mark takes `playoff` (default false; `playoff` on both game rows and on `state_association_games`), the association's Officials and admin groups keep its officials in owner-only `state_association_officials` (`/api/viewer/associations/:id/officials`, retire with a reason) and assign active officials certified on the game day to the playoff games it oversees (`.../playoff-games`, `.../playoff-games/:gameRef/assignments`, remove with a reason; owner-only `state_association_official_assignments`). Each change goes to both districts as the signed kind `association_official` (game, official's name, role, assigned or removed), kept in each district's definer-only `athletic_association_officials_received` and read by either side's athletic director, principal or superintendent (`/api/athletics/cross-district-games/:id/association-officials`). On such a game the ATH-08 assignment guard refuses the district's own request or approval for its contest (`playoff_officials_by_association`, via `eduos_official_contest_playoff`). Assignments and both copies go with the association's game (unlink, or the day-after-game purge).

ATH-13 sanctions, slice 1 (`369_ath13_association_sanctions.sql`, `state-association-routes.js`, `athletic-contest-routes.js` and `federation/challenge.js`): the superintendent sends the signed `association_members` list for a link (`POST /api/district/association-links/:associationId/members`: member schools, sports and teams, names only, kept in owner-only `state_association_members`; unlinking deletes it). The association's athletics and admin groups issue, amend (a new version), rescind and close sanctions and mark fines (`/api/viewer/associations/:id/sanctions...`; owner-only `state_association_sanctions` with append-only versions and events); each change goes to the district as the signed kind `association_sanction`, kept in definer-only `athletic_sanctions_received` and append-only `athletic_sanction_messages_received`, with in-app notices naming only the school. `GET /api/athletics/association-notices` answers the superintendent, the school's principal and athletic director, and the named coach. An ATH-10 correction may carry `sanctionRef` (`athletic_contest_results.sanction_ref`, checked by `eduos_athletic_contest_result_sanction_guard`). Record only: nothing changes eligibility or entries.
ATH-13 appeals, slice 2 (`383_ath13_sanction_appeals.sql`, the same routes file and `federation/challenge.js`): the superintendent or the sanctioned school's principal files an appeal on the current version by its appeal date (`POST /api/athletics/association-notices/:sanctionRef/appeal`) and withdraws it (`.../appeal/withdraw`), signed as the kind `association_appeal`; the association's athletics and admin groups set the hearing date and only its admin group, never the version's issuer, decides (`/api/viewer/associations/:id/appeals/:appealId/hearing` and `/decide`), signed back as `association_appeal_update`. A decision applies through slice 1's amend or rescind definer; `eduos_state_association_sanction_amend` takes the superseded appeal's message too. Kept in district-tenant definer-only `athletic_sanction_appeals` and append-only `athletic_sanction_appeal_messages`, and owner-only `state_association_sanction_appeals` and append-only `state_association_sanction_appeal_events`.
Lesson Studio keeps original classroom samples in `public/app/lesson-media/`. The offline exporter `scripts/export-lesson-motion.js` builds the `motion-sample/` bundle. The developer-only `scripts/plan-lesson-shots.js` plans bounded local shot dependencies and byte-checked reuse candidates; it does not render or publish. See [offline authoring](../scripts/lesson-media/README.md). Python tools are not used at runtime. The local-only MSW-01 script `scripts/verify-mascot-preview.js` checks a bounded fictional Rule 00 scene and optionally emits one static placeholder SVG for human review by beat or by exposure frame with explicit hold counts (MSW-17). It cannot approve artwork or publication. Teacher-reviewed text and editable RTF downloads share the same content projection in `public/app/lesson-export.js`; teacher-only source collections contain citations and reuse notes, not imported source content.

Classroom Exchange (COX-01): `src/classroom-exchange-routes.js`, `db/358_classroom_exchange.sql`, `db/378_cox_saved.sql` (account favorites and saved searches), `db/387_cox07_asset_release.sql` (school release decisions), and the teacher, principal and superintendent browser views in `public/app/app.js`. Separate from vendor apps in `marketplace-routes.js`. Free physical lots are local to opted-in schools by default. Cross-district exchange requires both schools to opt in and uses fixed resource labels, never local titles or student information. See [COX-01](COX-01-CLASSROOM-EXCHANGE.md).
`athletic-participation-report-routes.js` reads existing athletics records under runtime RLS and returns school and district aggregates with participant suppression.
`learning-standards-mapping-routes.js` handles state standards sets, independent mapping approval and district coverage.
Migration `305_lrn02_state_standards_mapping.sql` links the state catalog to the district catalog from migration 014.

`learning-resource-routes.js` handles the resource catalog, independent alignment review and resource lookup by state standard.
Migration `377_lrn01_resource_manifest.sql` stores original proposals on catalog rows. `resource-manifest.js` validates the shipped `social-studies.json` before import.
Migration `306_lrn01_resource_standard_alignments.sql` links catalog resources from migration 171 to district learning standards.

`course-curriculum-alignment-routes.js` handles course targets and reports state standard coverage from published lessons and published or closed assignments.
Migration `307_lrn03_course_curriculum_alignments.sql` links courses to state standards sets and preserves independent approval and retirement history.

`curriculum-unit-routes.js` handles course curriculum units: course managers write drafts, the school's principal can review or send them back, and the district curriculum lead has the final say: only they publish or retire, and publishing a new version retires the old one.
Lesson Studio's reviewed preview posts to the course's `curriculum-units/from-lesson` route. `src/lesson-handoff.js` validates the snapshot and uses the teacher text exporter to create an ordinary curriculum draft. Checkpoints stay in the browser. During the same working session, the teacher can re-preview and confirm a revision-checked PATCH to `/api/learning/curriculum-units/:id/from-lesson` for that same draft. Student exports remain separate; a stale or submitted draft must be handled through Curriculum. Teacher-only book discovery in `public/app/lesson-book-discovery.js` builds public catalog navigation links locally and attaches canonical edition/item citations only after explicit teacher review; it fetches no books or external data, records no student information, and does not authorize copying or publication.

Optional, nonsensitive Creative Practice Labs live under `public/app/creative-practice-lab.html` (`?lab=timeline`, `?lab=rive`, `?lab=unity`, `?lab=effects`), with `creative-practice-lab.js`, `creative-practice-model.js`, `creative-effects-model.js`, and `creative-practice-lab.css`. The teacher-only Lesson Studio links to these separate, client-only exercises. The effects lab has explicit local sprite-sheet PNG and frame JSON downloads. They use no API, account, student state store, native renderer, or external service. Native setup and gated next slices are documented in [Creative Practice Labs](CREATIVE-PRACTICE-LABS.md).

Migrations `332_lrn04_curriculum_units.sql`, `334_lrn04_principal_curriculum_publishing.sql` `335_lrn04_curriculum_unit_standards.sql` (standards tags from the course's approved LRN-03 sets) and `341_lrn04_curriculum_syllabus_outlines.sql` (a syllabus or unit outline is enough unless the district asks for full units) keep every version, block deletes and edits after submission, and require a publisher other than the author.
The web app's `VIEWS.curriculum` and the Flutter `curriculum_screen.dart` open from each course card: authors write units, tag them with standards from the course's approved sets and send them for review, principals approve them for the district, and the district publishes or retires them.

`assessment-bank-routes.js` handles district assessment item review and copying approved items into managed quizzes.
Migration `309_lrn05_assessment_item_bank.sql` retains item history and links quiz copies to their source.

`course-group-routes.js` (LRN-06 slice 1) handles course groups and assignment versions: the course's teacher names groups and places enrolled learners by hand, one group per learner per course (`/api/learning/courses/:id/groups`, `/api/learning/groups/:id`, `/api/learning/groups/:id/members`), and the assignment's managers give an assignment a version per group with its own instructions, due date or quiz questions (`/api/learning/assignments/:id/versions`, `/api/learning/versions/:id`); input checks are in `course-groups.js`. Slice 2 draws them on the web and slice 3 in Flutter: see the web app's course and assignment screens and the Flutter app below.
Migration `374_lrn06_course_groups.sql` adds `course_groups`, `course_group_members` and `assignment_versions` (staff-only reads), a version column on quiz questions, submissions and attempts (stamped by a trigger with the version the work was made on), and `eduos_learner_version_of`, through which every learner and family read in `learning-routes.js`, `learning-service.js`, `server.js` and `home-routes.js` shows only the learner's own version. Learners and families never get a group, its name or its id. Migration `376_lrn06_followups.sql` adds `eduos_course_version_dues`, which gives `courseGradeData` (the gradebook and progress) every learner's own version due dates for a course in one query.

`counselor-interventions-routes.js` handles MTSS teams, referrals, support plans, session logs and progress monitoring.
Migration `310_lrn08_intervention_progress_monitoring.sql` links measurable goals and dated observations to the plans from migration 219.

`support-request-routes.js` (HD-02) holds a person's own Help Desk requests and replies (`/api/support/requests`) and the staff queue that answers them (`/api/support/queue`), text only and with no screens yet. Migration `375_hd02_support_requests.sql` limits both tables to the requester in the school context the request was made in; `380_hd04_support_queue.sql` adds the queue: the school's leads work their school's requests, and the district sees its own staff's and those a school escalates. `381_hd05_support_notices.sql` adds the `support` notice kind; notices carry no request text.

`cte-program-routes.js` handles district CTE programs, their ordered course sequences and student participation.
Migration `311_lrn10_cte_programs_of_study.sql` links programs to existing courses and preserves publication and retirement history.
Migration `312_lrn10_cte_student_participation.sql` retains school-scoped participation and counts sequenced courses with posted final grades.

`reading-proficiency-routes.js` handles district reading screeners, benchmark bands and school-scoped screening results.
Migration `314_lrn09_reading_proficiency_programs.sql` derives the band from the recorded score and retains voided results.
`readiness-routes.js` handles district readiness milestones and school-scoped factual completion records.
Migration `315_lrn11_college_career_readiness.sql` enforces milestone lifecycle, grade eligibility and void-once history.
`workforce-credential-routes.js` handles the district workforce credential catalog and school-scoped student attainments.
Migration `316_lrn12_workforce_credentials.sql` enforces catalog lifecycle, student scope and void-once history.
`continuing-education-routes.js` handles the district staff continuing-education catalog, completion records and credit totals.
Migration `317_lrn13_continuing_education.sql` enforces district staff scope, catalog lifecycle and retained void history.

`school-budget-routes.js` handles per-school fiscal-year budgets, their lines, submission and district
approval, plus OPS-15's read-only district budget report for one fiscal year (district superintendent only)
and FIN-05's read-only accounts-payable aging report and CSV export (open vendor invoices by age, scoped by
forced RLS to the caller's district and school).
`private-school-finance-routes.js` reports tuition receivables by billing account for private-school finance
and school administrators. Both aging reports share date checks, buckets and currency totals in `invoice-aging.js`.
`private-school-employee-routes.js` and `db/329_hsp10_employee_records.sql` (HSP-10 slice 1) keep private-school employee
credentials, contracts and onboarding and offboarding steps for the school administrator and HR representatives, and each staff
member's own record. In `public/app/app.js` (slice 2), `psEmployees()` adds the managers' Staff records card and every staff
member's My record card to the private-school view; in the Flutter app (slice 3), `private_school_employees_screen.dart` adds
the same Staff records and My record screens, reached from a staff member's private-school Home.
`db/397_hsp10_private_school_notices.sql` adds the private school's in-app notices (`ps_notices`, each readable only by the
membership it is addressed to, deleted after 90 days); `GET /api/private-school/notices` and `POST /api/private-school/notices/:id/read`
are in `private-school-employee-routes.js`. The private-school Home shows them in a Notices card: `psNoticesCard()` in
`public/app/app.js` and `PsNoticesEntry` in `private_school_employees_screen.dart`.
School groups (HSP-03b, `private-school-operator-routes.js`) show on a private-school administrator's Home: `psGroupsCard()` in
`public/app/app.js` and `SchoolGroupsCard` in the Flutter app's `private_school_groups_card.dart`. The group's owner adds and
removes its people there (`db/428`); an invitation link is accepted on the web.
Migration `320_fin02_school_budgets.sql` keeps budgets school-scoped, refuses self-approval and locks approved lines.
`purchase-request-routes.js` handles FIN-13-backed purchasing requests and, with migration
`321_fin04_purchase_budget_lines.sql`, links each request to one approved same-school budget line under a
database lock so purchases cannot exceed the line's remaining amount. Migration
`323_fin04_require_budget_line.sql` refuses to issue a school purchase order without that link (the route
returns 409 `purchase_order_requires_budget_line`; district-level requests have no school budget to link and
stay exempt), and lets an already approved, still unlinked request be linked while it has no order.
Migration
`322_fin05_vendor_invoices.sql` and the same route file record accounts-payable vendor invoices against an
issued purchase order, creating the matching FIN-13 `vendor_payment` action and refusing invoices whose
live total exceeds the order total.
Migration `379_fin05_purchase_order_receipts.sql` adds line receipts and reasoned reversals. The same routes
report net received value and invoice coverage without changing FIN-13 decisions.
`grants-routes.js` and `330_fin11_grants_administration.sql` handle district and school grants,
independent approval, expenditure limits and closure. The Grants tab in `public/app/app.js`
and `mobile/flutter/lib/ui/screens/grants_screen.dart` uses those routes for school and district leaders.
`district-page-routes.js` and `333_district_page_links.sql` keep the district's and each school's own official
web pages (home page, calendar, athletics, board meetings, enrollment, report card). Everyone in the district
reads them; the superintendent sets the district's and any school's, a principal only their own school's. Only
https addresses that staff type are kept; replacing or removing a link retires it. The reader's own district is
listed first on its state's Select a District screen and opens these pages; staff see which pages are still missing.
`federal-directory-routes.js`, `src/federation/district-directory.js` and `338_federal_district_directory.sql` hold the
federal (NCES) district list from a file Master Control signs (same key as policy bundles; a platform operator
downloads it from `GET /mc/api/directory/releases/:id/file` in `src/master-control/directory.js`). The superintendent
uploads it; every state's Select a District screen lists and searches that state's districts, linking only websites
the list published as https.

Some work runs as jobs, not routes, started by `package.json` scripts: database migrations, the synthetic
[restore rehearsal](MIGRATIONS.md#restore-rehearsal-inf-05) (`scripts/restore-drill.js`; `scripts/compose-restore-drill.sh` runs it against a running Compose stack; `scripts/restore-report-evidence.js` projects synthetic CI report evidence), the [rollback rehearsal](ROLLBACK.md)
(`test/integration/rollback.test.js`, skipped unless given the previous release's commit), the
[load run](PERFORMANCE.md#load-many-sessions-at-once) (`test/integration/load.test.js`, skipped unless asked for), retention,
webhook delivery, SIS sync, donation charges, arrival escalations and history preservation.

The API starts `src/ps-credential-reminders.js`, which sends those notices about private-school staff credentials that expire
within 60 days or have expired (HSP-10, `PS_CREDENTIAL_REMINDER_INTERVAL_SECONDS`).
The API starts `src/cox-reminders.js` for Classroom Exchange. It also queues command notices from
`src/classroom-exchange-routes.js`. Migration 371 selects active recipients and records reminder delivery.
The API also runs the school operations reminders in `src/school-operations-notification-routes.js`: work due within a day,
overdue or escalated, told once in the app to the assigned person or the school's leads (`SCHOOL_OPS_REMINDER_INTERVAL_SECONDS`). The same timer first opens the work orders of due schedules (`runDueSchedules` in
`src/school-operations-automation-routes.js`).

Teachers file into those queues too (APP-03, db/433): `src/school-operations-routes.js` accepts a report with no details and no
student name or health, IEP or discipline words, and `GET /api/teacher/reports` returns only the teacher's own. The screens are
`VIEWS.teacherreports` in `public/app/app.js` and `mobile/flutter/lib/ui/screens/teacher_reports_screen.dart`.

Parent-teacher appointments (APP-02, db/434) are `src/appointment-routes.js`: a teacher offers times, a guardian books one
for a child on that teacher's roster, and the guardian, teacher or principal cancels. The runtime role can't read the two
tables; the database functions decide who sees or changes what. The web screen is `VIEWS.appointments` in
`public/app/app.js`, and the phone screen is `mobile/flutter/lib/ui/screens/appointments_screen.dart`, which shows the
`local` date and times the server works out on the school's clock.

The class report (APP-03) is `GET /api/teacher/class-report` in `src/teacher-dashboard-routes.js`: counts per class of school
attendance over 30 days, gradebook results from `courseGradeData` and the open referrals and cases the teacher may already see.
The screens are `VIEWS.classreport` and `mobile/flutter/lib/ui/screens/class_report_screen.dart`.

Translation setup (I18N-01, db/435) is in `src/language-routes.js`: a principal or the superintendent turns translation on
or off and picks the language for one linked person and child, and that person can see it and turn it off. The runtime role
can't read the table; the database functions decide who sees or changes what. The web screens are `translationSetupCard` (a
student's records and privacy page) and `myTranslationCard` (Account) in `public/app/app.js`; the phone has the same two in
`mobile/flutter/lib/ui/screens/` (`records_privacy_screen.dart` and `translation_card.dart`). There is no translation yet.

The API starts `src/physical-expiry-notices.js`, which tells a learner's guardians, the school nurse and, for a current
athlete, the trainer 30 days before a sports physical expires (ATH-07, migration 400, `PHYSICAL_EXPIRY_NOTICE_INTERVAL_SECONDS`).

## The database

- **Bus maintenance (TRN-07).** `db/399_trn07_work_orders.sql` holds work orders per school and bus; `src/transport-maintenance-routes.js` serves `/api/transport/work-orders`.
- **Substitute bus drivers (TRN-04).** `db/344_trn04_substitute_driver_handoff.sql` links an assigned coverage shift to a route. `src/transport-routes.js` serves the handoff, manifest and run endpoints.
- **Bus eligibility (TRN-06 slice 1).** `db/386_trn06_eligibility_rules.sql` holds the district's rules and append-only decisions per learner and school year, behind definers; `src/transport-eligibility.js` checks the input and `src/transport-routes.js` serves `/api/transport/eligibility/*` and the warning or refusal at rider assignment.
- **Bus eligibility home address (TRN-06 slice 2).** `db/388_trn06_home_addresses.sql` holds one closed home address per learner behind definers (the guardian, the school's principal or vice principal, the superintendent); `src/transport-eligibility.js` checks it and `src/transport-routes.js` serves `/api/transport/eligibility/students/:studentId/home-address`. A change of school or records deletion removes it; the records export leaves it out.
- **Bus eligibility requests (TRN-06 slice 3).** `db/389_trn06_requests.sql` holds append-only guardian requests, second looks and the superintendent's answers behind definers; the request saves its address through slice 2's record and is answered by slice 1's decisions. `src/transport-eligibility.js` checks the input and words the answer; `src/transport-routes.js` serves `/api/transport/eligibility/students/:studentId/requests`, `/api/transport/eligibility/requests` and `/api/transport/eligibility/second-looks` and sends the neutral notices.
- **Bus eligibility screens (TRN-06 slice 4).** In `public/app/app.js`, `busEligibilityPanel()` is the Transport eligibility card in the principal's and superintendent's Transport view (rules, waiting requests, second looks for the superintendent, the riding without current eligibility list, and one learner's decisions, home address, paper request and rider assignment through the TRN-03 routes); `familyBusCard()` adds each child's "Ask for the bus" and answer to the family's Arrival view.
- **Bus eligibility on the phone (TRN-06 slice 5).** `mobile/flutter/lib/ui/screens/bus_eligibility_screens.dart`: `FamilyBusCard` adds each child's "Ask for the bus", answer and second look to the family's Arrival tab (`arrival_screen.dart`); `BusEligibilityEntry` in the Transport tab (`operations_screen.dart`) opens the principal's, vice principal's and superintendent's read-only view (requests waiting, riding without current eligibility, a learner's decisions).

The database itself enforces who sees which rows, so a bug in a route can't leak another district's data.
The migrations in `db/` run in number order, from `001_initial.sql` upward.

- **Two database roles:** the owner runs the migrations; the server runs as a separate runtime role that
  doesn't own the tables and can't bypass row-level security. The server refuses to start otherwise.
  `db/init/00-eduos-roles.sh` creates the roles.
- **Row-level security on every district table:** each table has `ENABLE` and `FORCE ROW LEVEL SECURITY`
  and a `tenant_isolation` policy. `test/integration/rls-coverage.test.js` checks this.
- **How a policy knows who's asking:** `withTenantTransaction(actor, …)` in `src/db.js` opens a transaction
  and sets `app.district_id`, `app.user_id`, `app.role`, `app.school_id` and `app.session_id`. Policies
  compare each row against those values, through helpers like `eduos_ctx_district()`. Families and private
  schools get their own set of values.
- **One place for grants:** `db/runtime_grants.template.sql` takes everything away from the runtime role,
  then grants table by table and function by function. Migrations never grant
  (`test/migration-grants.test.js`).
- **Master Control has its own database:** its migrations and grants are in `db/master-control/`.
  `src/master-control/service-catalog.js` and migration `008_service_catalog.sql` handle national services,
  district entitlement periods and two-person cost allocation. Platform operators use them on the platform
  node's card in the console, `src/master-control/console/mc.js` (`test/master-control-console.test.js`).

A role reaching a row it shouldn't is stopped twice: once by `policy.js` in the server, and again by the row
policy in PostgreSQL.

## The web app

The web app is one plain JavaScript file, `public/app/app.js`, with no framework. It runs in a browser and
installs on a phone from `/app/`.

- **Tabs by role:** `ROLE_TABS` lists each role's tabs, and `VIEWS` holds the screens that draw them. A vice
  principal gets the principal's tabs plus an Operations tab.
- **Drawing the page:** a small `h()` function builds the page from code. `reasonForm()` asks for a reason in
  the page instead of a browser pop-up.
- **Talking to the server:** the `api` object fetches the CSRF token once and sends it on every change.
- **Offline:** some writes go into an offline queue (`OQ`) with an idempotency key, so a retry is never
  counted twice. Before sending, it checks that the browser is still signed in to the same account and profile;
  if not, it keeps the writes and says so. The service worker `public/app/sw.js` caches only the app shell, never names, grades or
  messages.
- **Styles:** `app.css` plus the design tokens in `eduos-tokens.css` and `eduos-visual-system.css`, following
  `DESIGN.md`.
- **Notification settings (NTF-01):** on `VIEWS.me` (Account), `notificationsCard` turns a person's own email and
  text messages on or off (`/api/me/notification-preferences`; texts need a phone verified by a texted code,
  `/api/me/phone-verification/start` and `/check`), shows the roles that get assigned school operations work their
  four in-app reminder switches, and shows parents the bus arrival notice switch. Homeschool and private-school
  sessions don't show it.
  On the phone, `mobile/flutter/lib/ui/screens/notification_settings_screen.dart` does the same from Account.
- **Course groups and versions (LRN-06 slice 2):** on `VIEWS.course`, `courseGroupsCard` lets the course's teacher make,
  rename and archive groups and place enrolled learners by hand (principals and co-teachers read them), and
  `newAssignmentCard` makes classwork or a quiz through `POST /api/learning/assignments`; a draft gets a Publish
  button (`PATCH /api/assignments/:id`). On `VIEWS.quiz`, `assignmentVersionsCard` shows the assignment's managers
  each group's version with make, change and delete. Learner and family screens read no group or version.
- **Operations counts (OPS-16):** `VIEWS.opsanalytics`, opened from the School and District overview, and
  `operations_analytics_screen.dart` in Flutter show principals, vice principals and the superintendent the
  counts `GET /api/operations-analytics` returns, and nothing more.
- **Meal service (OPS-09 and OPS-10):** Web `VIEWS.meals` and Flutter `cafeteria_screen.dart` use `src/meal-service-routes.js`.
  Lunch staff record and void meals at their school and can open the existing operations queue.
  Principals (including vice principals), superintendents and IT administrators see daily counts.
  The same leaders see claim counts (served meals by free, reduced or paid, per school and meal, for a date range): a principal their own school, the district every school. Counts only.
  Web `VIEWS.mealaccounts` and the same Flutter screen show school prices and learner accounts.
  Families see only linked accounts. Lunch staff and district leads can deposit, and only district leads can correct entries.
- **Payables (FIN-05):** `VIEWS.payables` in the principal and superintendent tabs shows the accounts-payable
  aging report with an as-of date, per-currency bucket totals and a CSV download. `payables_screen.dart` in
  Flutter shows the same report and points CSV download to the web app.
- **Budgets (FIN-02):** `VIEWS.budgets` in the principal and superintendent tabs and `school_budgets_screen.dart`
  in Flutter show school fiscal-year budgets, lines, committed and remaining amounts and the submit, approve and
  return actions. A district-wide superintendent sees the school name in each row and the detail heading.
  Availability requests are capped at 5 lines per budget and cached across renders.
- **Purchasing (OPS-07, FIN-04):** `VIEWS.purchasing` in the principal and superintendent tabs (a vice principal
  inherits it) and `purchasing_screen.dart` in Flutter list purchase requests and open one to approve or reject it
  through `/api/finance/controls/:id/decision`, cancel one's own, add the vendor's quote, link the school budget
  line (requester only), issue the purchase order and record vendor invoices. The requester sees no approve
  control on their own request; the server's refusals (such as 409 `purchase_order_requires_budget_line`) show
  in plain words. The request read carries its linked `budgetLine`, so the screens show it and hide the link
  control. Each invoice's FIN-13 `vendor_payment` is approved or rejected, marked paid and reconciled through
  `/api/finance/controls/:id/decision|execution|reconciliation`; the invoice read carries `approvedBy` and
  `executedBy`, so the recorder sees no approve and the recorder or approver no reconcile. These only record in
  EduOS: nothing here pays a vendor, moves money or calls a payment provider.
- **Homeschool and private-school Activity (AUD-01):** `activityCard()` in `public/app/app.js` is the Activity card in
  the homeschool family view (`renderHomeschool`) and the private-school view (`renderPrivateSchool`). It reads
  `GET /api/homeschool/audit` or `GET /api/private-school/audit` (the latest 200 entries, newest first; row security
  gives a family owner or a school administrator every entry and anyone else their own) and shows each in plain words
  with its time, and a typed reason only where the entry is one, never ids or key=value details. Each entry carries the
  actor's user id (`byUserId`, never shown), so "You" goes by id and a namesake keeps their name. A refused read hides the card.
  `accessCard()` is Remove access beside the members list, for a family owner and for a school administrator, registrar or
  campus administrator: `GET /api/homeschool/relationships` or `GET /api/private-school/guardian-links` (open rows only, as
  names and since when, no ids but the row's own; row security gives others only their own) as sentences ("Gwen can see
  Alice"), and Remove asks first (a typed reason for a family relationship, a confirmation for a guardian link), then
  calls the existing revoke route and reloads. On the phone, `ActivityEntry` in
  `mobile/flutter/lib/ui/screens/environment_screens.dart` shows the latest three on each environment's Home, with See all
  activity for the rest, and `RemoveAccessEntry` gives the same people the same Remove access list.
- **Supply requests (OPS-08):** `supplyRequestsCard()` in `public/app/app.js` is the Supply requests card on
  Staffing (the Library desk for a librarian, My teams for a coach). Requesters ask for an item and quantity and
  cancel a waiting request; the principal, a vice principal the principal gave the right to, and the superintendent
  approve, decline with a note, mark fulfilled and link an approved request to their own waiting purchase request
  (`/api/school-supplies/*`). Only the principal gives or takes back a vice principal's right and sets the school's
  supply report minimum. Nobody is offered a decision on their own request. On the phone,
  `mobile/flutter/lib/ui/screens/school_supplies_screen.dart` does the same from Staffing, Library desk and My teams;
  delegations and the report minimum stay on the web.
- **Library management (LIB-01):** cards on the Library tab, beside the desk, hold, reading-log and digital-resource
  cards. The superintendent, IT admin and principal import a CSV catalogue (read and previewed in the browser; only
  known columns are sent to `/api/library/catalogues/import`, which parses its own body of up to 8 MB, 5,000 books) and,
  with the school's librarian, approve, decline, mark on the way, done or cancel library requests (`/api/library/requests`);
  nobody approves or declines their own. A teacher asks for books and follows their own requests from a Library
  requests card on Staffing. Those three managers and the librarian set the school's borrowing rules
  (`/api/library/policy`; the desk's checkout starts from its loan length) and read library insights and suggestions
  (`/api/library/intelligence/*`), which only suggest: nothing moves stock. District roles choose a school for each
  write and can ask to move copies between any two schools; a principal asks for a suggested move into their own school.
  On the phone, `mobile/flutter/lib/ui/screens/library_management_screens.dart` offers the same requests, borrowing
  rules and insights from Library desk and School day; catalogue import stays on the web.
- **District safety leads (SAFE-06):** `safetyLeadsCard()` in `public/app/app.js` is the Safety leads card beside the
  district alert controls on Safety, for the superintendent only: it lists the leads and the district's principals and
  vice principals, names one (Name as lead) and removes one after a plain confirmation (`/api/district-alerts/leads`).
  On the phone, `mobile/flutter/lib/ui/screens/safety_leads_screen.dart` (from the Safety board).
- **Visitor desk (VISIT-01):** `visitor-routes.js` and `415_visitor_desk.sql` sign visitors in and out at a school's front
  office. `eduos_visitor_desk()` decides who works it: the principal, a vice principal and the staff they name.
  `VIEWS.visitors` in `public/app/app.js` is the Visitors tab. `416_visitor_no_entry_list.sql` keeps each
  school's no-entry list; a trigger compares every visitor's name with it and holds a possible match for a person to decide.
  `417_visitor_emergency_roster.sql` is who is on site during an alert: `visitorRosterCard()` on Safety, counted on the board.
  `418_visitor_badges_warnings.sql` adds badge numbers and the volunteer and custody warnings.
  `419_visitor_id_images.sql` keeps ID images: private files under `visitors/`, opened only by the people the principal names.
  `420_visitor_tablet.sql` and `public/visit/` are the self sign-in tablet: a paired browser with a key cookie and no session.
  `422_state_offender_list.sql` compares names with a state's public list too: `offender-lists.js` copies the file daily,
  `offender-list-files.js` holds the states and reads the file, and the superintendent's switch is on Safety.
  On the phone, `mobile/flutter/lib/ui/screens/visitor_screens.dart` is the desk and the roster; badges, tablets and ID images are web only.
- **Today's releases (pick-up accountability):** `pickupReleasesCard()` is the Today's releases view on Pick-up for the
  principal and a vice principal, who acts as the principal (their own school), and the superintendent (a school they
  pick, read on Show): the day's totals and events from `GET /api/pickup/accountability`. It names learners and adults,
  so it is read fresh, kept only in the card and never cached, notified or exported. On the phone, a Releases segment
  on Pick-up (`staff_pickup_screen.dart`) shows the same, read fresh.
- **State associations (ATH-14 slice 1):** a State associations card on Data links, for the superintendent and
  district IT only, lists pending and active associations with their vouch count, vouches (after a plain
  confirmation) through `/api/district/associations/:id/vouch` and proposes one with its first administrator. The
  association's own page is `public/association/` (served as `/association/`, built like `/watch/`): its public side
  reads `/api/associations`, and its staff, signed in with a WATCH-01 viewer account, accept invitations, keep the
  page, titles, staff and district chairs (admin group only) and choose their own public contact through
  `/api/viewer/associations`. Not in Flutter.
- **State-overseen games (ATH-14 state associations, slice 2):** the superintendent's State associations card
  lists the district's links (`/api/district/association-links`), links an active association after a plain
  confirmation and unlinks with a reason (which deletes the association's copies of the district's rosters at once);
  district IT keeps the slice 1 view. In the games-between-districts panel, the host athletic director marks a
  scheduled game as overseen by an association both districts link to (`/oversight`), and each side's athletic
  director sends its own roster (`/send-association-roster`). On `/association/`, the Eligibility and admin groups
  read each overseen game's rosters as name, school, grade and eligible (`overseen-games`). Not in Flutter.
- **Playoff officials (ATH-14 state associations, slice 3):** the host athletic director's Mark adds a "This is a
  playoff game" checkbox (`playoff` on `/oversight`), and on an overseen game both sides' athletic directors read the
  association's assigned officials, name and role (`/association-officials`). On `/association/`, the Officials and
  admin groups keep the association's officials (`/api/viewer/associations/:id/officials`, retire with a reason) and
  assign them to the playoff games it oversees (`playoff-games/:gameRef/assignments`, remove with a reason). Not in Flutter.
- **State association notices (ATH-13 sanctions, slice 1):** a "State association notices" card on Data links (the
  superintendent), Clubs & Sports (the school's principal and athletic director) and My teams (a coach, only a
  suspension naming them) reads `/api/athletics/association-notices`; nobody else gets a card. The superintendent's
  link sends the member list with its reference (`.../members`). A score correction can choose an in-force forfeit
  notice (`sanctionRef`). On `/association/`, the Athletics and admin groups issue, amend, rescind and close sanctions
  and mark fines, each with a reason (`/api/viewer/associations/:id/sanctions`). Slice 2: each notice shows its appeals;
  the superintendent and the school's principal file one (grounds) and withdraw it (reason); on `/association/` the
  Athletics and admin groups set the hearing date and an admin who didn't issue the version decides it.

`public/index.html` and the `eduos-vision.*` files are the older landing and vision pages.

## The Flutter app

The Flutter app is the native version of the same tabs, for Android, iOS and Windows. It calls the same API
as the web app.

- **Tabs:** `lib/app/role_tabs.dart` follows `ROLE_TABS` in the web app, with a few tabs that only one of the two apps has.
  `phase7_reliability_test.dart` checks that every role tab has a native screen.
- **Shared materials (APP-03, APP-04):** `shared_materials_screen.dart`, from a teacher's School day → Colleagues
  and a principal's Colleagues tab (`teacher_connections_screen.dart` with `colleaguesOnly`).
  Teachers and principals browse, search and preview district-shared lessons and units, copy one into a course,
  co-write from one (`startDraft()`), and stop sharing their own, through the existing `/api/materials` endpoints.
  Sharing a lesson or unit starts from the phone's Courses screens (`shareMaterial()`, with the student-name check);
  "Co-write from" a lesson remains on the web.
- **Family Clubs & Sports (APP-02):** `family_clubs_sports_screen.dart` lists published activities and upcoming events for the active school, read-only.
- **Teacher Clubs & Sports (APP-03):** `teacher_clubs_sports_screen.dart`, the teacher's Clubs & Sports tab. The
  school's clubs and teams and upcoming events; for a team the teacher coaches (`/api/sports/my-roles`), eligibility,
  permission slips (send and close), event attendance, physicals and the MaxPreps and Hudl page links. Roster and
  schedule files, and Ticketing & revenue, remain on the web.
- **Principal Clubs & Sports (APP-04):** the same tab for a principal or vice principal, with
  `lead_clubs_sports.dart` for a school leader's own parts: every activity's slips, attendance and physicals, its
  coaches or advisors (`ActivityStaffScreen`, assigned by the principal only), the athletic directors
  (`AthleticDirectorsCard`) and certified volunteers (`VolunteersCard`), plus the existing trips, programs and
  athletics entries. `lead_ticketing_screen.dart` is its Ticketing & revenue: the district's paid-ticket settings, the
  school's revenue and payments with each one's breakdown (`/api/commerce/report`), gate check-in and adding tickets or
  stream passes. Refunds, livestreams, recordings, the MaxPreps and Hudl connectors and trip and program planning remain on the web.
- **Course groups and versions (LRN-06 slice 3):** `course_groups_screen.dart`. On the course screen
  (`courses_screen.dart`), its managers get a Groups card: the course's teacher makes, renames and archives groups and
  ticks each learner (`GroupMembersScreen`); a principal reads them. On the assignment screen its managers get a
  Versions card to make, change and delete a group's instructions and due date (`VersionFormScreen`). A version's own
  quiz questions and new assignments are made on the web. Learner and family screens read no group or version; never
  queued.
- **Co-written drafts (APP-03, APP-04, TEACH-03):** `co_written_drafts_screen.dart`, from the same two places.
  Teachers and principals start, edit, save (merged with colleagues' changes, or shown beside them on a clash), invite to, leave, copy
  and publish drafts through the existing `/api/drafts` routes. An error answer's JSON is on `ApiException.body`.
- **Principal Rooms & devices (APP-04):** `rooms_devices_screen.dart`, the principal's and vice principal's tab. Asks
  district IT for a classroom device and edits, places and retires it (`/api/devices`), keeps rooms (`/api/rooms`) and
  their timetables (the vice principal reads only), ends pairings (`/api/pairings`) and sets shelter areas. A room's
  roll reuses `MediaCenterScreen(roomId:)`. Approving devices and device keys are district IT's
  (`it_admin_screens.dart`); door QR posters are made on the web. Never queued.
- **Athletic association memberships (ATH-03):** `association_memberships_screen.dart`, reached from the
  School and District overviews and, for the school's athletic director, the Dashboard or Operations tab. On
  the web they're cards on Clubs & Sports and the superintendent's Data links.
- **Conferences and leagues (ATH-04):** `competition_placements_screen.dart`, reached from the same places as
  the association memberships. The athletic director places a team; the superintendent approves, withdraws and
  retires groupings there, and records new groupings on the web. On the web they're a Conferences and leagues
  card on Clubs & Sports and on the superintendent's Data links.
- **Sport rulebooks (ATH-05):** `rulebooks_screen.dart`, reached from the same places. The superintendent retires an
  edition and approves local changes there, and records new editions on the web; the athletic director proposes and
  withdraws changes. On the web it's a Sport rulebooks card on Clubs & Sports and on the superintendent's Data links.
- **Sports officials (ATH-08):** `officials_screen.dart`, reached from the same places. The athletic director asks for
  a registered official on an upcoming game; the superintendent approves, withdraws and retires officials there, and
  records new officials on the web. On the web it's a Sports officials card on Clubs & Sports and on the
  superintendent's Data links.
- **Team registrations (ATH-09):** `team_registrations_screen.dart`, reached from the same places. The school's
  principal or athletic director registers a team for a season under an active association membership; the
  superintendent approves with evidence. On the web it's a Team registrations card on Clubs & Sports and on the
  superintendent's Data links.
- **Games and results (ATH-10):** `contests_screen.dart`, reached from the same places. The school's principal or
  athletic director reports and corrects scores on the phone and schedules games on the web; the superintendent
  verifies scores and cancels games. On the web it's a Games and results card on Clubs & Sports and on the
  superintendent's Data links.
- **State championships (ATH-11):** `championships_screen.dart`, reached from the same places. The school's principal
  or athletic director enters teams on the web and withdraws entries; the superintendent records and cancels
  championships on the web, and confirms entries and records final placings on either. On the web it's a State
  championships card on Clubs & Sports and on the superintendent's Data links.
- **National championships (ATH-12):** the same `championships_screen.dart` in its national mode, from a second
  button on the State championships entry. Entries come from a school's confirmed state entries and can't be
  withdrawn. On the web it's a National championships card beside the state one.
- **Athletic participation report (ATH-15):** `participation_report_screen.dart`, reached from the same places. Counts
  only for a school year; the server hides participant counts under 10. On the web it's a card on Clubs & Sports and
  on the superintendent's Data links.
- **State standards crosswalk (LRN-02):** a Curriculum tab for district leaders on the web, and
  `state_standards_screen.dart` reached from the District overview on the phone. Leaders load a state's standards,
  publish them and map district standards to them on the web; a second leader approves a mapping on either.
  `GET /api/learning/state-standard-sets/:id/mappings` lists a set's mappings so a proposal can be found.
- **Athletic director dashboard (ATH-14 part A):** `athletic_dashboard_screen.dart`, from the teacher dashboard and the
  overview for the school's athletic director and principal: each sport, the schedule with officials status for the
  next games, and a team's eligibility on request. On the web the same dashboard heads Clubs & Sports, where the
  athletic director also adds a game or event.
- **Course coverage (LRN-03):** `course_coverage_card.dart` on the course screen shows, read only, which standards of
  the course's approved state sets its published lessons and assignments cover. On the web the course page has the
  same card, where the superintendent also proposes, approves and retires the sets a course follows.
- **Continuing education (LRN-13):** `continuing_education_screen.dart`, from the Staffing tab, shows a staff member's
  own verified credits by school year. On the web Staffing tab district managers also keep the activity catalog and
  record and void completions.
- **Routes and stops (TRN-01):** `route_stops_screen.dart`, from the Transport tab, lets a principal (a vice principal
  acts as one) or the superintendent add, rename and retire routes, add, edit, reorder (Move up / Move down) and retire
  stops, and read a route's history. The web Transport tab has the same "Routes and stops" card. Stops show place
  names, times and whether a location is set; no rider is named. A stop's latitude and longitude, typed by hand in the
  stop's edit form (TRN-ETA arrival notices), go only to these managers: the runtime role can't select them, `db/403`'s
  definers return them to the managers and give the run's driver only distances, and the history says a location was
  set, changed or cleared, never the numbers. A route or stop change can carry a staff
  comment, kept in the history row (`db/352`: the API sets `app.route_change_comment` for the transaction and the
  history triggers copy it); retiring a route needs one, the reason.
- **Bus maintenance (TRN-07):** `transport_work_orders_screen.dart` in Transport shows existing open, completed
  and cancelled work orders for the school or district. Open and close actions remain on the web; this does not
  clear vehicle inspections.
- **Progress measures (LRN-08):** `support_plan_measures.dart`, inside each plan on the student support screen,
  shows a plan's measures with baseline, target and dated values and records a value. On the web each Student support
  plan also adds measures and retires one with a reason. The server decides who reads; a refused read hides it.
- **Programs of study (LRN-10):** `cte_programs_screen.dart`, from the Staffing tab, lists the district's career and
  technical education programs with their course sequences and a program's participants (completed-course and
  concentrator counts) for principals, counselors and the superintendent. On the web the superintendent keeps the
  catalog on the Curriculum tab, and the same staff start, complete and withdraw participation in Student support.
- **Reading screening (LRN-09):** `reading_programs_screen.dart`, from the Staffing tab, lists the district's reading
  programs with their bands and a program's results, with void, for principals, vice principals, counselors and the
  superintendent. On the web the superintendent manages programs on the Curriculum tab, and the same staff record and
  void results in Student support.
- **College and career milestones (LRN-11):** `readiness_screen.dart`, from Student support and the overview, lists
  the district's milestone catalog and a milestone's completion records by school year, with Void for the superintendent,
  principals, vice principals and counselors. On the web Student support view the superintendent also adds, publishes and
  retires milestones, and those roles record completions. Factual records only: no scores, predictions or rankings.
- **Workforce credentials (LRN-12):** `workforce_credentials_screen.dart`, from the Staffing tab, lists the district
  credential catalog and a credential's student records, with void, for principals, vice principals, counselors and the
  superintendent. On the web the Student support view has the same card, where the superintendent also adds, publishes
  and retires entries and staff record attainments.
- **Question bank (LRN-05):** `question_bank_screen.dart`, reached from the teacher dashboard and the overview, lists
  the district's shared quiz questions; the superintendent approves and retires them there. On the web the bank is on
  the Courses tab for teachers and principals and the superintendent Curriculum tab, where questions are written, and each quiz on the
  course page has a picker that copies an approved question into it.
- **Resources by standard (LRN-01):** `standard_resources_screen.dart`, reached from the teacher dashboard and the
  overview, lists catalog resources approved for a state standard. On the web the same finder is on the Library and
  Courses tabs, and district managers open a resource's Standards on the Library tab to propose, approve and retire
  alignments.
- **Games with other districts (ATH-14 part B):** `cross_district_games_screen.dart`, reached from the same places
  by the school's athletic director and principal only. The athletic director withdraws a challenge, accepts one from
  another district, confirms, declines and schedules games; the principal reads. Posting a challenge and the
  superintendent's setup and approval are on the web, in a Games with other districts card on Clubs & Sports and on
  the superintendent's Data links. For an agreed game the athletic director also reads the other team's roster (name and
  "Eligible" or "Not eligible"); sharing their own roster is on the web.
- **State associations (ATH-14 state association accounts, slice 1):** `state_associations_screen.dart`, reached from the
  superintendent's District overview and district IT's Apps tab, and by no one else. Lists pending and active state
  associations with how many districts vouched ("2 of 3 districts"), vouches after a short confirmation and proposes one
  with its first admin (`/api/district/associations`); never queued. Association staff run its page on the web.
- **State-overseen games (ATH-14 state association accounts, slice 2, phone):** in `state_associations_screen.dart` the
  superintendent alone links the district to active associations and unlinks one with a reason, which deletes that
  association's copies of the district's rosters at once (`/api/district/association-links`); district IT keeps the slice 1
  view. In `cross_district_games_screen.dart`, on a scheduled game the host athletic director marks a state association
  both districts link to (`/cross-district-games/:id/oversight`; the other side never sees Mark), and on an overseen game
  each side's athletic director sends its own roster (name, school, grade, eligible; signed district sports slip only) to
  it (`/send-association-roster`). Never queued.
- **Association officials (ATH-14 state association accounts, slice 3, phone):** in `cross_district_games_screen.dart` the
  host athletic director marks oversight with a "This is a playoff game" switch (`playoff` on `/oversight`); on an overseen
  playoff game each side's athletic director sees "Playoff", a line that the association assigns the officials, and the
  association's officials as name and role (`/cross-district-games/:id/association-officials`). Association staff manage
  officials and assignments on the web page. Never queued.
- **State association notices (ATH-13 sanctions, slice 1, phone):** `AssociationNoticesEntry` in
  `state_associations_screen.dart`, on the overview (superintendent, principal), the teacher dashboard (athletic
  director, a teacher who coaches) and My teams (coach), reads `/api/athletics/association-notices` and shows nothing
  when the server answers with none. Slice 2: each notice's appeals; the superintendent and the school's principal
  file and withdraw one (straight to the server, never queued); everyone else reads only.
- **Traveling teams (ATH-14 part C):** `travel_cards_screen.dart`, the athletic trainer's tab. The trainer the host
  athletic director assigned to a game reads the visiting team's medical action cards and marks an athlete treated
  (never queued); under "Our athletes" it reads its own school's athletes' shared action cards. Sending cards, assigning the trainer and the nurse's log update are on the web; the guardian declines
  the district sports slip in `family_forms_screen.dart` (a yes needs a SIGN-01 fresh sign-in, so it is signed on the web until the native return is built).
- **Screens:** `lib/ui/screens/`, such as `safety_screen.dart`, `library_desk_screen.dart` and
  `facility_parts_screen.dart`. District IT's Apps, Classroom devices and Data links tabs are in
  `it_admin_screens.dart`: they approve what's waiting and turn a data link off, and link to the web for setup.
  A school leader's Apps tab is `principal_apps_screen.dart` (APP-04): grade passback for the school, the apps they can
  open and the school's outside learning sites; app requests and the catalog link to the web.
- **Core:** `lib/core/api_client.dart` talks to the server, `auth_service.dart` signs in with PKCE,
  `session.dart` holds the session, and `privacy_lock.dart` locks the app.
- **Bus runs in an incident (TRN-09):** `bus_run_accountability_card.dart` (and `busRunsCard` in `app.js`) shows
  safety leads, on the live incident screen, how many riders are accounted for on each run in progress. Counts only.
- **Offline:** `lib/core/offline_queue.dart` keeps writes on the phone and only ever replays them for the
  account that made them. They're deleted after 24 hours or at sign-out. Only three kinds of write can wait
  there: safety roll call, bus check-ins and attendance. Health writes never can.
- **Bus location (TRN-GPS slice 2):** `driver_route_screen.dart` and `lib/core/bus_location_sharing.dart`. While
  the assigned driver's own run is open and the Route tab is on screen, the phone sends the bus's position to
  `POST /api/transport/runs/:runId/bus-location` (at most every 15 seconds and 25 metres, rounded to about 11 metres,
  never queued) and keeps the screen on. It pauses when the app leaves the screen, and stops at Finish run, Stop
  sharing, any refusal from the server, and at the run's `sharingEndsAt` from `GET /api/transport/today` (3 hours from
  the run's start, or 1 hour after an approved field trip linked to the route is back, `db/405`; 3 hours from its first
  position when the server sends none); never for a substitute's run. The same screen (and the web Route
  tab) lets the driver pick the run's arrival notices (TRN-ETA: 2, 5 or 10 minutes, `PUT .../arrival-alerts`), shown only on
  the driver's own open run, whose `GET /api/transport/today` read alone carries `arrivalAlertMinutes`. Foreground location only:
  `eduos/test/trn-gps-foreground-only.test.js` reads the Android manifest and `Info.plist`.
- **Bus incident reports:** a driver reports a breakdown, delay, collision or road hazard from the Route
  tab, and the principal or superintendent follows it up and closes it from Transport
  (`bus_incident_screens.dart`, and `incidentPanel` in the web app). They need a connection and never wait
  in the offline queue.
- **Packages:** http, flutter_secure_storage, flutter_web_auth_2, url_launcher, flutter_svg, crypto, rive (for the
  mascot), video_player, and geolocator's Android and Apple parts (for TRN-GPS).
- **Roster motion:** The generic 16-character Release 7 roster artwork has editable local Rive source and a provenance manifest in `artwork/rive-roster/release-7/`. The approved Free-plan `.riv` exports are bundled beside the existing `eduos_roster_<key>.webp` fallbacks under `mobile/flutter/assets/branding/`. `EduOsRosterCharacterView` uses the first 18 ordered action/static clips; the two ambient clips are retained but not layered by the current viewer. This asset handoff does not activate new role screens or grant agent permissions; physical-device/runtime acceptance remains separate.
- **Drills and school plans (SAFE-10):** `safety_drills_screen.dart`, and `VIEWS.drills` / `VIEWS.plans` on the
  web, open from the Safety screen: leaders schedule, complete and cancel drills and see the counts; leaders and
  teachers read plans, and only leaders publish and approve them.
- **Emergency contact checks (SAFE-08):** `emergency_contact_check.dart` (and `emergencyCheckBlock` in `app.js`)
  shows when a student's contacts were last verified and confirmed. Leaders record a verification from Pick-up >
  Approvals (web: Student history); families confirm on each child's card. It never shows the contacts.

## Tests, CI and dev tools

Every pull request runs the same checks on GitHub, and the database tests run as the real runtime role, not
the owner. That's what catches a row policy that's too open. How to run them locally is in `AGENTS.md`.

| Check | Where | What it proves |
| --- | --- | --- |
| unit | `eduos/test/*.test.js` | Server logic, route inventory, limiter order, migration grants |
| integration | `eduos/test/integration/` | Routes and row policies against real PostgreSQL; CI runs the same test files across four parallel shards and keeps one aggregate required check. Shard 1 also rehearses a rollback to the oldest supported release ([ROLLBACK.md](ROLLBACK.md)) |
| e2e | `dev/browser-smoke.mjs`, `scripts/smoke.sh` | The whole stack in Docker, each role's screens in headless Chrome, accessibility (axe) and the security policy |
| staging-signin | `scripts/staging-signin-check.mjs`, `scripts/compose-alert-drill.sh` | The private staging profile with its test sign-in provider: setup check, start, bootstrap of districts A and B, sign-in, staff setup in district A, district B refused from changing it, sign-out, refusal of an account that was never set up, and the scrape-loss alert firing and clearing when the app stops and returns |
| flutter-mobile | `mobile/flutter/test/`, `mobile/flutter/tool/` | `flutter analyze`, `flutter test` (including mandatory UI-03 native Rive import/playback, built from the checksum-pinned legacy package), that the app connects with quantum-safe key exchange, and the Android build |
| edge, roku-channel | `edge-platform/`, `clients/roku/` | The school device OS (enrollment, update agents, container images) and the Roku channel |
| ios-simulator | CI only | Runs only when iOS files change |
| directory-boundary-verifier | CI only | Synthetic TIGER archive, conversion, inventory and offline staging tests; no release publication |
| security | `source-and-container-security`, `dependency-security`, `eduos-semgrep-gates`, `codeql.yml` | Code scanning, dependency audit, container checks |
| prometheus-rules | `monitoring/` | Monitoring alert and SLO rules |

`eduos/tools/software-inspector/` is a developer command-line tool (INF-18), outside the server: a read-only
inventory of a source tree, written as reports outside it. The separate `pr-walkthrough.js` command compares two local commit IDs
and writes a static HTML change map with pinned evidence and literal changed-file imports outside the checkout. The optional `craft-anything-smoke.py` probe checks the pinned upstream CLI on generated synthetic archive pairs inside a network-isolated sandbox; it does not inspect EdOS source or change the server.

Other workflows build the Android APK (`android-apk.yml`), the Windows package (`windows-msix.yml`) and the coding
server's USB installer (`coding-server-iso.yml`).

For local work, `eduos/dev/` has `seed-demo.js` (demo data), `dev-idp.js` (a fake sign-in provider), the
smoke scripts and `ui-screens.mjs` (screenshots of each screen). `make up` starts the stack with Docker
Compose.

The optional `eduos/dev/ui-sdk-lab/` (UI-03) installs pinned UI SDK dependencies separately and checks a synthetic subject picker in a local headless browser; it does not alter the web app or its CI.

## Docs, roadmap and rules

The rules for changing the code sit at the top of the repo, and the plan for what comes next sits in
`eduos/docs/`.

| File | What it's for |
| --- | --- |
| `AGENTS.md` | The working rules for people and coding agents: what never gets cut, the smallest complete change, patterns that have caused bugs before, how to review |
| `DESIGN.md` | Colours, type, 44px tap targets, words and the UI checklist |
| `eduos/docs/MASTER-ROADMAP.md` | The one roadmap, Phases 0 to 9, with status |
| `eduos/docs/COX-DIR-ROADMAP.md` | Classroom Exchange (COX) and National District Directory (DIR) slices, with status |
| `eduos/docs/MASTER-ROADMAP-PR-BACKLOG.md` | The remaining work, one row for each piece, with its status, tests and the number of PRs left |
| `eduos/docs/MASTER-ROADMAP-ACCEPTANCE.md` | Which roadmap rows passed their acceptance tests, in which run, and what each other built row still needs |
| `eduos/docs/LIVE-01-RELEASE-CANDIDATE.md` | Production integration checkpoints, targeted reconciliation and release HOLD evidence register |
| `eduos/docs/MASTER-ROADMAP-HISTORY.md` | Older dated snapshots, queues and slice logs from both files; not current |
| `eduos/docs/ENG-04` to `ENG-07` | Requirements, roadmap delivery, reproduce-first bug diagnosis, release evidence |
| `eduos/docs/SRV-04-OFFLINE-AGENT-DESIGN.md` | Approved design for the coding server's local AI model (SRV-03) and offline worker (SRV-04) |
| `eduos/docs/SRV-01-CODING-SERVER-DESIGN.md` | Approved design (with `SRV-01-BUILD-PLAN.md`) for the EdOS coding server installer |
| `eduos/docs/SRV-01-R520-BIOS-MAINTENANCE.md` | Official candidate firmware evidence, advisory profiles and owner-gated maintenance/recovery; no apply mechanism |
| `eduos/docs/ENG-05-GITHUB-AI-WORKFORCE.md` | Developer coordination register, existing agent lanes, assignment evidence and proposed GAI queue; no runtime authority |
| `eduos/docs/ENG-06-AGENT-EVALUATION.md`, `eduos/scripts/score-agent-evaluation.js` | Offline comparison of synthetic school-agent behavior, requiring fixed safety invariants and independent human review |
| `skills/` | Fourteen optional agent skills: accessibility, API work, architecture audit, Castle defense, CI repair, Flutter, release readiness, security review, UI design, risk review, 3D authoring, 3D verification, animation production, animation verification |
| `agent-skills/README.md`, `.agent/skills/` | Eight optional playbooks for coding agents: mode, feature, bug fix, investigation, verification, parallel work, arena, shipping |
| `.cursor/skills/verify-eduos/` | A helper that starts EduOS on a throwaway database with the synthetic demo district, to check a change in the running app |
| `docs/` (top level) | Federation architecture, the Time Capsule roadmap and its threat model |

Many files in `eduos/docs/` are feature write-ups and release notes kept as history. The `RELEASE-*`,
`README-32.*` and `VALIDATION-*` files directly in `eduos/` are older release records.
