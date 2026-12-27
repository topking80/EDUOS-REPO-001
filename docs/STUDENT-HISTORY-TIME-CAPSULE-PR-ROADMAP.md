# Student History & Time Capsule — PR Feature Roadmap

**Feature branch:** `feature/student-history-time-capsule`  
**Target:** `main`  
**Status:** Phase 1 documentation reconciliation, originally reviewed 2026-11-26 against `main` and merged PR history through #190 (rows TC-07–TC-13 updated with #191); J59 / AUD-02 acceptance evidence refreshed 2026-12-26 below. This register distinguishes shipped code from district configuration, operational readiness, and remaining product scope. A merged PR is not treated as full completion when its body leaves roadmap scope outstanding.

## Implementation status register

| Workstream | Status | Evidence and remaining scope |
|---|---|---|
| TC-01 — data model | **Complete** | #89 merged the mainline persistence foundation: history entries, revisions, attachments, capsule persistence, forced RLS and constrained grants. |
| TC-02 — guardian contributions | **Partial — text, family photos and plain-text documents implemented** | #90 merged moderated text contributions. #142 added private S3-compatible photo storage, ClamAV scanning, image re-encoding/metadata stripping, short-lived authorized reads and district quotas; #143 added guardian photo uploads to pending family contributions, reviewer visibility, approval publication and withdrawal/rejection cleanup. Merged #172 adds district-opt-in UTF-8 `.txt` uploads, ClamAV fail-closed scanning, private storage, reviewer/guardian access, forced attachment downloads, rejection/withdrawal cleanup and shared per-student quota accounting. Remaining: PDF/DOCX sanitization, video transcoding, production provider configuration and district operational verification. |
| TC-03 — teacher contributions | **Partial — text and secure photos implemented** | #93 merged school review and family approval, decision history and screens. Teacher-authored entries already use the shared MEDIA-01 photo upload pipeline (`POST /api/history/entries/:id/photos`), with ClamAV scanning, image re-encoding, district quotas, idempotency, and audience-checked reads; integration tests cover teacher upload and publication visibility. Remaining: teacher plain-text document uploads, video transcoding, district-configurable approver roles, teacher departure/reassignment workflow, and production provider/district verification. |
| TC-04 — portfolio/timeline | **Partial** | #94 merged the student/family portfolio, filters and pagination. The Flutter learner history groups by school year and requests paginated, filtered items; authorized photo retrieval has a client regression test. Full multimedia/document/video previews, accessible media verification and operational acceptance remain outstanding. |
| TC-05 — privacy and sharing | **Partial — substantially advanced** | #91 merged database-enforced relationship/audience privacy; #134 added custody restrictions, adult-student rights transitions, time-limited read-only guardian sharing grants, emergency access with review, access logs, and a documented threat model with unit/integration/browser checks. Safe export has a passing real-PostgreSQL synthetic suite (see dated evidence below); district privacy/legal review, operational controls and release gates remain. |
| TC-06 — lifelong access and transfer | **Partial — district-to-district transfer merged** | #146 (TC-06a, db/129) merged signed Ed25519 transfer packages sent by the records office with family consent for family/portfolio items; #147 (TC-06b, db/130) merged receiving-district checking, matching and item-by-item acceptance. TC-06c adds opt-in online delivery between districts in the same EduOS deployment; the receiving district still checks and accepts the package. Not yet built: the student's own lifelong copy after leaving school or graduating (verified identity, audit trail). |
| TC-07 — milestone releases | **Partial** | #96 merged capsule creation/sealing/consent/date-or-milestone release. Legal holds block release (#149, TC-08); capsule photos merged in #144 (MEDIA-03). Flutter tests cover family draft creation, owner sealing and principal milestone confirmation. Remaining acceptance includes full notification and export journeys, video, student/teacher capsule-creation screens and operational verification. |
| TC-08 — archival storage/capacity | **Partial — merged in #149 (migration 132)** | History photo rows readable by the runtime role only through checked functions (PR #71 finding 4), checksums on upload, scheduled integrity verification with superintendent alerts and recovery logging, in-place move to an instant-read archive class (re-verified), legal holds (block deletion, photo release and capsule release), per-school capacity reporting without names, restore-drill procedure (`eduos/docs/HISTORY-PRESERVATION.md`). Atomic quotas were already on main (MEDIA-01). Remaining: retention-period review/deletion workflow (needs the district's records-schedule decisions), deduplication, video/documents. |
| TC-09 — voluntary donations | **Partial — merged in #152 (migration 135); recurring gifts in TC-13** | Sandbox-only one-time gifts through the district payment setup, off by default; adults only, never students; plain numbered acknowledgements with no tax claim and optional district tax wording (default off); fee disclosure; no link to storage or student access. Recurring gifts are TC-13. Real-processor checkout not built. See `eduos/docs/HISTORY-DONATIONS.md`. |
| TC-10 — donation accounting | **Partial — merged in #153 (migration 136)** | Append-only ledger (gift, fee, refund lines) with backfill; sandbox refunds with plain refund notices; reconciliation of gift records against the ledger with kept sign-offs; superintendent-named finance reviewers; nobody refunds their own gift and a refunder can't sign off that period. Processor settlement import waits for a real processor. |
| TC-11 — family storage dashboard | **Partial — merged in #150 (migration 134)** | Student and linked-guardian view (custody restrictions and a student holding their own rights respected) of the district's photo limit, real usage, items by status, the guardian's own contributions, capsules, the records schedule and the export link, with plain guidance. Says donations never change storage. Web and native Flutter dashboard implemented; Flutter has synthetic student-scoped requests, usage/limits, unavailable-state, records-schedule and donation-separation checks. Real-device and operational acceptance remain. |
| TC-12 — district preservation fund | **Partial — merged in #154 and #158 (migrations 137, 138)** | Fund off by default; gifts closed (DB-enforced) until legal, finance and governance approvals are documented; district purpose, eligible categories (district-wide only, never student quota), allocation rules, governance and refund disclosures; restricted (school) and unrestricted sources; requests need 2+ approvals from others with no-conflict attestations; payment recorded by someone other than the requester to an append-only fund ledger; separate pauses; family totals only when published and above a donor threshold. Ledger/sandbox only. See `eduos/docs/PRESERVATION-FUND.md`. Payments need the school's principal plus two district administrators (3 approvals, all required, each with a no-conflict declaration); published totals appear as a footnote on student grade cards (aggregate, thresholded, district can turn off). |
| TC-13 — donation decisions | **Partial — #159 (migrations 139, 140), landed on main by #191** | Recurring gifts: donors choose once, monthly or yearly; sandbox only; every charge is its own gift, acknowledgement and ledger entry; donor cancels any time; charges wait while gifts, recurring gifts or collection are off; missed dates not made up; three declines stop a schedule; district can turn recurring off (on by default). Finance reviewers: the district account (superintendent) plus school secretaries the superintendent designates (new `school_secretary` role, school-scoped, web only); separation of duties unchanged. See `eduos/docs/HISTORY-DONATIONS.md`. |

