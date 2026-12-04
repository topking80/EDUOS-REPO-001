# OBS Studio integration — Phase 0 architecture and threat-model audit

**Status:** Phase 0 research/design only. No OBS code, plugin, agent, media pipeline, or third-party service is installed or enabled by this document.
**Date:** 2026-12-04
**Tracking:** Issue #378
**Reference:** https://github.com/obsproject/obs-studio

## 1. Executive decision

Proceed with a narrow, optional integration using an already-installed teacher-managed OBS Studio desktop application. EduOS should not embed, fork, repackage, or operate OBS as a hosted service in the initial implementation.

The first implementation should be **local recording control only**. Live streaming and media ingest remain separate later phases. EduOS remains the source of truth for teacher identity, class/course authorization, district policy, consent, audience, publication, retention, and audit.

Phase 0 does not authorize classroom recording, student capture, stream publication, or media upload.

## 2. Verified upstream facts

### OBS Studio
- The upstream README describes OBS as capture, compositing, encoding, recording, and streaming software.
- The upstream repository identifies its license as **GNU GPL version 2 or any later version (GPL-2.0-or-later)**. The repository's COPYING file is the license text.
- Source: https://github.com/obsproject/obs-studio
- Source: https://github.com/obsproject/obs-studio/blob/master/README.rst
- Source: https://github.com/obsproject/obs-studio/blob/master/COPYING

### obs-websocket
- obs-websocket is included by default in OBS Studio 28.0.0 and later; do not install a separate legacy plugin for supported versions.
- The upstream README strongly recommends password protection and notes that authentication can be disabled in settings. EduOS must reject unauthenticated connections even if a teacher's local OBS configuration permits them.
- The 5.x protocol negotiates an RPC version. Its Hello/Identify/Identified handshake supports authentication using a challenge/salt-derived SHA-256 response. This is protocol authentication, not a substitute for transport protection or local host security.
- The protocol exposes a broad RPC surface for controlling OBS. Treat a paired client as highly privileged over the local OBS instance; do not assume per-request fine-grained authorization from OBS itself.
- The upstream README documents the default server port as 4455; local deployment must not assume that a port is available or that a listener is safely bound.
- Sources:
  - https://github.com/obsproject/obs-websocket
  - https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md
  - https://obsproject.com/kb/remote-control-guide

## 3. Licensing and distribution disposition

**Decision: link to or detect an independently installed OBS application for the first release; do not redistribute OBS binaries or bundle OBS components.**

Before any future redistribution, packaging, modification, plugin bundling, or derivative work:
- obtain a release-specific Software Bill of Materials (SBOM);
- inventory all bundled libraries, codecs, plugins, installers, and platform-specific components;
- verify each component's exact license and notice/source obligations against the selected OBS release;
- have counsel review GPL distribution obligations, especially if EduOS modifies or combines components;
- publish required license notices and corresponding source materials where required.

The repository's top-level GPL identifier is not a complete license audit of every dependency or plugin. No blanket compatibility conclusion is made here.

## 4. Proposed trust boundary

```text
Teacher (authenticated EduOS session)
       |
       v
EduOS Teacher UI ---- EduOS API / PostgreSQL
       |                   |
       |                   +-- assignment, school, district policy checks
       |                   +-- short-lived session authorization
       |                   +-- audit metadata only
       |
       v
Local EduOS desktop bridge (future; least privilege)
       |
       | authenticated local connection only
       v
Teacher-installed OBS Studio
       |
       +-- local recording file (Phase 1 stays local)
       +-- approved streaming provider (Phase 2 only)
       +-- sanitized media ingest (Phase 3 only; currently unavailable)
```

The browser must not be given a general-purpose WebSocket endpoint, OBS password, stream key, arbitrary host/port, filesystem path, or unrestricted OBS RPC access. The local bridge is a future separately reviewed component, not a browser convenience proxy.

## 5. Security requirements for any local bridge

- Bind only to loopback by default. Do not expose a listening control service to the LAN, public interfaces, or arbitrary origins.
- Pair through an explicit teacher action with a short-lived, single-use pairing challenge. Bind pairing to the local OS user/device and the authenticated EduOS user; support immediate revocation.
- Require OBS WebSocket authentication. Fail closed if authentication is disabled, missing, or cannot be verified.
- Do not accept arbitrary hostnames, IPs, ports, redirects, or user-supplied connection targets. Prevent DNS rebinding and SSRF-style pivots; do not make the bridge a general network proxy.
- Keep credentials in the OS credential store where available. Never put them in browser local/session storage, URLs, query strings, logs, telemetry, crash reports, or EduOS API responses.
- Restrict bridge operations to a fixed allowlist: connection/version/status checks and explicit start/stop recording for the authorized session. Do not expose arbitrary OBS RPC passthrough, plugin management, scene/source mutation, shell execution, or file browsing.
- Validate protocol/RPC compatibility at connection time; fail closed on unsupported or unexpected versions and message shapes.
- Apply request timeouts, bounded message sizes, rate limits, reconnect backoff, and explicit disconnect behavior.
- On bridge disconnect, OBS disconnect, policy revocation, expired session, or loss of authorization, EduOS must stop representing the session as active. Do not claim a recording stopped unless OBS confirms it.
- Never silently start capture. Start/stop requires a deliberate teacher action and clear persistent recording indicator.

## 6. Classroom privacy and consent

