# Lesson and assessment libraries (LRN-05)

Slice 1 adds the district assessment item bank in migration
`309_lrn05_assessment_item_bank.sql`. Slice 2 adds the screens: a Question bank
card on the web Courses tab for teachers and principals (principals gain that
tab) and the superintendent Curriculum tab (write,
approve, retire), an "Add a question from the bank" picker on each quiz on the
course page, and Flutter `question_bank_screen.dart` to read, approve and retire.

## Source audit

At `origin/main` (`8a0f7636`), 308 was the latest migration. TEACH-02 already
provides a district lesson and unit library. Migration 102 stores versioned
snapshots in `shared_materials`, records copies, and allows the destination
course to retain the source ID. The materials API lets teachers and principals
share lessons or units from courses they manage. Teachers, principals and
superintendents can browse district shares. Before publishing a snapshot,
`studentWordsIn` checks the submitted text against district student identifiers.

Migration 014 stores a quiz as an assignment. The learning API checks authority
over the destination course at assignment creation, validates each item's kind
and answer key, then writes ordered `quiz_items` and separate `quiz_item_keys`
in the same transaction. Item tags reference that district's
`learning_standards`. Learner assignment detail and open attempts omit keys. The key table restricts
direct reads to authorized staff, and the existing quiz feedback rules apply
when a learner finishes. Existing quiz item creation occurs only
alongside assignment creation. The database and API had no reusable district
assessment bank or independent item review.

The bank uses the active district superintendent check from LRN-02 and the
independent review, forced row security and retained history patterns from
LRN-01 and LRN-03. Copies use the existing quiz item and key writer, with
assignment-management authority and a lock shared with quiz attempt starts.

| Criterion | Evidence |
|---|---|
| Active teachers, principals and district curriculum managers can author. Approved items are visible to the district's library readers. Authors and managers can see draft and retired history. | API visibility and direct runtime-role policy checks in `test/integration/assessment-bank.test.js`. |
| Independent approval, immutable content and reasoned retirement preserve history. The database sets lifecycle timestamps and checks their order. | Lifecycle, actor and timestamp assertions in the integration suite. |
| Parents, pupils, chiefs of staff and volunteers cannot access bank rows. Districts cannot access each other's items, and copy is restricted to quizzes the caller can manage. | API, runtime-role SQL and same-district foreign key assertions. |
| Writes require CSRF and use authenticated account limits. Audit records identify items and copies by ID. | `test/assessment-bank.test.js` and live integration assertions. |

## API contract

Paths are relative to `/api`. Responses use `{ data }`, UUIDs, snake_case
fields and UTC timestamps. Bank objects include `id`, `district_id`,
`subject`, `grade_level`, `kind`, `prompt`, numeric `points`, `answer_key`,
`status`, `authored_by` and `authored_at`. Optional choices, standard,
approval and retirement fields appear only when present. Account limits
are 60 reads and 30 writes per minute.

| Method and path | Input and response |
|---|---|
| POST `/assessment-bank/items` | `subject` (1–40), `grade_level` (1–4), `prompt` (1–1000), `kind`, and `answer_key`. Supports `points` (0.01–100, stored to two decimals, defaults to 1), `standard_id` and boolean `confirm_not_students`. Returns the draft with 201. |
| POST `/assessment-bank/items/:id/approve` | Empty body or object. Returns the approved item. |
| POST `/assessment-bank/items/:id/retire` | `retire_reason` (1–500 characters after trimming). Returns the retired item. |
| GET `/assessment-bank/items` | Optional exact `subject`, `grade_level`, `standard_id` and `status` filters. Status defaults to `approved`. Returns up to 100 visible items, newest authorship first with ID as a tie-breaker. |
| POST `/assignments/:id/quiz-items/from-bank` | `bank_item_id`. Returns `id`, `assignment_id`, `bank_item_id` and `seq` with 201. Copies the key and optional standard, updates assignment points and preserves source attribution. |

Multiple choice (`mc`) requires 2–6 choices of 1–200 characters and a
zero-based `answer_key.index`. Short answers (`short`) use
`answer_key.accepted`; numeric answers (`numeric`) use `answer_key.value`
and optional nonnegative `answer_key.tolerance`. Both use the existing quiz
scoring formats. Draft corrections require a manager to retire the item
and the author to submit a replacement. Retirement preserves copies.

Invalid input returns 400. Missing authority, CSRF or independent approval
returns 403. Unavailable items and out-of-district targets return 404.
Lifecycle conflicts, quiz capacity limits (100 items or 1,000 points) and
quizzes with existing attempts return 409. A possible student identifier in
the prompt or choices returns 409 with `may_mention_students` and matching words
from that text. Confirm only curriculum text with `confirm_not_students: true`.
Requests over the account limit return 429.

## Mutation verification

The migration 309 recheck killed two of the seven earlier survivors. The
copy test asserts the `learning:teach` denial for a parent. The runtime
test checks for the required restrictive chief-of-staff policy, and direct
SQL verifies that a chief of staff cannot read, insert or retire bank items.

| Remaining survivor | Tested overlapping control |
|---|---|
| `insert-status` | The lifecycle trigger rejects direct runtime-role inserts of both approved and retired items, even with complete review metadata. |
| `attempt-district` | The management guard denies a second-district superintendent the attempt state of a quiz with an active attempt. The composite foreign key independently rejects an attempt whose district differs from the quiz's district. |
| `list-district` | Forced tenant RLS filters bank rows by district. API listing and direct runtime SQL both verify cross-district exclusion. |
| `choices-null-redundancy` | PostgreSQL accepts an unknown result in a CHECK, so the cardinality constraint already accepts NULL. The separately tested kind constraint requires choices for multiple-choice items and forbids them for other kinds. |
| `update-retire-status` | The lifecycle trigger allows only approval or retirement. The separately tested lifecycle CHECK rejects retirement metadata on a nonretired item. |
