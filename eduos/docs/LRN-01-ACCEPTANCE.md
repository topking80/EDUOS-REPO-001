# Resource catalog standards alignment (LRN-01)

Slice 1 adds structured alignment to the LRH-01 catalog in migration
`306_lrn01_resource_standard_alignments.sql`. Slice 2 adds the screens: on the web
Library tab, district managers (the superintendent and district IT) open a
resource's standards to propose, approve and retire alignments. District IT now
reads `GET /api/learning/standards` for this, and no other learning route. Staff find resources by state standard on the
Library and Courses tabs and in Flutter `standard_resources_screen.dart`.

| Criterion | Evidence |
|---|---|
| Active superintendents and district IT propose and review alignments in their district. Each resource and district standard must belong to that district. | API and runtime-role policy and foreign key checks in `test/integration/learning-resource-alignments.test.js`. |
| Each resource and district standard pair has at most one live alignment. A second manager approves it. Retired resources block proposals and approvals. Retirement requires a reason and preserves history. | API and runtime-role lifecycle, immutability and timestamp checks in the integration suite. |
| Staff can find resources through approved mappings and approved alignments in a published state standards set. Coverage returns each matching resource once. Catalog managers can see all catalog states. Other staff follow LRH-01 publication, collection and audience rules. | Coverage and visibility assertions in the integration suite. |
| Parents, pupils, volunteers and chiefs of staff have no access. Districts cannot access each other's records. | API and runtime-role negative checks in the integration suite. |
| Writes require CSRF. Account limits follow authentication. Audit events identify alignment records and omit free text. | Route registration and input checks in `test/learning-resource-alignments.test.js`, plus live CSRF, account limits and audit checks. |

## API contract

Paths are relative to `/api`. Responses use `{ data }` and omit absent optional
fields. IDs are UUIDs. Alignment objects use snake_case and server-generated UTC
timestamps. Reads and writes have separate per-account limits of 60 and 30
requests per minute. Alignment objects include `id`, `district_id`,
`resource_id`, `learning_standard_id`, `status`, `proposed_by` and
`proposed_at`. Review and retirement add the corresponding actor and timestamp
fields. `note` and `retire_reason` appear when present.

| Method and path | Body and response |
|---|---|
| POST `/resources/:id/alignments` | `learning_standard_id` and optional `note` (1–500 characters). Returns the proposed alignment with 201. |
| POST `/resource-alignments/:id/approve` | Empty body or object. Returns the independently approved alignment. |
| POST `/resource-alignments/:id/retire` | Required `retire_reason` (1–500 characters). Returns the retired alignment. |
| GET `/resources/:id/alignments` | Managers receive all statuses. Other eligible staff receive approved alignments for visible resources. Each alignment adds `standard_code` and `standard_description` from the district standard. |
| GET `/state-standards/:id/resources` | Catalog resource summaries in title order, using the existing browse response fields. A published standard with no visible coverage returns an empty array. |

Invalid input returns 400. Insufficient authority, missing CSRF or self-approval
returns 403. Unavailable records and unpublished state sets return 404.
Duplicate live alignments and lifecycle conflicts return 409. Requests over the
account limit return 429.

Use curriculum rationale only in notes and retirement reasons. The existing
free-text `standards` array remains available and does not contribute to coverage.
