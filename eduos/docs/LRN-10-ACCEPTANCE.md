# Career and technical education programs of study (LRN-10)

Slice 1 adds district programs of study and ordered course sequences through
`311_lrn10_cte_programs_of_study.sql` and the learning API. Slice 2 adds student participation and concentrator counts
through migration 312. The screens for both slices are in review (see Screens below).
Industry credentials belong to LRN-12.

## Source audit

At `origin/main` (`40187220`), migration 310 was the newest migration. The
database, API and clients had no CTE program catalog or course sequences.
Migration 014 gives courses district and school ownership. Its
`eduos_can_manage_course` helper allows superintendents to manage courses
across their district, principals to manage courses in their own school,
and teachers to manage their own courses in their school.

The CTE catalog reuses `eduos_state_standards_access` from migration 305.
It checks the active user, district, role and school against an active
membership. District-level superintendents manage the catalog. Active
district staff eligible under the helper, including teachers, can read
catalog entries and course IDs across their district. Parents, pupils,
volunteers and chiefs of staff have no catalog access. Course details and
enrollments still use their existing access policies.

| Criterion | Evidence |
|---|---|
| Staff can list and read district programs. District superintendents can create, publish and retire programs and repair draft sequences. | API and runtime SQL checks in `test/integration/cte-programs.test.js`, including other districts, disabled membership, mismatched school, and forged actor IDs. |
| Courses must exist in the same district. Positions 1 through 8 and courses are unique within a sequence. | Composite foreign keys, unique keys, and API and runtime SQL checks. |
| Publication requires at least two courses, including a concentrator or capstone course. A published or retired sequence is frozen. | API, database checks, and concurrent publication and draft deletion assertions. |
| Creation, publication and retirement history uses database timestamps. Retirement requires a reason and preserves any publication history. | API, column grants, row checks and trigger assertions. |
| Writes require CSRF and per-account limits run after sign-in. Audit records contain action and resource IDs, with the course ID on sequence changes. | API, isolated account limit tests, and audit assertions. |

The course edit guard locks the parent program so sequence edits and
lifecycle changes serialize. Publication uses PostgreSQL's read committed
isolation, which lets the trigger see any sequence edits that committed
while publication waited for that lock. A direct SQL publication attempt at
repeatable read or serializable isolation fails. Program metadata is
immutable from creation. Staff may retire a program and reuse its title
for a replacement.

Both tables contain district catalog data and staff actor IDs. Neither has
a student reference or links to enrollments. Family/student records export
discovery only selects tables with student or learner UUID columns, so it
does not include either table. `EXPORT_NEVER` needs no entry. The export
test verifies that a student's existing course enrollment still appears
without any CTE program or sequence rows. Slice 1 collects no participation data.

## API contract

Paths below are relative to `/api/learning/cte-programs`. Responses use
`{ data }` and omit absent optional fields. Program records contain
`id`, `district_id`, `title`, `career_cluster`, optional `cip_code`
and `description`, `status`, `created_by` and `created_at`.
Publication adds `published_by` and `published_at`. Retirement adds
`retired_by`, `retired_at` and `retire_reason`. Sequence records
contain `program_id`, `district_id`, `course_id`, `sequence_position`,
`course_role`, `added_by` and `added_at`.

| Method and path | Input and response |
|---|---|
| GET `/` | Optional `status` query of `draft`, `published` or `retired`. Defaults to all statuses, ordered by case-insensitive title then ID. |
| GET `/:id` | One program with its `courses` array in sequence order. |
| POST `/` | Required `title` and `career_cluster`. Optional `cip_code` and `description`. Returns the draft with 201. |
| POST `/:id/courses` | Required `course_id`, `sequence_position` and `course_role`. Returns the new sequence row with 201. |
| DELETE `/:id/courses/:courseId` | Empty body. Returns `program_id` and `course_id` with 200. |
| POST `/:id/publish` | Empty body. Returns the published program with 200. |
| POST `/:id/retire` | Required `retire_reason`. Returns the retired program with 200. |

Titles and retirement reasons must be nonblank and fit 200 and 500
characters respectively. Description allows up to 2,000 characters.
The optional CIP code uses the `00.0000` format. Course roles are
`introductory`, `concentrator` and `capstone`. Sequence positions may
have gaps. The 14 cluster keys are:

`advanced_manufacturing`, `agriculture`, `arts_entertainment_design`,
`construction`, `digital_technology`, `education`,
`energy_natural_resources`, `financial_services`,
`healthcare_human_services`, `hospitality_events_tourism`,
`management_entrepreneurship`, `marketing_sales`,
`public_service_safety` and `supply_chain_transportation`.

Malformed inputs and unknown fields return 400. Missing sessions return
401. Unauthorized roles and missing CSRF return 403. Missing and
out-of-district records return 404. Duplicate titles, courses or positions
and invalid lifecycle actions return 409. The account limits are 60 reads
and 30 writes per minute.

