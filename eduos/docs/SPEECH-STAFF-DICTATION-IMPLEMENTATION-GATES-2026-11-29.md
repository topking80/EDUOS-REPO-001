# SPEECH-04 — Staff self-dictation implementation gates

**Work package:** BP-06.3 / SPEECH-04  
**Status:** BLOCKED — pre-implementation gate review  
**Date:** 2026-11-29  
**Scope:** Explicitly initiated staff self-dictation of the staff member's own speech only

> This is a repository-backed implementation gate, not a deployed speech feature. No microphone capture, audio upload, transcription, transcript review or publication is enabled by this document. The blockers below must be closed with verifiable evidence before production code can safely accept audio.

## 1. Decision

Do not add or enable microphone capture yet.

The current repository contains design standards for speech architecture, consent/retention, engine/hardware evaluation, EDEN readiness, language accuracy and human review. These documents are useful controls, but they do not constitute an approved operating policy, a measured engine qualification, or an implemented review and publication workflow.

SPEECH-04 may proceed in controlled implementation stages only after its prerequisites are met. Until then, the safe state is **speech unavailable**. There must be no fallback to a public API, browser speech service, cloud provider or consumer account.

## 2. Verified repository baseline

At the time of this review:
- SPEECH-01 architecture is merged (PR #286).
- SPEECH-08 consent/retention policy design is merged (PR #287), but district policy/legal/records approvals and actual retention schedules remain outstanding.
- SPEECH-02 engine/hardware evaluation plan is merged (PR #288), but no benchmark has been run and no engine/model is selected.
- SPEECH-03 EDEN offline readiness design is merged (PR #289), but no physical EDEN hardware qualification or offline implementation exists.
- SPEECH-10 language/accent accuracy standard is merged (PR #291), but its thresholds are proposed and no language has been approved.
- SPEECH-09 human review/approval workflow design is merged (PR #293), but its state machine, permissions, review UI and publication controls are not implemented.
- Existing private media code and migration history are oriented to image/video and document contributions. The reviewed media intent validator accepts image/video only; video processing deliberately fails closed without a safe derivative adapter. It is not an audio ingestion or speech job system.
- No speech-specific audio object lifecycle, speech job tables, worker, engine adapter, transcript review UI or speech routes were found in the inspected repository tree.

This is a bounded source inspection, not a full repository audit or runtime test.

## 3. Hard blockers

| ID | Blocker | Required evidence | Owner |
|---|---|---|---|
| S04-B01 | District speech purpose and participant scope not approved | Signed district policy decision for staff self-dictation and allowed destinations | District policy/privacy |
| S04-B02 | Consent/notice and withdrawal rules not configured | Approved SPEECH-08 policy, jurisdiction review, explicit notice/consent workflow | Counsel/privacy/records |
| S04-B03 | Audio, draft, approved-copy and audit retention not set | Actual district retention schedule, deletion and legal-hold behavior | Records officer |
| S04-B04 | No engine/model selected or measured | SPEECH-02 reproducible benchmark packet on target district hardware | Platform/security |
| S04-B05 | No language profile approved | SPEECH-10 evidence packet and signed per-language decision | Language/accessibility |
| S04-B06 | Human review workflow not implemented | SPEECH-09 server-side state machine, permissions, revision model, review UI and tests | Product/engineering |
| S04-B07 | Audio storage and security path not implemented | Private audio storage, size/duration limits, format validation, malware/content handling, encryption, deletion and authorization tests | Platform/security |
| S04-B08 | Destination scope not approved | Explicit allowlist and authorization contract; no official student/clinical/HR/consequential records in initial scope | District records/product |
| S04-B09 | Privacy-safe audit and operational controls not proven | Content-free logs, no-egress worker, cancellation, incident/rollback and resource isolation evidence | Security/operations |
| S04-B10 | Accessibility qualification not complete | Tested keyboard/screen-reader review and language/script input behavior | Accessibility |

No single environment variable or administrator toggle may bypass these gates. Readiness must be derived from authoritative, versioned policy and qualification records, not client-supplied booleans.

## 4. Initial release boundary

When all prerequisites are closed, the first release may support only:
- An authenticated staff member dictating their own speech.
- Explicit start and stop initiated by that staff member.
- Visible recording state and bounded capture duration/size.
- A district-hosted, no-egress transcription engine with an approved language profile.
- A machine-generated draft visible only to its authorized owner/reviewer.
- Human correction and explicit approval.
- Save only to an explicitly approved, non-consequential staff-owned destination.
- Explicit cancellation, withdrawal and governed deletion.

The first release must not support:
- Students, guardians, classroom/group/meeting capture or another person's speech.
- Always-on, ambient, background, scheduled or covert recording.
- Automatic publication, announcements, email, family sharing or official student-record writes.
- Clinical/Health Office, HR, discipline, attendance, grading, eligibility, safety or placement decisions.
- Speaker identification, voiceprints, identity-oriented diarization, emotion or demographic inference.
- Translation, captions or live interpretation.
- External speech APIs, cloud fallback, provider telemetry or model training.
- EDEN/offline capture before separate physical hardware and policy-freshness qualification.

## 5. Required implementation sequence

### S04-A — Approval and qualification packet
Close S04-B01 through S04-B05 and S04-B08. Attach approved policy versions, retention schedules, engine benchmark, language profile and permitted destinations. No audio is accepted in this phase.

### S04-B — Server-side job and authorization foundation
Implement the SPEECH-09 job state machine and immutable revisions using current EduOS tenant/session/RLS patterns. Every transition must recheck identity, tenant, purpose, consent, retention, reviewer permission, language profile and destination authorization. Workers receive opaque job IDs and one-job grants only.

### S04-C — Private audio lifecycle
Implement private audio staging, format sniffing, size/duration bounds, malware/content controls, encryption, no public object access, short-lived delivery grants, cancellation and deletion. Audio must never enter localStorage, service-worker caches, logs, analytics, notifications or support bundles.

### S04-D — Isolated transcription worker
Only after SPEECH-02 qualification: install pinned engine/model artifacts, verify hashes/SBOM/licenses, run non-root and no-egress, apply resource quotas, recheck job grant before source read and result write, and fail closed on revoked authority or expired policy. No external fallback.

### S04-E — Staff capture and review UX
Build explicit start/stop, visible recording state, accessible draft correction, explicit approval and a separate destination write. Do not auto-publish. Do not include student, classroom or third-party speech.

### S04-F — Verification and controlled pilot
Run tenant/RLS, consent revocation, retention/deletion, worker replay, no-egress, audio lifecycle, language accuracy, accessibility, reliability and resource-isolation tests. Obtain named district approvals before a limited pilot.

## 6. Non-negotiable technical acceptance criteria

- Speech is unavailable by default and cannot be enabled through a client-side flag.
- No capture begins until server-side policy, purpose, role, consent/notice, retention, destination and language-profile checks succeed.
- Capture is explicitly initiated and stopped; recording state is always visible.
- Audio is private, encrypted, bounded and tenant-scoped; object keys never reach clients.
- Queue messages contain opaque identifiers only.
- Worker is isolated, non-root, no-egress, least privilege and has no approval/publication authority.
- Current authorization is checked at capture, upload, queue, worker claim, source read, result write, review, approval and destination write.
- Machine output is always an untrusted draft; any edit invalidates prior approval.
- Approval and publication are separate operations, idempotent and destination-authorized.
- Withdrawal/revocation stops queued and in-flight work and blocks subsequent access and delivery.
- Retention, legal hold, deletion, backup and restore behavior is explicit and tested.
- Content is absent from logs, traces, metrics labels, notifications, analytics, caches and support bundles.
- No student/guardian/classroom capture or consequential use is reachable through the initial feature.
- A missing or expired language/model profile, stale policy, failed audit write or unavailable authorization dependency fails closed.
- Engine/model/configuration changes trigger requalification.
- EDEN is not enabled until physical target hardware, offline policy freshness and resource-isolation gates pass.

## 7. Required automated tests

- Default-off and all missing prerequisites deny capture.
- Client-supplied tenant, role, consent, language, destination and approval flags are ignored.
- Cross-tenant job and media identifiers return uniform denial.
- Staff member cannot create a job for another person's speech.
- Expired/revoked consent or policy blocks queue, processing, review, approval and publication.
- Worker cannot read another job or publish/approve.
- Duplicate queue delivery and retry cannot create duplicate transcripts or destination writes.
- Text edit after approval invalidates approval.
- Destination authorization revoked before publication blocks the write.
- Cancel/withdraw during upload, queue and processing stops further work.
- Signed URL/capability is unusable after revocation.
- Audio size, duration, container, codec and MIME mismatches are rejected.
- Malware/content scanner unavailable or indeterminate fails closed.
- Audio and transcript never appear in logs/traces/notifications/analytics/client persistence.
- RLS tests run against the actual non-owner, non-BYPASSRLS runtime role.
- Worker OOM, timeout, disk pressure and queue backlog cannot degrade core school workflows.
- No-egress test proves engine/model execution does not contact external endpoints.
- Human review is keyboard and screen-reader operable for every approved language/script.
- Deletion, legal hold, backup restore and downstream-copy behavior match SPEECH-08 policy.

## 8. Release checklist

- [ ] S04-B01 through S04-B10 closed with named evidence and approvers.
- [ ] SPEECH-09 workflow implemented and independently reviewed.
- [ ] SPEECH-02 engine and target hardware benchmark completed.
- [ ] SPEECH-10 language profile reaches approved pilot tier.
- [ ] District retention and consent schedules configured and tested.
- [ ] Audio storage, scanner, worker and no-egress boundary deployed in non-production.
- [ ] Security, RLS, accessibility and failure-mode test suites pass.
- [ ] Pilot population, permitted destination, monitoring, incident owner and rollback approved.
- [ ] Production enablement requires an explicit district-level authorization and remains disabled everywhere else.

## 9. Current disposition

**BLOCKED — no staff dictation capture or transcription is enabled.**

The next engineering action is S04-A evidence closure, not microphone UI. In parallel, SPEECH-09 can be implemented as a standalone server-side review/state foundation without accepting audio. SPEECH-02 must produce measured results before any engine is installed. District approvals and real retention values cannot be fabricated by engineering.

No application code, migration, route, UI, worker, model or deployment is added by this gate review.

## References

- eduos/docs/SPEECH-SERVICE-ARCHITECTURE-2026-11-29.md
- eduos/docs/SPEECH-CONSENT-RETENTION-POLICY-2026-11-29.md
- eduos/docs/SPEECH-ENGINE-HARDWARE-EVALUATION-2026-11-29.md
- eduos/docs/SPEECH-EDEN-OFFLINE-TRANSCRIPTION-2026-11-29.md
- eduos/docs/SPEECH-HUMAN-REVIEW-APPROVAL-WORKFLOW-2026-11-29.md
- eduos/docs/SPEECH-LANGUAGE-ACCENT-ACCURACY-STANDARD-2026-11-29.md
