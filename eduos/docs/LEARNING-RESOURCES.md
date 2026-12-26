# Digital learning resources (LRH-01)

The district's catalog of digital learning resources: reference works, PDFs, e-books, offline archives,
audio, video, map packages and course packages. It sits beside the physical library (Library tab) and
follows the Project NOMAD plan (`docs/PROJECT-NOMAD-CAPABILITY-EXTRACTION-INTEGRATION-PLAN.md`, §15).

This step is **metadata only**. EduOS records what a resource is, where it comes from, its licence and
its checksum, and links people to the source. Copying files to school nodes is provisioning (LRH-03).

## Who does what

| Who | Can |
|---|---|
| Superintendent, district IT | Add draft resources and collections, review licences (not their own), retire |
| Superintendent | Publish resources and collections |
| Principal (or acting vice principal), librarian | Choose published collections for their own school, or stop using them |
| Everyone in a school | Browse published resources in the collections their school chose |

Districts only. Homeschool families and private schools don't have this catalog yet.

## The rules the database enforces (migration 171)

- **No licence, no publication.** A published resource must have an approved licence and a SHA-256
  checksum (a CHECK constraint, so not even the API can skip it).
- **Two people.** The person who reviews a licence can't be the person who added the resource.
  Changing the source link, licence, version or checksum of a draft sends the licence back to review.
- **Only drafts change.** A published resource is retired and replaced with a new version.
- **Only the superintendent publishes** (a row-level-security check on the update).
- **A collection publishes only when every resource in it is published.**
- **Visibility.** Everything is scoped to the district (forced RLS). Outside the catalog managers, a
  person sees a resource only when it is published, sits in a published collection, and their school
  chose that collection. The audience narrows it further: *Staff* and *Emergency staff* resources
  aren't shown to students or families. Students see only resources whose grade range includes their
  grade.
- **No student records.** The tables hold no student, guardian or learner columns; a test checks this.
- **Audit.** Every create, change, licence decision, publication, retirement and school choice is in
  `audit_events`.

Licence review notes and status are shown only to catalog managers.

## API

```
GET   /api/resources/catalog                                   managers
POST  /api/resources                                           managers: a draft
PATCH /api/resources/:id                                       managers: drafts only
POST  /api/resources/:id/license-review {decision, note}       managers, not the creator
POST  /api/resources/:id/publish                               superintendent
POST  /api/resources/:id/retire {reason}                       managers
POST  /api/resource-collections {name, description?, reviewBy?}
POST  /api/resource-collections/:id/items {resourceId}         draft collections
DELETE /api/resource-collections/:id/items/:resourceId
POST  /api/resource-collections/:id/publish                    superintendent
POST  /api/resource-collections/:id/retire
GET   /api/resource-collections/available                      school leads
POST  /api/resource-collections/:id/select | /unselect         school leads, own school
GET   /api/resources?q&subject&grade&type                      everyone, filtered as above
GET   /api/resources/:id
```

## Structured standards alignment

District catalog managers can link resources to district standards with
independent approval. Staff can find visible resources through the approved
state standards crosswalk. See the [LRN-01 API contract](LRN-01-ACCEPTANCE.md).
The original free-text standards array remains available.

## Not yet

- Files on school nodes, quotas and resumable transfer (LRH-03, LRH-04).
- A written district content policy and reminders when a collection's review date passes (LRH-02).
- Full-text search and the assistant (LRH-07, LRH-08).

The licence review records what a district reviewer checked. It isn't a legal opinion, and EduOS
makes no claim that a resource complies with any licence or law beyond what the reviewer recorded.

## Social studies manifest import (LRN-01)

A superintendent or district IT manager can send `POST /api/resources/manifests/import`
with a session, CSRF token and only `{"manifestId":"social-studies"}`. Import is
API-only. The server reads its own `src/social-studies.json`. It accepts no
uploads or district records and never requests a source URL or copies content.

The manifest records `manifestId`, `subject`, `source`, `checked`, `note`,
`status` and 1–50 `entries` within 64 KiB of compact JSON. Each entry has a
unique `id` (1–80 lowercase letters, digits or hyphens), `title`, `url`,
`rights`, `rightsUrl`, `use` and `license`. Unknown fields are rejected.
Both URLs must start with the exact HTTPS host www.archives.gov and a slash,
with optional port 443. Credentials, whitespace and control characters are
forbidden. National Archives is the only source. The three transcripts are
`link_only` because their pages carry no rights statement. Their licence name is
`Rights not stated (link only)`. The recorded rights wording stays
`none on the page`. Only `Public domain`
is allowed for `redistributable`, here limited to the high-resolution images
on the downloads page. Credit the National Archives as the original source.

All four entries are **proposed**. An agent checked the sources on 2026-12-23.
No human review has happened. Import creates unreviewed reference drafts under
the importing manager, with editable K–12 defaults and the check date as the
version label. A different manager reviews the licence. Only the superintendent
can publish. Migration 171 still requires a checksum. Link-only drafts have no
file and stay drafts unless a checksum is recorded. Changing the checksum
requires another licence review.

The manager catalog, `GET /api/resources` and `GET /api/resources/:id` include
optional `provenance` on imported resources the viewer can already see.
District edits leave this snapshot intact. Drafts and district licence review
details remain restricted to managers. The proposal status and agent note
describe the original source check and carry no district approval.

Web **Digital resources** and Flutter **School resources** show the original
source, check date, recorded rights, HTTPS rights page and proposed use
(**Link only** or **Redistributable**). School selection and audience rules
still apply. Migration 377 requires a proposed status, a real calendar date
in YYYY-MM-DD form and a supported use for each imported row.

A successful import returns `data` with three arrays of entry IDs. `created`
lists new drafts, `skipped` lists matching original proposals and `changed`
lists existing IDs whose shipped proposal differs. Neither kind of existing
row is updated, even after retirement. Import and its audit event share one
transaction. Invalid requests return 400 `unknown_manifest`. Invalid proposals
return 400 `invalid_manifest` with a problem and the offending ID when available.
Validation finishes before any insert. Insufficient authority or missing CSRF
returns 403. The catalog write limit applies per account.
