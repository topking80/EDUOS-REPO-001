# SPEECH-01 — District-hosted Speech Service Architecture and Threat Model

**Work package:** BP-06.1 / SPEECH-01  
**Companion policy work:** BP-06.2 / SPEECH-08 (consent, retention, access and legal review)  
**Status:** Design proposal — approval required before implementation  
**Target:** EduOS district-hosted infrastructure; later EDEN feasibility is a separate work package  
**Date:** 2026-11-29

> This document defines a proposed architecture and security boundary. It is not legal advice, a compliance certification, approval to record anyone, or authorization to deploy a transcription engine. No speech code, database migration, audio capture, or model installation is included in SPEECH-01.

## 1. Decision summary

Build a district-hosted transcription capability as a replaceable internal service behind EduOS. EduOS remains authoritative for identity, tenant membership, roles, school/course relationships, consent, retention policy, media authorization, human approval, and audit.

The Speech Service performs bounded transcription jobs. It does not own user identities, student records, class rosters, consent authority, or publication rights. A transcription engine (initially to be evaluated under SPEECH-02) is an internal replaceable adapter, not an API exposed to clients.

**Proposed first pilot:** staff dictation of the staff member's own speech, initiated explicitly by the user, in a district-controlled environment. Teacher-made lesson-media captions are a later, separately approved workflow. Learner speech is out of scope for the first pilot and requires a distinct accessibility/accommodation design and consent review (SPEECH-05).

## 2. Non-negotiable constraints

1. No always-on, ambient, background, or covert recording. A person explicitly starts and stops each capture; visible recording state and a hard duration/size limit are mandatory.
2. No speaker identification, voiceprints, diarization used to identify people, emotion/personality/age/engagement inference, or voice-based identity verification.
3. No transcript or model output is used for attendance, grading, discipline, safety scoring, eligibility, placement, or any other consequential decision.
4. A transcript is an untrusted machine-generated draft. It must be visibly labelled and reviewed/corrected by an authorized person before it becomes a record, caption, announcement, or shared content.
5. Audio, transcript text, prompts, and metadata remain within district-controlled infrastructure by default. No consumer accounts, public transcription APIs, telemetry uploads, or external model-provider calls.
6. No audio or transcript is written to browser localStorage, client caches, analytics, crash reports, general application logs, or support bundles.
7. Tenant, district, school, family, and role boundaries are enforced by EduOS server-side authorization and database policy; a client-supplied tenant, user, role, or school identifier is never trusted.
8. No clinical/Health Office records or workflows are in scope. Clinical data remains behind the separately governed Health Office service.
9. The speech engine is replaceable. EduOS does not depend on Whisper-specific output or internal data formats as its public contract.
10. Do not enable any recording workflow until the district has configured and approved its purpose, consent rules, retention schedule, access scopes, and legal review.

## 3. System context and trust boundaries

### 3.1 Logical components

- **EduOS client (web/PWA/Flutter):** explicit capture UI, local in-memory handling only, progress display, transcript review/editor. No persistent local audio/transcript storage.
- **EduOS API/control plane:** authenticates the user, resolves active tenant and school context, enforces role and relationship authorization, checks purpose and consent, creates jobs, controls media access, and records audit events.
- **Consent and policy authority:** existing EduOS consent/guardian-authority patterns plus district-configured speech purpose, allowed roles, subject scope, retention, and recording rules. Speech does not invent or override consent.
- **Media storage:** district-controlled encrypted object storage for audio. PostgreSQL stores metadata and opaque object references, not audio blobs. Reuse the existing approved media scanning, storage, retention, and legal-hold infrastructure after integration review.
- **Job coordinator/queue:** durable job metadata and bounded work dispatch. Queue messages contain opaque job IDs only—never audio, transcript text, access tokens, or personal data.
- **Speech Service:** private network service accepting only authenticated, narrowly scoped internal requests. It validates job state and authorization context and invokes an approved local engine adapter.
- **Engine adapter:** replaceable local inference implementation (Whisper or CPU-friendly alternative to be evaluated in SPEECH-02). No engine-managed outbound networking.
- **Review and publication workflow:** EduOS owns draft state, reviewer identity, corrections, approval, and the destination record/media attachment.
- **Audit and operations:** append-only, privacy-minimized events, operational metrics without audio/transcript content, alerting, backup/restore and incident response.