## Upgrade and follow-up

Apply migration 311 with the existing migration runner and runtime grants
before deploying the new API. Existing courses need no backfill. Rolling
back the API leaves the catalog and its history available to a later
deployment.

## Slice 2 student participation

At `origin/main` (`843d450f`), there was no CTE participation or
concentrator implementation. The API resolves school from
`students.school_id` and uses the district and school relationship in
the student foreign key. The API and forced RLS reuse LRN-08's
`eduos_intervention_manager` for active principals, vice principals
and counselors at their school, and active superintendents in their district.
Like LRN-08, the student-school foreign key prevents in-place school changes
while participation records reference that school.

Migration 014 enrollments have active and dropped statuses. The count uses a posted
`course_final_grades` record as evidence that a course was completed and graded.
It counts sequenced courses once per student and program, including courses taught
at another school in the district. Correcting a grade leaves the count
unchanged. The count measures graded completion regardless of the letter
awarded. Two completed courses in the same program set `is_concentrator`
to true. The database exposes only the count under participation access rules.
The count is deterministic. This slice adds no predictions, profiles,
notifications, family read endpoints or client screens.

| Method and path relative to `/api/learning` | Input and response |
|---|---|
| GET `/cte-programs/:id/participants` | Lists visible participation. Optional `school_id` and `status` filters. |
| GET `/students/:studentId/cte-participation` | Lists participation history for a visible student. |
| POST `/cte-programs/:id/participants` | Requires `student_id` and `started_on` as YYYY-MM-DD through the database server date. Returns 201. |
| POST `/cte-participants/:id/complete` | Completes active participation. Accepts optional `reason`. |
| POST `/cte-participants/:id/withdraw` | Withdraws active participation. Requires `reason`. |

Responses use `{ data }`. Rows include IDs, `status`, `started_on`,
`started_by` and `started_at`, with `ended_by`, `ended_at` and
`end_reason` when present. Both list endpoints add `courses_completed`
and `is_concentrator`. Reasons are trimmed, nonblank and at most 500
characters. Malformed inputs and unknown keys return 400. Missing sessions
return 401. Unauthorized roles and missing CSRF return 403. Missing or
out-of-scope targets return 404. Duplicate active participation and invalid
lifecycle actions return 409. The catalog and participation routes share
per-account limits of 60 reads and 30 writes per minute.

| Criterion | Evidence |
|---|---|
| Authorized staff can start, list, complete and withdraw participation. | API and runtime SQL tests in `test/integration/cte-participants.test.js`, including scope, identity and disabled membership. |
| Participation starts in a published program, once per active student and program. | Partial unique index, date constraints and runtime SQL tests including a concurrent retirement. |
| Terminal rows are immutable and retained. | Database transition guard, lifecycle constraints, restricted column grants and direct SQL assertions. Authorized records deletion uses the existing legal-hold checks and purge path. Concurrent transaction tests verify that the purge sweeps a start that commits first and that a start refuses a student marked deleted while it waits. |
| Reads count zero, one or two completed courses correctly. | Tests cover enrollment alone, off-sequence and other-student grades, corrections and a failing grade in a cross-school course. |
| Writes require CSRF, limit by account and log only IDs. | API tests exercise CSRF, isolated limiter accounts and audit rows. |
| Staff-mediated records exports include participation. | The existing student UUID discovery includes participation in `otherRecords`, as with LRN-08 support plans. Export tests cover principals and superintendents and exclude other students. |

Apply migration 312 and runtime grants before deploying the API. Existing
programs and enrollments require no backfill. Rolling back the API leaves
participation history in place.

## Screens

Slice 1 screens: on the web Curriculum tab the district superintendent adds a
program (title, career cluster, optional CIP code and description), adds and
removes courses in a draft's sequence by position and role, publishes it, and
retires it with a reason. Slice 2 screens: on the web Student support view
principals, counselors and the superintendent pick a published or retired
program, filter its participants by status (and school, for the
superintendent), see each student's completed sequence courses and whether
they are a concentrator, start participation for a student they manage with a
start date no later than today, complete it, and withdraw it with a reason.
Vice principals get no participation card because the participation routes
refuse their role. The Flutter `cte_programs_screen.dart`, from the Staffing
tab, reads the same programs, sequences and participants for the same roles.
The screens show counts only: no predictions, rankings or career suggestions.

## Family reads

A learner and their linked guardians read the learner's own program history with its count of completed courses on Grades, on the web and the phone, through `GET /api/learning/progress` (`records`) and `eduos_family_learning_records` (`db/414`, owner decision of 27 December 2026). The end reason and staff names are left out. A guardian's view ends when the learner holds their own rights, and where a custody restriction closes the parent app. The tables stay staff-only.
