# Upgrading EduOS 37.7.4 and later main-branch migrations

## 1. Check the runtime

Use Node.js 22 or later and PostgreSQL 15 or later. The package requires
Node.js 22+. For local development, `src/config.js` optionally loads variables
through `dotenv/config` when that package is available; production can inject
environment variables directly.

## 2. Run migrations as the owner

From the `eduos/` package, run migrations with the database owner URL:

```sh
DATABASE_URL=<owner url> npm run db:migrate
```

The runner's historical fixed list ends at
`050_restore_safe_generated_columns.sql`. It discovers every later numbered
migration with `shippedMigrations()` and applies the discovered files in
filename order. The checkout through ATH-14 part C (with its home-school
cards follow-up), WATCH-01 phone sign-in and playback, TRN-01 route change comments and ATH-14 state
association accounts (slices 1 to 3), Classroom Exchange, the WATCH-01 crew blur flag, recorded shows, star ratings, ATH-07 slices 1 to 4, COX-03C1, COX-03C2, WATCH-01 refund helpers, ATH-13 sanctions and appeals (slices 1 and 2), COX-04, HD-02 support requests, the SIGN-01 fresh sign-in for the district sports slip, LRN-06 slice 1 and its follow-ups, COX-06B, LRN-01 resource manifests, FIN-05 receipt matching and the enrollment document scan date OPS-10 meal account notes and TRN-06 slice 1 (bus eligibility rules and decisions) and SEC-09 slices 3, 6, 7 and 8 contains **381 numbered migration files**, with the highest
prefix at 390 (`390_sec09_quantum_safe_node_keys.sql`). Prefixes 335–390 are contiguous. 369 (ATH-13 sanctions) was reserved while #853 merged at 370; the two touch no common object and migrations apply by name, so an upgraded database applies 369 after 370 with the same result. A database already at 378, 380, or 381 applies 377 by name on its next migration run. The same applies to a database that ran 379 before 377 was available. Migration 377 changes no object modified by 378, 380, or 381. A database that has already applied 380, 381, 382 or 383 applies 379 afterward by name. Migrations 377, 379, 380, 381, 382 and 383 change separate objects.
Prefixes 084 and 141–149 are
intentionally unused. Prefixes 083 and 086 each have two historical files;
do not rename, renumber, fill gaps, or edit an already-applied migration.

The post-37.7.4 migration additions on this checkout are:

