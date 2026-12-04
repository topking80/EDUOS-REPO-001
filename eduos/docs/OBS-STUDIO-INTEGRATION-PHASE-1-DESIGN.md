# OBS Studio integration — Phase 1 local recording control design

**Status:** Design proposal only. This document does not enable recording or authorize production deployment.
**Tracking:** Issue #378
**Prerequisite:** Phase 0 architecture and threat-model audit in `OBS-STUDIO-INTEGRATION-PHASE-0.md`.

## 1. Scope and release boundary

Phase 1 is limited to a teacher explicitly starting and stopping a local recording in an already-installed OBS Studio instance, after EduOS authorizes a specific teacher, school, course/lesson context, purpose, and time-bounded session.

Included:
- Pair one teacher-managed local bridge with one local OBS instance.
- Verify the OBS WebSocket authentication and negotiated protocol/RPC version.
- Display connection and recording state.
- Start and stop recording only through explicit teacher actions.
- Record minimal EduOS authorization and audit metadata.
- Revoke or expire authorization and accurately reflect loss of control.

Explicitly excluded:
- Upload, sync, cloud transfer, playback, publication, transcription, or student access.
- Live streaming or any streaming-provider credentials.
- Student camera/microphone capture as a feature; capture policy remains district-controlled and off by default.
- Arbitrary OBS RPC, scene/source editing, plugin management, filesystem browsing, shell execution, or arbitrary host/port selection.
- Browser-to-OBS WebSocket connections and browser storage of OBS credentials.
- Automatic, scheduled, background, or covert recording.

## 2. Recommended component boundary

Use a separately packaged, least-privilege local helper. Do not expose OBS WebSocket directly to the browser. The Teacher UI communicates with the EduOS API for authorization and session state; the local helper exposes only a narrow, authenticated local interface to the signed-in desktop context and talks to OBS over loopback.

Logical components:
1. **Teacher UI:** selects an authorized course/lesson and purpose; displays pairing, connection, recording, expiry, and error states; offers explicit Start and Stop.
2. **EduOS API:** derives identity and tenant context server-side; checks role, assignment, school/district scope, policy and required consent evidence; issues and revokes short-lived session grants; records audit metadata.
3. **Local helper:** pairs to the OS user/device; stores OBS credentials in the OS credential store; enforces a fixed operation allowlist; validates OBS protocol; never acts as a general proxy.
4. **OBS Studio:** independently installed and teacher-managed. It remains the recorder and owns the local output file.

No new component may become an authority for identity, school scope, consent, or publication. A local helper grant is not a substitute for an EduOS authorization decision.

## 3. Authorization and session lifecycle

### Session creation
- Require an authenticated EduOS teacher session and server-derived district/school context.
- Verify active teacher/staff status, current course assignment, permitted lesson context, district recording policy, and any required consent state.
- Require an explicit recording purpose selected from a district-configured allowlist.
- Deny by default when policy or consent data is missing, stale, contradictory, or unavailable.
- Create an opaque, short-lived, single-purpose session grant bound to the teacher, device pairing, school, course/lesson, purpose, and expiry.
- Do not place credentials or reusable grants in URLs, browser local/session storage, analytics, or client-readable logs.

### Start
- Re-check teacher status, assignment, policy, consent, pairing status, and grant expiry immediately before start.
- Require a deliberate Start action and show a persistent recording indicator.
- The helper accepts only the specific authorized start operation; it does not accept a caller-supplied OBS host, port, path, output filename, or arbitrary RPC payload.
- Treat OBS's confirmed recording status as the source for the local recorder state. A successful HTTP/API request alone is not proof that recording began.

### Stop and revocation
- Require a deliberate Stop action, except that a safety revocation may issue a best-effort stop.
- Re-check authorization at stop. If authorization is revoked or expires, request stop and mark the EduOS session as revoking until the helper/OBS confirms the actual state.
- If stop cannot be confirmed, show **state unknown / local action required**; never falsely display Stopped.
- On helper disconnect, OBS disconnect, expired grant, revoked role/assignment, policy denial, or device unpairing, the EduOS session must no longer be represented as authorized and active.
- Revocation must invalidate the server-side grant and pairing association; reconnect must not silently resume recording.

