# LRN-13 staff continuing education

Slice 1 delivers the database and staff API. A completion records that an
authorized manager verified an approved continuing-education activity for an
adult staff member. There is no student data. All input uses fixed codes,
record identifiers, calendar dates, or bounded credit amounts. There are no
free-text titles, provider names, notes, comments, or certificate numbers.
The API lists records and adds credits by school year and credit type. It
does not evaluate staff, rank them, assign performance ratings, or predict
compliance.

## API contract

All routes below are under `/api/staff/continuing-education`.

| Method and path | Input or behavior |
|---|---|
| GET `/activities` | Lists the district catalog. |
| POST `/activities` | Creates a draft from `topic_code`, `credit_type`, `credit_amount`, `delivery_code`, and `provider_code`. |
| GET `/activities/:id` | Reads a district catalog entry. |
| POST `/activities/:id/publish` | Publishes a draft. |
| POST `/activities/:id/retire` | Retires a published activity. |
| GET `/activities/:id/completions` | Managers list completions for an activity, with an optional `school_year` filter. |
| POST `/activities/:id/completions` | Records a completion from `staff_user_id`, `completed_on`, and `verification_code`. |
| POST `/completions/:id/void` | Voids a completion once using `reason_code`. |
| GET `/staff/:userId` | Returns `completions` and `totals` for that staff member. |
| GET `/me` | Returns the signed-in staff member's completions and totals. |

Active eligible district staff read the catalog and their own completions.
District managers are superintendents and IT administrators, as determined
by the staff credentials helper for district-wide access. The account reviewer
helper also applies when recording a completion, preserving IT administrators'
target restrictions. An IT administrator cannot record or void a completion for
an account with a superintendent or IT administrator membership in the district,
even if the account also holds an eligible staff role. Principals retain
school-specific authority in OPS-04.
Parent, pupil, coach, volunteer and chief of staff sessions have no access.
Managers can list retained records after a staff member leaves and can void them
subject to the same leadership restriction.
Writes require CSRF. Both reads and writes have per-account limits. Successful
writes audit the action and identifiers without recording the payload.

| Field | Allowed values |
|---|---|
| `topic_code` | `literacy_instruction`, `mathematics_instruction`, `science_instruction`, `special_education`, `english_learner_support`, `instructional_technology`, `classroom_management`, `assessment_literacy`, `student_safety_and_wellbeing`, `mandated_reporter_training`, `family_engagement`, `school_leadership`, `content_knowledge` |
| `credit_type` | `contact_hours`, `ceu`, `graduate_credit` |
| `credit_amount` | JSON number from 0.01 through 60, with at most two decimal places |
| `delivery_code` | `in_person`, `online_live`, `online_self_paced`, `blended` |
| `provider_code` | `district`, `state_education_agency`, `accredited_university`, `approved_provider` |
| `verification_code` | `certificate_viewed`, `provider_report_received`, `attendance_roster_verified` |
| `reason_code` | `entered_in_error`, `wrong_staff_member`, `wrong_activity`, `duplicate_record`, `provider_revoked` |

An activity starts as a draft. Its metadata is fixed at creation and it can
only progress from draft to published to retired. The database copies the
credit type and amount when an authorized manager records a completion for
another active staff member against a published activity. `completed_on` uses
YYYY-MM-DD and cannot be later than today in the district's configured time zone
(UTC until configured). The school year comes from the completion date with a
July boundary. Only one unvoided completion per staff member and activity is
allowed. Voiding leaves the original record and allows a replacement while the
activity is published. Each total sums unvoided credits for one school year and
credit type. Responses use decimal strings for exact credit amounts, provide
fixed labels for codes and omit absent optional fields.

Invalid fields and unknown keys or codes get 400. Callers lacking route
permission get 403. Out-of-scope targets get 404. Lifecycle and duplicate
conflicts get 409.

## Retention and verification

Completions follow the staff credential retention pattern. Offboarding blocks
new records for an inactive staff member and retains existing history. Writes
recheck manager authority after waiting for row locks. The completion write
and EDEN purge lock memberships and users in ID order. Neither
table is included in learner records export or learner purge. This follows
the district catalog boundary from LRN-12 and preserves the existing learner
legal-hold and records deletion behavior. Staff can read their own records
through the staff API while their account and membership are active.

Acceptance covers the API and runtime SQL policies, timestamp ordering,
offboarding and lifecycle races, audit events, per-account limits, learner
export and purge, and the migration chain. Web and Flutter screens,
notifications, license-renewal automation and self-reporting are outside
this slice.

Slice 2 adds the screens. On the web Staffing tab every eligible staff member
sees their own credits, and the superintendent and district IT add, publish and
retire activities and record and void completions. Flutter
`continuing_education_screen.dart`, from the Staffing tab, shows a staff
member's own credits.