**Prior implementation reconciliation (2026-11-26):** PR #172 merged guardian UTF-8 plain-text document uploads; PR #188 merged TC-03 teacher photo documentation reconciliation. Guardian plain-text documents are implemented; teacher-authored document uploads are not. Guardian photos and documents share district quota accounting. PDF/DOCX sanitization and safe video processing remain outstanding. TC-05 remains subject to district privacy/legal review, and the threat model is updated alongside this register.

**Important validation boundary:** merged code is not proof of production readiness. Photo and guardian `.txt` document uploads remain unavailable in a district until private S3-compatible storage and ClamAV are configured and the superintendent enables the relevant district policy. Teacher photo support uses the same private media pipeline and requires its operational prerequisites. PDF/DOCX uploads remain unsupported until an active-content sanitizer is independently validated; video requires safe transcoding. District policy, legal/records review, production provider configuration and operational verification remain release gates.

## Dated main acceptance evidence — J59 / AUD-02 (2026-12-26)

The successful [main CI run 51985560060](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51985560060) was bound to `9d94c9b77f6e9ebb0a8ee3f31146031db6882e66`. The named synthetic suites below actually passed in that run; this is not a new execution or production verification. The current review baseline is `0b0215836aa25b1458caf9f7db3dea9a789f0aec`: the compare from the cited main run shows no changed history/Time Capsule/family-storage paths, but shared application code has changed and fresh main CI is pending.

