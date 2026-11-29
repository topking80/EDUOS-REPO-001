# SPEECH-03 — EDEN offline transcription architecture and readiness

**Work package:** BP-06.7 / SPEECH-03  
**Status:** Architecture/readiness proposal — blocked on SPEECH-02 measured engine selection and physical hardware qualification  
**Date:** 2026-11-29  
**Depends on:** SPEECH-01 (#286 merged), SPEECH-08 (#287 merged), SPEECH-02 (#288 merged)  
**Related:** SPEECH-10 language/accent thresholds; SPEECH-09 human review; SPEECH-04 staff self-dictation pilot

> This document is not authorization to record, install a model, enable a speech worker, or deploy transcription to an EDEN node. SPEECH-02 is currently an evaluation plan only: no engine has been selected and no physical hardware benchmark has been executed. This proposal deliberately does not select or install an engine.

## 1. Decision summary

EDEN offline transcription may be considered as an optional, separately isolated capability on a school node. It must not be a dependency of the existing school workflows or the node's normal offline operation.

The proposed operating model is:

1. A staff member explicitly starts and stops a permitted self-dictation capture in the EduOS client while connected to their school's local EDEN node.
2. The local EduOS control plane authenticates the active session and validates the purpose, role, current policy, consent, retention schedule, size and duration limits.
3. Audio is transferred only to the same school's private local staging area; it is never sent to the district hub merely because the node later reconnects.
4. A separately isolated, optional local speech worker processes a bounded job using an internally staged, signed and pinned model bundle.
5. The result is stored as a machine-generated draft in the school's local protected storage and is available only through current EduOS authorization.
6. An authorized human reviews and corrects the draft before any use as a record, caption or shared content.

**Initial EDEN use case remains staff self-dictation only.** Learner speech, classroom capture, meetings, lesson-media captions, translation and any other participant's voice remain outside this work package.

**No audio or transcript content is included in EDEN aggregate sync, DECN continuity packages, or the aggregation-gate allowlist.** Any future transfer or synchronization of content requires its own explicit data-flow, consent, retention, authorization and security design.

## 2. Current EDEN facts and constraints

The current repository documentation establishes:

- A school node is scoped to one school and is intended to keep attendance, bus check-ins, SafetyOS, pick-up verification, Christie, gradebook and learning reads available when the district uplink is down.
- The school-node Compose profile currently caps the database at 384 MB, the EduOS app at 192 MB and the edge proxy at 64 MB (about 640 MB total).
- The Compose documentation describes Raspberry Pi 5 / 8 GB / NVMe as a target example, but explicitly says physical Raspberry Pi 5 and ARM64 operation are not tested in the referenced build.
- EDEN 32.7.0 documents that its local container simulation and code paths are tested, but real ARM64 hardware, real WAN conditions and booting the Quadlet units on physical Fedora CoreOS remain unproven.
- During a WAN outage, already signed-in staff can continue local work, but new sign-ins still require the district OIDC identity provider; a local identity provider is not built in that release.
- Node-to-hub communication is outbound, signed and replay-protected. The aggregation gate is designed for allowlisted aggregates, not audio or transcript payloads.
- The DECN continuity package intentionally contains a limited set of operational records and excludes grades, cases, messages and health data; it is not an audio/transcript backup or replication channel.

Consequences:

1. **The current 640 MB is not a speech budget.** Do not run inference inside the existing API container or raise its memory limit without a separate measured resource plan.
2. A speech worker must be a separately constrained optional service, independently stoppable and absent from the core node's critical path.
3. Existing-session continuity is not a blanket authorization to process audio. Expired sessions, stale policy, unavailable consent authority, uncertain participant scope or missing retention schedules must block job creation or processing.
4. No statement of ARM64, Raspberry Pi, offline speech or production readiness is valid until measured on physical target hardware.
5. The node's aggregate egress and DECN mechanisms must not be repurposed to transfer content.

## 3. Scope and prohibited behavior

### In scope for a future, separately approved pilot

- Explicit staff self-dictation, initiated and stopped by the staff member.
- Local upload to the staff member's assigned school node.
- Bounded, offline batch inference on a locally staged model.
- Local draft storage, review, correction and approval using EduOS authorization.
- Local operation during WAN loss, subject to valid local authentication and policy/consent state.
- Operator-controlled enable/disable, quotas, observability and deletion.

### Not in scope

- Always-on, ambient, background, covert or passive microphone access.
- Capturing students, families, classroom bystanders, meetings or public spaces.
- Learner accommodation, lesson-media captions or teacher recordings of others.
- Speaker identification, diarization for identification, voiceprints, voice identity verification or biometric matching.
- Emotion, personality, age, engagement, accent identity or demographic inference.
- Attendance, grading, discipline, safety scoring, eligibility, placement or any consequential decision.
- Translation, live interpretation, streaming transcription, model training or fine-tuning.
- Automatic synchronization of raw audio, transcript drafts or approved transcripts to the hub or another school.
- External provider fallback, model-hub access, telemetry, dynamic model download or consumer AI accounts.

## 4. Proposed local topology

```
Staff device on school LAN
  └─ EduOS client (explicit capture; transient local buffer)
       │ TLS / local authenticated EduOS session
       ▼
EDEN school node — local trust boundary
  ├─ EduOS API / authorization control plane
  │    ├─ active session and school scope
  │    ├─ purpose, consent, retention and policy checks
  │    └─ opaque job ID and lifecycle state
  ├─ private local encrypted media staging
  ├─ local job coordinator (opaque IDs only)
  ├─ optional isolated speech worker
  │    └─ pinned local engine + signed model bundle
  ├─ protected local draft store
  └─ human review / correction in EduOS
       │
       └─ No audio/transcript route to hub, DECN or aggregate egress
```

The speech worker is an internal capability, not a public client endpoint. It has no direct access to user sessions, the general database, arbitrary school files, Docker/Podman sockets, host devices or broad storage credentials. The control plane grants access to one job and one input object at a time.

### 4.1 Trust boundaries

- Client to local API: authenticate, resolve the active school from authoritative node/session state, enforce CSRF protections where applicable, request limits and rate limits.
- API to local media store: private encrypted object operations with narrow, short-lived authorization.
- Coordinator to worker: authenticated local service identity and short-lived, audience-bound one-job grant; queue contains opaque job IDs only.
- Worker to model: read-only, pinned model mount; no runtime download or external network.
- Worker to result store: one-job output capability; validate schema, output size and timing before commit.
- Reviewer to draft: recheck current authorization and consent/policy at every read, edit, approval and delivery.
- Node to district hub: existing EDEN signed aggregate/control channels only; never route audio or transcripts through them.

## 5. Offline authorization and policy freshness

Offline operation must fail closed when authority cannot be established. It is not acceptable to treat a WAN outage as permission to bypass consent, custody, role or retention controls.

Before any future capture/job, the node must be able to establish all of the following locally:

- A valid, unexpired authenticated staff session for the active school.
- Current staff membership and the narrow self-dictation permission.
- A district-approved speech purpose and local node enablement for that purpose.
- An applicable approved notice/consent state for the staff member and any participant scope.
- An approved retention schedule for each applicable data class.
- Current-enough signed policy and revocation state, with a defined maximum offline validity window approved by district governance.
- Available local storage and resource quotas.
- No cancellation, withdrawal, legal restriction, policy suspension or unresolved identity/authority state.

**No offline grace period is invented here.** District policy owners and qualified counsel must define whether any policy/consent evidence can remain valid during WAN loss, its maximum age, what events invalidate it, and how the node learns about revocations. If freshness cannot be proven within the approved window, new capture and processing stop.

The node must not use an old cached authorization indefinitely. When WAN returns, it must reconcile policy and revocation updates before resuming paused jobs or enabling new ones. Reconnection does not retroactively authorize a job that was invalid when it was created or processed.

## 6. Local job lifecycle

Proposed states:

`created → locally_authorized → staged → queued → processing → draft_ready → in_review → approved`

Exceptional states:

`rejected`, `cancelled`, `expired`, `failed`, `policy_stale`, `pending_deletion`, `deleted`.

Required behavior:

1. User explicitly starts and stops capture; visible recording state, hard duration/size limits and a clear cancel action are mandatory.
2. Client keeps transient audio only for the active capture/upload operation; clear it on stop, cancel, timeout, navigation or session termination as technically feasible.
3. Local API validates file signature/type, duration, size and media scan requirements before staging.
4. API writes a job with server-derived school/actor/purpose scope and references to authoritative policy/consent versions.
5. Queue carries an opaque job ID only. No audio, transcript, personal data, token or object URL appears in the message.
6. Worker rechecks session/job authorization, policy freshness, consent, retention, cancellation and resource quotas before opening the object.
7. Worker processes one bounded job in an isolated scratch area; duplicate delivery and stale workers cannot commit duplicate or superseded output.
8. Before result commit, recheck current job state, policy, consent, cancellation and retention. Discard output if any check fails.
9. Store output as a restricted, clearly labelled machine draft with model/runtime provenance.
10. Reviewer reads and edits only after a fresh authorization check. Approval is an explicit human action, never an engine action.
11. Revocation, expiry, cancellation, policy staleness, node disablement or a legal restriction prevents processing and future delivery as required by policy.
12. Temporary audio chunks and scratch files are cleaned after success, cancellation or failure; cleanup failures are visible to operators and remain restricted.

## 7. Storage, retention and synchronization

### 7.1 Local storage

- Use the district-approved private encrypted media/storage service and key management; do not invent a second ungoverned store.
- Keep audio out of PostgreSQL blobs and queue payloads. Store opaque references and minimum metadata only.
- Keep drafts encrypted and access-controlled; do not index them for general search.
- Never place audio or transcript content in browser localStorage, IndexedDB, service-worker caches, analytics, crash reports, logs, traces, notifications or support bundles.
- Separate raw audio, temporary decoder files, machine drafts, reviewed/approved results, consent evidence, audit and backup retention classes.
- Apply quotas for local disk, queued jobs, per-user submissions, maximum duration/size, worker memory/CPU and concurrent jobs. Quotas must be visible and policy-controlled.
- No raw audio or transcript in the DECN continuity package. No model bundle or transcript in the student-data continuity package.

### 7.2 No automatic sync

Default behavior is local-only storage on the originating school node. Specifically:

- Do not add speech content to `src/eden/aggregation-gate.js`, `src/eden/egress.js`, aggregate allowlists, DECN packages or existing node outbox records.
- Do not send audio/transcripts upstream when WAN connectivity returns.
- Do not send drafts to a partner node during school failover.
- Do not place speech content in district analytics or cross-school reporting.
- Do not assume that the district hub can decrypt, authorize or retain a local speech object.

If a future approved workflow needs a reviewed transcript to become a district record, it must use a separate explicit user action and destination-specific authorization, consent and retention checks. Its transfer protocol, encryption, revocation, conflict handling, audit, backup and deletion behavior require a separate design and approval. Raw audio transfer is not implied by transcript publication.

### 7.3 Retention and deletion

SPEECH-08 remains authoritative. Each district must approve the schedules and offline deletion behavior before activation. A node must not invent local retention durations.

The design must account for:

- Raw audio and temporary chunks.
- Machine drafts and human-reviewed revisions.
- Approved destination records, if any.
- Consent and policy evidence.
- Content-free audit records.
- Local backups, replicas and restore-time deletion/hold tombstones.

A deletion or withdrawal event received during WAN loss must be handled according to the signed policy's approved offline rules. If the node cannot determine whether a hold, withdrawal or policy change applies, restrict access and stop processing until reconciled. Never report deletion as complete while copies remain unreconciled.

## 8. Worker isolation and resource envelope

The worker must be a separate optional container/service, not an extra process in the existing API container.

Minimum controls for a future implementation:

- Non-root UID/GID; read-only root filesystem; no-new-privileges; drop all unnecessary capabilities.
- No host PID/network namespace, privileged mode, host device access, Docker/Podman socket or host filesystem mount.
- Dedicated internal-only network; deny outbound network at host firewall/container boundary, not only through application configuration.
- Read-only pinned model mount; no runtime model download, package install or auto-update.
- Bounded writable tmpfs/scratch volume with cleanup and quota.
- Explicit memory, CPU, process/thread, wall-clock, file-size, duration, concurrency and queue-depth limits.
- No database credentials. No RLS bypass. The control plane mediates all data access with a one-job capability.
- Health/readiness status distinct from EduOS API health; failure must not restart or block core services.
- Operator kill switch and safe drain/cancel behavior.
- Model/runtime provenance, signature/hash verification, SBOM, vulnerability review and rollback plan.

Do not set numerical CPU/RAM quotas in this design without measurements from SPEECH-02 on the exact physical hardware. The current school-node Compose limits are not evidence of spare capacity.

## 9. Core-service protection and fail-safe behavior

Speech is best-effort and lower priority than school operations.

- Core attendance, transport check-ins, SafetyOS, pick-up verification, Christie and gradebook/learning reads must continue if speech is disabled, stopped, queued or failed.
- Reserve and enforce resources for core services before assigning any residual budget to speech.
- Speech queue saturation must not consume core database connections or API worker capacity.
- Under memory pressure, stop accepting speech jobs, cancel or pause speech workers safely, and preserve core service health.
- On node restart, recover only jobs whose authorization and policy remain valid; expire or cancel stale jobs rather than blindly replaying.
- On disk pressure, reject new jobs with a safe status; do not delete official records or silently discard drafts.
- On WAN loss, local operation is allowed only within the approved session/policy freshness window; otherwise fail closed.
- On WAN recovery, reconcile signed policy/revocation state before resuming.
- No external provider fallback under any failure condition.

## 10. Model and update lifecycle

The engine remains unselected pending actual SPEECH-02 measurements and SPEECH-10 language thresholds.

For a future deployment:

1. Build and scan the engine and model bundle in a controlled district build pipeline.
2. Record exact runtime release, source commit, model version, model hash, licenses, SBOM and vulnerability disposition.
3. Sign a versioned model manifest and distribute it through an approved district-controlled artifact channel.
4. Node verifies signature, scope, hash, architecture compatibility, minimum hardware profile and anti-rollback version before activation.
5. Install into an immutable/read-only model location; no internet access or dynamic fetch at runtime.
6. Run a synthetic health check and bounded resource check before enabling jobs.
7. Keep the previous approved bundle for rollback, subject to retention and security policy.
8. Revoke compromised or unsupported model versions through signed policy; node fails closed if revocation freshness expires.

No model or binary is to be bundled in this SPEECH-03 documentation PR.

## 11. Verification plan

### 11.1 Staged validation

| Stage | Environment | Required evidence | What it does not prove |
|---|---|---|---|
| V0 | Static design review | Threat/data-flow review, policy dependencies, resource ownership | Runtime behavior |
| V1 | Disposable x86_64 EDEN simulation | Job state, authorization failures, cancellation, restart, no-egress, no-content sync, core workflow isolation | ARM64 performance or real school hardware |
| V2 | Physical target node, isolated lab | CPU/RAM/disk/thermals, RTF, WER/CER, sustained load, core-service impact, WAN partition/recovery | District policy approval or production readiness |
| V3 | District-approved staff self-dictation pilot | Purpose/consent, human review, retention/deletion, support and incident evidence | Learner/classroom recording authorization |

V2 cannot be marked complete using a simulator, a laptop, a cloud VM or upstream benchmark data as a substitute for the actual target device.

### 11.2 Required tests

- No speech policy, no retention schedule or expired policy cache: capture and job creation blocked.
- Session expired or new sign-in unavailable during WAN loss: no new authorization based on stale credentials.
- Staff role or school membership revoked: next read/process/approve denied when revocation is known; stale policy validity expires fail-closed.
- Consent withdrawn or purpose disabled: queued/in-flight job cancelled or result discarded according to policy.
- Client submits another school ID, user ID, role or object key: ignored/rejected; scope is server-derived.
- Worker receives forged, replayed, expired or wrong-audience grant: rejected.
- Queue contains audio/transcript/token: test fails; opaque job ID only.
- Worker attempts DNS, HTTP, model download or external telemetry: network boundary blocks it and test records the attempt without content.
- Worker attempts database, host filesystem, socket or arbitrary object access: denied.
- Duplicate job delivery, stale lease, process crash and node restart: no duplicate output, stale result commit or publication.
- OOM, CPU saturation, disk pressure and worker crash: speech is shed; core EDEN services remain healthy.
- WAN partition and reconnection: no automatic content sync; signed policy/revocation reconciliation gates resume.
- DECN failover: no audio/transcript included in package, partner copy or handback.
- Reviewer access revoked: subsequent draft read/edit/approval denied.
- Deletion and legal hold: local copies, scratch, backups and restore tombstones follow SPEECH-08; failure remains restricted and visible.
- Model tampering, invalid signature, rollback and wrong-architecture bundle: activation rejected.
- No audio or transcript appears in logs, traces, metrics, notification payloads or crash/support bundles.

### 11.3 Acceptance criteria

SPEECH-03 is not complete until all of the following are evidenced:

1. SPEECH-02 has produced measured engine results on the actual district and physical EDEN target hardware, with an approved candidate and model artifact.
2. SPEECH-10 has established the supported language list and accuracy thresholds for the intended use.
3. SPEECH-08 district/legal policy decisions, retention schedules, offline policy freshness and staff consent rules are approved.
4. SPEECH-09 review/correction/approval workflow is designed and tested; machine output cannot publish itself.
5. A separate worker architecture and resource envelope are proven on physical target hardware without harming core EDEN services.
6. Signed model distribution, no-egress, update, rollback and revocation behavior are tested.
7. Local-only storage and no-sync behavior are proven, including WAN recovery and DECN failover.
8. Required integration tests pass on a disposable environment and a physical lab node; logs and artifacts contain no real personal audio or transcript content.
9. District IT, security, privacy/records owners and qualified counsel approve the exact pilot scope and operating procedures.
10. A named operator, monitoring, incident response, backup/deletion owner and kill switch are in place.

## 12. Current decision register

| Decision | Status |
|---|---|
| EDEN offline transcription architecture | Proposed; not approved for deployment |
| Engine/model | NONE selected; SPEECH-02 benchmark not executed |
| Physical EDEN hardware | NOT TESTED; current repository evidence is x86_64 simulation |
| ARM64/Raspberry Pi qualification | NOT PROVEN |
| Worker resource budget | NOT SET; requires measurements |
| Offline consent/policy freshness window | NOT SET; district/legal approval required |
| Audio/transcript synchronization | DISABLED by design; no transfer implementation |
| Supported languages | NONE approved; SPEECH-10 pending |
| Human review workflow | Required; SPEECH-09 pending |
| Staff pilot | NOT AUTHORIZED |
| Learner/classroom/lesson-media/translation | OUT OF SCOPE |

## 13. Follow-on work

- **SPEECH-02:** measure engine candidates on named district and physical EDEN hardware; select no candidate until evidence exists.
- **SPEECH-10:** establish language/accent accuracy and supported-language thresholds.
- **SPEECH-09:** human review, correction, provenance and approval workflow.
- **SPEECH-04:** district-hosted staff self-dictation pilot after all governance and operational gates.
- **SPEECH-05/06/07:** learner accommodation, lesson captions and translation require separate designs and approvals; this document does not authorize them.

## References

- `eduos/docs/SPEECH-SERVICE-ARCHITECTURE-2026-11-29.md`
- `eduos/docs/SPEECH-CONSENT-RETENTION-POLICY-2026-11-29.md`
- `eduos/docs/SPEECH-ENGINE-HARDWARE-EVALUATION-2026-11-29.md`
- `eduos/docs/EDEN-32.7.0.md`
- `eduos/deploy/school-node/README.md`
- `eduos/deploy/school-node/compose.yml`