### State model
Use distinct states rather than a single boolean:
- `unpaired`
- `paired_disconnected`
- `connected_idle`
- `authorization_pending`
- `authorized_ready`
- `start_pending`
- `recording_confirmed`
- `stop_pending`
- `revoking`
- `stopped_confirmed`
- `blocked`
- `state_unknown`

Only OBS-confirmed status may transition to `recording_confirmed` or `stopped_confirmed`. State changes must be monotonic with respect to grant expiry/revocation: a late network response must not resurrect an expired session.

## 4. Pairing and local helper security

- Pairing begins only from an authenticated teacher action and uses a short-lived, single-use challenge.
- Bind the pairing record to the EduOS user, district/school, device identity, and local OS account where technically supportable.
- Require OBS WebSocket password authentication; fail closed if authentication is disabled, unavailable, or cannot be validated.
- Store secrets using the operating system credential store. If secure storage is unavailable, pairing is unavailable rather than falling back to plaintext.
- Restrict OBS connection to loopback and a locally discovered/validated OBS endpoint; do not accept arbitrary user-supplied destinations.
- Do not permit LAN/public binding, redirects, DNS lookups, or arbitrary network proxying.
- Use a fixed allowlist limited to version/status checks and start/stop recording. Deny all other OBS RPC operations.
- Validate negotiated RPC version and message shape; reject unsupported versions and unknown operations.
- Enforce bounded message size, strict timeouts, rate limits, reconnect backoff, and replay protection.
- Authenticate local UI-to-helper requests; validate origin/desktop caller identity where supported; protect against CSRF and hostile local web pages.
- Redact pairing secrets, OBS passwords, grants, file paths, and media metadata from logs, telemetry, crash reports, and API responses.
- Provide explicit unpair and administrator/device revocation. Unpairing invalidates credentials and grants.

## 5. Data minimization and audit

EduOS may retain only the minimum operational metadata needed for authorization, accountability, and troubleshooting:
- opaque session identifier;
- teacher, district, school, and course/lesson identifiers;
- approved purpose code;
- paired device identifier (non-secret);
- authorization, start-request, OBS-confirmed-start, stop-request, OBS-confirmed-stop, expiry, revocation, and error timestamps;
- policy/consent decision version or reference sufficient to explain the decision;
- state transitions and actor responsible for administrative actions.

Do not send or store the local recording file, filename/path, OBS password, pairing secret, stream key, desktop contents, audio/video, or unrelated OBS configuration in EduOS. Avoid retaining raw error payloads if they may contain sensitive paths or secrets. Define district retention for audit metadata before production rollout.

## 6. Failure behavior

| Failure | Required behavior |
|---|---|
| EduOS API unavailable before start | Deny start; no offline authorization |
| Policy/consent service unavailable | Fail closed; no start |
| Assignment or role revoked | Revoke grant; request stop; show revoking until confirmed |
| Pairing invalid/expired/replayed | Reject; require fresh pairing |
| OBS authentication disabled or incorrect | Reject connection; never downgrade |
| Unsupported OBS/RPC version | Reject connection; show actionable compatibility error |
| Helper or OBS disconnect during recording | Mark state unknown; do not claim stopped; direct teacher to local OBS |
| Start/stop timeout | Reconcile using a fresh OBS status check; never infer success from timeout |
| Audit write fails | Do not authorize start; for an already active session, initiate safe stop/revocation and surface an operational error |
| Device unpaired or revoked | Invalidate grant and credentials; no automatic reconnect |

## 7. API and database design constraints

This proposal intentionally does not prescribe table names or SQL until the repository's current authorization, audit, and migration conventions are mapped during implementation.

Any implementation must:
- Use server-derived district/school/teacher identity; ignore tenant identifiers supplied by the client.
- Enforce forced RLS and school/district isolation for all persisted session and pairing records.
- Run integration tests as the non-owner runtime role.
- Grant only the exact functions/tables required to the runtime role; no broad schema grants.
- Use short-lived, revocable, single-purpose grants with server-side expiry checks.
- Make pairing and session creation idempotent where retries are expected.
- Prevent replay, duplicate start, stale-response resurrection, and cross-device grant reuse.
- Audit reads/administrative access where session metadata is exposed.
- Keep secrets out of database plaintext; store only protected references/material as required by the OS helper design.

## 8. Test and acceptance matrix

