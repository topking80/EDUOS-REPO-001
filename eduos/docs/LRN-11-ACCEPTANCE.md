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
| POST `/readiness-milestones` | Creates a draft from `code`, `grade_min`, and `grade_max`. |
| GET `/readiness-milestones/:id` | Reads a catalog entry. |
| POST `/readiness-milestones/:id/publish` | Publishes a draft. |
| POST `/readiness-milestones/:id/retire` | Retires a published milestone. |
| GET `/readiness-milestones/:id/records` | Lists visible records with optional `school_id` and `school_year` filters. |
| POST `/readiness-milestones/:id/records` | Records completion from `student_id` and `completed_on`. |
| GET `/students/:studentId/readiness-records` | Lists visible records for a live student. |
| POST `/readiness-records/:id/void` | Voids a record once with `reason` set to `duplicate` or `incorrect_record`. |

The API and database accept only the approved codes below. Catalog responses
derive `category` and `label` from the code. The create endpoint rejects
`name`, `label`, and `category` input. Grades use the same pre-K through 12
representation as LRN-09. Catalog metadata is fixed on creation. Each district
can have one draft or published milestone per code.

| Code | Category | Label |
|---|---|---|
| `graduation_plan_meeting` | `academic` | Completed a graduation plan meeting |
| `dual_enrollment_course_completed` | `academic` | Completed a dual enrollment course |
| `advanced_course_completed` | `academic` | Completed an AP, IB or other advanced course |
| `college_application_submitted` | `application` | Submitted a college application |
| `college_visit_completed` | `application` | Completed a college visit |
| `fafsa_completed` | `financial_aid` | Completed the FAFSA |
| `scholarship_application_submitted` | `financial_aid` | Submitted a scholarship application |
| `college_entrance_exam_taken` | `testing` | Took a college entrance exam (ACT or SAT) |
| `career_fair_attended` | `career_exploration` | Attended a career fair |
| `job_shadow_completed` | `career_exploration` | Completed a job shadow |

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
completions under the existing retention controls. The district catalog holds
fixed milestone codes and cannot retain learner-specific text.

Web and Flutter screens and family reads remain outside this slice.
This slice sends no notifications.

Slice 2 adds the screens: on the web Student support view the superintendent
adds, publishes and retires catalog milestones, and the superintendent and
same-school principals, vice principals and counselors record a completion for a
student, list a milestone's records by school (superintendent) and school year,
and void a record as a duplicate or an incorrect record; the Flutter
`readiness_screen.dart` lists the catalog and a milestone's records with Void for
the same roles. The screens show names, dates and school years only, with no
scores, predictions or rankings.

Slice 3 adds the family read: `GET /api/family/children/:studentId/readiness` (db/411,
`eduos_readiness_family_records`). A parent or guardian linked to the student, and
not custody-blocked where the school extends the restriction to the parent app,
and only until the student holds their own rights (as for Student History),
receives the live completions as `code`, `category`, `label`, `completed_on` and
`school_year`, newest first. Voided records, the recorder and ids are never
returned. Anyone else (another family, the learner, staff, another district) gets
404. Family screens and the learner's own list are not part of this slice.

## Family reads

A learner and their linked guardians read the learner's own completions on Grades, on the web and the phone, through `GET /api/learning/progress` (`records`) and `eduos_family_learning_records` (`db/414`, owner decision of 27 December 2026). Voided records and who recorded them are left out. A guardian's view ends when the learner holds their own rights, and where a custody restriction closes the parent app. The tables stay staff-only.
