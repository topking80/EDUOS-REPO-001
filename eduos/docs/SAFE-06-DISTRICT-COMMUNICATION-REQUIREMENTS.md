# SAFE-06: district-wide and cross-school emergency communication (ENG-04 brief)

Status: **slices 1 and 2 merged (#552, #593) and their web and Flutter screens too (#607, #611, #612, #632); owner decisions B-E recorded below**. This brief follows `ENG-04-REQUIREMENTS.md` for backlog row 4.8, which remains Partial until full acceptance is complete.

## 1. Problem

- **Problem:** a district leader has no way to tell several schools at once that something is happening (a weather event, a threat near several campuses, a utility outage). Each school's incident is started separately by that school.
- **Users and context:** district schools only. Homeschool families and private schools are separate contexts and stay out unless the owner says otherwise.
- **Current behavior (read from `src/safety-routes.js` and `src/safety-model.js`):**
  - An incident belongs to exactly one school (`safety_incidents.school_id` is `NOT NULL`, `db/013`), and a school can have only one live incident at a time (`safety_incidents_live`).
  - `POST /api/safety/incidents` needs the `safety.initiate` permission; confirm and cancel use the same permission.
  - `GET /api/safety/status` already shows the superintendent every live incident in the district. A parent sees only schools where they have a child; everyone else sees their own school.
  - Families and students get generic text only (`audienceFor`, `incidentMessage`): the details stay inside EduOS.
  - Principal-and-superintendent weather prompts exist (`ACTIVE_ALERTS`), separate from incidents.
- **Desired outcome (to confirm):** an authorized district leader can send a short alert to the schools they choose, or all of them, and each school's staff, families and students see the same kind of generic message the school's own alert gives today. It can be cancelled, and it is audited.

## 2. Scope

- **In scope (proposed):** an alert sent by the district to a chosen list of schools in that district; the audience and wording per role; confirmation and cancel; audit; read access for the superintendent; the API and database. Screens are the owner's.
- **Out of scope:** a school's own incident flow (lockdown, reunification, roll call) and its rules; SRO assignment; any text outside the district; texting or calling people outside the app; location of any student or staff member.
- **Dependencies:** SAFE-01 to SAFE-05 (the existing school flow, `docs/SAFETY-ACCEPTANCE.md`); notification rules for safety text (no sensitive words in notifications).
- **Authority (to confirm):** who may send (superintendent only, or also a named district safety role), who may cancel (the sender, or any holder of the role), and whether a principal may send to another school (this brief assumes not).

## 3. Acceptance criteria (proposed, testable)

- **Happy path:** given the superintendent and three schools of one district, when they send an alert to two of them, then staff, families and students at those two see the generic message, and the third sees nothing.
- **Authorization:** only the confirmed senders can send or cancel; a school's principal cannot send to another school.
- **Negative cases:** another district's leader, a school's principal, a teacher, a parent and a student all get 403 on send and cancel; a school outside the sender's district is refused with 400 or 403, and no row for it is written; a family sees only alerts for schools where they have a child.
- **Failure and recovery:** a double click does not send twice; a partial failure leaves no school half-notified without a record; a cancel reaches every school the alert reached.
- **Data lifecycle:** the alert stores its text, schools, sender, times and cancel; no student names, no locations. Retention follows the safety-record rule (`records.safety.minimum_years`, FED-07) and a legal hold blocks deletion.
- **User experience:** web and Flutter full-screen state for every role at an alerted school, with the existing accessibility rules (focus, contrast, reduced motion).
- **Operations:** an audit event for send, cancel and each read of the alert list; notification text for families and staff with no sensitive words.

## 4. Safety and governance check

- RLS stays forced; a new table needs the `tenant_isolation` policy and restrictive role policies; grants only in `db/runtime_grants.template.sql`.
- Nothing here widens a school's boundary: an alert is a message to a school, and no school record leaves its school.
- No blocked capability is involved: no location, no tracking, no scoring. The alert must not name a student.
- Text is generic for families and students, as the school flow already does.

## 5. Verification

| Requirement | Evidence |
|---|---|
| Send and cancel by the right role | integration test as the runtime role: positive for the superintendent; negatives for each role above |
| School boundary | integration test across two districts and three schools |
| Generic text for families and students | unit test on the message builder, as `safety-model` has today |
| Audit and notification wording | integration test for audit rows; the existing notification word check |
| Web and Flutter | browser smoke with axe; a Dart test (owner) |

## 6. Ready-to-implement check

- [ ] The problem and desired outcome are clear: needs the owner to confirm section 1.
- [ ] Affected roles and authority are identified: not yet (section 8, questions 1 and 2).
- [ ] Scope, non-goals and dependencies are stated: proposed above.
- [ ] Acceptance criteria are testable: proposed above.
- [ ] Data lifecycle and governance are addressed: proposed above; retention needs a decision (question 5).
- [ ] Verification evidence is identified: yes.

## 7. What was not verified

- Which roles hold `safety.initiate` today was not traced for this brief.
- The current notification path for a school alert was not traced, so how a district alert would reuse it is open.

## 8. Questions for the owner

1. Who may send a district-wide alert: the superintendent only, or also a named district safety role? Who may cancel it?
2. May a principal alert another school (for example a neighbouring campus), or only their own?
3. What messages are allowed: free text, or a fixed list (for example weather, utility outage, secure-the-area), written once by the district?
4. Should a district alert replace or sit beside a school's own incident when a school already has one live?
5. How long is a district alert kept, and does it follow the safety-record minimum?
6. Should the alert also go to homeschool or private-school families who use the district's safety feed (this brief assumes no)?

## 9. Owner decisions (8 December 2026)

1. **Who may send and cancel:** both the superintendent and a named district safety role. Ownership follows the origin: an alert created at the district is owned by the district; an alert a school starts is owned by that school. The district also controls snow days and teacher in-service days.
2. **Cross-school alerts:** a school or district may send an administrative alert to other schools. It does not create a new alert at the receiving school; the receiving school keeps ownership of its own incidents.
3. **Messages:** a fixed list set by schools and the district, with defaults such as weather and intruder.
4. **Alongside a live school incident:** a district alert sits beside the school's incident and has to be cleared by the district.
5. **Retention and duration:** a weather alert follows the standard time periods that national weather alerts normally use.
6. **Homeschool and private-school families:** not included, unless the school declares that it follows that district's policy.

What these decisions change in the proposal above:

- Two kinds of record are now needed: an owned incident (district or school) and an administrative notice sent to other schools. A notice never creates an incident, never takes ownership and never changes the receiving school's one-live-incident rule (`safety_incidents_live`).
- Snow days and teacher in-service days are district-controlled calendar notices. They are not emergencies, and they need their own path with no lockdown wording.
- The message list is a fixed catalogue with a district default set and a school extension, so a school cannot send a free-text alert to families.
- A district alert that sits beside a school incident is cleared only by the district, so clearing it needs a district-only permission and a negative test for the school.
- Private and homeschool families reach the feed only through a declared "follows this district's policy" setting, which needs a place to store and review the declaration.

**Owner answers to B-E (8-11 December 2026):** principals add school messages and district leaders are notified without approval; the sender chooses weather expiry and it expires automatically; principals can send administrative notices to other schools in the same district; snow-day and in-service audiences are configured at setup and those notices appear in a separate calendar read with fixed kind colours (`snow_day` `#1E88E5`, `in_service` `#6B4EFF`). The seven-day weather-expiry cap is a conservative implementation choice for owner confirmation.

## 10. Slice 1 as built (9 December 2026)

Owner answers: the superintendent **and a named district safety lead** may send and clear; build now with defaults.

- **Safety lead:** the superintendent names a principal or vice principal (assumed: district IT and chief-of-staff roles hold no safety permission today). Naming and removing is superintendent-only (`db/282`).
- **Alert:** one of four fixed messages (weather, safety concern, utility outage, secure the area), to chosen schools or all, with a drill flag. Only the district clears it. It sits beside a school incident and never creates, changes or ends one.
- **Defaults:** a school sees the alert only if it is included; a parent sees it if a linked child is enrolled at an included school; a school sees no recipient list. Slice 2 adds automatic weather expiry.
- **Not built in slice 2:** screens (they came later, see Status), push/SMS delivery, the private-school declaration, or retention changes.

## 11. Slice 2 as built (December 2026)

- Principals and vice principals add and retire school-local fixed-code messages. Labels are short, student-name checked, and shown only to the school's principal and vice principal. Additions notify the superintendent and active named district safety leads through the existing in-app `notification_outbox` path. There is no approval gate.
- The API and database require the sender to supply a weather alert expiry strictly in the future and no more than seven days ahead. The later web send card sets weather alerts to expire automatically after six hours unless cleared earlier. It has no expiry picker. Expired alerts disappear from recipient reads, and a later start retires expired rows before the one-live check.
- Principals and vice principals send school-to-school administrative notices to one or more other schools in their district. Receiving schools see a generic notice; families and pupils also receive generic text. These rows do not touch `safety_incidents`; the sender school or district clears them.
- Superintendents set each notice kind's audience groups; the conservative default for in-service is staff only. District senders create snow-day or in-service notices for selected or all schools and cancel them. A separate `GET /api/district-calendar-notices` read returns fixed kind colours (`snow_day` `#1E88E5`, `in_service` `#6B4EFF`); it does not write `school_calendar_days`. Dates are checked against each target school's local date.
- Audit detail contains only record IDs or counts. This slice adds no screens, push/SMS delivery, private-school declaration, or retention changes are included.

**Slice 3 (notifications), built 19 December:** starting a district alert sends one neutral in-app notice to the active staff of each included school and, for a live alert, to guardians linked to a child there whose custody is not blocked. Assumed: a drill notifies staff only. The text carries no hazard, school or child ("Please check EduOS" / "Open EduOS for an important update."); the details stay in EduOS. Not built: notices when an alert is cleared, and snow-day or in-service notices to families (questions B to E).

**Slice 4 (calendar notices), built 19 December:** creating a snow-day or in-service notice sends one neutral in-app notice to the audience groups set for that kind (staff, families, students), at the chosen schools only, through `eduos_district_calendar_notice_recipients` (`db/331`). The text carries no kind, date or school ("Please check EduOS" / "Open EduOS to see a calendar update."). Assumed: the notice is sent once, on creation; a cancel sends nothing further. Still not built: push and SMS delivery, the private-school declaration, screens.

**Screens for calendar notices, built 27 December:** School notices (web and phone) lets the same senders post a notice for all schools or one, see what is posted for the coming year and cancel it. The superintendent sets who gets each kind there. Cancelling removes the notice; it doesn't tell people.

## 12. Owner-requested staff communication continuity (29 December 2026)

**Status: requirements only, implementation and release gated.** The school office or primary coordinator may be unavailable in an emergency. Authorized teachers must be able to communicate directly, share accountability reports and request help without every exchange depending on the office. The owner requested this continuity capability; no new permissions, live activation or operational policy are approved by this document.

### Outcome and boundaries

- Provide a staff-only, school-scoped communication and coordination surface on web and Flutter. Teachers can exchange approved, non-sensitive messages and request or acknowledge a classroom accountability report. A report is an explicit human submission, not a sensor or location inference.
- Authorized staff can consult the current school-approved procedure through existing plan authority. An authorized incident lead can review submitted aggregate accountability reports and their confirmation status; do not grant all staff blanket access to other classrooms' student records. The curriculum and attendance systems remain authoritative for their own records.
- The school or district defines and approves its human leadership continuity policy in advance. Staff communication never confers emergency-command authority, changes an incident, or bypasses existing approval steps. An unavailable coordinator does not automatically transfer authority to an arbitrary account or an agent.
- Evaluate existing EDEN school-local services as a continuity dependency when the internet is unavailable. Show honest pending, confirmed, failed, and unavailable states. Do not treat a send attempt as delivery, silently queue sensitive emergency commands, or replay stale incident instructions after reconnection.
- A fictional campus training view may illustrate report and acknowledgement states, using abstract synthetic classroom references only. No real school floor plans, access routes, shelter coordinates, live occupancy maps, security device information, student names, credentials, or sensitive emergency material in repository fixtures, shared screenshots, notifications, logs, or public assets. Actual approved plans remain in their existing access-controlled school workflow.
- No autonomous emergency dispatch, lockdown, evacuation, all-clear, hardware control, named-minor tracking, staff tracking, threat scoring, camera, provider calls, or external notifications in this slice. This is not a substitute for the school's approved emergency procedures.

### Reuse and dependency gates (ENG-04 / ENG-05)

1. SAFE-06 is the existing permanent communication ID (backlog row 4.8); reuse existing school notifications and authorization, rather than creating a parallel messaging system. Inspect `src/district-alert-routes.js`, `src/safety-routes.js` and existing communications before proposing implementation. Keep school incident ownership unchanged.
2. SAFE-01 room reporting and SAFE-10 plan review remain separate existing boundaries: `src/safety-room-routes.js`, `src/safety-plan-routes.js`, and their integration tests. Do not widen their projections in this requirements slice.
3. Before implementation, the district must approve the precise staff audience, allowed message vocabulary, human succession authority, report visibility, retention/legal-hold rules, and permitted EDEN offline behavior. These details require separate review; this brief is not that approval.
4. Any implementation must be a focused SAFE-06 PR with server authorization, non-owner FORCE RLS, least privilege, CSRF, account rate limits, neutral notices, web/Flutter tests, and a reviewed rollback/containment plan. Offline/target-host evidence is a separate acceptance gate. Existing push/SMS and private-school declaration decisions remain open.

### Proposed synthetic acceptance (not executed)

| Case | Required observable result | Evidence |
|---|---|---|
| Office unavailable | Two authorized same-school teachers exchange a permitted training message and acknowledge it without office participation. | Synthetic API, browser, Flutter |
| Accountability request | Explicit simulated response and aggregate counts are visible only to authorized recipients; missing responses are marked unknown, not safe. | Non-owner PostgreSQL role/scope test; client test |
| Unauthorized actor | Pupil, parent, another school/district, expired session or revoked staff membership cannot read or send; no sensitive payload is exposed. | Negative runtime-role and API tests |
| Human authority | A message or loss of coordinator availability cannot start, change or end an incident, transfer authority or actuate hardware. | Negative integration test |
| Connectivity failure | Synthetic loss of connectivity shows unavailable/unconfirmed delivery; reconnection cannot silently replay expired commands or duplicate messages. | Isolated EDEN rehearsal and fault tests |
| Accessibility and data lifecycle | Keyboard, screen reader, contrast and reduced-motion states work; audit and notification projections contain no sensitive details; retention and legal holds obey approved policy. | Browser/axe, Flutter and integration tests |

No tests, deployment, physical device, real school exercise or offline network validation have been performed for this proposed follow-up. SAFE-06 remains Partial; LIVE-01 remains HOLD. No pilot or production authorization.

### Office notices on approved TV consoles (proposed follow-up)

- During ordinary school operation, the authorized office can request a short, neutral on-screen notification bubble on the school's approved TV displays. Keep the current content readable; a bubble does not carry classroom reports, student details, emergency plans, locations, or private staff messages. Sensitive details stay in the existing authenticated staff application.
- Reuse the existing approved display/enrollment boundary. The current `clients/roku/README.md` describes a look-only Time Capsules channel; it does not establish a SafetyOS integration or permission to notify an arbitrary TV. Any future Roku/TV work must first establish a least-privilege, school-bound device identity and verify supported display behavior. No external casting or provider integration is approved here.
- SAFE-02 (`src/safety-model.js`, `docs/CLASSROOM-DEVICE-SAFETY.md`, `test/integration/safety-displays.test.js`) takes priority: ordinary bubbles cannot interrupt, override, illuminate, sound, or occupy a preempted display. Do not resume queued or expired bubbles after a disconnected or preempted period. Unknown safety state suppresses new notices; a bubble is never an emergency command or all-clear.
- Staff choose to send, subject to existing school authority and separate approval of audience, eligible device classes, wording and expiry policy. Use neutral preset messages, accessible contrast and readable text, no sound, flashing, personal identification, or remote control. Distinguish accepted from actually presented; no false receipt when a display is unavailable, and no silent fallback to external notifications.
- Proposed acceptance: synthetic ordinary-mode approved display renders one neutral bubble without disrupting content; duplicate or expired notice is not repeated; wrong-school or unapproved device cannot fetch it; unsafe/unavailable display state prevents ordinary bubbles; existing SAFE-02 behavior remains unchanged. Verify via device API and negative runtime-role tests, browser accessibility checks, Roku channel CI and an actual approved TV device before claiming support. A build artifact alone is not TV acceptance.

This is an extension of the SAFE-06 communication requirements, not a SAFE-02 implementation or a change to the current Roku channel. No TV notification has been sent or tested.

## 13. Reference review and a first notice-recovery test slice (29 December 2026)

**Research and test design only.** Reuse existing SAFE-06 behavior and section 12's human-led continuity requirements; no separate messaging platform, live provider, installation, dependency, route, permission or schema is approved by these references.

| Upstream reference | Useful pattern and EdOS disposition |
|---|---|
| [Playwright](https://github.com/microsoft/playwright) (Apache-2.0), [axe-core](https://github.com/dequelabs/axe-core) (MPL-2.0) | Extend the existing pinned browser/axe tests (`test/browser/app-smoke.test.js`, `dev/safety-smoke.mjs`) for failed reads, lost acknowledgements, recovery, focus and accessible status announcements; retain the Flutter widget suite. No new dependency or accessibility certification. |
| [WMO CAP Composer](https://github.com/wmo-raf/cap-composer) (MIT) | Human-reviewed structured notice composition, validation, version and expiry are useful reference patterns. Preserve the existing weather update/cancel checks in `test/integration/safety-nws.test.js`; no CAP publishing, new alert authority or external integration. |
| [Toxiproxy](https://github.com/Shopify/toxiproxy) (MIT) | Network fault simulation reference for local synthetic cases only. Use existing mocks first; the upstream proxy API is unauthenticated, so installation or isolated lab use requires separate review. No live network fault injection. |
| [Workbox](https://github.com/GoogleChrome/workbox) (MIT) | Shell-only offline fallback patterns. `public/app/sw.js` already excludes API/auth responses; keep alert and protected records uncached, no offline safety writes or reconnect replay. Do not replace the existing worker. |
| [i18next](https://github.com/i18next/i18next) (MIT) | Versioned, human-reviewed multilingual notice catalogue with an accessible original and fallback. Existing I18N-01 gates apply; do not introduce live translation, provider egress or message-delivery delay. |
| [OpenTelemetry JS](https://github.com/open-telemetry/opentelemetry-js) (Apache-2.0) | Learn from bounded service-health and delivery-status telemetry. Reuse the existing outbox and local metrics; `src/notify.js` / `src/notify-dispatch.js` already distinguish accepted, delivered, skipped, retry and failure. No external collector, sensitive payload, recipient data or identifier in telemetry. |
| [web-push](https://github.com/web-push-libs/web-push) (upstream package metadata currently MPL-2.0; verify pinned revision/terms) | Candidate reference for future standards-based neutral web notifications only after the owner resolves SAFE-06 provider, consent, retention, egress and device gates. Existing delivery adapters and privacy rules take precedence; no browser subscription or push send, and provider acceptance is not device delivery or human acknowledgement. |

### Candidate synthetic failure-recovery acceptance (not executed)

Current `mobile/flutter/lib/ui/screens/school_safety_notices_screen.dart:33–51` catches the API failure, shows a toast and clears its busy state; `mobile/flutter/lib/core/api_client.dart` can map timeouts to an offline-style error. Existing widget tests cover a successful send/clear, teacher read-only behavior and failed secondary read, but do not name a server-commit/response-loss case. `src/district-alert-routes.js:149–167` returns a new notice ID on successful submission; the existing send function (`db/296_safe06_communication.sql:152–160`) inserts a new notice per valid invocation. A lost acknowledgement could therefore leave a sender unsure whether another manual send duplicates it. This is a source-derived risk, not a reproduced runtime incident.

Proposed independent, test-only first slice: one fictional administrative notice, no emergency incident or external recipient, using existing browser and Flutter fixtures. Force an accepted-then-unavailable response and verify: no success/failure claim without evidence; accessible unconfirmed state; no automatic retries, offline queue, duplicate submission, or incident action. An authorized readback of the sender's existing notices is required before any deliberate retry; if the current limited projection cannot establish the outcome, keep it unconfirmed and refer to the authorized human workflow rather than inferring success or absence. Also test a definite rejection, pre-submit offline state, reconnect and lost readback, stale actor/school context, cross-tenant and unauthorized-role denial, and that all existing successful send/clear behavior is unchanged. Use independently reviewed synthetic fixtures and preserve the existing server permission, CSRF, RLS and audit contract; no real identifiers, school content, sensitive logs, live notification delivery or new authorization.

Any subsequent runtime change to the notice clients, response semantics or data model requires separate security/owner scope and an exact-head independent review. No test, device, restore, deployment, provider or actual emergency exercise was run here. SAFE-06 remains Partial; LIVE-01 remains HOLD.

**Client fix built 30 December 2026 (owner-approved, client only):** when a notice send gets no answer or a 5xx, web and phone show a persistent "Delivery uncertain" status, read the sent list again and keep Send off until the person chooses to continue. A matching sent row is not proof, because it carries only the message, time and number of schools. A failed readback says so and offers only another check. A 4xx stays a refusal. The status is kept in memory for that person and school: reloading the web page or restarting the phone app loses it. The server still inserts one notice per call, so a deliberate second send can duplicate. Tests: `test/web-school-notice-uncertain.test.js` and `mobile/flutter/test/school_safety_notices_test.dart`.
