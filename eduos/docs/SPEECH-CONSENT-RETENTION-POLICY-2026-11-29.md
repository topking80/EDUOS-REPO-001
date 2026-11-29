# SPEECH-08 — Speech Recording Consent, Access, Retention and Deletion Policy

**Work package:** BP-06.2 / SPEECH-08  
**Architecture dependency:** SPEECH-01 (merged to `main` in PR #286)  
**Status:** Policy and control design — district approval required before implementation or recording  
**Date:** 2026-11-29  
**Scope:** Speech/audio capture, transcription drafts, reviewed transcripts, captions and derived speech artifacts in EduOS

> This document is a governance design, not legal advice, a legal determination, a consent form, or proof of compliance. Recording laws and education, employment, accessibility, student-record, privacy and biometric rules vary by jurisdiction and context. Qualified district counsel and records/privacy officers must approve the policy for each operating jurisdiction before recording is enabled.

## 1. Purpose and governing principles

SPEECH-08 defines who may record whom, for what purpose, under which authority, who may access audio and transcripts, how consent can be withdrawn, and how records are retained, placed on legal hold, exported or deleted.

EduOS remains the authoritative system for identity, tenant/school context, guardian authority, consent decisions, access control, retention policy, record lifecycle and audit. The Speech Service is a processor of narrowly authorized jobs, not a consent authority or a system of record.

### Non-negotiable principles

1. **No always-on capture.** No ambient, covert, background, passive, or automatically triggered classroom recording. A person explicitly starts and stops every capture.
2. **Purpose limitation.** Approval for one purpose does not authorize another. Self-dictation, lesson captions, learner accommodation, meeting recording and classroom capture are distinct purposes.
3. **No consent by implication.** Enrollment, account creation, classroom presence, device use, a general media release, or a staff member's role does not by itself authorize speech recording or transcription.
4. **Authority must be current.** Guardian relationship, custody restrictions, student-rights transitions, staff role and school membership are checked against authoritative records at each required gate.
5. **Withdrawal must work.** Withdrawal blocks new capture/processing and future access/delivery as applicable. It cannot be defeated by a cached approval or a stale job.
6. **Least privilege.** Permission to configure policy, operate infrastructure, or manage a queue does not grant permission to hear audio or read transcripts.
7. **Separate retention classes.** Source audio, temporary processing files, draft transcript, approved transcript/caption and audit evidence can have different retention requirements.
8. **No content reuse.** Audio and transcripts are not used for model training, unrelated analytics, profiling, voice biometrics, or product improvement.
9. **Human authority.** Machine transcripts remain drafts until reviewed. They are never used for attendance, grading, discipline, safety scoring, placement, eligibility, or consequential decisions.
10. **No invented legal defaults.** If district policy, retention, jurisdictional rules or required consent are not configured and approved, the workflow fails closed.

## 2. Purpose classification and initial rollout

Every speech job must have one enumerated purpose. Free-form purpose strings are not accepted as authorization.

| Purpose | Description | Initial status | Required authority |
|---|---|---|---|
| `staff_self_dictation` | Staff member records their own speech to create a personal draft | Proposed first pilot only | Staff authentication, district policy approval, notice and any required employee consent |
| `lesson_media_caption` | Teacher submits a specific, already-authorized lesson recording for caption drafting | Deferred | Teacher authority over the media, all required participant recording permissions, media consent and school policy |
| `learner_accessibility` | Learner speech-to-text used as an accommodation | Deferred; separate design | Approved accommodation workflow, learner/family consent or other legally approved authority, age/rights and district controls |
| `meeting_recording` | Recording a meeting involving staff, learners or families | Not approved | Separate meeting policy, participant notices/consents, access/retention plan and jurisdictional review |
| `classroom_capture` | Capturing live classroom speech or multiple speakers | Prohibited in initial scope | No implementation until a separate high-risk review and explicit district approval |

**First pilot boundary:** staff self-dictation only, initiated by the authenticated staff member for their own speech. The user must be shown the purpose, storage, retention class, permitted reviewer/access scope and deletion route before recording. If the recording may capture another person, the workflow must stop unless that additional person's required notice/consent and policy requirements are satisfied. No learner or bystander recording is allowed under the self-dictation purpose.

No student audio, classroom recording, meeting recording, learner speech accommodation, or teacher-made lesson recording is enabled by this work package.

## 3. Consent and authority model

### 3.1 Separate the policy decision from evidence

A consent decision is the result of evaluating:
- the district's currently approved policy for the purpose and jurisdiction;
- the actor's current identity, role and active school context;
- the subject's age/rights state and applicable authority rules;
- verified guardian relationships and any custody restrictions;
- the specific activity, media item, audience and intended use;
- the required notices, affirmative choices and evidence;
- effective time, expiry and withdrawal state.

A consent receipt is evidence of a particular decision under a particular policy version. It is not a transferable permission token and must not be treated as permanent authorization.

### 3.2 Required dimensions of a consent record

The logical record should include only the minimum necessary:
- opaque consent/receipt ID;
- tenant and school scope;
- subject and authorized decision-maker references;
- purpose code and specific activity/resource scope;
- policy version and jurisdiction profile;
- notice version, language and delivery method;
- decision (granted, denied, withdrawn, expired, superseded, or not required under an approved documented basis);
- affirmative action/evidence reference and actor;
- decision timestamp, effective time and expiry;
- verification state of guardian authority/relationship at decision time;
- source of authority and any required second approver;
- revocation timestamp, actor, reason category and affected scope;
- provenance and immutable audit reference.

Do not store unnecessary copies of identity documents, custody orders, raw audio, transcript text, or detailed legal narratives in a consent row. Store controlled references to the authoritative record system where appropriate.

### 3.3 Consent states

- `not_configured`: district policy absent; fail closed.
- `notice_required`: required notice has not been delivered or acknowledged.
- `pending`: required affirmative decision is outstanding.
- `granted`: valid, current, purpose- and scope-specific permission exists.
- `denied`: permission was not granted; no recording/processing.
- `withdrawn`: permission was withdrawn; future use is blocked.
- `expired`: validity period ended; fresh authorization is required.
- `superseded`: replaced by a new policy or authority decision; historical receipt remains auditable.
- `not_required_approved_basis`: only available when qualified district counsel and policy owner have documented the precise legal/policy basis and scope. Never a generic bypass or a default.

A job is authorized only if the required consent state is valid at the time of the relevant action and the authority reference remains current.

### 3.4 Guardian and custody authority

- Use EduOS's authoritative guardian relationship and custody/authority state; do not accept a client-supplied claim that a person is a guardian.
- Only a verified person with current authority for the specific student and purpose may provide a required guardian decision.
- Custody restrictions, protective restrictions, revoked links, pending invitations, disputed authority, and unverified relationships block reliance on that person's consent.
- A change to guardian authority or custody status triggers immediate re-evaluation of outstanding and future jobs. A prior receipt cannot override a current restriction.
- Do not disclose the existence or details of a restricted recording or another guardian's decision to a person whose authority does not permit that disclosure.
- If guardians disagree, authority is disputed, or an order is unclear, the system must not choose a side. Pause the affected student workflow and route it to the district's authorized records/privacy process.
- Guardian authority does not automatically confer access to every audio file or transcript. Content access is separately authorized.

### 3.5 Student age and rights transitions

- District policy must define applicable age/rights thresholds and how changes in student status are recognized.
- When a learner obtains new rights under applicable law or district policy, the system must not continue relying solely on an earlier guardian decision for future recordings or new purposes.
- Re-consent or a new notice may be required; previously collected records are handled under the approved records policy and legal advice.
- Do not infer legal adulthood, emancipation, or rights status from age alone unless the district's approved rules explicitly define the decision.
- Rights-transition events must be auditable, scoped and propagated to pending jobs and access decisions.

### 3.6 Staff and adult participants

- Staff self-dictation is limited to the authenticated staff member's own speech and remains subject to district employment, notice, privacy and recording policies.
- A teacher's staff role is not authority to record learners or other staff.
- For multi-person recordings, every participant and any required guardian/representative must be handled under the approved purpose-specific policy before capture. If the client cannot establish that the requirements are satisfied, it must not record.
- No default permission is inferred from a staff meeting invitation, class roster, attendance, or device login.

## 4. Notice and affirmative action requirements

Before each capture, the user-facing notice must state, in accessible plain language:
- who is recording and which account/school context is active;
- the exact purpose and intended use;
- whether the recording includes the user's own voice only or other participants;
- who may process, review, correct, approve or receive the result;
- whether source audio is retained and for how long under the district's configured schedule;
- transcript retention and whether it may become an official record/caption;
- how to cancel, withdraw, request correction, or contact the district privacy/records owner;
- any required participant notices or consent status.

The capture control must require an explicit user action. No pre-checked consent box, bundled consent, or consent inferred from continuing to use EduOS. A recording indicator remains visible throughout capture; stop and cancel controls remain available.

The notice must be provided in accessible formats and supported languages selected by district policy. A translation of a notice is not legally approved merely because it is machine-translated.

## 5. Authorization gates across the lifecycle

Consent is not a one-time upload check. Re-evaluate the applicable policy and authority at each stage:

| Gate | Required checks | Fail-closed behavior |
|---|---|---|
| Before capture | Actor, purpose, jurisdiction profile, notice, participant scope, required consent, retention configured | Disable capture; explain policy/consent action needed without exposing restricted details |
| Before upload commit | Authenticated owner, job binding, limits, current policy, consent still valid | Reject upload or quarantine without processing |
| Before queue dispatch | Job state, consent/policy version, authority and retention still valid | Do not enqueue; cancel/expire job |
| Before worker reads audio | Signed one-job grant, current authorization, consent, source media access, legal restriction, expiry | Worker refuses access and records a content-free denial event |
| Before result commit | Job lease/current state, consent and policy still valid, no cancellation/withdrawal/hold conflict | Discard output or retain only as approved for incident/legal evidence |
| Before reviewer reads | Current reviewer scope, tenant/school/relationship, consent and delivery restrictions, legal hold | Deny content access and audit |
| Before edit/approval | Reviewer authority, version check, current policy, intended destination and audience | Reject transition |
| Before publication/delivery | Destination authorization, current consent/rights, policy version, retention and audience | Do not publish or issue a signed URL |
| During retention/deletion | Current schedule, hold, correction/rights state and deletion scope | Execute approved lifecycle; hold only the covered records |

All delivery paths—including direct API reads, downloads, signed URLs, previews, exports, background jobs, mobile clients and EDEN synchronization—must enforce the same current policy. UI hiding is not authorization.

## 6. Withdrawal, revocation and changed circumstances

### 6.1 Who may withdraw

Withdrawal is accepted from the person who gave the consent or a currently verified person with legal/policy authority to act for the subject, subject to applicable rights transitions and district rules. A staff member may stop their own capture immediately. A district records/privacy owner may apply an authorized restriction or suspend processing under documented policy.

### 6.2 Required system effects

When valid withdrawal or authority change is recorded:
1. Append a versioned, auditable withdrawal/restriction event; do not overwrite the historical receipt.
2. Block new captures and new jobs for the affected subject, purpose and scope.
3. Mark queued jobs for cancellation and ensure workers recheck before reading audio and before committing output.
4. Stop in-flight work where feasible; discard results that no longer have an approved processing basis, subject to a documented legal-hold or other lawful preservation requirement.
5. Block new reads, downloads, signed URL issuance, sharing, publication and export for the affected scope.
6. Invalidate or expire previously issued access grants/URLs where the storage platform supports it; otherwise use very short lifetimes and deny at the application delivery gateway.
7. Revoke access for changed guardians, staff, reviewers or school memberships using current relationship state.
8. Re-evaluate already-approved captions or transcripts. The district policy must define whether to unpublish, restrict, replace, or preserve an existing official record.
9. Notify only authorized actors with a generic status and a safe next step; do not disclose protected details.
10. Trigger the applicable deletion/retention workflow, unless a legal hold or approved records obligation requires preservation.

Withdrawal does not mean an immutable historical audit event is erased. Audit evidence must be content-minimized and retained only under its approved schedule. Do not promise deletion of copies already lawfully disclosed to recipients; the district must define recipient notification and downstream deletion obligations.

### 6.3 Withdrawal and legal hold

A legal hold is not consent and does not authorize new recording, transcription, publication or access. If a hold applies, preserve only the identified record scope, suspend deletion as required, and continue to block processing and access that are not separately authorized. The hold must have an owner, authority, scope, start date, review date and release event.

## 7. Data classification and retention schedule

The district must configure an approved retention schedule by jurisdiction, purpose and record class before the feature is enabled. This document intentionally specifies **no number of days or years**; inventing a duration would create a false legal or records-policy guarantee.

| Data class | Examples | Default handling | Retention owner |
|---|---|---|---|
| Raw source audio | Uploaded recording | Private, encrypted, quarantined until validated; no public URL | District records/privacy owner |
| Temporary processing material | Decoder temp files, chunks, scratch data | Ephemeral, isolated, aggressively cleaned after job completion/failure | Platform/security owner |
| Machine transcript draft | Unreviewed text/segments | Restricted, encrypted, visibly machine-generated; not an official record by default | Purpose owner |
| Reviewed transcript/caption | Human-corrected and approved result | Retain according to destination record class; may become an education/business record | Records owner |
| Published copy | Caption attached to lesson media or approved document | Governed by the destination record's retention and access rules; maintain provenance to source job | Destination record owner |
| Consent evidence | Notice version, affirmative choice, authority reference, withdrawal | Retain as minimum evidence under approved schedule; no unnecessary source content | Privacy/records owner |
| Security/access audit | Who accessed, changed, approved, exported, deleted or denied | Append-only, content-free; retention separately configured | Security/records owner |
| Legal-hold metadata | Hold scope, authority, owner, dates and release | Preserve for hold lifecycle and required evidence period | Legal/records owner |
| Backups/replicas | Encrypted backup copies and replicas | Document expiry, restore behavior and deletion tombstone replay | Infrastructure/records owner |

### 7.1 Retention configuration requirements

For each purpose and data class, the policy must specify:
- schedule identifier and version;
- jurisdiction and applicable record category;
- trigger event (capture, upload, job completion, approval, publication, withdrawal, or another approved event);
- retention period and unit, approved by the district records owner;
- disposition (delete, archive, transfer to official record system, or preserve);
- legal-hold interaction;
- backup/replica expiry and restore-time enforcement;
- owner, approval date, effective date and review date.

A missing schedule, unset trigger, or unknown record class means no capture/job creation. The system must not silently substitute an arbitrary default.

### 7.2 Separate audio from transcript retention

Audio and transcript do not automatically share a retention schedule. A district may determine that source audio should be deleted after review while an approved transcript/caption remains part of a separately governed record. That decision must be explicit and legally reviewed for the relevant purpose. Do not retain raw audio merely because the transcript exists, or delete an official transcript merely because source audio expires.

### 7.3 Temporary files and caches

- Temporary audio chunks and decoder scratch files are deleted after success, cancellation or failure, with bounded cleanup retries and inventory reconciliation.
- No raw audio/transcript in browser localStorage, IndexedDB, service-worker caches, client logs, crash reports, analytics, notification payloads or general support bundles.
- Any transient client buffer exists only for the active capture/upload session and is cleared on stop, cancel, navigation, timeout or app termination as technically feasible.
- No general search indexing or semantic embedding of audio/transcript content.
- No external telemetry or model training.

## 8. Deletion, correction, export and legal hold

### 8.1 Deletion lifecycle

Deletion is a governed lifecycle, not a direct client-side object delete.

Proposed states: `active` → `deletion_requested` → `deletion_approved` (where required) → `deletion_pending` → `deleted`; alternatively `held` when a valid legal hold applies.

The workflow must:
- verify the requester and authority for the affected record;
- classify source audio, temporary files, drafts, approved transcripts, published copies and derived artifacts independently;
- check legal holds, records schedules, student-rights status, transfer requirements and any applicable preservation obligations;
- restrict access while deletion is pending if policy requires;
- delete primary objects, derived files, temporary chunks and eligible replicas;
- expire signed URLs and storage credentials;
- record completion/failure for each storage target without logging content;
- retry safely and reconcile object inventory against authoritative metadata;
- reapply deletion tombstones and hold state after backup restore;
- preserve only the minimal content-free audit/tombstone evidence permitted by the approved schedule.

A failed deletion is an operational incident, not a silent success. Alert the named owner and keep the affected record in a restricted state until reconciled.

### 8.2 Correction and provenance

A person with appropriate authority may request correction of a transcript. Preserve the provenance of the machine draft and authorized human revisions according to the approved records policy. The correction workflow must not silently rewrite an official record or erase a required audit trail. The UI must distinguish machine output, reviewer edits and approved version.

### 8.3 Export and disclosure

Exports require a specific purpose, recipient, authority and current access decision. The export includes only approved data classes and the minimum necessary metadata. Record the actor, recipient class, scope, purpose, policy/consent version, timestamp and outcome. Never export raw audio or transcript content to an unapproved vendor or consumer AI account.

### 8.4 Legal holds

- A hold must be created by an authorized records/legal role with a documented authority and scope.
- A hold applies only to identified records/subjects/purposes and covered copies; no blanket indefinite hold.
- Hold creation, scope change, review, release and deletion resumption are audited.
- Hold access is not content access. A separate permission is required to read held audio/transcripts.
- Upon release, recalculate disposition using the current approved retention schedule; do not delete automatically without verifying other holds and record obligations.

## 9. Access control and separation of duties

Permission to manage a service is distinct from permission to access content.

| Role/capability | Policy management | Raw audio | Draft transcript | Approve/publish | Delete/hold |
|---|---:|---:|---:|---:|---:|
| Staff self-dictation owner | No | Own job only, if enabled | Own draft | Only permitted personal destination | Request own eligible deletion |
| Teacher submitting lesson media | No | Only source media already authorized | Only assigned review scope | Only if separately granted | Request, not override |
| Designated reviewer | No | Only if specifically necessary and granted | Assigned purpose/school scope | Only named destination | No |
| District policy administrator | Yes, scoped | No by default | No by default | No by default | Policy coordination only |
| Records/privacy owner | Retention/hold decisions | No by default; separate content grant | No by default; separate content grant | No by default | Authorized records disposition |
| IT/platform operator | Technical configuration | No | No | No | Infrastructure operations only |
| Speech worker/service identity | No | One authorized job while grant valid | Write one job result only | Never | Cleanup only within granted job/schedule |
| Security auditor | No | No by default | No by default | No | Read content-free audit evidence |

Final role mappings must use EduOS's existing authorization registry, district/school scope, and separation-of-duties model. Do not create broad "speech admin" privileges that combine policy, content reading and disposition.

Every sensitive read and lifecycle change must be auditable. Audit logs record actor/service, action, purpose, scope, job/record reference, policy and consent versions, timestamp, outcome and correlation ID. They do not include audio, transcript text, bearer tokens, signed URLs or raw file paths.

## 10. Policy versioning and jurisdiction profiles

- District policy is versioned and effective-dated. Each job records the policy version used at creation and re-evaluates current policy at later gates.
- A policy change cannot retroactively make an unauthorized recording authorized. It may require pausing pending work or obtaining new consent.
- A district operating in multiple states or jurisdictions must select the correct approved jurisdiction profile for the participants and recording context; a school address alone may not resolve every legal question.
- Where participant locations or governing rules are uncertain, block the affected multi-party capture until counsel/policy owner resolves the jurisdiction.
- Counsel must review applicable one-party/all-party recording rules, employee notice/consent, student privacy and education records, accessibility/accommodation, minors' rights, biometric definitions, records schedules, public-records obligations, deletion, legal holds, and cross-border or inter-district transfers where relevant.
- No legal rule is hard-coded based on an internet summary or assumed to be uniform across all 50 states and territories.

## 11. Implementation control requirements

The future implementation must:
- reference the authoritative EduOS consent/guardian/custody records rather than inventing a parallel guardian registry;
- use purpose-specific policy and consent receipts with immutable version/provenance;
- enforce forced RLS on tenant-owned metadata and use the non-owner, non-`BYPASSRLS` runtime role;
- use narrowly scoped service identities and one-job grants;
- check current consent and authority at capture, upload, dispatch, processing, review, publication and deletion;
- apply media delivery-time authorization and short-lived audience-bound URLs;
- use private encrypted object storage and the approved scanning/validation pipeline;
- keep audio and transcript content out of logs, telemetry, notifications, search and analytics;
- implement reliable cancellation, withdrawal propagation, cleanup, deletion reconciliation and backup restore behavior;
- make missing policy, missing retention, ambiguous authority, failed verification, stale policy and unavailable authorization services fail closed;
- preserve separation between policy configuration, content access, review/publication and records disposition.

Do not add schema, routes, UI or background workers until SPEECH-01 and SPEECH-08 receive the required design and policy approvals and the existing consent, custody, media and retention implementations have been inspected against current `main`.

## 12. Required acceptance and regression tests

| Scenario | Expected result |
|---|---|
| District has no speech policy | Capture/job creation blocked with safe `policy_not_configured` state |
| No retention schedule for purpose/data class | Capture/job creation blocked; no assumed default |
| General media release exists but no speech purpose authorization | Speech job blocked |
| Guardian invitation pending or relationship unverified | Cannot supply guardian consent |
| Custody restriction applies | Restricted person's consent/access rejected according to authoritative restriction |
| Guardian authority revoked after job queued | Worker refuses to read/process; job cancelled/restricted |
| Consent withdrawn during processing | Worker stops or discards result; no delivery/publication |
| Consent expires before transcript read | Content read and signed URL issuance denied |
| Student rights transition occurs | Old guardian receipt is re-evaluated; new authority/consent requirements enforced |
| Guardian dispute/unclear order | Affected workflow paused and routed to authorized district process |
| Staff attempts to record learner under self-dictation | Capture blocked |
| Teacher has class roster access but no recording authority | Learner/class recording blocked |
| User guesses another tenant's job ID | No existence disclosure; access denied and audited |
| IT operator attempts transcript read | Denied absent a separate narrowly scoped content grant |
| Reviewer permission revoked after draft created | Read/edit/approve denied on next request |
| Approved transcript destination has different retention class | Destination policy controls approved copy; source audio policy remains separate |
| Legal hold applies to audio but not unrelated jobs | Only covered record/copies preserved; other jobs follow their own policy |
| Hold released | Current schedule and all remaining holds re-evaluated before disposition |
| Deletion worker fails on one replica | Restricted pending state, alert and retry; no false deleted status |
| Backup restored after deletion | Tombstones/holds reapplied before service resumes |
| Signed URL issued before withdrawal | URL expiry bounded; delivery gateway blocks future reads and storage URL expires promptly |
| Transcript contains sensitive words | No content in logs, metrics, traces, notifications or analytics |
| Queue replays stale job after consent expiry | Rejected; no processing |
| District policy changes while job queued | Current policy re-evaluated; incompatible job paused/cancelled |
| Cross-school or cross-district reviewer | Denied unless explicit current scoped authorization exists |

Required integration tests run against real PostgreSQL as the non-owner runtime role. Include positive and negative cases for SELECT/INSERT/UPDATE/DELETE, joins, functions, object delivery, background workers, stale sessions, revoked guardians, changed custody, expired consent and legal holds.

## 13. Governance decisions and sign-off register

No recording may be enabled until these decisions are documented:

| Decision | Required approver | Evidence |
|---|---|---|
| Jurisdiction and recording-law matrix | Qualified district counsel | Written review by participant/context scenario |
| Purpose allowlist and pilot population | District policy owner | Approved purposes; initial staff self-dictation boundary |
| Employee notice and consent | HR/privacy/legal owners | Approved notice and affirmative action flow |
| Student/guardian consent and rights | Student privacy/records/legal owners | Verified authority rules, custody and age/rights transitions |
| Lesson-media participant scope | Curriculum/media owner and privacy/legal | Explicit capture/consent and recipient policy |
| Learner accommodation policy | Accessibility/student services and privacy/legal | Separate accommodation workflow and consent/authority |
| Retention schedules | District records officer | Approved schedule by purpose and data class |
| Legal holds and disposition | Legal/records owner | Hold authority, scope, review and release process |
| Content access matrix | Security/product owners | Role mapping and separation-of-duties tests |
| Deletion and backup behavior | Records/infrastructure owners | Object inventory, backup expiry, restore/tombstone test |
| Incident and notification process | Security/privacy owner | Runbook and escalation contacts |
| Policy review cadence | District governance owner | Named owner and review date |

## 14. SPEECH-08 exit criteria

SPEECH-08 is complete only when:
1. Qualified district counsel has reviewed the jurisdiction-specific recording and privacy questions.
2. District policy owners approve the purpose and participant matrix.
3. Employee and student/guardian notice and consent rules are approved for each permitted purpose.
4. Custody, guardian authority and student-rights transitions are mapped to existing authoritative EduOS records.
5. Retention schedules are approved for source audio, temporary data, drafts, approved transcripts, consent evidence, audit and backups.
6. Deletion, legal-hold, correction, export, withdrawal and downstream publication behavior are approved.
7. Role separation and content-access rules are approved.
8. Test cases and named owners are accepted before implementation.

**Decision:** PENDING — design proposal; no district legal/policy approval asserted.  
**Approvers / role / date:**  
**Approved jurisdictions and purposes:**  
**Retention schedule references:**  
**Exceptions, owner and expiry:**  

## 15. Relationship to SPEECH-01 and subsequent work

- **SPEECH-01:** merged architecture and threat model (PR #286). Defines the district-hosted service boundary and technical controls.
- **SPEECH-08:** this policy design. Must be approved before recording implementation.
- **SPEECH-02:** engine/hardware evaluation only after approved data-handling constraints; use synthetic audio first.
- **SPEECH-10:** language/accent accuracy thresholds; do not offer languages below the approved bar.
- **SPEECH-09:** human review/correction and approval workflow.
- **SPEECH-04/06:** staff dictation and teacher-made lesson captions after purpose-specific approvals.
- **SPEECH-05:** learner accommodation workflow only after separate rights, accessibility and consent approval.
- **SPEECH-03/07:** EDEN offline transcription and translation drafts remain deferred.

No implementation, audio capture, migration, consent form, retention duration, legal conclusion, or transcription engine is approved by this document.

## References

- `eduos/docs/SPEECH-SERVICE-ARCHITECTURE-2026-11-29.md` — SPEECH-01 district-hosted service architecture and threat model.
- `eduos/docs/BEST-PRACTICES-IMPLEMENTATION-ROADMAP-2026-11-29.md` — Phase 6 speech and accessibility work packages.
- `eduos/docs/HEALTH-OFFICE-ARCHITECTURE.md` — example of district-configured retention with no assumed legal default; speech remains a separate data domain.
- `docs/STUDENT-HISTORY-TIME-CAPSULE-PR-ROADMAP.md` — custody, consent, media lifecycle, retention and legal-hold design principles.
- `eduos/docs/security/district-governance-feature-acceptance.md` — governance acceptance criteria for consent, changed custody, retention, deletion and legal holds.
