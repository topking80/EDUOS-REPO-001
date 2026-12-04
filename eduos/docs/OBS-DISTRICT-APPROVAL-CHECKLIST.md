# OBS Studio — District recording and streaming approval checklist

**Status:** Decision template only. No district approval is implied by this document.
**Tracking:** EduOS issue #378
**Related controls:** `OBS-STUDIO-INTEGRATION-PHASE-0.md`, `OBS-STUDIO-INTEGRATION-PHASE-1-DESIGN.md`, and `SPEECH-CONSENT-RETENTION-POLICY-2026-11-29.md`

## 1. Purpose-specific decisions

A district must make a separate, explicit decision for each proposed activity. Approval of one purpose does not authorize another.

| Purpose | Decision | Scope / restrictions |
| --- | --- | --- |
| Staff self-dictation | Not decided here | Governed separately by SPEECH-08 |
| Teacher-created lesson recording | Pending district decision | No student audio/video unless separately approved |
| Live instruction / streaming | Pending separate district decision | Approved provider and restricted audience required |
| Classroom capture | Prohibited unless separately approved | Requires explicit district policy and legal/privacy review |
| Student presentations or performances | Pending separate district decision | Participant-specific rules and consent/authority required |

Decision values: **Approved**, **Approved with restrictions**, **Rejected**, or **Deferred**. A blank decision is **not approved**.

## 2. Required district decisions

Complete every section for each purpose before implementation or real capture is considered.

### A. Governance and authority
- [ ] Identify the district policy owner and approving authority.
- [ ] Identify the school-level roles permitted to request and authorize sessions.
- [ ] Identify the legal/privacy reviewer and records-management reviewer.
- [ ] Record the applicable policy version, approval date, effective date, and review/expiry date.
- [ ] Define who may suspend or revoke approval and how the change reaches EduOS.

### B. Permitted context and participants
- [ ] Define permitted educational contexts, courses, schools, grade bands, and session types.
- [ ] Define whether staff-only, teacher-only, student, guest, volunteer, or other participant audio/video is permitted.
- [ ] Explicitly decide whether student cameras and microphones are prohibited, optional, or permitted under narrowly stated conditions.
- [ ] Define rules for minors, guardian consent or other legally approved authority, student assent where applicable, and employee/guest notice.
- [ ] Define treatment of visitors, external speakers, accommodations, and participants who decline.
- [ ] Define prohibited contexts and topics that must never be recorded.

### C. Notice, consent, and alternatives
- [ ] Approve the exact notice shown before a session begins.
- [ ] Define how consent, assent, notice, or another lawful basis is established and recorded for each participant category.
- [ ] Define how withdrawal, objection, absence of consent, and changed participant lists stop or prevent capture.
- [ ] Provide an equivalent non-recorded participation path without penalty.
- [ ] Define visible recording/live indicators and who can stop a session.
- [ ] Confirm that a generic media release or teacher assignment alone is not sufficient authorization.

### D. Recording and streaming boundaries
- [ ] Define whether local-only recording is permitted and on which managed devices.
- [ ] Define allowed capture sources and prohibit unrelated desktop windows, notifications, and background capture by default.
- [ ] Define whether live streaming is permitted, the approved provider(s), destination allowlist, and authorized audience.
- [ ] Prohibit public or unrestricted destinations unless a separate explicit approval authorizes a precisely defined use.
- [ ] Define whether local files may be copied, moved, edited, or exported and by whom.
- [ ] Confirm that no upload, ingest, playback, or publication is enabled by this approval unless separately reviewed and approved.

### E. Data handling, retention, and records
- [ ] Classify each recording and its metadata as district records or otherwise define its records status.
- [ ] Set retention and deletion schedules by purpose and record type.
- [ ] Define legal hold, public-records request, litigation, investigation, and records-disposition handling.
- [ ] Define encryption, managed storage locations, backup behavior, and access restrictions for any permitted local files.
- [ ] Define who may view, download, edit, share, or delete recordings.
- [ ] Define audit events, access/export logging, and prohibited log contents (including credentials, stream keys, and media payloads).
- [ ] Define secure deletion and how deletion is verified across copies and backups.

### F. Security, incidents, and operational controls
- [ ] Approve the local OBS pairing and authentication model and managed-device requirements.
- [ ] Define session authorization, short-lived credentials, revocation, and reauthorization requirements.
- [ ] Define incident response for accidental capture, unauthorized disclosure, lost devices, credential compromise, or unintended streaming.
- [ ] Define support ownership, escalation, and emergency stop procedures.
- [ ] Define periodic review, audit sampling, and policy-change notification.
- [ ] Confirm that face recognition, emotion analysis, attendance inference, student-location inference, and consequential automated decisions are prohibited.

## 3. Required sign-offs

Each approval must be attributable to an authorized district role. Record references to the district's approval system rather than placing sensitive personal information in this repository.

| Approval role | Required decision / evidence reference | Status |
| --- | --- | --- |
| District policy owner | Policy and purpose scope approved | Pending |
| District legal counsel / authorized legal reviewer | Applicable law, notice, consent/authority, and restrictions reviewed | Pending |
| District privacy officer / designated privacy reviewer | Privacy impact and data handling reviewed | Pending |
| District records manager | Retention, legal hold, and deletion schedule approved | Pending |
| District information security | Device, pairing, access, incident, and security controls approved | Pending |
| Instructional / school leadership | Operational scope and alternatives approved | Pending |

A single person may fill multiple roles only where district governance permits it; required independent reviews must remain independent.

## 4. Release gate

Real recording or streaming remains **blocked** until all of the following are true:

1. A completed checklist exists for the exact purpose and participant categories.
2. All required district approvals and legal/privacy/records reviews are documented and current.
3. The approved policy is represented by an enforceable, versioned district configuration; missing, stale, or revoked policy fails closed.
4. EduOS authorization, consent/notice evidence, audit, revocation, and school-scope controls are implemented and tested.
5. Any proposed ingest or publication path independently satisfies the media sanitizer/transcoder, scanning, metadata-stripping, retention, deletion, and approval requirements.
6. The relevant security, privacy, accessibility, and PostgreSQL least-privilege tests pass.

This checklist does not satisfy these gates by itself and does not authorize implementation, recording, streaming, upload, or publication.

## 5. Decision record

- **Purpose under review:**
- **Decision:** Approved / Approved with restrictions / Rejected / Deferred
- **Approved schools / contexts:**
- **Participant categories covered:**
- **Explicit exclusions:**
- **Policy version and approval reference:**
- **Effective date:**
- **Review / expiry date:**
- **Revocation owner and procedure:**
- **Outstanding conditions:**

---
**Default:** If a decision, restriction, approval, or required evidence is missing, the purpose remains disabled.
