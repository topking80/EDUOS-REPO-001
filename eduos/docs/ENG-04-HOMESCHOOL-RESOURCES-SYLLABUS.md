# ENG-04 brief: external resources and syllabus (home-school first, then district and school)

Status: owner-approved product direction, 2026-12-07. This brief defines the home-school API/data slice only. Later slices require separate PRs and an updated brief.

## 1. Problem and outcome

- A home-school parent cannot attach outside learning sites to a course, plan the course with a syllabus, and record grades against planned syllabus items.
- Primary users for slice 1: family owner and authorized co-educators. Learner-facing access is a later slice. District and private-school teachers are a later, separately governed expansion.
- Existing foundations: `family_courses` and `family_work` (including score, grade label, external source and voiding; db/161). There is no family resource link or syllabus item linked to graded work. The district has a reviewed resource catalog (`/api/resources`) but no syllabus.
- Desired outcome: a parent adds external links, writes an ordered syllabus for a course, and later records work/grades against individual syllabus items without importing vendor data.

## 2. Owner decisions (2026-12-07)

1. Offer the capability to districts and schools later, under a separate policy and approval flow.
2. Link-out only. EduOS stores no vendor passwords, does not authenticate to vendors, and does not fetch, scrape, synchronize or import vendor progress or data. A parent visits the vendor directly and manually records the result in EduOS.
3. No built-in provider catalog for home-school families. A parent adds each resource; examples such as Khan Academy, IXL, ABCmouse, Acellus and PowerHomeschool may appear in help text only.
4. The parent writes the syllabus first and records grades later.

## 3. Scope and sequencing

### Slice 1 — home-school API and data only; no screens

- `family_resources`: title, HTTPS URL, optional provider label, notes, optional course association, archive timestamp/state. Archive rather than delete. Archived resources cannot be newly attached to syllabus items; existing historical references remain intact.
- `family_syllabus_items`: belongs to one family course; ordered within that course; title, kind, optional due date, optional planned points, optional resource reference, notes, and `planned`/`graded` state. Ordering must be deterministic and unique within a course.
- A resource attached to a syllabus item must belong to the same family. A syllabus item and its course, resource and any learner/work association must be tenant-consistent.
- Grading a syllabus item creates the ordinary `family_work` record using the existing score/grade rules and links that record to the item. This is one database transaction: either both the work row and item-state change commit, or neither does.
- At most one non-voided `family_work` row may be linked to a syllabus item. Enforce this in the database with a unique constraint/index, not only route checks. A second grading attempt while a live linked work row exists is refused. Voiding that work row and returning the item to `planned` must also be atomic; after voiding, the item may be graded again. Preserve the existing append-only/audit behavior for voiding.
- Family owner and co-educators with the owner's applicable course/work permissions may create and update resources and syllabus items and record grades. Co-educator permissions may not exceed the authority granted by the owner. A viewer may read family-side records but may not write or grade. A learner cannot write or grade.
- Slice 1 does not expose resource URLs or syllabus items to learner sessions. Learner visibility is explicitly deferred to slice 2; no learner-facing endpoint or UI is implied by the slice 1 data model.

### Slice 2 — learner-facing read

- Add a read-only learner view of only the resources and syllabus items for courses explicitly shared with that learner by the family.
- Enforce the course-to-learner share at both the route and database/RLS layers. A learner must not infer or enumerate unshared courses, other learners, family notes, or another family's records.
- No learner write, grade, archive or resource-management capability.

### Slice 3 — district and private school

- Teachers may write syllabi for their authorized courses under school/district permissions.
- External sites must use the existing reviewed resource catalog (license review and publication), not unrestricted family-style free entry. A district must not expose student data to an unapproved vendor.
- Define school/district retention, audit, approval and learner-visibility rules in the slice 3 design before implementation.

### Out of scope

Vendor credentials, SSO, LTI launch (`docs/LTI-ADVANTAGE-THIRD-PARTY.md`), vendor APIs, progress import, scraping, notifications containing resource details, and all web/Flutter screens. The owner builds the screens in a later UI effort.

## 4. Acceptance criteria

- A family owner can create, update and archive a resource. The URL parser accepts HTTPS only; rejects HTTP, `javascript:`, `data:`, embedded username/password, missing host, malformed URLs and overlong values with 400. URL validation is syntactic only: EduOS does not resolve, preview, proxy or fetch the URL.
- An archived resource cannot be newly attached to an item. Archiving does not delete the resource or rewrite historical syllabus/work records.
- A syllabus item can reference only a course and resource in the same family. Cross-family course/resource/learner IDs return a non-disclosing 404.
- Item order is stable and unique within its course; invalid or duplicate ordering is rejected or resolved through an explicit atomic reorder operation.
- Owner and authorized co-educator writes follow the family permission model. Viewer and learner write attempts are denied. Co-educator privilege escalation is denied.
- Grading creates one linked `family_work` row and marks the item graded in one transaction. Concurrent or repeated grading cannot create duplicate live work rows. Voiding the linked work atomically restores `planned`; a subsequent re-grade is allowed.
- Slice 1 resource and syllabus reads are restricted to authorized family-side roles. Learner access is not enabled until slice 2. Another family, district user, unrelated learner and anonymous caller cannot read these records.
- Integration tests exercise the API using the runtime database role, including negative authorization, cross-tenant IDs, concurrent duplicate grading, rollback behavior, void/re-grade, and direct-SQL/RLS denial. Unit tests alone are insufficient.

## 5. Safety, privacy and database governance

- Enable forced RLS and explicit tenant-isolation policies on both new tables. Test owner, co-educator, viewer, learner, other-family, district and anonymous boundaries using the actual runtime role.
- No DELETE grant or hard-delete path. Archive resources; preserve graded work and audit history.
- Add runtime grants only through `runtime_grants.template.sql`; grant only the minimum required table/column/function privileges. Keep privileged writes behind narrowly scoped, reviewed database functions where needed.
- Apply per-account rate limiting after `requireSession` and CSRF protection to cookie-authenticated writes.
- Audit events contain record IDs, action names and counts only. Never put resource URLs, titles, notes, syllabus text, grades or vendor details in audit detail or notifications.
- The URL is inert data. Do not fetch it server-side, render remote previews, follow redirects, or send learner/student data to the vendor. Escape/encode it when displayed and open it as an external link only after user action.
- No migration may be edited after it has been applied; add a new migration for subsequent schema corrections.
