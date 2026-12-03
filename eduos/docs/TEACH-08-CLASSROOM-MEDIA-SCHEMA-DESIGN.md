# TEACH-08 — classroom media schema design

Status: proposed backend contract; not applied to the database.

## Decision

Create a classroom-owned asset model. Do not overload `activity_media_assets`: that table's parent is a club/sport activity or event, and its authorization checks `activity_staff`. A classroom image belongs to a teacher-managed `courses` row.

Use the generated classroom asset UUID as the private-media pipeline asset UUID. The server must reserve the classroom asset row before calling the pipeline, and the pipeline must accept that reserved UUID rather than generate an unrelated ID. This gives one durable identity across asset governance, object registry, consent, and delivery.

## Proposed tables

### `classroom_media_assets`

- `id` UUID primary key; this is also the private pipeline `asset_id`.
- `district_id`, `school_id`, `course_id` with tenant and course foreign keys.
- `uploaded_by` and timestamps.
- `audience`: `teacher_only` or `course_students` in the first slice. No school-wide or public audience.
- `status`: `pending_upload`, `processing`, `pending_review`, `ready`, `blocked`, `withdrawn`, `deletion_pending`, `deleted`.
- `moderation_status`: `pending`, `approved`, `rejected`.
- `caption` and required accessible `alt_text`.
- Never store a storage key, public URL, or signed URL in this table.

The server verifies that the course's district and school match the asset scope and that the actor can manage the course. Teacher uploads default to `teacher_only`; student visibility requires a separate explicit publication transition.

### `classroom_media_participants`

- Composite ownership: district, school, asset, course, student.
- Student must be an active member of `course_enrollments` when selected.
- `depicted_by` and `depicted_at` capture the teacher's explicit identification of depicted learners.
- The participant set is selected from the authoritative active course roster; clients cannot add arbitrary student IDs.
- Candidate roster membership is not proof of depiction. The teacher explicitly records which learners appear.

### `classroom_media_consents`

- One current row per asset, student, guardian.
- Decisions: `approved`, `denied`, `withdrawn`.
- Guardian identity and authority are revalidated at every write against current guardian/student links and custody restrictions.
- Consent is bound to this asset and its fixed audience. A consent for another asset or audience is not reusable.
- Student-visible publication requires all guardians required by the governing policy to have current affirmative decisions; any denial, withdrawal, missing decision, stale authority, or mismatch blocks publication.

### `classroom_media_consent_history`

- Append-only decision log with asset, student, guardian, decision, timestamp, and actor.
- No runtime UPDATE or DELETE. Retention/purge follows the established legal-hold and learner-record deletion path, not ad-hoc route deletion.

## Private object registry binding

Extend `private_media_objects` with a nullable classroom-asset reference (unique and FK to `classroom_media_assets(id)`). A classroom registry record must satisfy:
- `asset_id = classroom_media_asset_id`;
- `media_kind = 'image'`;
- matching district and school;
- one private object per classroom asset.

Existing activity/history rows remain unchanged. Do not change their semantics or make the classroom foreign key mandatory for existing rows. The registry's storage key remains server-only.

## Authorization and RLS

- All new tables: ENABLE and FORCE RLS, tenant policy, restrictive operation policies, and `eduos_close_to_chief_of_staff('<table>')` where available.
- Teacher asset operations require `eduos_can_manage_course(course_id)` and matching district/school. Principals may review only within their school; superintendent actions require explicit, separately audited policy.
- Guardian consent writes must prove the current guardian-to-pupil link and applicable custody scope inside the server transaction. Do not infer authority from a parent role, email, enrollment, or possession of a link.
- The API must not rely on RLS alone for course roster completeness, moderation, consent aggregation, or withdrawal races. Those checks happen under row locks in one tenant transaction.
- Runtime grants belong only in `db/runtime_grants.template.sql`; migrations must not grant to `eduos_app`.
- Storage keys and object-registry rows are not exposed to clients.

## Required service flow

1. Verify session, CSRF, per-account rate limit, teacher role, course ownership, and active course state.
2. Load the complete active `course_enrollments` roster for that course under tenant scope. Return only the minimal selection data needed for explicit depicted-student selection.
3. Create a `pending_upload` classroom asset with a server-generated ID. Then call `beginUpload` using that exact ID; persist registry linkage before returning the short-lived upload URL.
4. Verify uploaded object size and MIME, scan original, decode/re-encode pixels, strip EXIF/GPS/device metadata, verify processed object, rescan derivative, and mark the asset `pending_review`. Only JPEG/PNG/WebP.
5. Record the teacher's explicit depicted-student list from the roster. No arbitrary additions.
6. For `teacher_only`, only authorized course staff may read after processing and moderation. For `course_students`, require current affirmative guardian consent for every depicted student plus moderation approval.
7. Mint the short-lived read URL only inside the authorization transaction while locking the asset, participant set, current consent rows, and relevant course/guardian authority state. Withdrawal blocks all subsequent delivery.
8. Retention/deletion marks the asset unavailable first, then queues private object deletion through the existing storage-deletion mechanism. Legal holds override purge.

## Required tests before enabling uploads

- teacher can only create against a course they manage in the same school/district;
- active roster is server-derived; dropped/non-enrolled and cross-school IDs are rejected;
- teacher-only assets are not visible to students or guardians;
- missing, pending, denied, withdrawn, stale, or custody-restricted consent blocks student delivery;
- one guardian's consent cannot authorize another student or another asset;
- withdrawal racing with URL issuance is serialized by row locks;
- moderator rejection, scanner outage, processor outage, metadata-preservation failure, object mismatch, and storage outage fail closed;
- raw upload, unprocessed derivative, storage key, expired/foreign signed URL, and cross-tenant reads are never delivered;
- deletion and legal-hold behavior are covered;
- route inventory, migration grants, forced-RLS coverage, and runtime-role integration tests pass.

## Explicit limits

File picker only; no camera API or permission. JPEG/PNG/WebP still images only. No video, PDF/DOCX, OCR, active content, face recognition/matching, voiceprints, speaker identification, GPS/location capture, or background recording.
