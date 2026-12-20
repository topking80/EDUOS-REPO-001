# State standards mapping (LRN-02)

Slice 1 adds the district crosswalk API and migration `305_lrn02_state_standards_mapping.sql`. Slice 2 adds the mappings list and the web Curriculum tab and Flutter screen for district leaders. Existing lesson and assignment links continue to reference the district catalog.

| Criterion | Evidence |
|---|---|
| Active district staff can read sets and coverage. Writes require a district superintendent. Parents, pupils, chiefs of staff and volunteers have no access. School staff cannot write, and districts cannot access each other's records. | API and runtime-role policy checks in `test/integration/state-standards-mapping.test.js`. |
| Dates are calendar dates through the database's current date. A set starts as a draft. A batch adds up to 500 standards to a draft. Publishing requires at least one standard, and retiring preserves the record. | Lifecycle checks in the integration suite and strict input checks in `test/state-standards-mapping.test.js`. |
| Both mapping endpoints belong to the same district. The set must be published for proposal and approval. One live mapping per pair is allowed. A different eligible user approves it. Retirement preserves approval history and requires a reason. | API and runtime-role checks for foreign IDs, duplicate proposals, same-user approval, metadata changes and retirement in the integration suite. |
| The report returns each standard in a published set and its approved mappings. A standard with any approved mapping counts once as covered. Proposed and retired mappings contribute no coverage. | Coverage assertions in the integration suite. |
| Writes require CSRF. Per-account limits follow session authentication. Audit events identify the affected record and omit free text. | Route registration unit test, live CSRF and limiter checks, and audit assertions in the integration suite. |

## API contract

Paths are relative to `/api/learning`. Responses use `{ data }`, UUID strings and snake_case fields. Optional properties are omitted when absent. Reads and writes have separate limits of 60 and 30 requests per minute per signed-in account, respectively. The shared JSON body limit also applies to batches.

| Method and path | JSON input or response summary |
|---|---|
| POST `/state-standard-sets` | `state_code`, `subject`, `title`, `version`, `adopted_on` (YYYY-MM-DD), optional `source_url` (HTTPS). |
| POST `/state-standard-sets/:id/standards` | `standards` array of 1–500 entries with `code`, `grade_level` and `description`. The batch succeeds or rolls back together. |
| POST `/state-standard-sets/:id/publish` | Empty body or object. |
| POST `/state-standard-sets/:id/retire` | `retire_reason`. A draft or published set can be retired. |
| GET `/state-standard-sets` | District set summaries across all lifecycle states. |
| GET `/state-standard-sets/:id` | Set metadata and standards ordered by code. |
| POST `/standard-mappings` | `learning_standard_id`, `state_standard_id`, `relation` (`exact`, `partial`, `broader`, `narrower`), optional `note` (up to 500 characters). The relation describes the district standard relative to the state standard. |
| POST `/standard-mappings/:id/approve` | Empty body or object. Use the ID returned by proposal. |
| POST `/standard-mappings/:id/retire` | `retire_reason`. A proposed or approved mapping can be retired. |
| GET `/state-standard-sets/:id/mappings` | Every mapping to the set's standards (proposed, approved and retired), oldest first, so a second district leader can find a proposal to approve. |
| GET `/state-standard-sets/:id/coverage` | `set_id`, `standards` with their approved `mappings`, and `covered` and `uncovered` standard counts. |

Set retirement removes its coverage report and blocks new proposals and approvals. It preserves existing mapping history. Curriculum notes and retirement reasons should contain curriculum rationale only. Coverage uses catalog data and contains no student records.