### 3.2 Trust boundaries

1. **Untrusted client → EduOS API:** session authentication, CSRF protections where applicable, request validation, rate limits, payload limits, and explicit active-context resolution.
2. **EduOS API → object storage:** short-lived server-side authorization or narrowly scoped object operations. No public bucket, permanent URL, or reusable broad storage credential.
3. **EduOS control plane → queue:** enqueue only after authorization and policy checks; queue access is service identity scoped and messages contain opaque IDs.
4. **Queue/worker → Speech Service:** authenticated internal service identity plus a one-job, short-lived, audience-bound authorization grant. The grant must not be a user session token or reusable tenant-wide credential.
5. **Speech Service → engine:** local process or isolated local endpoint with bounded resources and no external network access.
6. **Speech Service → storage/result store:** write only to the authorized job's encrypted result location; no arbitrary object keys or caller-selected destinations.
7. **Reviewer → transcript:** every read and update rechecks current authorization and consent/policy state; revocation takes effect at delivery time, not merely at job creation.

No trust boundary is crossed based solely on a job payload's tenant, user, school, learner, object key, or role fields.

## 4. Proposed job lifecycle

`created → authorized → queued → processing → draft_ready → in_review → approved → attached/published`

Terminal or exceptional states: `rejected`, `cancelled`, `expired`, `failed`, `pending_deletion`, `deleted`.

- Job creation checks authenticated actor, active tenant/school context, allowed purpose, resource ownership, consent, and configured retention.
- Audio is uploaded only to a private, bounded quarantine/staging location through an approved upload flow. Validate MIME/type by content, size, duration, and file signature; scan using the district's approved media pipeline before processing.
- Queue records an opaque job ID and idempotency key. It does not carry audio bytes, transcript text, or secrets.
- A worker obtains a lease, rechecks job state, policy, consent and access, then fetches the specific approved object. Duplicate delivery must not create duplicate transcripts or approvals.
- The service processes only within configured CPU, memory, wall-clock, file-size, duration, and concurrency limits.
- Result is stored as a draft with engine/model/version provenance and a machine-generated label. No automatic publication or record mutation occurs.
- Reviewer access rechecks current permissions and consent. Edits and approval are attributable, timestamped, versioned, and auditable.
- Revocation, cancellation, expiry, or legal restriction prevents further processing or delivery as policy requires; in-flight workers must stop or discard output when their authorization lease is no longer valid.
- Publication is a separate EduOS action with explicit reviewer confirmation and destination-specific authorization.

## 5. Authentication and authorization model

### 5.1 User authentication

- Clients authenticate only to EduOS using existing session and CSRF conventions.
- The API derives actor, tenant, active school context, and role from the authenticated session and authoritative membership records.
- The API rejects client-supplied identity/tenant/role claims that conflict with server state.
- Every request is checked for the specific purpose and resource. A generic `speech:use` permission is insufficient by itself.

### 5.2 Proposed purpose-scoped permissions

Final permission names and role mappings must be reconciled with the existing authorization registry before implementation.

- `speech:dictate:self`: staff member records their own speech for a personal draft.
- `speech:submit:lesson-media`: authorized teacher submits a specific lesson recording for caption drafting, only after the lesson-media consent/policy gate is satisfied.
- `speech:review:own-draft`: actor reviews their own dictation.
- `speech:review:school-media`: designated reviewer reviews a caption draft for an authorized school media item.
- `speech:approve:publication`: authorized owner/reviewer approves attachment or publication to a specific destination.
- `speech:manage-policy`: narrowly assigned district policy administrator manages approved purposes, retention and access settings; it does not grant access to transcript content.
- `speech:manage-deletion`: authorized records/privacy role handles deletion and legal holds; it does not imply permission to read content.