- No recording by default and no background capture.
- Student camera/microphone capture remains off by default. Enabling it requires district policy and appropriate participant/guardian permissions for the specific context.
- Teacher-facing UI must show what is being captured and provide a prominent stop control. Provide a clear local recording indicator; do not rely solely on an OBS tray icon.
- Prefer a dedicated presentation/display capture. Warn teachers not to capture unrelated windows, notifications, private messages, gradebooks, or student records.
- No face recognition, emotion analysis, attendance inference, student tracking, or inferred physical location.
- Consent withdrawal or policy change blocks future capture and publication. Define what happens to an already-created recording through district records/retention policy; do not silently delete or publish it.
- The integration must not imply that a recording is approved, scanned, stored by EduOS, or available to students merely because OBS reports success.

## 7. Data flow and phased boundaries

### Phase 1 — local recording control
- EduOS authorizes a specific teacher, course/lesson context, purpose, and time-bounded session.
- The teacher explicitly starts/stops recording through the local bridge.
- The file remains on the teacher's device. EduOS stores only minimum session metadata and audit events.
- No upload, cloud transfer, playback, publication, transcript, or student access.

### Phase 2 — approved live streaming
- Select one district-approved provider after provider security, privacy, accessibility, data-location, retention, and contract review.
- EduOS checks the teacher's current class assignment and district/school policy before provisioning a stream.
- Keep long-lived provider credentials server-side. Use short-lived scoped credentials where the provider supports them.
- Default audience is the authorized class and specifically approved staff; no public stream by default.
- Captions and an accessible non-video alternative are required. Provide teacher stop/revoke controls and verify expiry/revocation.

### Phase 3 — recording ingest and publication
- **Blocked** until a video sanitizer/transcoder exists and is independently tested.
- Must enforce file size, duration, format and quota limits; scan both source and derivative; strip location/device metadata; produce a safe derivative; fail closed if any scanner/processor is unavailable.
- Store only in private district-approved S3-compatible storage. Reuse authorization checks, retention/deletion, access audit, and school/district isolation.
- Require teacher review and any required school/district approval before student access or publication.
- Existing `eduos/docs/MEDIA-STORAGE.md` explicitly keeps video upload disabled pending these controls.

## 8. Threat model

| Threat | Required control / validation |
|---|---|
| Unauthorized control of OBS | Mandatory OBS auth, explicit pairing, local-only endpoint, narrow operation allowlist |
| Malicious web page reaches local bridge | No arbitrary browser WebSocket; strict origin checks where applicable; CSRF-resistant pairing; no general proxy |
| Remote network device reaches OBS | Loopback-only listener; firewall/network tests; no LAN bind |
| Credential/stream-key leakage | OS credential store; redaction; no browser/API/log exposure; secret scanning tests |
| Stolen/replayed pairing token | Single-use, short-lived challenge; device/user binding; revocation; replay tests |
| Compromised or malicious OBS plugin | No plugin installation/control from EduOS; teacher-managed OBS trust; document plugin risk |
| Capture of unrelated/private content | Dedicated capture guidance, explicit preview/indicator, no automatic capture |
| Recording without valid consent | Policy and consent re-check before start; fail closed; explicit start action |
| Teacher role or class assignment revoked mid-session | Re-check at start and stop; revoke session; UI state becomes inactive/blocked |
| Student data exposed to stream audience | Provider allowlist, class-scoped audience, short-lived access, negative audience tests |
| Unsafe or malicious video upload | No ingest until sanitizer + source/derivative scans + metadata stripping + fail-closed tests |
| Cross-school or cross-district access | Forced RLS, server-derived context, least-privilege runtime grants, negative integration tests |
| Recording mistaken as published | Separate states: local-only, ingest-pending, scanned, reviewed, approved, published; no state inference |

## 9. Required Phase 0 decisions before implementation

1. **Supported teacher desktop platforms:** confirm district-supported Windows/macOS/Linux versions and whether the bridge will be signed/packaged per OS.
2. **Local bridge delivery:** choose a signed standalone helper or an existing managed desktop-app extension. Do not choose a browser-only connection.
3. **OBS version policy:** set a district minimum supported OBS version and supported obs-websocket RPC version; reject unsupported versions.
4. **Capture policy:** define district-level recording purposes, permitted classroom contexts, consent evidence, and rules for student audio/video.
5. **Storage/retention:** decide whether Phase 1 remains local-only (recommended) and define approved storage and retention policy before any later ingest.
6. **Streaming provider:** select none in Phase 1. Evaluate one provider separately before Phase 2.
7. **Licensing:** complete release-specific SBOM and component-license review before any OBS redistribution or bundled plugin.
8. **Operational ownership:** define district IT support, device pairing/revocation, incident response, and update policy for the local bridge.

## 10. Phase 0 acceptance checklist

- [x] Confirm OBS purpose and upstream repository.
- [x] Confirm upstream top-level license: GPL-2.0-or-later.
- [x] Confirm obs-websocket is bundled with OBS 28+ and review its authentication/protocol model.
- [x] Confirm existing EduOS video ingest is intentionally disabled.
- [x] Recommend optional external OBS client; no fork or embedded OBS in initial scope.
- [x] Define local bridge trust boundary and minimum security controls.
- [x] Define phase separation: local recording, live streaming, governed ingest.
- [x] Record threat model and negative-test requirements.
- [ ] District platform, consent, retention, and operations decisions recorded.
- [ ] Release-specific OBS SBOM and full dependency/plugin license review completed before redistribution.
- [ ] Local bridge protocol, packaging, and detailed design reviewed before Phase 1 coding.

## 11. Phase 0 conclusion

**Architecture direction approved for a Phase 1 design/implementation proposal, not production deployment.** Use an optional, teacher-installed OBS Studio client controlled through a future narrowly scoped local bridge. Keep Phase 1 local-only with no upload or streaming. Keep Phase 2 provider integration and Phase 3 video ingest blocked pending their independent privacy, security, licensing, and operational acceptance gates.

No compliance certification or production-readiness claim is made by this audit.
