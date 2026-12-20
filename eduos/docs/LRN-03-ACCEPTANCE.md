# Course curriculum alignment (LRN-03)

Slice 1 adds course alignment and coverage under `/api/learning` with migration
`307_lrn03_course_curriculum_alignments.sql`. Slice 2 adds the screens: a State
standards card on the web course page, where course staff read coverage and the
superintendent proposes, approves and retires sets, and read-only coverage in
Flutter `course_coverage_card.dart` on the course screen.

## Source audit

At `origin/main` (`ad1f3157`), 306 was the latest migration. The database and
API had no course-to-state-set relation or course-level state standards
coverage report. Migration 014 stores courses, units and lessons. The learning
routes write lesson and assignment tags against district `learning_standards`
and use those tags in course detail. `eduos_can_manage_course` scopes access to
district superintendents, school principals and assigned teachers.
`eduos_can_see_course` additionally supports learner and family access through
enrollments.

LRN-02 (migration 305 and `learning-standards-mapping-routes.js`) adds the state
catalog, an independent review workflow for crosswalk mappings and district
mapping coverage. LRN-01 (migration 306 and `learning-resource-routes.js`) uses
approved crosswalk mappings and structured resource tags for resource lookup.
Course coverage uses the course's existing content tags and the approved
crosswalk.

| Criterion | Evidence |
|---|---|
| Active district superintendents can write. Active staff who can manage the course can also read its alignment history and coverage. Unrelated staff, parents, pupils, volunteers, chiefs of staff and other districts cannot access the course's records. | API and direct runtime-role SQL checks in `test/integration/course-curriculum-alignments.test.js`. |
| One live alignment per course and set. Proposal and independent approval require a published set. Retirement requires a reason, retains approval history and permits a new proposal. The database sets lifecycle timestamps and enforces their order. | API and SQL lifecycle, timestamp and identity assertions in the integration suite. |
| Coverage includes every standard in eligible state sets and counts each tagged lesson or assignment once per state standard. | Integration fixtures exercise drafts, closed assignments, retired sets, other courses, duplicate tags and ineligible mappings and alignments. |
| CSRF protects writes, account limiting follows authentication, and audit events include the alignment ID with no free text. | Route unit tests and live account limits, CSRF and audit checks. |

## API contract

Paths below are relative to `/api/learning`. Responses use `{ data }` and omit
absent fields. Alignment objects have UUID `id`, `district_id`, `course_id`,
`state_standard_set_id`, `proposed_by`, UTC `proposed_at` and `status`
(`proposed`, `approved` or `retired`). They include `note`, `approved_by`,
`approved_at`, `retired_by`, `retired_at` and `retire_reason` when present.

| Method and path | Body and response |
|---|---|
| POST `/courses/:id/curriculum-alignments` | UUID `state_standard_set_id` and optional `note`. Returns the proposed alignment with 201. |
| POST `/curriculum-alignments/:id/approve` | Empty body or empty object. Returns the approved alignment. |
| POST `/curriculum-alignments/:id/retire` | Required `retire_reason`. Returns the retired alignment. |
| GET `/courses/:id/curriculum-alignments` | Array of all alignments ordered by proposal time and ID. |
| GET `/courses/:id/curriculum-coverage` | Object with `course_id` and a `sets` array ordered by state set ID. Each entry has `alignment_id`, `state_standard_set_id`, a `standards` array ordered by code, and numeric `totals` fields `standards`, `covered` and `gaps`. Standard entries include `id`, `code`, `grade_level`, `description`, boolean `covered`, and numeric `lesson_count` and `assignment_count`. |

Notes and reasons accept 1–500 characters after trimming. Use curriculum
rationale only. Invalid requests return 400. Missing write authority, missing
CSRF or self-approval returns 403. Missing or out-of-scope records return 404
for eligible callers. Duplicate live alignments and lifecycle conflicts return
409. Account limits are 60 reads and 30 writes per minute and return 429.

Coverage uses only approved alignments, published sets and approved mappings of
any relation. Counts include published lessons and published or closed
assignments from the course. A standard is covered when either count is
positive. A course with no qualifying alignment returns an empty `sets` array.