No default permission is granted to administrators, principals, IT operators, service accounts, or support personnel to read audio/transcripts merely because they can manage infrastructure or policy.

### 5.3 Service-to-service authorization

- Internal requests use mTLS or an equivalent managed workload identity, plus a short-lived signed job grant.
- Grant claims are minimum-necessary: issuer, audience, job ID, permitted operation, tenant scope, object reference, expiry, nonce, and policy/consent version. No broad user access token.
- Validate signature, issuer, audience, expiry, nonce/replay, job state, and current policy at every service boundary.
- The worker's database role is non-owner and must not have `BYPASSRLS`. It receives only required table/function grants.
- If a privileged database function is unavoidable, it must have a fixed safe search path, strict actor/job checks, narrow grants, and same-transaction audit. No generic arbitrary-object or arbitrary-tenant SECURITY DEFINER interface.
- The engine process receives only the bytes and parameters for one authorized job, not database credentials, storage-wide credentials, or EduOS session secrets.

## 6. Consent, purpose and recording rules (SPEECH-08)

SPEECH-01 depends on a separate district-approved consent policy. Consent must be specific to purpose and context, recorded in an authoritative, versioned ledger, and checked both when a job is submitted and when audio is processed or results are delivered.

Required policy dimensions:

- who may initiate a recording;
- whose voice may be captured and whether bystanders may be present;
- purpose (self-dictation, lesson caption, or future accommodation);
- school/course/class/media context where applicable;
- required participant and guardian notices/consents, and how authority is verified;
- policy version, effective dates, expiry, withdrawal, and evidence of notice/consent;
- whether the recording may be transcribed, reviewed, attached, shared, or retained;
- permitted reviewers and recipients;
- retention class and deletion/legal-hold behavior.

**Consent is not inferred** from account creation, enrollment, device possession, classroom presence, a general media release, or a teacher's ability to access a class. A teacher's permission to use a recording tool does not authorize capturing every learner in the room.

No job may be created when the required district policy is unset. No permissive default retention or blanket consent is assumed. State-specific recording, education-record, biometric/privacy, accessibility and employment-law questions require qualified district counsel review before pilot; this document makes no legal conclusion.

## 7. Audio and transcript data model (logical, not migration-ready)

Potential records to validate against existing EduOS conventions:

- `speech_policy`: district scope, purpose, allowed roles, consent requirements, retention class, max duration/size, reviewer scopes, policy version and active state.
- `speech_consent_reference`: opaque reference to the authoritative consent/authority record, subject/context, purpose, version and validity; avoid copying unnecessary identity details.
- `speech_job`: tenant/school scope, actor, purpose, source media reference, state, idempotency key, policy/consent versions, timestamps, expiry and opaque output reference.
- `speech_job_attempt`: lease/attempt count, worker identity, start/end, bounded error category and retry state; no audio/transcript content in errors.
- `speech_draft`: job reference, encrypted transcript object or protected text storage, engine/model/version, language claim if supported, machine-generated status, draft version, reviewer state and expiry.
- `speech_revision`: reviewer edits, revision provenance, approval state and timestamp. Access is separately authorized; revision history must follow records retention policy.
- `speech_access_audit`: append-only event metadata for submit, process, read, edit, approve, attach, revoke, delete, legal hold, and denied access.

All tenant-owned metadata tables require forced RLS and negative tests across district, school, family, staff, and revoked contexts. Audio/transcript object storage authorization must not rely on database RLS alone. Avoid duplicating consent records: reference the authoritative EduOS consent ledger and define transaction/consistency behavior.

## 8. Storage, encryption, retention and deletion

