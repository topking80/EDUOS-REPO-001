# Career and technical education programs of study (LRN-10)

Slice 1 adds district programs of study and ordered course sequences through
`311_lrn10_cte_programs_of_study.sql` and the learning API. Student
participation, concentrator status, and web and Flutter screens remain.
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
without any CTE program or sequence rows. The slice collects no
participation data and computes no student predictions or profiles.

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
deployment. Student participation and client screens depend on the
catalog contract and need their own verification.