| Migration | Purpose |
|---|---|
| `206_attendance_current.sql` | Current attendance read model |
| `207_grade_integrity.sql` | Grade integrity constraints and protections |
| `208_assignment_co_teachers.sql` | Assignment co-teacher support |
| `209_health_office_visit_school.sql` | Health Office visit school boundary |
| `210_health_office_day_list_reads.sql` | Health Office day-list read guards |
| `211_health_office_visit_concurrent_edits.sql` | Concurrent Health Office visit edit protection |
| `212_school_today_fast_zone_check.sql` | School-local date/time helper |
| `213_district_place.sql` | District location and time-zone data |
| `214_push_devices.sql` | Push-device registration and delivery support |
| `215_transport_bus_gps.sql` | Active-run bus GPS data and authorization |
| `216_transport_eta_alerts.sql` | Per-run transport ETA alert state |
| `217_substitute_coverage.sql` | Substitute coverage and shift lifecycle |
| `218_coverage_digest.sql` | Coverage digest support |
| `219_counselor_interventions.sql` | Counselor intervention records |
| `220_counselor_digest.sql` | Counselor digest support |
| `221_reunification_handoff.sql` | School/bus/guardian reunification handoff |
| `222_teacher_schedule_collisions.sql` | Teacher and room schedule collision prevention |
| `223_classroom_media_foundation.sql` | Classroom-media metadata foundation |
| `224_classroom_media_asset_participants.sql` | Explicit media participant records |
| `225_classroom_media_guardian_consent.sql` | Guardian media consent and decision history |
| `226_transport_handoff_adults.sql` | Approved pickup adults for the assigned driver on an active run |
| `227_school_dismissal_crew.sql` | Principal-named dismissal and transport crew |
| `228_meal_service_records.sql` | Served-meal records, void reason and daily counts |
| `229_transport_driver_assignment.sql` | Route driver reassignment checks; route updates narrowed to the driver column |
| `230_meal_eligibility.sql` | Confidential free/reduced/paid meal category per learner, with history |
| `231_transport_rider_guard.sql` | Rider assignments: database checks for route, stop and learner school; updates narrowed to revoking |
| `232_transport_inspection_guard.sql` | Vehicle inspections: database holds today's school date, the route's bus label and the server clock |
| `233_meal_prices.sql` | Meal prices per school, service and category, with history; free is always 0 |
| `234_meal_accounts.sql` | Meal account ledger: deposits, district corrections, and a charge per served meal written by the database |
| `235_meal_balance_notice.sql` | Who to tell when a served meal takes a meal account below zero; the `meal_account` notification kind |
| `236_library_school_scope.sql` | Library loans, holds, borrower cards and overdue notices: school and role scope; a learner may only renew their own loan; nothing is deleted |
| `237_library_reservation_lifecycle.sql` | Library holds move queued, ready, fulfilled or cancelled in order; the database sets the times |
| `238_library_notice_recipients.sql` | Who gets an overdue or due-soon library notice: the learner and their parents and guardians, not custody-blocked; the `library` notification kind |
| `239_transport_driver_schedules.sql` | Weekly driver outlines per route and weekday: proposed by the school, approved by the district; a plan only, never the route's driver |
| `240_library_reading_log.sql` | School reading log: books a learner read and each book's grade level (`library_items.reading_grade`); append-only, voided not edited; no score or prediction |
| `241_access_reviews.sql` | Staff access reviews: green, yellow, red or black standing per staff membership, with history; review windows; red and black disable the membership, black is final |
| `242_facility_inspections.sql` | Facilities inspections: pass or needs work per school area, a needs-work result linked to its facilities work order; the school's date and the server clock; never changed or deleted |
| `243_facility_parts.sql` | Maintenance parts per school with a reorder level, and an append-only stock ledger (received, used on a facilities work order, correction) that never goes below zero |
| `244_operations_queue_scope.sql` | Operations queues and schedules: school and role scope (each queue's team, the school's principals and vice principals, the district, and the person an item is assigned to) |
| `245_school_assets.sql` | Each school's equipment and asset register (tag, category, location, condition, status); assets are retired, never deleted, and a retired asset no longer changes |
| `246_school_programs.sql` | Before- and after-school programs: a school activity of kind `program` with days, times and capacity, and per-learner enrollment requested by the family and decided by the school's leads |
| `247_field_trips.sql` | Field trips: a school activity of kind `field_trip` with a date, times and destination, planned and approved by the school's leads; a parent grants or declines permission for each child |
| `248_coverage_submit_handoff_screen.sql` | Substitute coverage: a substitute marks a finished shift submitted and a lead confirms it; handoff notes with a student's name or health, IEP or discipline details are refused (route and database) |
| `249_signing_verifications.sql` | User verification for signings: a short-lived, single-use proof of a fresh sign-in, tied to the user, the session and the exact agreement; permission-slip signatures require one |
| `250_trip_permission_verification.sql` | A parent's field-trip permission answer needs a single-use sign-in proof for this permission, this answer and the trip's destination, day and times; the database refuses an answer without it |
| `251_media_consent_verification.sql` | A guardian's approval of club, sport or classroom media showing their child needs a single-use sign-in proof for that item and child; denying and withdrawing don't. The runtime role reaches classroom consent only through a signed wrapper |
| `252_family_consent_verification.sql` | A family's yes to wellbeing check-ins, to sharing an athlete with MaxPreps or Hudl, or with an athletic association needs a single-use sign-in proof for those exact terms; opting out and revoking don't |
| `253_attestation_verification.sql` | An athletic director's eligibility attestation needs a single-use sign-in proof for that team, agreement and date range; withdrawing doesn't |
| `254_signing_verification_retention.sql` | The nightly retention job purges sign-in proofs that were never used (default 30 days) and used ones no signed record points at; owner-only function |
| `255_activity_day_roll.sql` | The day's roll for programs and field trips: marks per child per day, only for children on the activity today, by the activity's staff and the school's leads; nothing is deleted |
| `256_activity_movements.sql` | Drop-off and pick-up records for programs and field trips: a pick-up points at a release made through the school's own pick-up checks; append-only; the roll and the movements share one rule for who is on the activity today |
| `257_missing_child_alerts.sql` | The missing-child flow for programs and field trips: one alert per child per day 15 minutes after the start with no present, late or excused mark; neutral notices to the parents and the activity's staff; the parent's reply; escalation to the principal and vice principals. A job (`MISSING_CHILD_INTERVAL_SECONDS`, default 60, 0 = off) opens and sends them. |
| `267_emergency_contact_checks.sql` | Emergency contact checks (SAFE-08, slice 1): a school leader records that they verified a student's emergency contacts, and a linked parent or guardian without a custody restriction records that they confirmed them; append-only rows of who and when, with no contact data. The school and who are set by the database, and a check of the wrong kind for the caller is refused on direct SQL. | Additive |
| `268_transport_incident_reports.sql` | Transportation incident reports (TRN-05, slice 1): the route's assigned driver, or the school's principal or the superintendent, reports an operational bus incident (collision, breakdown, delay, road hazard, other) with a rider count and no student or location. The principal or superintendent follows it up with a note and closes it, in that order. The school, who and when are set by the database, the free text is screened for student names and health, IEP or discipline words, and a driver reads only their own reports. | Additive |
| `269_safety_school_plans.sql` | School emergency response plans (SAFE-10, slice 2): a school's principal or vice principal, or the superintendent, publishes a plan for a lockdown, shelter, evacuate or hold; every publication is a new, never-changed version. Leaders and the school's teachers read them; families, pupils and other schools do not. The version, who and when are set by the database, and a plan that names a student of the school is refused on direct SQL. | Additive |
| `271_homeschool_resources_syllabus.sql` | Home-school outside sites and syllabus (HSP-04, slice 1): family-side resource links and ordered syllabus items; grading links ordinary family work, with tenant-scoped forced RLS, no deletion, and a database-enforced unique course position. Link-out only; no vendor credentials or imported data. | Additive |
| `270_school_supply_requests.sql` | School supply requests (OPS-08, slice 1): a member of a school's staff asks for an item and a quantity; the school's principal or vice principal, or the superintendent, approves or declines it and later marks it fulfilled; the requester can cancel while it waits. Nobody decides their own request, the requester reads only their own, and a request that names a student is refused. The school, requester and times are set by the database. | Additive |
| `272_school_external_sites.sql` | Approved outside learning sites (HSP-04, slice 3a): a member of a school's staff proposes a site; the school's principal or the superintendent approves or declines it; pupils, families and staff of the school see only approved sites. Student-name screening covers title, provider and notes at the database boundary. Link-out only: no login for the site is stored and no student data is shared. Grants are in `runtime_grants.template.sql`. |
| `274_safety_plan_approvals.sql` | Emergency plan approval (SAFE-10, slice 3): a plan version counts as approved once a leader of its school other than its author (the school's principal or vice principal, or the superintendent) approves it. Only the newest version of a kind can be approved, once; approvals are append-only and read by exactly those who read plans. Who and when are set by the database, and the rules hold on direct SQL. | Additive |
| `275_school_supply_delegations.sql` | A principal delegates school supply decisions and fulfilment to an active vice principal at that school; revocation is permanent. Grants are in `runtime_grants.template.sql`. | Additive; vice principals now need a live delegation to decide supply requests |
| `276_emergency_contact_check_lapse.sql` | SAFE-08, slice 2: timestamps prior checks as lapsed after guardian, verified phone, pickup-adult, pickup-restriction or custody changes; includes automatic custody end-date transitions without storing contact data. |
| `277_transport_coverage_audit.sql` | Transport coverage audit (TRN-01, slice 2): `eduos_transport_coverage_gaps(school, weekday)` lists active routes with riders and no eligible driver or no approved outline for the weekday, and stops with riders and no time; it runs as the caller (their row-level security applies) and only for the school's principal or vice principal and the superintendent. The driver-outline guard (db/239) is replaced to refuse approving an outline while its route has a driver or stop gap. Grant is in `runtime_grants.template.sql`. | Additive; outline approval can now be refused |
| `278_school_supply_settings.sql` | School supply minimum (OPS-16, slice 3): one row per school holding the minimum request count (5 to 50) before the school's supply counts show in operations analytics. The school's principal sets it; the guard sets school, setter and time; a vice principal and the superintendent read it. Grants are in `runtime_grants.template.sql`. | Additive; a school with no row keeps the minimum of five |
| `279_contact_check_lapse_school_date.sql` | SAFE-08 fix: `eduos_emergency_contact_effective_change` decides that a custody restriction has expired by the school's date and the school's midnight (as `eduos_custody_in_force` does), not the database's UTC date. Only the function body changes; the db/276 grant stays. | Additive; a contact check lapses at the school's midnight, not UTC's |
| `280_student_profile_photos.sql` | PHOTO-01 slice 1: student profile photos. A district switch (off by default), a photo table with one pending and one approved photo per student, and functions that let school leaders upload, a linked guardian with custody rights approve, and the roll show only approved photos. Display only; nothing compares faces. |
| `281_governed_theme_preferences.sql` | UI-EDOS-THEMES-01, slice 2: persist a user's built-in theme separately from high-contrast mode; enforce district theme allowlists and optional forced-theme policy in the preference API. | Additive; defaults to Gold and preserves tenant RLS on existing preference and district rows |
| `282_district_safety_alerts.sql` | SAFE-06 slice 1: district alerts. Safety leads the superintendent names, a district alert sent to chosen schools or all, and definer functions to start, clear and list them. Runtime role has no direct table access. | Additive |
| `283_theme_preference_policy_guard.sql` | UI-EDOS-THEMES-01, slice 3: enforce the district theme allowlist and forced theme on direct writes to a saved theme, mirroring the preference API. Duplicate allowlist entries are harmless. | Additive; a direct write of a disallowed theme is now refused |
| `284_district_theme_policy_editor.sql` | UI-EDOS-THEMES-01, slice 4: district leads edit only their own district's allowlist and forced theme through an active-membership checked definer; duplicate allowlist entries are rejected. | Additive; runtime role keeps no direct district update grant |
| `285_transport_stop_editing.sql` | TRN-01 slice 3: managers add, retire, and reorder active route stops with append-only history and database guards. | Additive; stops are retired in place, and only the guarded function changes order |
| `286_emergency_contact_check_reminders.sql` | SAFE-08 slice 3: one neutral in-app reminder to active school leaders per lapsed staff verification; owner-only reminder ledger. | Additive |
| `266_safety_drill_schedule.sql` | Drill scheduling and completion evidence (SAFE-10, slice 1): a school's leaders schedule a drill (lockdown, shelter, evacuate or hold) for today or up to 400 days ahead, cancel it, or complete it with the closed drill incident of the same kind at the same school that was run after the schedule was made (one drill completes one schedule); who ended it and when are set by the database. Only leaders can read the schedule, so an unannounced drill stays unannounced. A guard trigger and the table's CHECKs enforce this on direct SQL. | Additive |
| `265_transport_route_editing.sql` | Route editing and retirement with history (TRN-01): a manager renames a route, changes its bus label, renames a stop or changes its time, or retires the route; guard triggers refuse a retired route, today's run in progress, and retiring with riders assigned; a trigger writes an append-only history (who, from, to) the runtime role can only read. Runtime grants narrow: `transport_stops` is insert and select, with column-level update of name and time only; `transport_routes` gains update of name, bus label and status. | Additive; narrows an existing grant |
| `263_staff_credentials.sql` | Staff credentials and expiry (OPS-04): a fixed kind and an expiry date per staff member, recorded, renewed and ended by the people who review that account (db/241 rules), read by them and by the staff member for their own; no licence numbers or documents; renewed by ending and recording the next. Reminders are a later slice. |
| `264_credential_reminders.sql` | Credential expiry reminders (OPS-04): a job tells a staff member and their school's principal and vice principals once when a live credential is 60 days or less from expiring and once when it has expired, with a neutral notice. Reminder rows are the job's alone (no runtime access); two definer functions list and stamp them. New setting `CREDENTIAL_REMINDER_INTERVAL_SECONDS` (default 3600; 0 turns it off, e.g. when cron runs it). | Additive |
| `262_employee_checklists.sql` | Staff onboarding and offboarding checklists (OPS-03): fixed items per kind, opened by the people who review that account (db/241 rules), each ticked once with who and when from the database, closed when all are done; "access granted" needs an active membership and "access removed" needs none. Records only; nothing is granted or removed. |
| `261_volunteer_roll.sql` | A volunteer marks today's roll and records drop-offs for the activity they are assigned to, through two definers that check an assigned, certified volunteer, today at the school, and a child on the activity today; the volunteer still reads and writes no roll table. Pick-up is not included. |
| `260_volunteer_roster.sql` | The volunteer's limited view of an activity they are assigned to: learners' names, grade levels and which forms are on file (physical, permission slips, trip permission), through one definer that checks the caller is an assigned, certified volunteer. Nothing else is readable. |
| `259_volunteer_role.sql` | The `volunteer` role (one school, made by the school's principal), closed to every table by default like the chief of staff, with certifications that expire on the school's date and assignments to a program or trip; leads certify, assign and end. Records only; the limited roll view is not built yet. |
| `258_program_fees.sql` | Fees and waivers for programs and field trips: a fee per activity set by the school's leads, and a waiver per child (up to the fee, a coded reason, ended and never deleted) read by the leads and the child's own family. Records only; no money is collected. |
| `287_financial_separation_of_duties.sql` | Shared financial-control action lifecycle, tenant isolation, independent initiator/approver/reconciler checks, and append-only audit events. |
| `288_procurement_purchase_requests.sql` | Immutable school/district purchase requests linked to FIN-13 separation-of-duties controls; request creation is atomic with the control action. |
| `289_procurement_vendor_directory.sql` | District-scoped procurement supplier directory, separate from marketplace app providers; identity is retained and status changes are controlled. |
| `290_purchase_request_vendor_links.sql` | Immutable link from a FIN-13-backed purchase request to an active vendor in the same district; vendor selection is retained and checked against the financial-control terms. |
| `291_hsp03b_private_school_operator_registry.sql` | Private-school operator registry, explicit school associations and operator-scoped aggregate status counts. |
| `292_ops07d_purchase_quote_capture.sql` | OPS-07d: immutable quote and line-item capture for the selected vendor; database checks require the line-item total to equal the submitted FIN-13-backed purchase request amount and currency. |
| `293_user_language_preferences.sql` | I18N-01 slice 1: one language choice per person, readable and changeable only by that person. Column-level grants; no delete. |
| `294_ops07e_purchase_order_issuance.sql` | OPS-07e: immutable purchase orders issued only from approved FIN-13 requests and their captured quotes. |
| `295_ops08_supply_purchase_links.sql` | OPS-08 slice 3: immutable manual link from an approved school supply request to a separately submitted, same-school FIN-13 purchasing request. |
| `296_safe06_communication.sql` | SAFE-06 slice 2: school message extensions, weather expiry, same-district school notices, and district snow-day/in-service notices. |
| `297_ath03_association_memberships.sql` | ATH-03 slice 1. District-scoped school association membership requests, approval, and withdrawal history. |
| `298_ath04_competition_groupings.sql` | ATH-04 slice 1. District competition groupings and school placement history, with association membership checked at approval. |
| `299_ath08_officials.sql` | ATH-08 slice 1. District official credentials and contest assignment history with approval and overlap checks. |
| `300_ath05_rulebooks.sql` | ATH-05 slice 1. District rulebook editions and local modification history with period overlap and approval checks. |
| `301_ath09_team_registrations.sql` | ATH-09 slice 1. Seasonal school team registrations with association membership checks and district approval history. |
| `302_ath10_contest_results.sql` | ATH-10 slice 1. Adds sanctioned contests and versioned district results. Preserves the existing school scoreboard. |
| `303_ath11_state_championships.sql` | ATH-11 slice 1. Adds championships and qualified school entries. The nullable contest link preserves existing ATH-10 schedules. |
| `304_ath12_national_championships.sql` | ATH-12 slice 1. Adds national championships and school entries linked to ATH-11 state entries. Existing rows need no backfill. |
| `305_lrn02_state_standards_mapping.sql` | LRN-02 slice 1. Adds state standards sets and district crosswalk mappings with independent approval. Existing rows need no backfill. |
| `306_lrn01_resource_standard_alignments.sql` | LRN-01 slice 1. Adds resource links to district standards with independent approval. Existing resources need no backfill. |
| `307_lrn03_course_curriculum_alignments.sql` | LRN-03 slice 1. Links courses to state standards sets with independent approval. Existing courses need no backfill. |
| `308_safe06_calendar_notice_audience_defaults.sql` | SAFE-06. Uses the same default audiences for district notice settings and calendar reads: staff for in-service days; families, students, and staff for snow days. Explicit district settings still apply. |
| `309_lrn05_assessment_item_bank.sql` | LRN-05 slice 1. Adds the reviewed district bank and source attribution for quiz copies. Existing quiz items need no backfill. |
| `310_lrn08_intervention_progress_monitoring.sql` | LRN-08 slice 1. Adds measures and dated observations to MTSS support plans. Existing plans need no backfill. |
| `311_lrn10_cte_programs_of_study.sql` | LRN-10 slice 1. Adds district CTE programs of study and course sequences. Existing courses need no backfill. |
| `312_lrn10_cte_student_participation.sql` | LRN-10 slice 2. Adds retained student participation in published programs. Counts use existing final course grades. No backfill is needed. |
| `313_student_photo_driver_run.sql` | PHOTO-01 slice 2. The assigned bus driver may see a rider's approved profile photo only while that route's run is in progress today. Display only; replaces one function, no new table, no backfill. |
| `314_lrn09_reading_proficiency_programs.sql` | LRN-09 slice 1. Adds district reading programs, draft benchmark bands and school-scoped screening results. No backfill is needed. |
| `315_lrn11_college_career_readiness.sql` | LRN-11 slice 1. Adds district readiness milestones and school-scoped completion records. No backfill is needed. |
| `316_lrn12_workforce_credentials.sql` | LRN-12 slice 1. Adds the fixed-code district workforce credential catalog and school-scoped student attainments. No backfill is needed. |
| `317_lrn13_continuing_education.sql` | LRN-13 slice 1. Adds the fixed-code district continuing-education catalog and staff completion records with credit totals. No backfill is needed. |
| `318_fin13c_private_school_refund_reconciliation.sql` | FIN-13c slice 1. Adds independent payout confirmation to private-school refunds and guards decision and confirmation history. Existing approved refunds retain their status without a backfill. |
| `319_fin13c_private_school_aid_provider_verification.sql` | FIN-13c slice 2. Requires independent verification before issuing an invoice with aid or discounts or recording payments through a provider. Existing approvals and issued invoices stay intact. A third active finance member or school administrator must verify legacy approved providers before new payments and legacy approved draft aid or discounts before issue. For approvals with missing or nonfinite timestamps, void and recreate the draft invoice or propose a replacement provider. Repeat approval and verification for the new record. |
| `320_fin02_school_budgets.sql` | FIN-02 slice 1. Adds per-school fiscal-year budgets and their lines, with draft, submitted, approved and returned states. A school's principal or vice principal prepares and a district finance member approves, never the same person, and approved lines are locked. No backfill is needed. |
| `321_fin04_purchase_budget_lines.sql` | FIN-04 slice 1. Links a purchase request to one approved same-school budget line. The initiator links while the FIN-13 action is submitted; the database locks the line and refuses a purchase larger than the remaining amount, so concurrent links cannot overspend. Links are immutable and rejected or cancelled requests free their amount. The table starts empty; no backfill is needed. |
| `322_fin05_vendor_invoices.sql` | FIN-05 slice 1. Adds immutable vendor invoices against an issued purchase order. Recording an invoice creates its FIN-13 `vendor_payment` action; the database locks the order and refuses invoices whose live total exceeds the order total, so concurrent invoices cannot overspend. Rejected and cancelled actions free their amount; approved, executed and reconciled invoices still count. The table starts empty; no backfill is needed. |
| `323_fin04_require_budget_line.sql` | FIN-04 slice 2. Refuses to issue a purchase order for a school-level purchase request that has no linked approved budget line; the API returns 409 `purchase_order_requires_budget_line` and `eduos_purchase_order_guard` raises 23514 on direct SQL. District-level requests stay exempt because they cannot link to a school budget line. The linker now also accepts an `approved` action while no purchase order exists, so a school request approved before this migration can still be linked. Orders already issued are untouched and no row needs a backfill. |
| `324_student_photo_pickup_crew.sql` | PHOTO-01 slice 3. The school's named dismissal crew may see the approved photo of a learner with a pick-up event today at their school. Display only; replaces one function, no new table, no backfill. |
| `325_student_photo_restrictions.sql` | PHOTO-01 slice 4. A district or school can restrict where a learner's photo shows (teacher roll, bus run, pick-up queue) or is taken; the stricter rule wins. Adds one definer-only table and three functions, and replaces the photo reader and upload-start functions. No backfill; nothing is restricted until a leader sets it. |
| `326_student_photo_missing_notices.sql` | PHOTO-01 slice 5. A weekly neutral in-app notice to a school's active principals and vice principals when a student has no approved or pending photo, for districts that turned photos on. One ledger table (no direct grant) and two functions; the owner job runs every 6 hours (`PHOTO_MISSING_NOTICE_INTERVAL_SECONDS`, 0 turns it off). No backfill. |
| `327_student_photo_withdrawal.sql` | PHOTO-01 slice 6. A linked guardian can withdraw or restore a child's profile photo. Withdrawal hides it from staff places (teacher roll, bus run, pick-up queue) but not from the family or the school's leaders. While a live, non-drill district alert covers the school, staff still see the photo and place restrictions on roll, run and pickup are lifted; taking a new photo stays restricted. One definer-only table and four functions. No backfill. |
| `328_district_alert_recipients.sql` | SAFE-06 slice 3. One function, `eduos_district_alert_recipients`, that lists whom to notify for a live district alert: active staff at each included school and, for a live alert only, guardians linked to a child there (custody rules apply). Callable only by the district's alert senders. No new table, no backfill. |
| `329_hsp10_employee_records.sql` | HSP-10 slice 1. Private-school employee records: an `hr_representative` flag on office memberships (registrar, finance, staff), and three append-only tables for credentials (fixed kinds, expiry dates, submitted then approved by someone else), contracts and an onboarding and offboarding checklist, under forced RLS (a manager reads all, anyone else reads only their own). Two functions for the manager check and the staff list. No backfill, no document upload, no deletion. |
| `330_fin11_grants_administration.sql` | FIN-11 slice 1. Adds grant awards and expenditures. Apply the runtime grants template with the migration. |
| `331_calendar_notice_recipients.sql` | SAFE-06 slice 4. One function, `eduos_district_calendar_notice_recipients`, that lists whom to notify for a snow-day or in-service notice: the audience groups the superintendent set (staff, families, students) at the chosen schools, families only where custody is not blocked. District senders only. No table, no backfill. |
| `332_lrn04_curriculum_units.sql` | LRN-04 slice 1. Adds curriculum units with drafts, independent publishing and kept versions. New table only, no backfill. Apply the runtime grants template with the migration. |
| `333_district_page_links.sql` | DIST-LINKS slice 1. The district's and each school's own official web pages (https only, typed by staff); everyone in the district reads them, the superintendent and a school's principal set them, and links are retired, never deleted. Apply the runtime grants template with the migration. |
| `334_lrn04_principal_curriculum_publishing.sql` | LRN-04. Lets a principal review or send back curriculum units for their own school; only the district publishes or retires. Adds two nullable columns to `curriculum_units`, one function, a replaced policy and guard. No backfill. Apply the runtime grants template with the migration. |
| `335_lrn04_curriculum_unit_standards.sql` | LRN-04. Tags curriculum units with state standards from the course's approved standards sets, changed only on the author's draft. New table only, no backfill. Apply the runtime grants template with the migration. |
| `336_watch01_viewer_accounts.sql` | WATCH-01 slice 1. Viewer accounts for people outside a district who sign in with Google, Apple or Microsoft: accounts, provider identities, sessions, one-time sign-in state and an audit log, each in its own table with forced row security, reached by the runtime role only through definer functions. `eduos_purge_sessions` also clears viewer sessions. New tables only, no backfill. Apply the runtime grants template with the migration. |
| `337_watch01_viewer_passkeys.sql` | WATCH-01 slice 1b. Passkeys for viewer accounts: the public key, counter and name of each passkey, and one-time challenges, with forced row security and definer functions only. Adds `passkey` as a viewer sign-in and audit kind. New tables only, no backfill. Apply the runtime grants template with the migration. |
| `338_federal_district_directory.sql` | DIST-LINKS 03. A district's read-only copy of the federal (NCES) district list from a file Master Control signs: two tables (the releases loaded, and one row per district with its https website or none) and `eduos_load_federal_directory`, the superintendent's only way to load a release after the route checks the signature. Older rows are replaced on a newer load. No backfill; nothing shows until a release is loaded. Apply the runtime grants template with the migration. |
| `339_ath_audit_batch2_guards.sql` | ATH-2/ATH-3/ATH-11 audit batch 2. Tightens team-registration placement checks, contest opponent/membership checks, and championship entry membership checks. Function replacements only; no new tables or grants. |
| `340_watch01_public_streams.sql` | WATCH-01 slice 2. A `public` stream audience; a district switch `district_stream_settings.public_streams_allowed` (default off) that must be on before a school marks a stream public; triggers that refuse a public stream, or a new title for one, when the event title names a student of the school; and the viewer catalog definer (listing fields only). Existing streams keep their audience. Apply the runtime grants template with the migration. |
| `341_lrn04_curriculum_syllabus_outlines.sql` | LRN-04. Lets teachers submit a syllabus or unit outlines instead of full units, unless the district turns on `curriculum_full_units_required` (off by default). Adds a defaulted column to `district_settings` and `curriculum_units`, one function and a replaced guard. Existing units become full units. Apply the runtime grants template with the migration. |
| `342_audit_batch6_low_hardening.sql` | Aligns school message and peer notice permissions, excludes cancelled events from official bookings, and checks coaches and linked competitions before registration or entry changes. No signature changes. |
| `343_audit_deferred_permissions.sql` | Protects verified contest results, scopes live SRO status access, restricts schedule writes to school leads and includes vice principals in school message management. Apply the runtime grants template for the SRO policy helper. |
| `344_trn04_substitute_driver_handoff.sql` | TRN-04. Adds school-day handoffs for assigned bus driver shifts and scopes manifests, inspections and run operations. Apply the runtime grants template before starting the API. No backfill. |
| `345_ath14b_cross_district_challenges.sql` | ATH-14 part B slice 1. Open challenges and games between districts on the same deployment: the superintendent's opt-in settings, a school's challenges, one game row per side and an append-only signed message log, under forced RLS. Definer functions list other opted-in districts' open challenges and deliver signed messages. No student data crosses districts. No backfill. Apply the runtime grants template with the migration. |
| `346_ath14b_cross_district_rosters.sql` | ATH-14 part B slice 3. A superintendent's `share_eligibility` choice on the exchange settings (off by default) and one table holding the latest roster another district sent for an agreed game: each athlete as exactly `name` and `eligible`, enforced by a check, under forced RLS that lets only the receiving school's athletic director read it. Definer functions deliver a roster, answer whether a district shares, and remove a district's sent rosters when it stops sharing. No backfill. Apply the runtime grants template with the migration. |
| `347_ath14c_athletic_trainer_role.sql` | ATH-14 part C step A. Adds the `athletic_trainer` school membership role (an athletic trainer or medical examiner at one school), closed by default like the volunteer: a `no_athletic_trainer` restrictive policy on every table with row security, own-rows-only policies on accounts, and `eduos_close_to_chief_of_staff` now closes later tables to it too. Numbered 344 because `main` already has prefixes up to 341 and ATH-14 part B's two migrations go before it. No table, no backfill. Apply the runtime grants template with the migration. |
| `348_ath14c_district_sports_slips.sql` | ATH-14 part C step B. The district sports slip: one slip per season written by the district office's superintendent, carrying the district's sharing statement for medical action cards that travel to another district, and append-only guardian signatures that keep the statement, its version and its SHA-256. Definer-only under forced RLS, like the Health Office; a new version for overlapping days closes the old one. No backfill. Apply the runtime grants template with the migration. |
| `349_ath14c_traveling_medical_cards.sql` | ATH-14 part C step C. Medical action cards for traveling teams: the host athletic director's per-game trainer assignment, the traveling school's record of which card went to which game (no card text), and the host's received cards (athlete name and the four HO-02 card fields, a treated mark and an expiry at midnight after the game day in the host school's time). Definer-only under forced RLS. Definers let the traveling school's nurse or athletic trainer send (checking the agreed game, both districts opted in, the signed district sports slip and an active shared card), the host athletic director or assigned trainer read and mark treated, and the home nurse mark the log updated, which deletes both sides. Extends `ho_read_log`'s record types; every read is logged. Adds the `eduos_retention_feature_medical_cards` purge to the nightly retention run. No backfill. Apply the runtime grants template with the migration. |
| `350_watch01_viewer_passes.sql` | WATCH-01 slice 3. A viewer buys a stream pass or season stream pass through the district's own checkout: each viewer who buys gets one buyer row in `users` (issuer `urn:eduos:viewer`, no sign-in) that a trigger keeps out of every district, family and private school; a restrictive policy lets the `viewer` role order one stream pass at a time and nothing else; the payment and settlement policies accept `viewer` beside `parent`; `viewer_pass_orders` records where each order lives; the catalog names each pass's ticket type. Apply the runtime grants template with the migration. |
| `351_watch01_viewer_watch.sql` | WATCH-01 slice 4. One definer, `eduos_viewer_event_place`, that gives a viewer's access check the event's district and school only while its latest stream is public, not over, in a district that allows public streams. The district's existing stream gate (kill switch, media consent, pass) then runs as the viewer's buyer row. No table, no backfill. Apply the runtime grants template with the migration. |
| `352_trn01_route_change_comments.sql` | TRN-01 slice 3. Adds an optional staff `comment` (1 to 500 characters) to `transport_route_changes`; the route and stop history triggers copy it from the transaction's `app.route_change_comment` setting, and the route guard refuses retiring a route without one. Who reads the history is unchanged. Existing history rows keep a null comment. Apply the runtime grants template with the migration (one new helper function). |
| `353_ath14c_home_athlete_cards.sql` | ATH-14 part C follow-up. An athletic trainer reads the HO-02 action cards (the four plain fields, never the clinical text) of its own school's athletes: active cards shared with staff, for learners on an active roster of a published sport at that school, only while the trainer holds an active `athletic_trainer` membership there. One definer, `eduos_athletic_home_cards()`; adds the `home_athlete_cards` read-log type, and every read is logged. No table, no backfill. Apply the runtime grants template with the migration. |
| `354_watch01_viewer_native_sign_in.sql` | WATCH-01 slice 5, phone sign-in for viewers. `viewer_pending_logins` gains the app's challenge and redirect; `viewer_native_handoffs` holds a single-use 60-second code (no session secret) under forced RLS with no runtime access; `eduos_viewer_take_login` is dropped and recreated with two more columns; definers start a phone sign-in, hand off, and redeem the code into a viewer session. Off while `NATIVE_APP_REDIRECT_URIS` is empty. No backfill. Apply the runtime grants template with the migration. |
| `355_ath14_state_associations.sql` | ATH-14 state association accounts, slice 1. Six owner-only tables outside every district tenant (associations, vouches, titles, staff, district chairs and an append-only audit trail), each with forced row security, an owner-only `tenant_isolation` policy and the chief-of-staff closure; the runtime role reaches them only through `eduos_state_association*` definers. A district's superintendent or district IT proposes an association and vouches (one vouch per district); the third district's vouch, or `scripts/activate-state-association.js` run as the owner, activates it. Staff are viewer accounts. No student data, no backfill. Apply the runtime grants template with the migration. |
| `356_watch01_stream_playback.sql` | WATCH-01 slice 6, the streaming service connection. One definer, `eduos_stream_playback_secret`, the only reader of the district's sealed livestream credentials: it answers for one live stream in the caller's own district, so the API can sign the provider's playback address (Mux) for someone the stream gate has just let in. The credentials stay unreadable to the runtime role. No table, no backfill. Apply the runtime grants template with the migration. |
| `357_ath14_association_oversight.sql` | ATH-14 state association accounts, slice 2. A district-tenant `district_association_links` table (forced row security, `tenant_isolation`, definer-only, chief-of-staff closure) for the superintendent's links to active associations; `overseen_by` on `athletic_cross_district_games`, set only by a definer; and two owner-only tables outside every district tenant, `state_association_games` (an overseen game's sport, level, start and the two school names) and `state_association_rosters` (each district's latest signed `association_roster`, each athlete exactly name, school, grade and eligible by a CHECK). Definers let the superintendent link and unlink (unlinking deletes the association's copies of that district's rosters at once), the host school's athletic director mark a scheduled game overseen by an association both districts link to, each side's athletic director send only athletes whose guardian granted the district sports slip, and the association's Eligibility and admin groups read them. Adds the `eduos_retention_feature_association_rosters` purge to the nightly retention run (the day after the game). No backfill. Apply the runtime grants template with the migration. |
| `358_classroom_exchange.sql` | COX-01. Definer-only, forced-RLS school participation, free physical lots, claims and audit events. Off by default; no backfill. Cross-district resource projections require both schools to opt in. Apply the runtime grants template before starting the API. |
| `359_ath14_association_officials.sql` | ATH-14 state association accounts, slice 3. A `playoff` flag (default false) on `athletic_cross_district_games` and `state_association_games`, set only by the host athletic director's oversight mark (`eduos_athletic_association_oversee` is dropped and recreated with a third argument; `state_association_games` gains `game_day`, backfilled from the host school's time). Two owner-only tables outside every district tenant, `state_association_officials` (name, registration number, sports, certified dates; no contact details) and `state_association_official_assignments`, and a district-tenant `athletic_association_officials_received` (forced row security, `tenant_isolation`, definer-only, chief-of-staff closure) holding each district's copy of the signed `association_official` changes. The association's Officials and admin groups keep the list and assign active officials certified on the game day to the playoff games it oversees. The ATH-08 assignment guard now refuses a district's own request or approval on such a game's contest (`playoff_officials_by_association`); every other game is unchanged. No backfill beyond `game_day`. Apply the runtime grants template with the migration. |
| `360_watch01_stream_blur_flags.sql` | WATCH-01 slice 7, the crew's blur flag. One definer-only table, `event_stream_blur_flags` (a streamed event's students to blur or keep off camera, with no reason stored), under forced RLS with no runtime access. Definers let the school's principal or the superintendent set and clear a flag for a student of the event's school, and let the event's crew (its school's principals, the superintendent, its creator and its activity's coaches and advisors) read the list together with the event's students whose media consent isn't approved. Nothing reads images. No backfill. Apply the runtime grants template with the migration. |
| `361_watch01_stream_recordings.sql` | WATCH-01 slice 7, recorded shows. One definer-only table, `event_stream_recordings` (an event's recording as the streaming service's playback ID, an optional last day, and who published or withdrew it), under forced RLS with no runtime access. Definers let the school's principal or the superintendent publish a recording only once the event is over and its media consent is handled (every participant consented, or the lead says those who haven't are hidden in the recording), and withdraw it. The livestream credentials reader (db/356) also signs a published recording's address, and viewers get a catalog of public recorded shows and can buy their passes after the event (db/350's pass place is replaced). The video stays with the service; nothing reads images. No backfill. Apply the runtime grants template with the migration. |
| `362_cox_district_oversight.sql` | COX-02. Replaces `eduos_cox_dashboard()` so the superintendent's school list also carries per-school counts (pending reviews, drafts, unreserved lots, active and partly confirmed reservations, completed transfers, expired reservations) for lots the school offers. Counts only; no identifiers, titles or other districts' details. No new table, grant or backfill. |
| `363_cox_pickup_review.sql` | COX-03A. Adds a superintendent-only read projection for partially confirmed pickups involving the district. No staff identities, titles, other district school IDs, new grants, or mutation actions. No backfill. |
| `364_ath07_physical_in_eligibility.sql` | ATH-07 slice 1. Adds `physical_rule` (`block`, `warn` or `off`): existing policy rows and districts start on `warn` and new ones on `block`, the owner's answers; `districts.physical_rule_start` holds the starting rule for a district with no policy row yet and `physical_days` (30 to 800; default 365) to the superintendent-only `sports_eligibility_policy`, and replaces `eduos_sports_eligibility_inputs()` so it also returns each athlete's latest physical clearance dates (db/152, dates only) and the school's today. **Behaviour change on upgrade:** in every district, an athlete with no physical on file or an expired one becomes not eligible (in the team view, the coach workspace, association attestations and the cross-district and association rosters, which still carry only `eligible: false`) until the dates are recorded or the superintendent chooses `warn` or `off`. No new table, grant or backfill. |
| `365_watch01_show_ratings.sql` | WATCH-01 slice 8, star ratings and the New and Popular lists. One definer-only table, `event_show_ratings` (one row per show and person: 1 to 5 stars and when, with no text), under forced RLS with no runtime access. Definers let a viewer, parent or pupil who holds a stream pass for the show (or its season) set and change their own stars, read their own, and give viewers each public show's average, count and the passes sold in the last 30 days, which only orders the Popular list. No backfill. Apply the runtime grants template with the migration. |
| `366_cox_pickup_review_decisions.sql` | COX-03C1. Guarded superintendent review decisions on partly acknowledged pickups, using existing exchange event records; no new table or custody change. Apply runtime grants template. |
| `367_cox_pickup_dispute_resolution.sql` | COX-03C2. Adds superintendent dispute resolution, a district and target event index and local review status. Cross-district cancellation requires matching choices. Apply the runtime grants template. |
| `368_watch01_viewer_refund_helpers.sql` | WATCH-01 slice 9, refund helpers for viewer passes (the owner chose "Helper asks, principal confirms"). Two definer-only tables, `viewer_refund_delegates` (staff a school's principal or the superintendent names, for up to 90 days) and `viewer_refund_requests` (a helper's request and the lead's decision), under forced RLS with no runtime access. Definers let the lead name and remove helpers (a vice principal, teacher or school secretary at that school, never themselves), let a helper list that school's viewer sales and ask for a refund once per sale, and let the lead see and decide requests (never their own). Confirming runs the existing refund as the lead, so no payment, ticket or ledger rule changes. No backfill. Apply the runtime grants template with the migration. |
| `369_ath13_association_sanctions.sql` | ATH-13 sanctions, slice 1. Four owner-only tables outside every district tenant (`state_association_members`, each linked district's latest signed `association_members` list of member schools, sports and teams, names only by a CHECK; `state_association_sanctions`; append-only `state_association_sanction_versions` and `state_association_sanction_events`) and two district-tenant tables (`athletic_sanctions_received` and append-only `athletic_sanction_messages_received`, each with forced row security, `tenant_isolation`, definer-only and the chief-of-staff closure; the stored message's keys are fixed by a CHECK). `district_association_links` gains `members_ref` and `members_sent_at`; `eduos_district_association_links` is dropped and recreated with them, and the db/357 unlink also deletes the member list. The association's athletics and admin groups issue, amend, rescind and close a sanction (warning, recorded fine, probation, forfeit, postseason ban, coach suspension) against a school, team or coach on the list, each change delivered to the district's copy in the same transaction; the superintendent, the school's principal and athletic director, and the named coach read it, with in-app notices that name only the school. `athletic_contest_results` gains `sanction_ref` (a correction only), checked by a new trigger. Record only, no automatic deletion yet. No backfill. Apply the runtime grants template with the migration. |
| `370_ath07_trainer_recorder_auth.sql` | ATH-07B. Only active school nurses and athletic trainers record dates. Trainers use scoped functions for active athletes on published school teams. Optional annual cutoffs apply to new records only. Apply the runtime grants template with the migration. |
| `371_cox_notifications_reminders.sql` | COX-04. Apply the runtime grants template before starting the API. New commands queue neutral staff notices. Existing reservations qualify for reminders during their last 12 hours or after 24 hours with one confirmation. Set `COX_REMINDER_INTERVAL_SECONDS` (default 3600, 0 disables scheduled runs). Each run stamps up to 200 recipient and stage combinations in the outbox transaction. |
| `372_sports_slip_signing_verification.sql` | SIGN-01 for the ATH-14 part C district sports slip (db/348). A guardian's yes needs a single-use fresh sign-in proof for that slip, its statement's SHA-256 and the child, like every other guardian signature; declining, which also withdraws an earlier yes, never waits on one. Adds `signing_verification_id` (nullable, referencing `signing_verifications`) to `district_sports_slip_signatures`, adds the definer `eduos_sports_slip_signing_sha256(uuid, uuid)`, and replaces `eduos_sports_slip_sign` with a six-argument version that takes the proof (the five-argument version is dropped). Existing signatures keep a null proof and still count. Clients must send `verificationId` with a yes: the web app does; the Flutter app offers decline only until SIGN-01's native return is built. Apply the runtime grants template with the migration. |
| `373_ath07c_physical_form_files.sql` | ATH-07C. Apply runtime grants. Existing dates stay unchanged. Configure private media storage and ClamAV as for Class Share. The superintendent must set retention in Health office settings (30 to 36,500 days from upload). Run the owner retention job nightly with bucket access. Under a legal hold, forms remain in place. |
| `374_lrn06_course_groups.sql` | LRN-06 slice 1, differentiated instruction. Three tables under forced row security with `tenant_isolation` and the chief-of-staff closure: `course_groups` (named by the course's teacher; read by the course's teacher, its assignment co-teachers and the school's principal or vice principal), `course_group_members` (one group per learner per course, enrolled learners only, placed by hand) and `assignment_versions` (per assignment and group: instructions and due date, NULL meaning the base assignment's; read and written by the assignment's managers). `quiz_items` gains `assignment_version_id` for a version's own questions; the unique (assignment, seq) constraint becomes a unique index on (assignment, version, seq). `assignment_submissions` and `quiz_attempts` gain `assignment_version_id`, stamped by a trigger with the version the work was made on. `eduos_quiz_keys` and `eduos_quiz_record_auto` now cover only the attempt's own questions; a new restrictive `version_scope` policy lets learners and families read only their own version's questions. Learners and families read their version through `eduos_learner_version_of`, never the tables. Existing work stays on the base assignment (NULL). No backfill. Apply the runtime grants template with the migration. |
| `375_hd02_support_requests.sql` | HD-02, support requests (server only). Two tables under forced row security with the chief-of-staff, volunteer and athletic-trainer closure: `support_requests` and `support_request_replies`. A requester reads and writes only their own, in the school context it was made in; pupils have none, and no support staff read them until the HD-04 queue. No backfill. Apply the runtime grants template with the migration. |
| `376_lrn06_followups.sql` | LRN-06 follow-up. One security-definer function, `eduos_course_version_dues(uuid, uuid[])`, granted in the runtime grants: each listed learner's own version due dates for a course's published or closed work in one query, with the same access checks as `eduos_learner_version_of`; the gradebook uses it in place of one call per learner per assignment. No table changes. Apply runtime grants. |
| `377_lrn01_resource_manifest.sql` | LRN-01 adds nullable manifest and entry IDs and the original proposal to catalog rows. Existing rows need no backfill. |
| `378_cox_saved.sql` | COX-06B adds private Classroom Exchange favorites and one saved search per account and district. Both tables start empty. |
| `379_fin05_purchase_order_receipts.sql` | FIN-05. Adds an empty, append-only goods receipt table and a guarded recording function. No backfill. Existing invoices start with no received value. |
| `380_hd04_support_queue.sql` | HD-04, support staff queue (server only). Adds `priority`, `assignee_user_id`, `escalated_at` and `resolved_at` to `support_requests`, `eduos_support_staff`, and a stricter status guard. Replaces 375's `own_requests` policy with read, insert and update policies: the school's principal and vice principal now read and update their school's requests and replies; the superintendent and IT admin read district staff's own and those a school escalated. No backfill. Apply the runtime grants template with the migration. |
| `381_hd05_support_notices.sql` | HD-05 slice 1. Adds the `support` kind to `notification_outbox`. No new table, grant or backfill. |
| `382_enrollment_document_scanned_at.sql` | SEC, owner's decision of 22 December 2026 ("Scan before opening"). Adds a nullable `scanned_at` to `enrollment_documents` (db/062): every new upload sets it after ClamAV passes it, and a document without it (one stored before uploads were scanned) is scanned when it is first opened and refused while ClamAV finds it infected, is unreachable or isn't configured (docs/MEDIA-STORAGE.md). **Behaviour change on upgrade:** without `CLAMAV_HOST`, older enrollment documents can't be opened until scanning is turned on. No backfill; existing rows keep NULL. Forced RLS and the policies are unchanged. Apply the runtime grants template with the migration: the runtime role's UPDATE column grant on `enrollment_documents` gains `scanned_at`. |
| `383_ath13_sanction_appeals.sql` | ATH-13 appeals, slice 2. Two owner-only tables outside every district tenant (`state_association_sanction_appeals`, one appeal per sanction version with its grounds, hearing date and decision; append-only `state_association_sanction_appeal_events`) and two district-tenant tables (`athletic_sanction_appeals` and append-only `athletic_sanction_appeal_messages`, each with forced row security, `tenant_isolation`, definer-only and the chief-of-staff closure; the stored message's keys are fixed by a CHECK). The superintendent or the sanctioned school's principal files and withdraws an appeal by the version's appeal date; the association's athletics and admin groups set the hearing date; only its admin group decides, never the version's issuer, and a decision amends or rescinds through the db/369 definers. **Signature change:** `eduos_state_association_sanction_amend` is dropped and recreated with a seventh argument (the signed message that closes an open appeal as superseded); a server older than this migration can't amend until it is upgraded too. Received appeal messages raise the db/369 in-app notice. No backfill. Apply the runtime grants template with the migration. |
| `384_ath07d_return_to_play_holds.sql` | ATH-07D, return-to-play holds. Three definer-only Health Office tables (`ho_rtp_holds`, append-only `ho_rtp_steps`, `ho_rtp_notes`) with forced row security, `tenant_isolation`, `definers_only` and the chief-of-staff closure; `ho_settings` gains the district's concussion steps and clearing credentials (NULL means the starting five steps and MD, DO, NP, PA); `ho_physical_links` can also carry a clearance note; three new `ho_read_log` record types. `eduos_sports_eligibility_inputs()` adds an open-hold flag. No backfill. Apply the runtime grants template with the migration. Lifting a hold needs the physical form retention setting and the same private storage and ClamAV as db/373; lifted holds and their notes are purged after that period, counted from the lift, unless a legal hold is on. |
| `385_meal_entry_note.sql` | OPS-10 adds an optional internal note for deposits and corrections. Existing entries remain unchanged. Reapply the runtime grants template to keep notes write-only. |
| `386_trn06_eligibility_rules.sql` | TRN-06 slice 1, bus eligibility rules and decisions (server only). Two definer-only tables with forced row security, `tenant_isolation`, `definers_only` and the chief-of-staff closure: `transport_eligibility_rules` (one row per district: walking limits in miles per grade, the hazard and program lists, courtesy riders on or off, and `warn` or `require` at rider assignment) and append-only `transport_eligibility_decisions` (learner, school, school year, outcome, basis, named hazard or program, the distance a manager measured, who and when; no location or address). The superintendent sets the rules; the principal or vice principal at the learner's school, or the superintendent, records decisions. **Behaviour change:** `eduos_transport_rider_guard()` (db/231) also refuses a new rider without a current eligible decision when the district says `require`. A district without a rules row (every district already on EduOS) warns; `src/bootstrap-district.js` gives a new district `require`. No decision assigns or revokes a rider, and no backfill. Decisions are purged with the learner's records and after their school year plus `RETENTION_TRANSPORT_DAYS`, unless a legal hold is on. Apply the runtime grants template with the migration. |
| `387_sec09_quantum_safe_keys.sql` | SEC-09 slice 6. Raises the length limits on `portfolio_packages.signature` and `signer_public_key` and on `storage_devices.public_key`, for the second key and signature. No backfill, table or grant. Existing rows don't change. |
| `388_sec09_quantum_safe_passkeys.sql` | SEC-09 slice 7. `viewer_passkeys` also accepts ML-DSA keys (key type AKP, algorithms -48 and -49). No backfill, table or grant. Existing passkeys don't change. |
| `389_sec09_wallet_record_check.sql` | SEC-09 slice 8. Replaces `eduos_wallet_credential_status` so the server also gets the credential's title, kind and issue date from the school's record. Same grant. The public answer doesn't carry them. |
| `390_sec09_quantum_safe_node_keys.sql` | SEC-09 slice 3. Raises the length limits on `eden_nodes.sign_public` and `box_public`. Existing rows stay, but school nodes enrolled before this must enrol again: see "Moving to EDEN-CERT-2" in `UPGRADING-32.7.0.md`. |

These migration names describe schema changes, not proof that every associated
client workflow or production integration is enabled. In particular, migrations
223–225 establish metadata, participant, and consent foundations; they do not by
themselves enable classroom-media upload, byte storage, scanning, delivery, or
publication. Likewise, 227, 228, 229 and 230 are API/database slices whose crew,
meal-service, driver-assignment and meal-eligibility screens are still pending. See `docs/MASTER-ROADMAP.md` for implementation status.

After migrations, the runner reapplies `db/runtime_grants.template.sql` on
every run unless `MIGRATE_APPLY_GRANTS=false`. The template substitutes
`EDUOS_APP_ROLE` (default `eduos_app`) and the connected database name. The
runtime role must already exist, must not be a superuser or have `BYPASSRLS`,
and must not own EduOS tables. Migration and server startup refuse unsafe
runtime roles.

FED-09 slice 1 adds `db/master-control/008_service_catalog.sql` to the separate
Master Control schema. Run `npm run mc:migrate` using the Master Control migration
owner and the configured `MC_APP_ROLE` before starting the updated Master Control
server. This applies the migration and runtime grants. Existing records need no
backfill. See [FED-09 acceptance](FED-09-ACCEPTANCE.md) for API verification.

## 3. Start the application

`assertSchemaReady()` refuses startup if `schema_migrations` is missing, the
runtime role cannot read it because grants are stale, or any shipped migration
is unapplied. Its error directs operators to run `npm run db:migrate` with
`DATABASE_URL` set to the migration owner role.

## 4. 37.7.4 changes

The weather Update/Cancel fix is migration
`133_weather_alert_updates.sql`. It replaces `eduos_weather_record` with
`CREATE OR REPLACE`; it makes no table changes and adds no grants. See
`RELEASE-NOTES-37.7.4.md` for the release details.

The Flutter app version in `mobile/flutter/pubspec.yaml` is
`37.7.4+370704`, aligned with the package version 37.7.4.

### ATH-15 participation and safety reports

ATH-15 uses existing runtime grants and row-level security through migration 304. The report requires no schema changes or backfill.

`GET /api/athletics/participation-report` accepts one of these inclusive ranges:

- `from=YYYY-MM-DD&to=YYYY-MM-DD`
- `schoolYear=YYYY-YYYY` with consecutive years, covering July 1 through June 30

Optional `sportTitle` matches the stored title exactly, including case. Omitting it includes all sports.
An optional `schoolId` UUID requests one school within the caller's scope. By default, district
superintendents see all district schools and a district total. Principals, vice principals and assigned
athletic directors see their own school. The route allows 30 requests per account per minute and audits
successful requests with the actor, district and scope IDs, normalized date range, and a SHA-256 digest
of the optional sport title.

The response's `data` contains `districtId`, a `schools` array with `schoolId` on each row, and
`districtTotal` for district-wide requests. Each row and total use the same metrics:

| Field | Counting rule |
| --- | --- |
| `approvedTeamRegistrations` | Currently approved ATH-09 registrations whose effective dates overlap the range |
| `participants` | Distinct students on current active rosters of those teams, counted once per school and once across the district. The roster stores current status, so past ranges do not reconstruct past rosters. |
| `contestsScheduled`, `contestsCancelled` | ATH-10 records grouped by current status and attributed to the host school. The school event's host-local start date determines inclusion, with a UTC fallback. |
| `contestsVerified`, `forfeits` | Current verified ATH-10 results, including a forfeit count based on the verified outcome |
| `contestsWithApprovedOfficials` | Scheduled contests with at least one approved ATH-08 assignment for the linked school event |
| `stateEntriesConfirmed`, `statePlacements`, `nationalEntriesConfirmed`, `nationalPlacements` | Confirmed entries and entries with final placements at published ATH-11/12 championships whose dates overlap the range |

`participants` is an object with `count` and `suppressed`. The minimum `MIN_REPORT_CELL` is 10.
Counts below 10, including zero, return `{ "count": null, "suppressed": true }`. If any school
participant cell is suppressed, the district participant total also returns that marker. Other
counts are integers and may be zero. Roster identifiers stay inside the database aggregate.

Operational safety coverage comes from approved officials assignments and contest cancellation status.
ATH-10 stores cancellation reasons as free text. The schema has no structured cancellation reason
category, postponement status or dedicated non-health athletics incident source. The report uses no
reason text, health, medical clearance, eligibility or discipline records.

### LRN-02 state standards mapping

Apply migration 305 and the runtime grants before serving the new routes.
The tables start empty. Existing district standards, lesson and assignment
links, and mastery records require no backfill. District superintendents
record and publish official sets, propose mappings and approve proposals by
another eligible user. The coverage report counts approved mappings to
published sets. See the [acceptance criteria and API contract](LRN-02-ACCEPTANCE.md).

If the API must be rolled back, restore the prior application and retain
the new tables and their history.

### LRN-01 resource catalog standards alignment

Apply migration 306 and the runtime grants before serving the new routes.
The alignment table starts empty. Existing resource metadata, including the
free-text standards array, requires no backfill. See the
[acceptance criteria and API contract](LRN-01-ACCEPTANCE.md).

If the API must be rolled back, restore the prior application and retain the
alignment table and review history.

### LRN-03 course curriculum alignment

Apply migration 307 and the runtime grants before serving the new routes.
The alignment table starts empty. Coverage uses existing course content tags and
approved mappings. See the [acceptance criteria and API contract](LRN-03-ACCEPTANCE.md).

If the API must be rolled back, restore the prior application and retain the
alignment table and review history.

### LRN-05 district assessment item bank

Apply migration 309 and the runtime grants before serving the new routes.
The bank starts empty. See the [acceptance criteria and API contract](LRN-05-ACCEPTANCE.md).

If the API must be rolled back, restore the prior application and retain the
bank, review history and quiz copies.

### LRN-08 intervention progress

Apply migration 310 and the runtime grants before serving the new routes.
Measures and observations start empty. See the
[acceptance criteria and API contract](LRN-08-ACCEPTANCE.md).

If the API must be rolled back, restore the prior application and retain
the measure and observation history.

## 5. Verify the upgrade

After the migration command succeeds, verify the schema and runtime grants using
the same deployment configuration:

```sh
npm run db:migrate
npm test
EDUOS_TEST_PG_URL=<PostgreSQL superuser URL> npm run test:integration
```

Run the integration suite against a disposable test database, not production.
For production, take and verify a restorable database backup before applying
migrations, run migrations with the owner role, then start the application with
the non-owner runtime role. Do not set `MIGRATE_APPLY_GRANTS=false` unless the
deployment has an independently verified grants-management process.