- Audio is encrypted in transit and at rest using district-managed keys with documented rotation and access controls. Prefer envelope encryption and per-tenant or per-policy key boundaries where supported.
- Store opaque object IDs, checksums, size, media type, duration and lifecycle metadata; do not store raw audio in PostgreSQL or queue payloads.
- Keep audio in a private quarantine state until file validation and malware scanning pass.
- Transcript text is sensitive content too. Encrypt it, restrict reads, prevent search indexing by default, and exclude it from logs, metrics, notifications and general analytics.
- Retention must be configured by purpose and record class before any capture. Audio and transcript may have different retention schedules; the policy owner must explicitly decide.
- Deletion must cover source audio, draft output, derived segments, temporary files, caches, replicas and eligible backups under a documented expiry process. Keep only a minimal deletion tombstone/audit reference when permitted.
- Legal hold suspends deletion only for the identified record and authorized scope; it does not grant new content access.
- Withdrawal/revocation blocks new processing and future delivery. District policy defines handling of already-approved/published captions and records.
- Do not promise immediate physical erasure from immutable backups; document backup expiry and restore-time reapplication of deletion/hold tombstones.
- Do not use audio or transcripts for model training, fine-tuning, quality analytics, or unrelated product improvement.

## 9. Queue, reliability and resource controls

- Queue messages contain opaque job IDs only. Durable job state remains in the authoritative store.
- Use idempotency keys, unique constraints, bounded retries, lease expiry, stale-worker fencing, cancellation, and a dead-letter state.
- Workers recheck authorization, consent, retention and cancellation before reading audio, before committing results, and before result delivery.
- A stale or duplicate worker must not overwrite a newer result, extend an expired authorization, or publish a transcript.
- Set per-district and per-purpose concurrency, queue-depth, storage, duration, file-size and daily usage limits. Limits are policy-managed and visible to district operators.
- Apply backpressure and explicit user-visible failure states. Never silently fall back to an external provider.
- Service outage must not block unrelated EduOS workflows. Speech jobs can remain queued or fail closed; they must not be replayed after consent expiry.
- Record operational metrics (job counts, durations, queue age, resource use, failure categories) without recording content, raw filenames, full object paths, or unnecessary identifiers.
- EDEN/offline inference, sync, conflict handling and local hardware qualification are deferred to SPEECH-03 after SPEECH-02 benchmarks.

## 10. Threat model

| Threat | Example | Required mitigation / verification |
|---|---|---|
| Cross-tenant disclosure | User guesses a job or object ID from another district | Server-derived tenant scope; forced RLS; object authorization; cross-district negative tests |
| Stale consent | Consent withdrawn after upload but before worker runs | Recheck consent/version before processing and delivery; cancel/discard in-flight output |
| Unauthorized capture | Teacher records learners or bystanders without required authority | Explicit purpose/context policy; visible start/stop; consent gate; no ambient capture; first pilot is self-dictation |
| Queue tampering/replay | Forged or duplicated job causes processing in another scope | Signed one-job grants, nonce/expiry, idempotency, job-state checks, replay tests |
| Worker privilege escalation | Compromised worker reads all district objects | No BYPASSRLS; least-privilege workload identity; one-job object grant; network segmentation |
| Malicious media | Crafted file exploits parser/decoder | File signature and type validation, size/duration caps, malware scan, sandboxed decoder, patched dependencies |
| Model hallucination/bias | Transcript invents words or fails for an accent/language | Draft label, human correction, per-language evaluation (SPEECH-10), no consequential use |
| Sensitive content leakage | Transcript appears in logs, traces, analytics or notifications | Content-free logs/metrics, redaction tests, no indexing, restricted support access |
| Unauthorized publication | Draft automatically becomes a caption or official record | Separate approval transition, destination authorization, immutable reviewer provenance |
| Retention failure | Audio remains after expiry or hold is ignored | Purpose-specific policy, deletion worker, object inventory reconciliation, backup restore tests |
| Denial of service/cost abuse | Huge or repeated recordings exhaust CPU/storage | Hard limits, rate limits, quotas, concurrency caps, backpressure, abuse monitoring |
| External data exfiltration | Engine contacts public model/API or telemetry endpoint | Network egress denied by default, pinned local model artifact, outbound-denial test, no silent fallback |
| Insider misuse | Operator browses recordings without need | No broad content-read role, audited access, alerting on unusual access, separation of policy and content duties |
| Unsafe offline replay | EDEN node replays expired jobs after reconnect | Deferred design; signed policy versions, expiry, replay protection and reauthorization before any offline pilot |

