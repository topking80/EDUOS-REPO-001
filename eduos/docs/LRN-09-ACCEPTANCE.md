# LRN-09 reading proficiency programs

Slice 1 delivers the database and learning API for district reading screeners.
A screening result records a dated measurement and its benchmark band. Band
labels come from the district. This slice adds no predictions, student ranking
or profiling. Web and Flutter screens, family reads, reading improvement plans
and notifications remain for later slices.

Slice 2 adds screens for the merged API with no server change. The superintendent adds
programs, sets draft bands, publishes and retires them on the web Curriculum tab.
Principals, vice principals, counselors and the superintendent list, record and void
results in web Student support, and read programs, bands and results (with void) from
the phone's Staffing tab. A result shows only its score, date, window and the
district's band label.

## Access and lifecycle

District superintendents define programs, replace draft bands, publish and
retire programs. Active district staff with CTE catalog access can read the
catalog. Principals, vice principals and counselors can record, list and void
results for their school. Superintendents can do so across their district.
Teachers have catalog access but cannot manage programs or see screening
results. Parents, pupils and chief of staff cannot use either API.

Programs require one or more non-overlapping bands before publication.
Bands are frozen after publication. Clients send bands in display order.
A score must match an interval that includes its minimum and excludes its
maximum. A score equal to a shared cut point falls in the band that starts
there. Gaps are permitted and scores in a gap are refused.
Privileged band updates and deletes must first lock the program row (`SELECT ... FOR NO KEY UPDATE`) or use `eduos_clear_draft_reading_bands`.

The live student row supplies the school and current grade. Programs use
the resource catalog's grade order from pre-kindergarten through grade 12.
School years use the existing July boundary. The API derives the school
year from the administration date and accepts a supplied year only if it
matches. There is one unvoided result per student, program, school year
and screening window. Voiding retains the record and requires a reason.
Retirement stops new results and preserves existing history.

## API contract

Paths below are relative to `/api/learning`. Rows are returned in `{ data }`.
Optional response fields are omitted when unset. PostgreSQL numeric scores
and band limits are returned as decimal strings.

| Method and path | Input and response |
|---|---|
| GET `/reading-programs` | Lists the visible catalog. |
| POST `/reading-programs` | Requires `name`, `screener_name`, `grade_min` and `grade_max`. Grade values are strings, such as `"K"` and `"3"`. Returns 201. |
| GET `/reading-programs/:id` | Returns the program and ordered `bands`. |
| PUT `/reading-programs/:id/bands` | Replaces all draft bands with the `bands` array. Each band has a `label` and numeric `min_score` and `max_score`. Returns the program with bands. |
| POST `/reading-programs/:id/publish` | Publishes a draft with bands. |
| POST `/reading-programs/:id/retire` | Retires a published program. |
| GET `/reading-programs/:id/results` | Lists visible screening history, including voided results. Optional `school_id`, `school_year` and `window` filters. |
| GET `/students/:studentId/reading-results` | Lists screening history for a visible student. |
| POST `/reading-programs/:id/results` | Requires `student_id`, numeric `score`, `screening_window` (fall, winter or spring) and `administered_on` (YYYY-MM-DD through the database date). Optional `school_year`. Returns 201 with the derived `band_id`. |
| POST `/reading-results/:id/void` | Requires a nonblank `reason` of at most 500 characters. |

Invalid input and unknown keys return 400. Unauthorized roles and missing
CSRF return 403, inaccessible targets return 404, and state conflicts
return 409. Limits are 60 reads and 30 writes per account per minute.
Successful writes audit the program or result ID.

## Records and verification

Staff-mediated records-officer exports find screening results under runtime
RLS alongside CTE participation and intervention measurements. District
catalog rows have no student ID. Authorized learner-records purge discovers
and removes results through the existing student UUID sweep, with the
student lock from migration 312. Normal deletes are refused.

The integration suite exercises API and runtime SQL access, benchmark
boundaries, lifecycle validation, records exports, purge and concurrent
writes. Draft replacement locks the program before deleting bands. Result
inserts lock the program before deriving the band, and concurrent voids
retain the winning reason and audit event. Apply migration 314 and its runtime grants before deploying the
API. Existing records require no backfill.

## Family reads

A learner and their linked guardians read the learner's own screening results on Grades, on the web and the phone, through `GET /api/learning/progress` (`records`) and `eduos_family_learning_records` (`db/414`, owner decision of 27 December 2026). They see the band, not the score. Voided results and who recorded them are left out. A guardian's view ends when the learner holds their own rights, and where a custody restriction closes the parent app. The tables stay staff-only.
