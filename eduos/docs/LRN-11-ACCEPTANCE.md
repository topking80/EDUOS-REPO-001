# LRN-11 college and career readiness

Slice 1 delivers the database and staff API. A completion is a factual record
that authorized staff confirmed a school-administered milestone happened, such
as attending a career fair, taking the ACT or SAT, or completing a graduation
plan meeting.

The slice excludes readiness scores or indexes, test scores, percentages,
completion ratios, rankings, on-track or at-risk labels, predictions, aptitude
or interest profiling, career matching or steering, recommendations, behavioral
data, and free-text student notes. Staff can list factual records by student.
There is no per-student roll-up. Voiding stores a fixed correction code.

## API contract

All routes below are under `/api/learning`.

| Method and path | Input or behavior |
|---|---|
| GET `/readiness-milestones` | Lists the district catalog. |
| POST `/readiness-milestones` | Creates a draft from `name`, `category`, `grade_min`, and `grade_max`. |
| GET `/readiness-milestones/:id` | Reads a catalog entry. |
| POST `/readiness-milestones/:id/publish` | Publishes a draft. |
| POST `/readiness-milestones/:id/retire` | Retires a published milestone. |
| GET `/readiness-milestones/:id/records` | Lists visible records with optional `school_id` and `school_year` filters. |
| POST `/readiness-milestones/:id/records` | Records completion from `student_id` and `completed_on`. |
| GET `/students/:studentId/readiness-records` | Lists visible records for a live student. |
| POST `/readiness-records/:id/void` | Voids a record once with `reason` set to `duplicate` or `incorrect_record`. |

Categories are `academic`, `application`, `financial_aid`, `testing`, and
`career_exploration`. Grades use the same pre-K through 12 representation as
LRN-09. Catalog metadata is fixed on creation. Names are unique within a
district among drafts and published milestones, ignoring case.

Catalog access follows LRN-09. Active eligible district staff read and district
superintendents write. Active superintendents and same-school principals,
vice principals, and counselors manage student records. Student eligibility
uses the current school and grade on the live student row. Completion dates
use YYYY-MM-DD and cannot be in the future. The school year is derived from the
completion date with a July boundary. Only one live record per student and
milestone is allowed. Voiding retains the original record and permits a
replacement while the milestone is published.

Writes require CSRF and audit resource IDs. Responses omit absent optional
fields. Staff records exports include visible completions, including voided
history, and omit the district catalog. Learner-records deletion sweeps
completions under the existing retention controls.

Web and Flutter screens and family reads remain outside this slice.
This slice sends no notifications.
