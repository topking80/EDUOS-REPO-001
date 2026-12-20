# Intervention tracking (LRN-08)

Slice 1 adds progress monitoring to existing MTSS support plans through
`310_lrn08_intervention_progress_monitoring.sql` and the intervention API.
Slice 2 adds the screens: inside each web Student support plan, the readers
the server allows see each measure's baseline, target and a captioned table
of dated values, add a measure, record a value dated with the local day and
retire a measure with a reason; the Flutter student support screen shows the
same measures and records a value. A refused read hides the section, and the
screens show observed values only, with no predictions or labels.

## Source audit

At `origin/main` (`d48ace4c`), 309 was the latest migration. APP-08 and OPS-14
already implement team membership, referrals, tiered support plans with
free-text goals, and session logging in migration 219. A plan carries a tier,
focus area, goal text, start and review dates, and a lifecycle from draft to
active, on hold, completed or closed. Staff refer a learner for support.
Managers triage referrals, assign teams and create plans. Plan managers,
leads and active team members can see sessions and log them on active plans.
The session routes use the existing authenticated account limiter, CSRF on
writes, tenant transactions and ID-only audits.

Neither the schema nor the intervention API provided measures with baselines
and targets or dated observations against a measure. Session summaries and
the separate Student 360 case workflow do not supply that relationship.

| Criterion | Evidence |
|---|---|
| Active district or school managers, the active school staff plan lead and active school staff team members can access progress. Unrelated staff, families, pupils, chiefs of staff, volunteers and out-of-scope schools and districts are excluded. | Live API and runtime-role SQL assertions in `test/integration/intervention-progress.test.js`. |
| Measures start on active plans. A plan can hold up to five active measures. Retiring a measure requires a reason and retains its history. Retire and recreate a measure to change its definition. | API, concurrent creates, column grants, database checks and trigger assertions. |
| Points append to an active measure on an active plan. Observation dates run from the plan start through the database's current date, inclusive. A measure accepts one point per date. A plan start cannot move past its first observation, including retired history. | API and runtime-role SQL checks, including a plan edit waiting on an observation. The database supplies creation, retirement and recording timestamps and denies runtime writes to the retirement timestamp. |
| Summaries use the latest observation by date and compare its value with the target in the measure's direction. | Integration fixtures post observations out of order and cover both directions and empty measures. |
| Writes require CSRF. Rate limits follow authentication. Audit events contain IDs and no submitted text or values. | Route unit tests and live API, audit and account-isolation assertions. |

Both tables use forced row security and inherit plan scope. An internal slot
index preserves the five-measure cap when transactions overlap. Measure and
point inserts recheck access after locking the plan, so a concurrent lead
reassignment can revoke access before an insert proceeds. Recording an
observation updates the plan's modification timestamp and makes a plan edit
with a stale repeatable-read snapshot retry. The student's
records export includes measures and observations alongside support plan
sessions in `otherRecords`. The integration test verifies that an authorized
records officer receives only the requested student's rows and that officers
outside the student's school or district scope cannot export the record.
The AI gateway has no progress data source.
Use the minimum detail needed in a point note and omit diagnoses. This slice
records observed measurements and applies no automatic tier changes or
predictive analysis.

## API contract

Paths are relative to `/api/interventions`. Responses use `{ data }`. A measure
includes UUIDs `id`, `district_id`, `school_id`, `student_id`, `plan_id` and
`created_by`, a timestamp `created_at`, strings `name` and `unit`, numeric
`baseline` and `target`, `direction` (`increase` or `decrease`) and `status`
(`active` or `retired`). Retired measures include `retired_by`, `retired_at`
and `retire_reason`.

A point includes UUIDs `id`, `district_id`, `school_id`, `student_id`,
`plan_id`, `measure_id` and `recorded_by`, the date `observed_on`, numeric
`value`, timestamp `recorded_at`, and `note` when supplied.

| Method and path | Body and response |
|---|---|
| GET `/plans/:id/measures` | Array of measures in creation order with `points` in ascending observation-date order. Each measure includes a `summary` with numeric `points_count` and boolean `met_target`. `latest_value` appears when at least one point exists. An empty measure has `met_target: false`. |
| POST `/plans/:id/measures` | Required `name`, `unit`, `baseline`, `target` and `direction`. Returns the measure with 201. |
| POST `/plans/:id/measures/:measureId/retire` | Required `retire_reason`. Returns the retired measure with 201. |
| POST `/plans/:id/measures/:measureId/points` | Required `observed_on` (YYYY-MM-DD) and `value`. Optional `note`. Returns the point with 201. |

Text must be nonblank and fit its length limit. Names allow 120 characters,
units allow 40, and reasons and notes allow 500. Measurements accept finite
JSON numbers between −1,000,000,000 and 1,000,000,000 inclusive. The target
must be strictly above or below the baseline in the selected direction.
Optional fields are omitted when absent. Retirement is available on an active
measure even after the plan leaves active status.

Invalid requests return 400. Missing CSRF returns 403. Missing or out-of-scope
plans and measures return 404. Duplicate observation dates, an inactive plan
or measure for an action that requires it to be active, and a reached measure
limit return 409. A plan PATCH that moves the start past the first observation
returns 409 with `plan_start_after_first_observation`. The intervention routes share the existing 30 requests per
account per minute and return 429 after it is exceeded.

## Mutation verification

Single-clause mutations ran in scratch copies. The surviving mutations each
left another tested control in place.

| Surviving clause | Overlapping control |
|---|---|
| Membership district equality | The membership and school foreign key already pins the membership to the matched school and its district. |
| Trigger and policy checks for entering retired status | The retirement timestamp and lifecycle CHECK reject retirement metadata on an active row. The transition trigger also requires an active source row. |
| Measure insert policy for initial active status | The insert trigger rejects a measure created as retired. |
| Point policy for matching the measure's plan | The composite foreign key and shared plan scope still pin observations to the measure's plan. |
| District, school and student equality in the plan-scope join, and the tenant write check | The plan ID identifies one row. The composite foreign keys and restrictive plan scope reject inconsistent or out-of-scope rows. |
| Active predicate on the API retirement UPDATE | The restrictive UPDATE policy and transition trigger handle concurrent retirement. |
