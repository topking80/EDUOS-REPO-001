# APP-13 / DEV-01–03 — Local classroom and facilities equipment integration

**Status:** Proposed roadmap/ENG-04 scoping reference. No runtime adapter, live sensor, device access, new permissions, speech recording or hardware purchase is approved. APP-13 facilities and DEV-01–03 classroom device registry/control remain separate existing authority boundaries.

## Reference and decision

[Nathan's Home Assistant video](https://www.tiktok.com/@nathanbolda/video/7722211605764705550) describes a conversational layer above local device integration. Only the supplied caption was reviewed, not full playback, the installation or its cost claim. [Home Assistant Assist](https://www.home-assistant.io/voice_control/), [automation conditions](https://www.home-assistant.io/docs/automation/condition/) and [entity exposure guidance](https://www.home-assistant.io/voice_control/best_practices/) show why local operation and a narrow approved entity list matter. Adapt those principles, not home automation privileges, ambient microphones, cloud accounts or generic actions. No Home Assistant installation or external model required for the first slice.

## Classroom and school benefits

- A teacher sees the readiness of approved classroom displays, projectors, speakers and room lighting in their existing authorized classroom view. Show fresh, stale, unavailable and maintenance-needed status distinctly; disabled equipment must not be described as ready.
- Teachers can request a proposal for a classroom setup (for example, prepare a presentation with an approved display and volume setting). They preview the exact device and permitted setting, then personally use the normal current teacher control path. EDEN cannot silently pair a teacher, issue device commands or override an expired pairing. Physical controls remain available.
- A classroom may show separately approved room-level temperature, humidity, CO2 or equipment-status readings in an accessible dashboard. Show unit, observation time, health and calibration status. Room sensor readings are not proof of occupancy, pupil behavior, exposure, health/safety certification or HVAC safety. No microphone, camera, location, personally identifying or student-device telemetry.
- Facilities staff can use approved equipment readings and equipment-only energy readings to review maintenance needs. Review a work-order draft through the existing APP-13 workflow; no automatic creation, purchasing or work-order closure. The district can review only authorized school operations summaries, not individual classroom activity histories.

## Reuse existing authority, not a new hub in EdOS

| Existing surface | Boundary for this proposal |
|---|---|
| [DEV-01 registry API](../src/device-routes.js), [schema](../db/108_classroom_devices.sql), [capability list](../src/device-registry.js) | Principal requests/places devices in approved rooms; district IT approves/rejects devices and capabilities. A name, room location or existing capability is not a new grant. Do not scan networks, auto-enroll devices, add raw endpoints or expose device credentials. |
| [DEV-03 control API](../src/classroom-control-routes.js), [command schema](../db/110_classroom_commands.sql) | Existing teacher pairing, approved capability, per-request session/CSRF, server/device checks, command expiration (60-second collection window in db/110), result history. Do not add an EDEN service-account command path, direct Home Assistant calls, arbitrary scripts or blanket control. Teacher personally initiates exact existing command. |
| [SAFE-02 safety view](../src/safety-model.js), [integration test](../test/integration/safety-displays.test.js) | Existing alert takes precedence; teacher commands and check-in pause. No new integration for locks, student-device control, public address, emergency alerts, fire systems, ventilation controls, electrical safety circuits or safety interlocks. Never change lights/displays or queue a new setup during an active safety response. |
| [APP-13 facilities queue](../src/school-operations-routes.js) | Keep approved maintenance workflow, leaders and maintenance-role boundaries; no teacher authority to change another school's records. |
| [OPS-06 asset register](../src/school-asset-routes.js) | Non-classroom assets stay in OPS-06; controlled classroom devices stay in DEV-01. No second device/asset inventory or duplicate work-order system. |

An authorized school-owned adapter may eventually report bounded equipment-only state from an approved local source; source authentication, school/room/device binding, stale/outage states, sequence/deduplication, schema, unit normalization and independent postcondition must be separately specified and tested. No access to every entity, general device discovery, outbound service tunnel or Home Assistant administrator token. Verify existing endpoints and exact current runtime callers before implementation; references above are evidence of existing contracts, not verification of all physical integrations.

## Sequence of proposed PR slices (under existing roadmap IDs)

| Slice | Scope | Gate |
|---|---|---|
| A — APP-13 / DEV-01 requirements | Inventory current approved device classes, teachers' actual classroom views, maintenance roles and real gaps; classify read-only state vs manual teacher action. Design synthetic equipment/environment readings with explicit units, sample time, quality and stale/unknown status. | ENG-04 agreed scope and inspection of actual routes/grants/clients. No live sensors or new state. |
| B — local status model | Pure deterministic synthetic model for approved equipment observations, stale/unavailable and out-of-range readings, no occupancy, profiling or control. | Negative invalid unit/value, wrong device/school, duplicate/out-of-order, stale, missing and invalid adapter identity; verify no writes/network. |
| C — classroom view | Read-only teacher-visible status in their authorized classroom entry point; maintenance/principal scoped summaries in current workspaces. Show offline and status timestamps, keyboard and Flutter parity. | Existing room and device authorization, role/district/school negatives; synthetic browser and Flutter tests, axe, accessible unit labels; no device writes. |
| D — teacher setup preview | Teacher-controlled proposal for a single approved non-safety-critical display/projector/speaker setting via existing DEV-03 human flow. Preview and cancel; no agent dispatch, no command on review-only action. | Current teacher pairing, capability, expiry and role checks; require teacher action for each existing command. Active SafetyOS alert denies; no stale replay after all-clear. Verify final result, not queued status. Defer multi-device batching until independently justified. |
| E — facilities handoff | Authorized maintenance/principal reviews a reading-linked work-order draft or trend without creating duplicate records. | Existing human-controlled queue; no room-occupancy inference, no automatic execution. Negative roles, district boundaries and unresolved reading integrity. |
| F — private local adapter evaluation | Only after A–E and separate privacy/security/operations approval: isolated synthetic adapter, then a school-owned private test bench with independently authorized equipment, no broad control and no pupil data. | Local-only approved endpoints, strict read-only identity, separate credential store, timeout/byte limits, cancellation, no external network, measured stale data and recovery, physical override, verified emergency precedence. No actual school rollout from this plan. |

## Acceptance evidence (not executed in this PR)

1. Correct school, current room and approved device shows a verified fresh reading; another room/school/district or expired role never receives that reading.
2. Unknown units, invalid values, missing timestamp, stale/out-of-order observations and unavailable device show unavailable or invalid, never normal.
3. No real student/family/staff records or identifiers, occupancy inference, microphone/camera, device screen viewing or background tracking in adapter input/output/logs.
4. Teacher setup previews show exact target, capability and value; cancel/review alone does nothing. Foreign, unapproved, retired or unpaired devices are denied; no agent can issue arbitrary commands or widen capabilities.
5. Active safety alerts preempt ordinary control. No queued stale command after all-clear. Normal safety workflow remains usable with the equipment adapter absent or failed.
6. Result states distinguish proposed, issued, queued, applied, failed, unknown and cancelled as actually supported by the current source contracts. Acknowledgment or model claim is not proof of physical change. An unavailable physical postcondition remains unknown.
7. Work-order draft does not submit or close an item; authorized staff retain the existing route and review. No auto purchases or HVAC, access/security, alarm or other life-safety controls.
8. Both classroom and facilities surfaces verify their actual allowed role journey, denied role, accessible keyboard/focus/text controls, stale state and mobile layout. Trace exact revision and preserve independently checked results.

The user-facing first milestone is equipment readiness and environmental visibility, not a voice surveillance hub. Existing [AGENTS.md](../../AGENTS.md), [ENG-04](ENG-04-REQUIREMENTS.md), [agent supervision](ENG-06-AGENT-SUPERVISION.md), [evaluation](ENG-06-AGENT-EVALUATION.md) and SafetyOS controls remain governing. Cost, hardware compatibility, actual sensor availability and district requirements remain unverified.
