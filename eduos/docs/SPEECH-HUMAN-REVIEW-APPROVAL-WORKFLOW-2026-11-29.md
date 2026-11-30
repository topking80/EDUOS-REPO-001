# SPEECH-09 — Human review, correction and approval workflow

**Work package:** BP-06.3 / SPEECH-09  
**Status:** Workflow and authorization design — implementation approval required  
**Date:** 2026-11-29  
**Depends on:** SPEECH-01 architecture (PR #286), SPEECH-08 consent/retention policy (PR #287), SPEECH-02 engine/hardware evaluation plan (PR #288), SPEECH-03 EDEN offline readiness architecture (PR #289), SPEECH-10 language/accent accuracy standard (PR #291)  
**Initial candidate purpose:** Explicitly initiated staff self-dictation only

> This document defines the human-in-the-loop workflow required before speech output can be saved, published or shared. It does not authorize recording, establish district policy, approve a language/model, or implement routes, schemas, UI, workers or storage. SPEECH-08 approvals and the required district sign-offs remain prerequisites.

## 1. Decision summary

Every speech result is an untrusted machine-generated draft. An authorized human must review, correct and explicitly approve it before it can become an official record, caption, document, announcement or shared content.

The workflow separates:
- Permission to create a speech job.
- Permission to read the source audio.
- Permission to view/edit a machine draft.
- Permission to approve a corrected result.
- Permission to publish or write to a destination.
- Permission to retain, export, delete or place a record on hold.

These permissions are not interchangeable. A reviewer cannot approve content merely because they can view it; an IT operator cannot read content merely because they operate the service; a job owner cannot publish to a destination they are not authorized to modify.

**Initial scope is intentionally narrow:** staff self-dictation. The staff member dictates their own speech, reviews the generated draft and submits it to an authorized destination. Teacher-made lesson captions, learner accessibility workflows, classroom/group recordings and translation require separate purpose-specific designs and approvals.

## 2. Non-negotiable workflow principles

1. No always-on, ambient, background or covert recording.
2. A user explicitly starts and stops each capture; the UI visibly indicates recording and enforces approved duration/size limits.
3. No transcript is automatically published, sent, graded, filed or shared.
4. Every machine result is labeled as a draft until approved.
5. Approval is an affirmative, attributable action by an authorized person.
6. The system rechecks current identity, tenant, purpose, consent, retention, role and destination authorization at each sensitive transition.
7. Revocation, withdrawal, changed custody/authority, policy expiry or reviewer-role removal takes effect on the next server-side authorization check.
8. No external speech provider, telemetry upload or fallback.
9. Audio and transcript content never appear in logs, notifications, analytics, search indexes, support bundles or queue payloads.
10. No voice-based identity, demographic, emotion, disability or other sensitive inference.
11. No consequential decision may rely on machine transcription.
12. Missing policy, uncertain authority, stale consent, unknown language, unsupported profile or unavailable authorization service fails closed.

## 3. Roles and separation of duties

Final role bindings must reuse EduOS's authoritative identity, tenant/school membership, role registry, relationship/custody and destination permissions. Do not invent a parallel speech identity or guardian registry.

| Capability | Staff self-dictation owner | Assigned reviewer | Destination approver/publisher | Policy/records owner | IT/platform operator | Speech worker |
|---|---|---|---|---|---|---|
| Start own eligible capture | Yes, if enabled | No by default | No | No | No | No |
| Read own source audio | Own job, while authorized | Only if specifically required and granted | No by default | No by default | No | One-job processing grant |
| View machine draft | Own job | Assigned scope only | Only if destination workflow requires | No by default | No | No |
| Edit draft | Own draft | Assigned scope | Only if separately granted | No | No | No |
| Approve transcript | Self-dictation: owner confirms own draft for permitted personal destination; other use requires separate approver | Only if separately assigned approval permission | Yes, scoped to destination | No | No | Never |
| Publish/write destination | Only if authorized for destination | Only if separately granted | Yes, scoped | No | No | Never |
| Manage speech policy | No | No | No | Yes, scoped | Technical configuration only | No |
| Manage retention/legal hold | No | No | No | Authorized records role | Technical execution only | Cleanup under policy |
| Operate service | No | No | No | No | Yes, without content access | Job-limited |

For workflows beyond staff self-dictation, the district must explicitly decide whether author and approver must be different people. The system must support separation-of-duties rules and enforce them server-side. No self-approval exception may be generalized to teacher captions, learner speech or other people's content.

## 4. Job lifecycle and state model

### 4.1 Proposed states

| State | Meaning | Permitted next states |
|---|---|---|
| `created` | Job metadata exists after policy/consent/retention checks | `uploading`, `cancelled`, `rejected` |
| `uploading` | Authorized source upload in progress | `queued`, `cancelled`, `failed` |
| `queued` | Source validated and job awaits bounded processing | `processing`, `cancelled`, `expired`, `failed` |
| `processing` | Worker holds a current one-job grant | `draft_ready`, `cancelled`, `expired`, `failed` |
| `draft_ready` | Machine output saved as untrusted draft | `in_review`, `cancelled`, `expired`, `failed` |
| `in_review` | Authorized human opened the draft for review | `draft_ready`, `approved`, `rejected`, `cancelled`, `expired` |
| `approved` | Authorized approver confirmed a specific immutable revision | `published`, `cancelled`, `expired` |
| `published` | Approved revision written to one authorized destination | Destination lifecycle only; no silent overwrite |
| `rejected` | Human declined the draft | `cancelled` or governed retry as a new revision/job |
| `cancelled` | User or authorized system stopped the job | Terminal |
| `expired` | Required policy, consent, authorization or retention window expired | Terminal; new job only after fresh checks |
| `failed` | Processing or workflow failed safely | Governed retry or terminal failure |

State names are a proposed contract, not an implemented schema. Every transition must be server-controlled, validated against the prior state, idempotent and audited. Clients may request actions but may never set state directly.

### 4.2 State invariants

- A job cannot enter `queued` until upload validation, malware/content checks, policy, consent and retention checks pass.
- A worker cannot process a job without a fresh, narrow, one-job authorization grant.
- A worker may write only the machine draft for its assigned job; it cannot approve or publish.
- A `draft_ready` result is never treated as an official record by default.
- Approval binds to an immutable draft revision, exact language/model profile and destination intent.
- Any edit after approval invalidates that approval and requires a new review/approval.
- Publishing is an independent action with a fresh destination authorization check.
- A job ID or status response must not disclose another tenant's existence or content.
- Retries cannot duplicate publication or create multiple official records for one approval.
- A state transition denied by current policy leaves the content restricted and records a content-free audit event.

## 5. User workflow

### 5.1 Before capture

The UI must:
1. Confirm the active district/school context and show the purpose of the capture.
2. Verify the user is authorized for the specific purpose and destination.
3. Confirm current district policy, consent/notice, retention schedule and language profile.
4. Explain what is recorded, why, who can review it, where it is stored, retention/disposition and how to cancel/withdraw under district policy.
5. Require an explicit start action; do not start from page load, focus, navigation, wake word or background event.
6. Display a clear recording indicator and explicit stop/cancel controls.
7. Enforce district-approved time, size and format limits.
8. Keep transient client audio in memory only; do not persist to browser storage, local files, service-worker caches or telemetry.

If any prerequisite cannot be verified, do not activate the microphone or create a job. Provide a generic, safe explanation and a support route without revealing protected policy or participant information.

### 5.2 After capture and processing

- Show a clear upload/processing status with cancel control.
- Do not expose raw audio by default after upload; access follows the separate audio permission.
- Show a safe state if the job is queued, delayed, rejected, cancelled or failed.
- Do not promise a completion time unless measured and supportable.
- Recheck policy, consent, user authority and job status before processing and before saving the result.
- If processing cannot finish within the authorized policy window, cancel/discard or pause according to district policy; never silently extend consent or retention.

### 5.3 Draft review

The review screen must:
- Prominently label the output **Machine-generated draft — not approved**.
- Identify the selected language/profile and the exact job/revision in a user-safe way.
- Provide an accessible editable text view with keyboard navigation, screen-reader labels and language-appropriate input/rendering.
- Preserve punctuation, script, diacritics and right-to-left layout where applicable.
- Make correction of names, dates, times, numbers, quantities, negation and domain terms straightforward.
- Allow replay of source audio only when the reviewer has a separate current audio-read permission and policy allows it.
- Never autoplay audio.
- Show a warning that transcription may omit or alter words and that the reviewer is responsible for verifying content.
- Offer save draft, request correction, reject, cancel and approve actions only where the actor is authorized.
- Never present model confidence as certainty. Any confidence indicator must be calibrated and validated for the exact language/model profile.

The review interface must not expose hidden model chain-of-thought, raw prompts, secrets, internal provider metadata or unrestricted engine diagnostics.

### 5.4 Approval

Approval must:
- Be an explicit user action with clear wording describing the effect and destination.
- Bind to the exact content revision, language profile, purpose, destination and policy version.
- Recheck user session, role, tenant/school scope, consent/authority, retention and destination write permission on the server at the moment of approval.
- Require re-review if the text, destination, language profile or relevant policy changes.
- Capture approver identity, timestamp, revision digest, purpose, destination reference, policy/consent versions and outcome in a content-free audit record.
- Never rely on a client-supplied role, approval flag, timestamp or revision hash.

For staff self-dictation, the owner may confirm their own draft only for an explicitly approved personal destination. If the destination is an official student, HR, clinical, discipline, attendance, gradebook or other regulated/consequential record, this workflow does not authorize that write. Such destinations require a separate approved workflow and appropriately authorized human decision-maker.

### 5.5 Publication and destination write

Publishing is a separate operation from approving:
- Resolve the destination from an allowlisted server-side destination registry; do not accept arbitrary client URLs or object paths.
- Recheck current permission to write to that destination and verify that the record remains eligible.
- Write only the approved revision and minimum necessary metadata.
- Use idempotency keys and immutable approval references to prevent duplicate writes.
- Preserve provenance that the text originated from machine transcription and was human-reviewed, subject to district records policy.
- Return a safe receipt containing destination status, not protected content.
- If destination write fails, keep the approved draft restricted and retry safely; do not claim it was published.
- If the destination changes after approval, invalidate approval and require a new review.

No automatic email, push notification, class feed, family share, public link or external export is implied by approval.

## 6. Correction, revisions and provenance

- Store each machine result as an immutable draft revision.
- Store reviewer edits as a new revision linked to its predecessor; do not silently overwrite the machine result.
- Preserve only the provenance required by the approved records schedule.
- Distinguish machine-generated text, human edits, final approved text and published copy.
- Record revision digest, actor, timestamp, action and policy version; never put transcript text in the audit log.
- A correction request creates a new controlled revision or new job. It does not silently mutate an approved/published record.
- If a published destination requires correction, use that destination's governed correction/amendment process and retain required history.
- Do not preserve raw audio indefinitely merely to prove a correction. Audio and transcript retention are separate under SPEECH-08.

## 7. Authorization and consent rechecks

Perform fresh server-side checks at:
1. Capture initiation.
2. Upload start and completion.
3. Queue dispatch.
4. Worker claim and immediately before source read.
5. Result write.
6. Reviewer list/read and source-audio replay.
7. Every draft edit/save.
8. Approval.
9. Destination write/publication.
10. Export, download, deletion, withdrawal and legal-hold operations.

Recheck all relevant dimensions:
- Authenticated actor and current session.
- Active tenant, district and school context.
- Purpose and participant scope.
- Current district policy version and jurisdiction profile.
- Consent/notice receipt and authority, including custody restrictions where applicable.
- User role and relationship permissions.
- Job owner, reviewer assignment and one-job service grant.
- Retention schedule, expiry and legal-hold state.
- Language profile status and exact model/runtime digest.
- Destination authorization and record lifecycle.

A stale or unavailable authority source blocks the sensitive action. Do not cache an approval decision beyond its documented short-lived authorization boundary. No offline grace period is invented here; EDEN behavior remains governed by SPEECH-03 and district-approved policy freshness.

## 8. Withdrawal, revocation and cancellation

On withdrawal, consent revocation, role removal, custody/authority change, policy suspension or user cancellation:
- Stop queued work and prevent worker claim.
- Signal in-flight workers to stop; discard results if the current grant is no longer valid.
- Revoke reviewer access and prevent new reads/edits/approvals.
- Invalidate outstanding approval if the policy or authority no longer permits publication.
- Block future destination writes and exports.
- Expire or revoke media delivery capabilities and signed URLs; gateway authorization must block access even if a URL was issued earlier.
- Apply SPEECH-08 retention, deletion, legal-hold and downstream-copy rules.
- Keep only the minimum content-free audit evidence required by the approved schedule.
- Notify authorized actors with generic status and a safe next step; do not expose protected details.

Withdrawal does not authorize deletion of official records contrary to a records schedule or legal hold. A legal hold is not permission to continue processing or disclose content. If a hold applies, preserve only its approved scope while continuing to deny unauthorized access and new processing.

## 9. Failure and edge-case behavior

| Scenario | Required behavior |
|---|---|
| Consent/policy missing or expired | Block capture/job; no assumed default |
| Guardian/custody authority uncertain | Block affected workflow; route to district process |
| Reviewer role revoked while screen is open | Next server request denied; clear protected content from view as feasible |
| Session expires during editing | Do not save; preserve no client-side persistent transcript cache |
| Language profile unsupported/expired | Do not process or publish; safe unsupported state |
| Model output empty, truncated or malformed | Mark failed/needs retry; never approve automatically |
| Critical numeral/negation uncertain | Require human correction; no automated consequential use |
| Worker timeout/OOM/restart | Safe failed/retry state; no duplicate result or publication |
| Duplicate queue delivery | Idempotent claim and one result per authorized job/revision |
| User cancels while queued/processing | Cancel, stop worker, discard uncommitted output |
| Destination authorization revoked | Approval/publish denied; draft remains restricted |
| Destination write times out | Reconcile by idempotency key before retry; no duplicate record |
| Policy changes after approval | Re-evaluate; invalidate approval if scope changed |
| Signed URL remains after withdrawal | Gateway denies immediately; URL short-lived and storage object private |
| Cross-tenant job ID guessed | Uniform denial without confirming existence |
| IT operator attempts content read | Deny absent separate time-bound content grant |
| Audit sink unavailable | Fail closed for sensitive transitions if required audit cannot be committed |
| Storage deletion fails | Restricted pending state, alert and reconciliation; never report false deletion |
| EDEN loses policy freshness/WAN | Apply SPEECH-03 fail-closed rule; no invented grace period or hub fallback |

## 10. Accessibility and usability requirements

- Fully operable by keyboard without a pointer.
- Screen-reader labels and announcements for recording state, upload/processing state, errors and approval results.
- Visible focus, adequate contrast and no color-only state communication.
- Accessible text editing, correction and comparison.
- Language-specific font/script rendering, diacritic entry, right-to-left layout and input-method support.
- Clear distinction between draft, edited, approved and published states.
- Plain-language explanation of uncertainty and correction responsibility.
- No time pressure that forces approval; save/cancel behavior follows district retention policy.
- No requirement to listen to source audio if an approved alternative review path is necessary, unless the district's purpose-specific policy requires audio verification.

Accessibility testing must include the supported platform/browser combinations and assistive technology selected by the district. Do not claim accessibility conformance without completed testing.

## 11. Audit and privacy-safe observability

Audit events should include:
- Actor/service identity and scoped role.
- Action and outcome.
- Opaque job and revision references.
- Purpose, tenant/school scope and destination reference.
- Policy, consent and language-profile versions.
- Timestamp and correlation ID.
- Reason code from a bounded non-content vocabulary.

Never log:
- Audio bytes, transcript text, partial transcript, prompts or model output.
- Access tokens, signed URLs, secrets or raw object paths.
- Unnecessary participant identity or sensitive attributes.
- Source filenames containing personal information.

Operational metrics may include counts, latency, queue depth, resource use and bounded failure categories. Keep content out of traces, analytics, notifications, crash reports and support bundles. Enforce tenant-aware access to audit data and retention separately from speech content.

## 12. Proposed API and service contract boundaries

This document does not prescribe concrete route names or create endpoints. Implementation should expose narrow commands through existing EduOS authentication and authorization patterns:

- Create an eligible self-dictation job.
- Upload source media through approved private media pipeline.
- Read safe job status.
- Request cancellation.
- Read draft under current reviewer grant.
- Save a new draft revision.
- Request approval for a specific revision.
- Publish an approved revision to an allowlisted destination.
- Request correction, withdrawal or eligible deletion.

Every command must derive actor, tenant, role and scope from the authenticated server context. Do not accept client authority claims, arbitrary destination URLs, object keys, reviewer IDs or a client-controlled lifecycle state. Use opaque IDs, idempotency, bounded payloads and uniform cross-tenant denial.

## 13. Data and security requirements for implementation

- Reuse existing EduOS identity, authorization, consent, guardian/custody, media, retention, legal-hold and audit authorities.
- Enforce forced RLS on tenant-owned metadata using a non-owner, non-`BYPASSRLS` runtime role.
- Ensure database owners, migrations and privileged maintenance roles are not used by API/worker runtime.
- Keep media objects private, encrypted and scanned; use short-lived audience-bound delivery capabilities with gateway authorization.
- Queue payloads contain opaque IDs only.
- Worker runs non-root, least privilege, no outbound network, no host sockets/devices and no broad database credentials.
- Worker receives one-job source-read and draft-write grants only; no approval/publish permissions.
- Keep source audio and transcript content out of client persistence, logs, caches, analytics, search and notifications.
- Use transactionally safe state transitions, optimistic concurrency/version checks and idempotent publication.
- Protect against CSRF, replay, object-ID enumeration, path traversal, oversized media, malformed media, decompression/resource exhaustion and duplicate callbacks.
- Rate-limit and bound duration, size, concurrency and queue age under district policy.
- Separate content access from service operations, policy administration and records disposition.

Do not implement before inspecting current main for existing consent, custody, media-delivery, retention and RLS patterns. Do not create duplicate abstractions.

## 14. Required test matrix

Tests must run against real PostgreSQL with the non-owner, non-`BYPASSRLS` application role and cover positive and negative cases.

| Test | Expected result |
|---|---|
| Unapproved purpose or missing policy | Capture blocked |
| Missing retention schedule | Capture blocked |
| General media consent only | Speech job blocked |
| Staff self-dictation owner reads own draft | Allowed while current grants remain valid |
| User guesses another tenant job/revision | Uniform denial; no existence leak |
| Reviewer lacks assignment | Read/edit/approve denied |
| Reviewer permission revoked mid-session | Next server action denied |
| Worker uses expired one-job grant | Source read and result write denied |
| Worker attempts approval/publication | Denied |
| Client sends forged role/tenant/owner | Ignored; server context governs |
| Edit after approval | Approval invalidated |
| Approve wrong revision digest | Rejected |
| Publish to arbitrary URL/object key | Rejected |
| Destination write repeated | One published record only |
| Destination permission revoked before publish | Publish denied |
| Consent withdrawn while queued | Job cancelled before worker claim |
| Consent withdrawn during processing | Worker stops/discards result |
| Policy expires before review | Content read/approval denied |
| Custody/authority changes | Affected access and actions re-evaluated |
| Signed URL used after withdrawal | Gateway denies |
| Cross-school reviewer | Denied absent explicit current grant |
| IT operator reads transcript | Denied absent separate content grant |
| Transcript appears in logs/traces/notifications | Test fails |
| Audit event omits content and secrets | Verified |
| Audit persistence unavailable | Sensitive transition fails safely |
| Queue message replayed | Idempotent; no duplicate processing/publication |
| Worker OOM or timeout | Safe terminal/retry state; no duplicate |
| Delete fails on replica | Restricted pending state and alert |
| Backup restore after deletion | Tombstones and holds reapplied |
| Keyboard/screen-reader review | All core actions operable and announced |
| RTL/diacritic language input | Correct rendering and editable content |

Add regression coverage for SELECT/INSERT/UPDATE/DELETE, joins, views, functions, background workers, media delivery, signed URLs, session revocation, stale authority and concurrent state transitions.

## 15. Implementation sequence and exit criteria

### Phase A — Existing-system reconciliation
- Inventory current authentication, tenant context, consent/custody, media delivery, retention, legal hold, audit and destination write APIs.
- Map each required check to one authoritative existing service.
- Identify gaps and owners; do not create duplicate registries.

### Phase B — Contract and state-machine implementation
- Approve state machine, permission matrix, destination allowlist and separation-of-duties rules.
- Define migrations only after review of current schema and RLS patterns.
- Implement server-side transition service and idempotency.

### Phase C — Restricted staff self-dictation review UX
- Implement accessible draft view/editor and explicit approval.
- Keep capture/transcription implementation separately gated by SPEECH-04 and required approvals.
- Ensure no publication destination is enabled by default.

### Phase D — Security, privacy and operational validation
- Execute the test matrix, RLS tests, revocation tests, media authorization tests and log/telemetry scans.
- Demonstrate no-egress worker isolation and safe failure behavior.
- Complete accessibility testing and operator runbooks.
- Obtain district policy, legal, privacy, records, accessibility and platform sign-offs.

SPEECH-09 is complete only when:
1. Existing authority services and destination workflows are mapped and reviewed.
2. Role separation and self-approval scope are approved.
3. State machine and immutable revision/provenance behavior are implemented and tested.
4. All sensitive transitions recheck current authorization, policy, consent and retention.
5. Human review and approval are accessible and tested.
6. Publication is separate, idempotent and destination-authorized.
7. Withdrawal, revocation, deletion and legal-hold interactions are tested.
8. RLS and cross-tenant denial are proven with the actual runtime role.
9. Content-free audit and observability are verified.
10. Required district sign-offs are documented.

## 16. Governance decisions — pending

| Decision | Required owner | Status |
|---|---|---|
| Initial self-dictation purpose and permitted destinations | District policy/privacy owner | PENDING |
| Self-approval scope and separation-of-duties exceptions | District records/legal/product owners | PENDING |
| Reviewer role and assignment rules for future workflows | District policy and functional owners | PENDING |
| Consent, notice, withdrawal and jurisdiction rules | Counsel/privacy/records owners | PENDING |
| Retention schedules for audio, drafts, approved copies and audit | District records officer | PENDING |
| Destination allowlist and official-record classification | Records/product owners | PENDING |
| Accessibility requirements and test plan | Accessibility owner | PENDING |
| Incident, suspension and notification process | Security/privacy owner | PENDING |
| Implementation authorization | District executive/policy owner | PENDING |

**Current decision:** DESIGN PROPOSAL ONLY. No speech capture, processing, review UI, publication, route, migration, worker or destination integration is authorized by this document.

## 17. Relationship to speech roadmap

- **SPEECH-01:** district-hosted architecture and threat model — merged PR #286.
- **SPEECH-08:** consent, retention, withdrawal and jurisdiction policy design — merged PR #287; district approvals remain outstanding.
- **SPEECH-02:** engine/hardware evaluation plan — merged PR #288; no benchmark run and no engine selected.
- **SPEECH-03:** EDEN offline readiness architecture — merged PR #289; no physical hardware qualification or implementation.
- **SPEECH-10:** language/accent accuracy standard — merged PR #291; proposed thresholds only, no language approved.
- **SPEECH-09:** this human review/correction/approval workflow design.
- **SPEECH-04:** staff dictation implementation — blocked on approvals, SPEECH-09 implementation and measured engine qualification.
- **SPEECH-06:** teacher lesson-media captions — separate purpose, participant, review and publication approval.
- **SPEECH-05:** learner accessibility/accommodation — separate deferred rights, accessibility and consent design.
- **SPEECH-07:** translation — separate future scope; not authorized by transcription readiness.

No application code, schema, migration, route, capture UX, worker, model or deployment is added by SPEECH-09.

## References

- eduos/docs/SPEECH-SERVICE-ARCHITECTURE-2026-11-29.md
- eduos/docs/SPEECH-CONSENT-RETENTION-POLICY-2026-11-29.md
- eduos/docs/SPEECH-ENGINE-HARDWARE-EVALUATION-2026-11-29.md
- eduos/docs/SPEECH-EDEN-OFFLINE-TRANSCRIPTION-2026-11-29.md
- eduos/docs/SPEECH-LANGUAGE-ACCENT-ACCURACY-STANDARD-2026-11-29.md