## 11. API and event contract (conceptual)

Final paths and schemas must follow current EduOS route, session, validation, error and rate-limit conventions. Proposed operations:

- `POST /api/speech/jobs`: create a job for an explicitly allowed purpose and authorized source. Returns opaque job ID and state only.
- `GET /api/speech/jobs/:id`: return status and minimal progress to an authorized actor.
- `POST /api/speech/jobs/:id/cancel`: request cancellation; worker must observe it before commit.
- `GET /api/speech/jobs/:id/draft`: fetch draft only after fresh authorization/consent check; never a public URL.
- `PATCH /api/speech/drafts/:id`: save a reviewer correction with optimistic version check.
- `POST /api/speech/drafts/:id/approve`: explicit approval by an authorized reviewer for a named destination.
- `POST /api/speech/jobs/:id/delete`: request deletion according to retention and legal-hold policy.

These are design placeholders, not approved API paths. No endpoint should accept a caller-supplied object key, tenant override, reviewer identity, role, or arbitrary publication target. Error responses must not reveal whether another tenant's job exists.

## 12. Human review and user experience

- Before capture: show purpose, audience, retention class, consent/notice status, maximum duration, and who can review the result.
- During capture: visible recording indicator, elapsed time, explicit stop, cancel, and clear permission state. Do not auto-start or continue across navigation/backgrounding.
- After capture: show upload/processing state and a clear cancel action; do not retain a hidden local copy after failure.
- Draft: label “Machine-generated draft — not approved”; show language/engine provenance where available and allow correction.
- Approval: require a distinct action, identify the destination and audience, and confirm that the reviewer is authorized.
- Accessibility: keyboard and screen-reader operability, text scaling, captions/transcript editing accessibility, clear error messaging, and non-speech alternatives.
- No gamification, confidence score used as authority, or UI language implying the transcript is guaranteed accurate.

## 13. Privacy-safe observability and incident response

- Audit actor/service identity, tenant/school scope, job ID, purpose, action, policy/consent version, timestamp, result category and correlation ID.
- Never log audio, transcript text, decoded payloads, bearer tokens, signed grants, raw object URLs, or detailed file names.
- Audit read, edit, approval, attachment, export, deletion, legal hold, denial, and privileged policy changes.
- Alert on unusual job volume, repeated denied access, cross-scope attempts, unusual operator access, unexpected egress, queue replay, and deletion failures.
- Define incident containment: disable job creation, stop workers, revoke workload identity, block object access, preserve minimal security evidence, notify district incident owner, and assess affected data under district process.
- Support tooling must not expose transcript content by default. Break-glass access, if any, needs separate approval, reason, time limit, and audit.

## 14. Deployment and network posture

- District-managed private network only; no public listener for the inference service.
- Ingress restricted to the EduOS control plane and authorized queue/worker identities.
- Egress denied by default at network policy/firewall level, not merely a model setting.
- Pin model/runtime artifacts and verify checksums and licenses before installation.
- Run as non-root with read-only root filesystem where feasible, minimal writable temp area, CPU/memory/process limits, patched base image, and no host mounts or host Docker socket.
- Separate production, staging and development data. Tests use synthetic audio; any consented evaluation audio requires separate approval and controlled handling.
- Secrets supplied through managed secret delivery, rotated, and never embedded in images, job payloads or logs.
- Do not deploy to EDEN nodes until SPEECH-02 measures actual hardware feasibility and SPEECH-03 separately approves offline operation.

