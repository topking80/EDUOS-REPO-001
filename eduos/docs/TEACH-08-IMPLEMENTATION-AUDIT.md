# TEACH-08 implementation audit — classroom media architecture

Reviewed on 2026-12-03 against main (base includes TEACH-07 merge b51dc6b).

## Correct classroom ownership and roster

The classroom model is separate from clubs and sports:

- `courses` and `course_enrollments` are the learning-course and active enrollment model. The teacher's course ownership is enforced through `eduos_can_manage_course(course_id)` and `courses.teacher_user_id`.
- `teacher_student_rosters` is a separate staff-to-student access roster. It is not a substitute for a specific course's active enrollment list.
- `activity_roster_entries` belongs to `school_activities`, whose kinds are only `club` and `sport`. It is not a classroom roster and must not be used to define classroom participants.
- `class_day_plans` belong to a course/date, but are planning records, not a durable media-asset ownership model.

For a classroom asset, the authoritative enrolled-student candidate set must come from the course's active `course_enrollments`, scoped to the same district and school and the teacher's authorized course. That set is only a candidate roster: it does not prove who appears in an image. The teacher must explicitly identify depicted learners from that authoritative set, and publication must fail closed if the required depiction/consent evidence is incomplete. No teacher-supplied arbitrary student IDs may expand the candidate set.

## Existing activity-media route surface (not reusable as-is)

`eduos/src/clubs-sports-routes.js` owns the current activity-media governance endpoints:

- `GET /api/activities/:id/media` and `GET /api/events/:id/media` list metadata for authorized activity staff or school/district leads.
- `POST /api/media/:id/participants` registers participants after checking the activity manager and school membership, but does not prove the list is complete.
- `POST /api/media/:id/consent` records guardian grant/deny/withdraw decisions and immutable history.
- `PATCH /api/media/:id/moderation` lets a school/district lead approve/reject after checking registered participant consent.

These are governance operations on an existing `activity_media_assets` row. The row requires an `activity_id` or `event_id`, and those parents are part of the club/sports model. The route does not create an asset, accept upload bytes, invoke the private media pipeline, or deliver a sanitized derivative. It explicitly reports `publicationEnabled: false` with `private_storage_and_publication_adapter_not_configured`.

The existing `media-delivery-authorization.js` is also activity-specific: it loads `activity_media_assets`, checks `activity_staff`, then checks activity participant and guardian-consent rows. It cannot authorize a course asset without an intentional classroom-specific authorization design.

## Private media foundation and actual wiring

- `media-pipeline.js` provides private upload intent, object verification, ClamAV scanning, image processing/re-encoding, derivative verification/rescanning, and short-lived authorized reads. The teacher workflow must restrict itself to JPEG/PNG/WebP images; the generic intent validator also mentions video, but its verification path intentionally has no configured video processor and fails closed.
- `media-pipeline-postgres.js` composes the generic pipeline with the PostgreSQL object registry and the activity-specific authorization callback.
- `media-object-registry.js` stores tenant-scoped object metadata in `private_media_objects`. The current registry constraint requires an activity asset relationship for `purpose='activity'`; history assets use a separate `purpose='history'` lifecycle.
- `history-media-routes.js` is a separate direct-byte workflow that uses the S3 storage adapter, ClamAV scanner, and `processHistoryImage`. It writes only processed image bytes. It is not a classroom route and must not be repurposed.
- `server.js` registers history media and activity media governance routes, but does not instantiate/configure `createPostgresBackedMediaPipeline`. The generic pipeline is provider-injected and disabled by default. No classroom upload/delivery adapter is currently wired.

## Architecture decision before implementation

Do not attach classroom media to `activity_media_assets` by inventing an activity ID, and do not widen the current activity-only foreign-key relationship implicitly.

The safe next design is a classroom-owned asset identity bound to a course and its district/school, with an explicit audience and lifecycle. Before migration, decide whether to extend `private_media_objects` with a narrowly constrained classroom purpose and course-asset foreign key, or introduce a separate classroom asset owner table that the registry can reference. Either approach must preserve one-to-one asset/object binding and keep storage keys server-only.

Consent must be purpose-, asset-, audience-, student-, and guardian-specific. Existing `activity_media_consents` are tied to activity asset IDs and should not be reused for classroom images unless the ownership and withdrawal semantics are explicitly migrated and proven. The classroom model needs immutable consent history, current guardian authority checks, and immediate denial of future delivery after withdrawal. Student-visible publication must require current affirmative consent for every depicted learner and moderation approval.

## Implementation sequence

1. Finalize classroom asset ownership and consent schema, with course ownership and authoritative active enrollment checks. Confirm migration numbering (current inspected migration sequence reaches 209), runtime-grants template, forced-RLS conventions, and integration harness before writing SQL.
2. Build a server-side classroom media service with recoverable asset/object creation, idempotency, tenant-scoped transactions, and fail-closed provider configuration.
3. Add session/CSRF/rate-limited teacher upload and verification endpoints. Accept JPEG/PNG/WebP only; verify bytes, malware-scan, decode/re-encode, strip EXIF/GPS/device metadata, verify and rescan the derivative. Never expose raw storage keys, originals, or long-lived URLs.
4. Derive candidate learners from the authorized course's active `course_enrollments`; record explicit depicted-student selection; enforce exact-asset/audience consent and moderation before any delivery.
5. Implement authorized read through one classroom-specific authorization callback under the same transaction/locking discipline as existing private delivery. Add audit, retention, deletion, legal-hold, and withdrawal behavior.
6. Add integration tests for complete roster selection, arbitrary/non-enrolled IDs, cross-school/district access, each guardian decision state, withdrawal races, moderation, scanner/processor outages, storage failures, object mismatch, and deletion/retention.
7. Only after backend contracts pass, add accessible teacher web file selection and Flutter file-picker screens. No camera permission/API or sensitive offline media queue.

## Explicit non-goals

No camera permission/API, video, PDF/DOCX, OCR, active-content rendering, facial recognition, face matching, voiceprints, speaker identification, student GPS/location capture, or background recording.
