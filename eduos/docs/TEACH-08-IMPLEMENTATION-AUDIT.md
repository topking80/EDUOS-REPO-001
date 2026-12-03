# TEACH-08 implementation audit — existing activity media

Reviewed on 2026-12-03 against main (base includes TEACH-07 merge b51dc6b).

## Existing route surface

`eduos/src/clubs-sports-routes.js` owns the current activity-media governance endpoints:

- `GET /api/activities/:id/media` and `GET /api/events/:id/media` list media metadata for authorized activity staff or school/district leads.
- `POST /api/media/:id/participants` registers student participants after checking the activity manager and that each supplied student belongs to the media asset's school.
- `POST /api/media/:id/consent` records guardian grant/deny/withdraw decisions and appends immutable history.
- `PATCH /api/media/:id/moderation` lets a school/district lead approve or reject after checking every registered participant's aggregate consent.

These are governance operations on an already-existing `activity_media_assets` row. The inspected route module does not create an asset, accept upload bytes, invoke the private media pipeline, or deliver a sanitized derivative. It explicitly returns `publicationEnabled: false` and `reason: private_storage_and_publication_adapter_not_configured` after moderation.

## Reusable private-media foundation

- `eduos/src/media-pipeline.js` supports private upload intent, object verification, ClamAV scanning, image processing/re-encoding, derivative verification/rescanning, and short-lived authorized reads.
- `eduos/src/media-pipeline-postgres.js` composes the pipeline with the PostgreSQL object registry and media authorization.
- `eduos/src/media-object-registry.js` scopes private object records to district and school.
- `eduos/src/media-delivery-authorization.js` locks the activity asset, checks approved moderation/consent, verifies activity staff assignment, and checks participant consent before issuing a read URL.

The pipeline is provider-injected and disabled by default. The reviewed `server.js` imports/registers history-media routes and activity operations, but does not import or configure `media-pipeline.js` / `media-pipeline-postgres.js`. There is therefore no configured classroom upload/delivery adapter to wire into the existing activity media routes today.

## Security and product gaps to resolve before feature code

1. **Asset creation and storage binding:** the existing activity-media governance rows use `activity_media_assets`; the private registry uses a separate `private_media_objects` record. A safe creation transaction must bind one asset ID to one private object and ensure no legacy `storage_key` path can leak or bypass processing.
2. **Roster completeness:** the participant endpoint accepts a teacher-supplied array of student IDs and verifies school membership, but does not prove that the array is the complete set of students depicted. The product must obtain the authoritative class/activity roster and require an explicit, auditable confirmation of depicted participants; the teacher list alone cannot establish completeness.
3. **Consent semantics:** current participant status is aggregated from guardian decisions, and moderation blocks when a registered participant is not approved. The classroom workflow must preserve guardian authority, ensure every guardian decision required by policy is satisfied, and bind consent to the exact asset and audience. Reusing existing rows is appropriate only if their activity/event ownership and lifecycle match the classroom asset.
4. **Delivery integration:** `media-delivery-authorization.js` authorizes against `activity_media_assets`, while `media-pipeline.js` reads the private object registry. The new path must use the existing authorization callback, not create a parallel route or signed URL mechanism.
5. **Retention/deletion:** identify the current activity-media retention and delete lifecycle before writing objects; failed, rejected, withdrawn, and expired assets must be deleted from private storage while respecting legal holds.
6. **Provider configuration:** confirm the existing config/env adapter contract and test doubles before adding server wiring. No provider credentials or enabled-by-default behavior.
7. **Client surfaces:** the reviewed teacher Flutter dashboard has no classroom-media entry point identified yet. Web app entry point and Flutter role navigation must be located before UI changes; file selection only, no camera APIs.

## Recommended vertical implementation order

1. Establish one server-side classroom media service that creates the activity asset and private object as one recoverable workflow; keep pipeline disabled unless every required provider is configured.
2. Add fail-closed upload/verify endpoints under the existing `/api/media` namespace with session, CSRF, rate-limit, activity-manager authorization, strict image-only MIME/size validation, idempotency, and audit events.
3. Bind the complete authoritative activity roster to the asset; enforce affirmative current guardian consent and existing moderation before any student-visible read.
4. Wire authorized delivery through `createPostgresBackedMediaPipeline` and existing `media-delivery-authorization.js`; never serialize storage keys or original upload URLs.
5. Add retention/deletion behavior and unit/integration tests for scanner outage, processor outage, cross-school access, incomplete roster, withdrawn consent, unauthorized delivery, and deletion.
6. Add accessible teacher web file upload and Flutter file picker only after the backend contract and client entry points are confirmed.

## Explicit non-goals

No camera permission/API, video, PDF/DOCX, OCR, active-content rendering, facial recognition, face matching, voiceprints, speaker identification, student GPS/location capture, or background recording.
