# TEACH-08 — Classroom media requirements and implementation boundary

Issue: #367

## Outcome

Let an authorized teacher attach a still image or supported safe document to a classroom activity through the existing private media services, while preserving tenant isolation, participant-level guardian consent, malware scanning, sanitization, auditability, retention, and accessibility.

## Governing constraints

- Read /DESIGN.md and AGENTS.md before any UI change.
- No camera access is permitted in school-app workflows. The teacher chooses an existing file using the platform file picker; no camera permission, camera API, background capture, or in-app capture is introduced.
- Reuse media-pipeline.js, the private object registry, authorized media delivery, existing ClamAV scanner, and established consent/history mechanisms. Do not create a second bucket, storage-key path, or signed-URL implementation.
- Fail closed when private storage, malware scanning, image processing, authorization, or required consent evidence is unavailable.
- Only JPEG, PNG, and WebP images are eligible. Image processing must decode and re-encode pixels, remove EXIF/GPS/device metadata, verify the private derivative, and scan the derivative.
- Do not enable PDF, DOCX, HTML, archives, OCR, active-content rendering, or video in this slice. Existing guardian .txt contribution support is a separate workflow and must not be widened implicitly.
- No facial recognition, face matching, voiceprints, speaker identification, GPS/location capture, or behavioral inference.

## Existing foundations

- eduos/docs/MEDIA-STORAGE.md: private bucket, ClamAV fail-closed scanning, image sanitization, short-lived authorized reads, guardian plain-text document constraints.
- eduos/src/media-pipeline.js: private upload intent, object verification, malware scan, image processing, derivative verification, and authorized short-lived reads.
- eduos/src/media-object-registry.js: tenant-scoped private object registry.
- eduos/db/053_activity_media_guardian_consent.sql and 057_activity_media_consent_history.sql: participant/guardian consent and immutable decision history. These tables are currently activity-media scoped; do not assume they can safely represent every classroom asset without reviewing their ownership, audience, and lifecycle semantics.
- eduos/src/history-media-routes.js: a separate student-history media workflow. Do not repurpose its route or data model for classroom activities.

## First implementation slice

1. Trace the existing activity-media and teacher-classroom route contracts, permission checks, schema ownership, client callers, and test fixtures before changing code.
2. Identify the authoritative classroom activity/lesson record and the exact teacher permission required to attach media.
3. Define the complete depicted-student roster from an authoritative, permission-scoped source. A teacher-provided list alone is not proof of the full roster.
4. Bind each classroom asset to its activity, school, district, and explicit audience/scope. Require affirmative, current guardian consent for every depicted student before student-visible publication. Missing, pending, denied, withdrawn, ambiguous, stale, or mismatched consent blocks publication.
5. Reuse the configured private media pipeline for JPEG/PNG/WebP only. Do not expose storage keys, long-lived URLs, or unscanned originals.
6. Record attach, publish-block, publish, view, withdrawal, and deletion decisions in the established audit model. Honor retention and legal holds.
7. Add teacher-facing web upload and Flutter file-picker workflows only after the relevant platform and permission APIs are confirmed. No browser camera API or native camera plugin.
8. Add positive and negative tests for role/school/district boundaries, complete-roster consent, withdrawn consent, scanner/processor outage, unauthorized reads, and deletion/retention behavior.

## Architecture gates before implementation

The current consent schema is tied to activity_media_assets and is not automatically a generic classroom-asset consent model. Before adding a migration, determine whether the classroom workflow can safely use that existing asset identity and lifecycle. If not, propose a narrowly scoped schema with forced RLS, tenant policy, least-privilege runtime grants, immutable consent history, and integration coverage.

Do not add new database objects until the migration number, runtime-grants template location, role setup, RLS helper conventions, and integration test harness are confirmed from the repository.

## Acceptance evidence

- Only authorized teachers can attach files to activities in their own school context.
- Every image is processed and rescanned; scanner/processor failure prevents publication.
- Student-visible publication is blocked unless every depicted student has current affirmative consent explicitly bound to this asset and audience.
- Withdrawal prevents subsequent delivery according to policy and is auditable.
- Cross-school, cross-district, cross-family, and unauthorized-staff access is denied.
- No public object, raw storage key, long-lived URL, unscanned original, browser camera, or native camera permission is introduced.
- Web and Flutter flows are keyboard/screen-reader accessible and do not put sensitive media in offline queues.
- Unit, integration, browser, Flutter, migration/grant, and route-inventory tests cover the implemented behavior.