### Authorization and tenant isolation
- Authorized assigned teacher can create a session for the permitted class.
- Unassigned teacher, substitute without explicit assignment, inactive staff, wrong school, wrong district, or wrong lesson is denied.
- Missing, withdrawn, expired, or conflicting consent/policy is denied.
- Revoked assignment/role/policy blocks a subsequent start and invalidates the active grant.
- Cross-school and cross-district reads/writes are denied under forced RLS and non-owner runtime role.

### Pairing and protocol
- Valid one-time pairing succeeds; expired, reused, replayed, revoked, or wrong-user pairing fails.
- Authentication-disabled OBS is rejected.
- Wrong password, unsupported OBS version, unsupported RPC version, malformed frames, oversized messages, and unexpected RPC response shapes fail closed.
- The helper cannot access non-loopback targets or act as a general network proxy.
- Only allowlisted status/start/stop operations can be invoked.

### State and reliability
- Start is never automatic and requires a teacher action.
- UI enters recording state only after OBS confirms recording.
- Stop is not claimed until OBS confirms stopped.
- Disconnect, expiry, revocation, timeout, late response, and reconnect races cannot resurrect a valid session.
- Stop failure yields state unknown and clear local remediation guidance.
- Audit failure prevents a new start.

### Privacy and secret handling
- No media bytes, recording path, OBS password, pairing secret, or reusable grant appears in browser storage, URLs, API responses, logs, telemetry, or crash reports.
- No upload, streaming, playback, transcription, publication, or student access path is reachable in Phase 1.
- Student audio/video capture remains disabled by default and no UI bypasses district policy.
- Recording indicator and Stop control are accessible and remain visible during confirmed recording.

### Release gate
Phase 1 is not production-ready until:
- supported desktop OS/version matrix is approved;
- signed helper packaging and update/revocation ownership are approved;
- OBS/RPC compatibility floor is approved;
- district recording purposes, consent evidence, and retention of audit metadata are approved;
- privacy/security review and threat-model updates are complete;
- all required repository checks and PostgreSQL authorization tests pass.

## 9. Open decisions — do not silently assume

The Phase 0 decisions remain unresolved and are prerequisites to implementation:
1. District-supported desktop operating systems and minimum versions.
2. Signed helper packaging, update channel, and device support owner.
3. Minimum OBS and obs-websocket RPC versions.
4. District-approved recording purposes and permitted classroom contexts.
5. Consent evidence requirements, including student audio/video restrictions.
6. Retention period and access rules for session/audit metadata.
7. Device pairing, lost-device revocation, incident response, and support ownership.

## 10. Phase 1 conclusion

The recommended implementation is a signed, least-privilege local helper plus EduOS server-side authorization and an explicit teacher control surface. The helper exposes only authenticated status/start/stop operations, uses OS credential storage, and fails closed. Recording files remain on the teacher's device. This is a design proposal only; no recording capability is enabled until district decisions, implementation review, and all security/privacy acceptance gates are complete.


## 11. Cross-workstream policy blocker — SPEECH-08

A repository-wide policy check found an important unresolved governance dependency that must be respected before implementation:

- `eduos/docs/SPEECH-CONSENT-RETENTION-POLICY-2026-11-29.md` is explicitly marked as requiring district approval before implementation or recording.
- That policy states that classroom capture is prohibited in the initial scope and that teacher-made lesson recordings are not enabled by the speech work package.
- It distinguishes staff self-dictation from lesson-media captions, learner accessibility, meeting recording, and classroom capture. Approval for one purpose does not authorize another.
- The OBS integration cannot treat teacher assignment, class roster access, a general media release, or the fact that a recording stays local as recording authority.

**Required resolution:** before any Phase 1 implementation that can capture classroom audio/video, the district must approve a separate, purpose-specific recording policy and the relevant legal/privacy review. It must define permitted contexts, participants, notices/consent or other approved authority, student audio/video restrictions, retention/handling of local files, and revocation/incident response. If the approved purpose is limited to teacher self-dictation, OBS classroom/lesson recording must remain blocked.

Until that resolution exists, the only safe next work is non-capture engineering (for example, a mock OBS protocol adapter and UI state-machine tests with synthetic fixtures) that cannot activate a camera, microphone, recording, streaming, or file upload. Such tests must not be presented as production recording capability.

This policy dependency is a release blocker, not a district-configurable runtime default that can be guessed by the implementation team.