| Workstream | Actual evidence in the cited run |
|---|---|
| TC-02, TC-03 | [PostgreSQL shard 1](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51985560060/job/160731698155): TC-02 approval, TC-03 teacher/school/family and MEDIA-02 family photos; [shard 2](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51985560060/job/160731698199): guardian contributions; [shard 3](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51985560060/job/160731698397): MEDIA-01 history photos. |
| TC-04, TC-05, TC-06 | Shard 3: portfolio and TC-06a transfer packages; shard 2: privacy and TC-06b receiving transfers; [shard 4](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51985560060/job/160731698158): safe export, TC-06c online delivery and relationship isolation. |
| TC-07, TC-08 | Shard 1: capsule lifecycle and preservation; shard 2: MEDIA-03 capsule photos. |
| TC-09–TC-13 | Shard 3: donation and preservation-fund suites; shard 1: donation accounting; shard 2: family storage dashboard and recurring gifts. These are synthetic accounting/sandbox checks, not real processor verification. |
| Flutter | [Flutter job](https://github.com/topking80/EDUOS-REPO-001/actions/runs/51985560060/job/160731698257): `time_capsule_test.dart` family invitations/draft, owner sealing, learner grouping/filter/paging, teacher contribution, principal milestone/review, family storage usage and unavailable response, tablet layout, and photo URL session isolation. Widget/API fixtures are not physical-device evidence. |

All twelve TC-02–TC-13 rows remain **Partial**. Operational media configuration, provider/staging/hardware evidence, district retention/legal decisions, consent and transfer authority, and real payment/financial approvals remain outside this review. No new configuration, data access, payment, consent or retention policy is authorized by this reconciliation.

## Product intent

Provide a durable, permission-governed student history that can preserve selected school records, family contributions, teacher-approved artifacts, and a student portfolio across school years, graduation, and eligible school transfers. Families may voluntarily support preservation costs, while districts retain control of educational records, retention, access, and per-student storage policy.

## Non-negotiable product and governance rules

- **District policy controls capacity.** Districts configure per-student limits for media size/type, media counts, document counts, total storage, retention, and permitted formats. These limits are independent of donations.
- **Donations never buy storage or privileges.** A contribution cannot increase a student's quota, bypass moderation, alter access, accelerate release, or affect educational services.
- **Voluntary and non-coercive.** No student or family is required to donate. No donor leaderboard, public donor status, or student-facing fundraising pressure.
- **Separate educational records from family memories.** Classify official records, teacher-created artifacts, family-submitted items, and student portfolio content separately, with distinct ownership, retention, export, and deletion rules.
- **Least-privilege access.** Enforce district, school, class, student, guardian, teacher, records-staff, and finance permissions server-side. Never rely on UI hiding as authorization.
- **Consent and custody are explicit.** Verify guardian relationships and authority; support custody restrictions, revoked consent, student age/rights transitions, and district-defined rules.
- **Audit sensitive actions.** Record access grants, approvals, denials, exports, releases, retention changes, deletion, and financial ledger events in tamper-evident audit history.
- **District rules prevail.** Legal holds, records schedules, public-records obligations, student privacy laws, and district transfer/retention rules must be honored. Do not promise perpetual retention where policy or law prohibits it.
- **Secure media lifecycle.** Use private object storage, short-lived authorized access, malware/content validation, metadata minimization, encryption, lifecycle policies, and recoverable deletion where required.
- **Finance is segregated.** Donation processing and accounting must not expose educational records to finance roles or allow finance actions to modify student records.

## PR sequence

### TC-01 — Student history and Time Capsule data model
**Goal:** Establish the canonical, tenant-scoped data model and migration foundation.

Scope:
- Model student history containers, timeline entries, artifact metadata, artifact classifications, source/provenance, school-year associations, retention state, and storage accounting.
- Link records to stable internal student identities while preserving district/tenant boundaries and source-system identifiers only where needed.
- Define lifecycle states (draft, submitted, approved, published, restricted, archived, pending deletion, deleted) and immutable provenance/audit references.
- Add migrations, indexes, constraints, tenant-aware access patterns, and seed/test fixtures.
- Keep binary media in object storage; database stores metadata and opaque object references only.

Acceptance:
- Migrations are reversible or have documented safe-forward recovery.
- Cross-tenant references and invalid lifecycle transitions are rejected.
- Database constraints enforce required ownership, classification, and provenance.
- Tests cover tenant isolation, duplicate/idempotent creation, and lifecycle transitions.

Dependencies: None. This is the foundation for TC-02 through TC-12.

### TC-02 — Parent and guardian contributions
**Goal:** Allow authorized guardians to submit family memories and approved supporting materials.

Scope:
- Verify guardian relationship and authority before submission.
- Support text, documents, photos, and permitted video metadata/upload flows.
- Capture submitter, relationship, consent, date/context, visibility preference, and provenance.
- Enforce district file-type, size, count, quota, and retention rules before accepting uploads.
- Provide submission status and withdrawal requests subject to records/legal retention rules.

Acceptance:
- Unauthorized, unverified, or restricted guardians cannot submit or view student content.
- Upload validation is server-side and uses safe signed upload/download flows.
- Contributions enter a review state and are not automatically published.
- Duplicate requests and upload retries are idempotent.

Dependencies: TC-01.

### TC-03 — Teacher contributions and approvals
**Goal:** Enable staff to add school artifacts with controlled review and publication.

Scope:
- Teacher submissions tied to authorized school/class/student assignments.
- Approval queues and configurable approver roles; separation of submitter and approver where policy requires.
- Review, reject, request changes, redact, restrict, and publish actions with reason codes.
- Record academic context and provenance without creating an unofficial gradebook or replacing SIS records.
- Escalation and reassignment for staff departure or role changes.

Acceptance:
- Teachers can contribute only for students within their authorized scope.
- Self-approval is prevented when required by district policy.
- Every decision is auditable and publication is permission-checked.
- Official record designation is restricted to authorized records personnel and approved workflows.

Dependencies: TC-01; TC-05 authorization contracts must be applied.

### TC-04 — Student portfolio and multimedia timeline
**Goal:** Present approved student history as an accessible, chronological portfolio.

Scope:
- Timeline grouped by school year, milestone, and artifact type.
- Responsive media/document previews, captions, dates, source attribution, and accessibility metadata.
- Student-facing and family-facing views filtered by audience permissions.
- Search/filter and pagination that respect tenant and record-level permissions.
- Accessible controls, keyboard navigation, captions/transcripts where available, and reduced-motion support.

Acceptance:
- Only approved and authorized artifacts appear.
- Private/restricted items are not exposed through search, APIs, thumbnails, or cached responses.
- Timeline is usable on mobile and with assistive technology.
- Large histories are paginated and do not load all media eagerly.

Dependencies: TC-01, TC-02, TC-03, TC-05.

### TC-05 — Privacy, permissions, and sharing
**Goal:** Implement the security and privacy control plane for the entire feature.

Scope:
- Role/relationship-based authorization combining tenant, school, student, record classification, guardian authority, and consent.
- Explicit sharing grants with audience, scope, expiry, revocation, and audit history.
- Custody restrictions, disputed guardianship, student rights transitions, staff offboarding, and emergency access procedures.
- Safe export and access logging; no public-by-default links.
- Data minimization, encryption, retention/deletion controls, and privacy review for analytics/telemetry.
- Threat model and tests for IDOR/BOLA, privilege escalation, cross-tenant access, signed URL leakage, cache poisoning, and bulk export abuse.

Acceptance:
- Deny-by-default authorization is enforced at every API/storage boundary.
- Revocation takes effect promptly, including for previously issued access paths to the extent technically controllable.
- Automated tests prove cross-tenant and cross-student access is denied.
- Security review documents residual risks and operational controls.

Dependencies: TC-01. This PR is a release gate for all externally accessible contribution, timeline, sharing, and export features.

### TC-06 — Lifelong access and school-transfer continuity
**Goal:** Preserve eligible history across school transitions without bypassing district authority.

Scope:
- Stable student identity resolution and duplicate/merge review workflow.
- Transfer packages containing only eligible records and artifacts, with provenance and consent/authority checks.
- Receiving-district acceptance and mapping; maintain source district ownership and record-origin metadata.
- Family continuity view for records the family is authorized to retain/access.
- Handle district departure, school closure, student identity conflicts, and unsupported receiving systems.

Acceptance:
- No cross-district disclosure occurs without a valid transfer basis and required authorization.
- Source and destination district policies are respected; records are not silently reclassified.
- Transfer is idempotent, auditable, and supports reconciliation of rejected/partial items.
- Family access does not imply ownership or override official-record retention restrictions.

Dependencies: TC-01, TC-05.

### TC-07 — Graduation and milestone releases
**Goal:** Release eligible artifacts at configured milestones under district policy and consent.

Scope:
- Configurable events such as grade transitions, graduation, and district-defined milestones.
- Release eligibility rules by artifact classification, consent, legal hold, retention status, and audience.
- Preview/notification, scheduled release, cancellation, and manual records-office review.
- Family/student export options for eligible content with audit receipts.

Acceptance:
- No release occurs solely because a date or milestone is reached when required approvals/consents are absent.
- Legal holds and restricted records block release.
- Release jobs are idempotent, observable, and auditable.
- District policy can disable or narrow milestone releases.

Dependencies: TC-01, TC-05, TC-06.

### TC-08 — Archival storage and capacity optimization
**Goal:** Reduce long-term preservation cost while protecting integrity and recoverability.

Scope:
- District-defined per-student capacity and media/document limits; quotas are enforced independently of donation status.
- Tiered storage lifecycle, deduplication where legally and technically safe, compression/transcoding, checksums, and integrity verification.
- Retention schedules, legal holds, deletion workflows, restore procedures, and backup/replication policy.
- Capacity reporting and alerts for district administrators; avoid exposing other students' data.
- No automatic quality reduction or deletion without district policy and required notice/approval.

Acceptance:
- Quotas are checked atomically to prevent concurrent-upload overrun.
- Storage transitions preserve checksums, provenance, permissions, and retrieval.
- Restore drills and integrity tests are documented.
- Donations cannot change quota, retention, media limits, or service priority.

Dependencies: TC-01, TC-05. Coordinate with infrastructure/storage owners before production rollout.

### TC-09 — Voluntary family donations and recurring contributions
**Goal:** Offer an optional way for families/community supporters to contribute to preservation costs.

Scope:
- Clear voluntary donation flow with one-time and recurring options where supported.
- Plain-language purpose, recipient/fund designation, cancellation, refund/contact information, and fee disclosure.
- No donation prompts tied to student grades, access, teacher decisions, or required school interactions.
- Secure payment-provider integration using tokenized provider flows; do not store card/bank credentials.
- Donor identity and payment data segregated from student portfolio access.

Acceptance:
- Core student history functionality remains available without donating.
- Donation amount/status cannot affect student storage quota or access.
- Recurring authorization, cancellation, failed payment, refund, and webhook replay are handled safely.
- No payment details are stored in EDUOS application tables beyond provider references and necessary accounting metadata.

Dependencies: TC-01; coordinate TC-10 and TC-12 before enabling collection.

### TC-10 — Donation accounting, receipts, and transparency
**Goal:** Provide auditable financial records and clear use-of-funds reporting.

Scope:
- Append-only donation ledger with provider transaction references, gross amount, fees, net amount, currency, fund designation, refund/chargeback status, and timestamps.
- Receipts and donor history with privacy-conscious delivery.
- Reconciliation against payment provider reports; idempotent webhook processing and exception queue.
- Role separation for finance staff; no access to student artifacts unless separately authorized for a legitimate purpose.
- Public/district-level aggregate reporting with privacy thresholds; no student-level donor disclosure.

Acceptance:
- Ledger balances reconcile to provider settlements and refunds.
- Duplicate/out-of-order webhooks do not duplicate financial entries.
- Corrections use compensating entries, not destructive edits.
- Receipts and reports clearly distinguish donations from fees and avoid unsupported tax-deductibility claims.

Dependencies: TC-09, TC-12.

### TC-11 — Family storage dashboard
**Goal:** Explain preservation status and district-set capacity to families without selling quota upgrades.

Scope:
- Show student storage usage, permitted media/document limits, accepted/pending/rejected items, and retention/release status.
- Explain district-defined limits and provide guidance for supported formats/size reduction.
- Show donation history separately from storage usage and explicitly state that donations do not increase storage.
- Offer family export/access tools only for eligible records.

Acceptance:
- Usage reflects authoritative server accounting and updates safely after uploads/deletions/transcodes.
- Dashboard does not offer paid quota upgrades or imply donations change limits.
- Families see only students for whom they have current authorization.
- No sensitive internal storage paths or other students' usage is exposed.

Dependencies: TC-01, TC-02, TC-05, TC-08; donation history integration after TC-09/TC-10.

### TC-12 — District community preservation fund
**Goal:** Govern pooled voluntary contributions for district-wide preservation costs.

Scope:
- District-configured fund purpose, eligible expenses, allocation rules, approval thresholds, and governance disclosures.
- Separate fund ledger/accounting dimensions from individual family donations and student records.
- Budget, disbursement, balance, and aggregate impact reporting with audit trail.
- Conflict-of-interest controls, restricted fund handling, refund/return policy, and periodic reconciliation.
- District-level controls to pause collection or disbursement.

Acceptance:
- Funds cannot be allocated to purchase individual student quota or preferential access.
- Disbursements require authorized approvals and are traceable to documented eligible expenses.
- Financial reporting is transparent while protecting donor and student privacy.
- Collection remains disabled until legal, finance, and district governance approvals are documented.

Dependencies: TC-09, TC-10; TC-08 provides the preservation-cost model.

## Suggested delivery gates

1. **Foundation:** TC-01.
2. **Controlled contributions:** TC-02 and TC-03, with TC-05 authorization requirements implemented before exposure.
3. **Experience:** TC-04.
4. **Continuity and release:** TC-06 and TC-07.
5. **Preservation operations:** TC-08.
6. **Financial safeguards:** TC-09 and TC-10.
7. **Family transparency and district governance:** TC-11 and TC-12.

The sequence is a dependency guide, not permission to defer security. TC-05's deny-by-default controls and threat-model requirements must be built into earlier PRs and completed before any production exposure.

## Definition of done for every implementation PR

- Tests cover success, failure, authorization boundaries, tenant isolation, retries/idempotency, and relevant lifecycle edges.
- Database migrations and rollback/recovery notes are included.
- API contracts, permissions, retention behavior, and operational configuration are documented.
- No secrets, payment credentials, or student media are logged.
- CI, lint, type checks, relevant integration tests, and security scans pass; failures are investigated and fixed rather than waived.
- Changes are reviewed against district policy and applicable student-record/privacy obligations before release.