## 15. Required decisions before implementation

| Decision | Owner | Required evidence |
|---|---|---|
| Initial allowed purpose and pilot population | District policy owner | Written scope; staff self-dictation only proposed |
| Consent/notice and authority rules | District privacy/legal owner | State-by-state qualified legal review and policy approval |
| Audio/transcript retention and legal hold | Records/privacy owner | Approved schedule per data class; deletion and backup behavior |
| Role and reviewer matrix | Product/security owner | Existing authorization registry mapping and negative tests |
| Media storage and scanning integration | Platform/security owner | Data-flow, malware scanning, encryption and object-access review |
| Workload identity and network controls | Platform/security owner | mTLS/workload identity design and demonstrated no-egress test |
| Database/RLS design | Database/security owner | Table/function review, non-owner runtime role, forced RLS test plan |
| Engine and hardware | Speech engineering owner | SPEECH-02 benchmark; no engine selected by this document |
| Accuracy and language offer policy | Accessibility/product owner | SPEECH-10 per-language evaluation thresholds |
| Human review and publication destinations | Product owner | Approved state machine and reviewer UX |

## 16. Verification plan for the next work packages

SPEECH-01 exit is architecture approval only. It does not mean a service is implemented or safe to deploy.

Before any pilot, later PRs must provide:

- cross-district, cross-school, cross-role, revoked-user and stale-session authorization tests;
- consent-at-submit, consent-withdrawn-before-processing, consent-expired-before-delivery and legal-hold tests;
- forced-RLS tests as the non-owner, non-`BYPASSRLS` PostgreSQL runtime role;
- queue replay, duplicate delivery, stale lease, cancellation, retry and worker-crash tests;
- object authorization, malware rejection, malformed media, oversized file and resource-exhaustion tests;
- transcript log/analytics/cache redaction tests;
- no-egress verification for the Speech Service and engine;
- human-review, edit provenance, approval, publication and deletion lifecycle tests;
- accessibility checks for capture, progress, errors and review UI;
- measured language/accent accuracy under SPEECH-10.

## 17. Explicit non-goals

SPEECH-01 does not implement audio capture, transcription, Whisper, whisper.cpp, translation, captions, speech synthesis, speaker diarization, voice biometrics, student accommodations, classroom recording, EDEN inference, or external-provider integration. It does not create database tables, API routes, Flutter/web screens, queue workers, or infrastructure.

## 18. Approval checklist

- [ ] Architecture reviewed by EduOS platform/security owner.
- [ ] Threat model reviewed by privacy/security owner.
- [ ] Consent, retention and legal questions assigned to qualified district reviewers (SPEECH-08).
- [ ] Existing media, consent, identity and authorization systems mapped by code review before implementation.
- [ ] District data-flow and no-egress posture approved.
- [ ] Initial pilot scope approved (staff self-dictation only proposed).
- [ ] No unresolved high-risk threat accepted without a named owner, mitigation, expiry and written approval.

**Decision:** PENDING — design proposal only.  
**Approvers / date:**  
**Exceptions and expiry:**  

## References

- EduOS external capability evaluation, §15 “OpenAI Whisper — speech recognition model” and SPEECH-01…10 work packages: `eduos/docs/EXTERNAL-OPEN-SOURCE-CAPABILITY-EVALUATION-2026-11-27.md`.
- EduOS best-practices roadmap, Phase 6 “Speech and accessibility platform”: `eduos/docs/BEST-PRACTICES-IMPLEMENTATION-ROADMAP-2026-11-29.md`.
- EduOS media authorization and retention patterns, to be revalidated against current `main` during implementation.
- OpenAI Whisper model and repository documentation: https://github.com/openai/whisper. The engine is a candidate only; its license, release, dependencies, security posture and hardware requirements must be rechecked for the exact artifact selected under SPEECH-02.
