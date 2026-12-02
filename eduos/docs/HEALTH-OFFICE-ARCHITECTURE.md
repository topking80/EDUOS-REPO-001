# Health Office architecture and threat model (HO-00)

Status: **approved 2026-11-28**, with the six decisions below taken as proposed. HO-01 is built (see the HO-01 section). Nothing in it is a legal or compliance conclusion. State law, district policy and counsel decide what a school health record must hold, who may see it and how long it is kept. The design leaves those choices to district settings and records the evidence for review.

## Why this comes first

The November audit (`docs/PRINCIPAL-VICE-PRINCIPAL-NURSE-APPS-AUDIT.md`) found:
- the nurse app is an operations queue only;
- the generic queue already refuses clinical text (`sensitive_notes_not_supported_use_approved_student_health_or_counseling_system`);
- clinical records need their own architecture, authorization, emergency access, audit, consent and retention, approved before any are stored.

This document is that proposal. The slices that build it (HO-01 onwards) start only after it's approved.

What exists today and stays as it is:
- **The health-office operations queue** (`school-operations-routes.js`, the `health_office` domain): supplies, screening logistics and room coverage, with no student health details.
- **Sports physical clearance dates** (db/154), which nurses and athletic staff already record.
- **Accommodations** (db/014): extra time and read-aloud. They're teaching supports, not health records, and stay there.

## Principles

1. **Clinical records are a separate class of data.** They get their own tables (`ho_*`), their own row-security predicates and their own grants. No existing table gains health columns. No generic queue, message, notification, export, search index, AI prompt or analytics job reads them.
2. **Need to know, by layer.** Most people who need to act on a health fact need only what to do, not why. The record is split so each role sees the narrowest layer that lets them act (see the data classes below).
3. **School-scoped, like the rest of EduOS.** A school nurse works at their own school. District roles see counts, never records, with small cells suppressed. Cross-school access exists only when a student is enrolled at both schools, or is moving with an approved transfer.
4. **Every read of a clinical record is audited, not just every write.** The audit names who, what, when and why, never the clinical content.
5. **Emergencies are never blocked.** When the nurse isn't there, the people responsible for a child can open the emergency card at once ("break glass"). It's time-limited, audited and reviewed afterwards.
6. **Families are in the loop.** Guardians see their own child's record, consent to what staff may see, and are told about visits. Custody restrictions apply.
7. **Nothing clinical leaves the device or the district by accident.**
   - Notifications and push messages say "health office update" and nothing more.
   - The app never caches clinical records or queues clinical writes offline.
   - No third party receives health data.
8. **The four blocked capabilities stay blocked.** There's no predictive health scoring, risk profiling or behavioural analytics of a learner. Counts are descriptive only.

## Data classes

| Class | What | Who reads it | Who writes it |
|---|---|---|---|
| **H1 Clinical record** | Visits (reason, assessment, care given, outcome); medication orders and the administration log; immunizations; screenings; care-plan full text; clinical attachments | The school's nurses. Guardians see their own child's record, through the family view, with nurse-only notes excluded | Nurses at that school |
| **H2 Action card** | For a learner with a care plan: the condition's **plain name**, what to do, where the medicine is, who to call. Written for a non-clinician | Teachers of the learner's active courses; the principal and VP; staff leading a SafetyOS incident; the learner's guardians; the learner (district setting) | The nurse writes it; a guardian approves sharing it with staff |
| **H3 Status signal** | Where the learner is right now: in the health office since 10:12, returned to class, sent home, with no reason | The teacher whose class the learner is due in now; attendance staff; the principal and VP | Set by the visit workflow |
| **H4 Counts** | Visits per day, care plans by broad category, immunization compliance rates; cells under 5 suppressed | The principal, the superintendent and district health coordinators | Computed, never stored per learner |

Roles with **no** access to H1 or H2:
- the Chief of Staff (closed out, as with every table);
- IT admin;
- counsellors, who have their own records;
- coaches, beyond the existing physical clearance;
- librarians, lunch staff, maintenance and drivers. A driver's need for, say, a seizure plan on the bus is an open question below; the default is no.
- LTI tools, integrations and vendors;
- Christie and every other AI feature.

An SRO sees an H2 card only through break-glass during an incident they're assigned to.

## Model (indicative; each slice finalises its own)

- `ho_settings` (district): retention per record type; whether learners see their own action card; whether guardians must approve staff sharing (default **yes**); visit-notification policy; the break-glass window (default 30 minutes).
- `ho_visits`: student, school, nurse, `arrived_at`, reason category (a district-configurable list, not free text), assessment (`text`, nurse-only), care given, outcome (`returned_to_class` / `sent_home` / `emergency_services` / `other`), `left_at`, guardian notified at, and whether a return-to-class note was sent.
- `ho_care_plans`: student, type (allergy, asthma, diabetes, seizure, other, from a district list), status (`draft` / `active` / `retired`), clinical text (H1), action-card text (H2), guardian approval for staff sharing (who and when), review-by date, and an attachment ref (the prescriber's document, through media storage with ClamAV).
- `ho_medication_orders` and `ho_medication_doses`, with the order's source document, guardian authorization, self-carry authorization, and each dose as given, refused, missed or late. Controlled-substance counts get a second staff witness.
- `ho_immunizations` and `ho_screenings`: kind, date, source (record or guardian-reported), result category. An exemption is recorded only as `medical` or `non_medical` (district setting); **the reason for a non-medical exemption is not stored**.
- `ho_access_grants` (break-glass): who, which learner, the reason (3–200 characters), opened, expires, and reviewed by the nurse or principal.
- `ho_read_log`: append-only, one row per H1 or H2 read (user, role, learner, record type, record id, reason when break-glass). Written by the definer functions that serve reads, so a read can't happen without its log row.

## Row security

Every `ho_*` table has:
- `ENABLE` and `FORCE ROW LEVEL SECURITY`;
- `tenant_isolation`;
- `no_chief_of_staff`;
- restrictive policies built from three definers:
  - **`eduos_ho_nurse_of(student)`:** the caller's role is `nurse` and their selected school is a school where the learner is actively enrolled.
  - **`eduos_ho_guardian_of(student)`:** an active `student_user_links` row (parent or guardian) and no active `student_custody_restrictions` row for that user and learner.
  - **`eduos_ho_card_reader_of(student)`:** a teacher of an active course enrollment, the principal or VP of the learner's school, an active break-glass grant for the caller, or the learner themselves when the district allows it. This covers **H2 columns only**: H2 is served through a definer view that returns the action-card fields and never the H1 columns.
- **Column grants as well as rows.** The runtime role has no direct SELECT on H1 text columns. They're read only through `SECURITY DEFINER` functions that check the caller and write `ho_read_log` in the same statement.
- Writes go only through definers that check `eduos_ho_nurse_of`. Guardians can do two things: approve or withdraw sharing, and submit a guardian-reported immunization (it goes in as `pending_review`).
- No `INSERT … ON CONFLICT` where the row isn't visible yet (the CS-01 lesson). New functions are granted explicitly (the template revokes PUBLIC).

## Emergency access (break-glass)

- **Who.** A teacher of the learner, the principal or VP, or the lead of an open SafetyOS incident at the school, when the nurse isn't available.
- **How.** `POST /api/health/students/:id/emergency-access {reason}`. It opens H2 and the emergency contacts for the district's window (default 30 minutes); never H1.
- **Afterwards.** The school's nurses and the principal are notified at once; the notification has no clinical words. The grant shows in a review queue until a nurse or the principal marks it reviewed. A guardian sees that emergency access happened, and by whom, in the family view.
- **Limits.** Repeated grants by the same person show up in the review queue. Grants can't be extended, only reopened with a new reason.

## Families

- Guardians see visits (date, time, reason category, outcome, the nurse's note to the family), care plans, medication doses given, immunizations and screenings. Nurse-only working notes are excluded.
- Guardians approve or withdraw staff sharing of an action card. Withdrawing doesn't block break-glass in an emergency.
- Notifications follow the district's policy: every visit, or only when sent home or emergency services are called. The text is generic: "Health office update for Alice. Open EduOS to see it."
- A custody restriction (db/118) removes a restricted user from all of this.
- **The learner.** A district setting decides whether a learner sees their own action card and immunization record. Visit notes stay out of the learner view by default.

## Devices and apps

- The Flutter nurse screens:
  - never write H1 to local storage;
  - never add health paths to the offline queue (`OfflineQueue.queueablePaths`), so a failed save says so, as quiz answers do;
  - need the app's privacy lock on shared devices.
- The web app keeps nothing in browser storage (a standing rule).
- Health attachments go through media storage with ClamAV and one-time links, as Class Share and history media do. They're never public, and never in a CDN cache.
- No camera capture: attachments are uploaded files (a standing rule).

## Retention and deletion

- Retention is a district setting per record type, with **no default that claims to meet a law**. The district must set it before the first record is stored; until then, HO routes answer `retention_not_set`.
- The existing legal-hold mechanism (history legal holds) applies to health records too.
- An hourly sweep deletes records past their period, along with their attachments. The read log keeps who accessed what and when, without content, for the audit period.
- When a learner transfers, records move only through the existing learner-transfer approval (no automatic transfers), and only the record types the receiving district accepts.

## Threat model (STRIDE)

| Threat | Example | Control | Test that proves it |
|---|---|---|---|
| Spoofing | Someone signs in as a nurse at another school, or switches profile into a nurse role | Selected-school checks in every definer; membership re-checked on each request | A nurse at S2 gets nothing for an S1 learner; a profile switch is re-checked |
| Tampering | A record is edited after the fact; a dose is backdated | Append-only correction rows (amend, never overwrite); server clock; dose rows immutable after 24 hours | A direct UPDATE as the runtime role fails; an amendment keeps the original |
| Repudiation | "I never opened that record" | `ho_read_log`, written by the read definer in the same statement | Every H1 or H2 read leaves exactly one log row; no read path exists without one |
| Information disclosure | A teacher sees a diagnosis; a notification leaks a condition; the Chief of Staff, IT or an AI reads records; health text ends up in logs | Data classes; H2-only view; column grants; generic notification text; log redaction (SEC-03); no AI access | Direct SQL as each role; notification body scan; a log scan for seeded clinical words; Christie context excludes `ho_*` |
| Information disclosure (cross-tenant) | IDOR across students, schools or districts | `tenant_isolation`, school checks, restrictive policies | Cross-student, cross-school, cross-district, revoked-link and custody-restricted tests (audit requirement) |
| Denial of service | The health office can't record during an emergency because of rate limits or an outage | Limiters after `requireSession` (#269); a break-glass path with its own limit; the nurse's screens degrade to "can't save, write it down", never a silent loss | Flood test; the offline save shows an error and doesn't queue |
| Elevation of privilege | Break-glass used as a back door | Time-limited, H2 only, notified, reviewed; repeat-use review | Expiry test; H1 stays unreachable with a grant; the review queue shows repeats |

Residual risks for review: a malicious nurse at the right school (mitigated by the read log and principal review, not prevented); guardians screenshotting their own child's record (out of scope); state-specific record rules (district settings and legal review).

## Slices

| ID | Slice | Depends on |
|---|---|---|
| **HO-01** | `ho_settings` (including retention-must-be-set) and visits: check-in and check-out, reason categories, the H3 status signal to the current teacher, the return-to-class note, the guardian notification, the nurse's day list, and the read log from day one | HO-00 approved |
| **HO-02** | Care plans and action cards: guardian approval of staff sharing, the H2 view for teachers and leaders, the SafetyOS incident view | HO-01 |
| **HO-03** | Emergency access (break-glass) and its review queue | HO-02 |
| **HO-04** | Medication orders, guardian authorization, the dose log, missed-dose prompts, controlled-substance counts with a witness | HO-01 |
| **HO-05** | Immunizations and screenings: guardian-reported entries for review, a district compliance view (counts) | HO-01 |
| **HO-06** | Health attachments (prescriber documents), with ClamAV and one-time links | HO-02, HO-04 |
| **HO-07** | Retention sweep, legal holds, transfer of health records through the existing approval | HO-01…HO-06 |
| **HO-08** | Hostile and role-matrix test pack: every role and every negative case in the threat model, direct SQL, log and notification scans, a backup and restore drill | Runs alongside each slice; completes with HO-07 |

Every slice: native Flutter nurse screens (no new app dependency), the web view, integration tests against real PostgreSQL as the runtime role, and a PR in the template format with the governance checklist.

## Decisions (approved 2026-11-28, as proposed; the district can revisit them)

1. **Who may see an action card.** Proposed: teachers of the learner's courses, the principal and VP, SafetyOS incident leads, the guardians, and the learner if the district allows. Should **bus drivers** see cards for their riders (for example seizure or anaphylaxis plans)? Proposed default: **no**, with a district setting to allow it later.
2. **Guardian approval for staff sharing of an action card:** required by default (proposed), or nurse discretion?
3. **Visit notifications:** every visit, or only sent home and emergency (proposed default: every visit, district can narrow)?
4. **Learner access to their own action card:** proposed off by default; the district turns it on per grade band.
5. **District health coordinator:** a district-level clinical supervisor role that sees H1 across schools (with the read log)? Proposed: **not in HO-01**; counts only for district roles until a district asks for it.
6. **Break-glass window:** 30 minutes (proposed)?

Recorded: drivers don't see action cards; guardian approval is required for staff sharing; guardians hear about every visit (the district can narrow it); learners don't see their own card by default; no district health coordinator yet; the break-glass window is 30 minutes.

## HO-01: visits (built)

`db/192_health_office_visits.sql`, `src/health-office-routes.js`, the web Health office view, and the Flutter `HealthOfficeScreen`.

- **No table access for the app.** The runtime role has no grants on `ho_settings`, `ho_visits`, `ho_visit_versions` or `ho_read_log`. Every read and write goes through a definer that checks the caller. Forced RLS adds a second wall: a `definers_only` restrictive policy, plus `tenant_isolation` and `no_chief_of_staff`.
- **Retention first.** The superintendent sets visit retention (30 to 36,500 days) on their Account page. Until it's set, check-in answers `retention_not_set`.
- **The nurse.**
  - Finds learners at their own school, and checks one in with a reason from the district's list (one open visit per learner).
  - Writes nurse-only notes, the care given and a note to the family. Notes can change while the visit is open or within a day of check-out; every earlier version is kept. Saves change only named fields, and a stale save is refused.
  - Checks the learner out with an outcome. A visit stays at the school where it happened, including after a learner moves; only that school's nurse can read, edit or check it out. Transfers use HO-07.
  - Sees that school's day list. Reading the list is logged once in the summary and once per learner shown; each visit read is logged too.
- **The teacher whose class meets now** (school time, with that day's class changes applied) hears where, never why: "Alice is in the health office." When the learner checks out, they hear "may return to class", "has gone home" or "has left the health office". The course page shows who's in the health office now. The principal and VP see it too.
- **Guardians** get one generic notice per visit, at check-out ("Health office update for Alice. Open EduOS to see it."), or only when sent home or emergency services are called, if the district narrows it. Their view shows the reason category, care given, family note and outcome, but **not** the nurse's working notes. A custody restriction removes access. Learners don't see visit notes.
- **Review.** The school's nurses and principal or VP see who read a learner's health records and when, never what.
- **Devices.** Health saves never enter the app's offline queue: offline, the app says the note wasn't saved. Nothing clinical is cached on the device.
- **Not in HO-01.** The retention sweep (HO-07). Changes to attendance for "sent home" remain the attendance staff's job. A Flutter view of the course status (the web shows it).

## HO-02: care plans and action cards (built)

`db/193_health_office_care_plans.sql` and the care-plan routes in `src/health-office-routes.js`, with web and Flutter screens.

- **The nurse** at the learner's school writes a plan. It has a type (allergy, asthma, diabetes, seizure, cardiac or other) and **clinical details**, which only nurses and the family see. It also has the **action card**: the condition in plain words, what to do, where the medicine is, and who to call. A plan starts as a draft and nobody else sees it. Activating it asks the family to review it, with a notice that says nothing clinical. Retiring it removes the card. Every change keeps the earlier version.
- **Guardians** see the whole active plan, and **decide whether staff see the card** (required by default; the superintendent can change it). Changing anything on the card **clears the approval**, so staff never see a card the family hasn't seen. A clinical-only change doesn't clear it. A guardian can withdraw sharing at any time.
- **Who sees a shared card** (what to do, never the clinical text):
  - teachers of the learner's active courses (on the course page);
  - the principal and VP of the learner's school (on the safety page and per learner);
  - the superintendent, only while a SafetyOS incident is open at that school;
  - the learner, if the district allows (on Help);
  - the school's nurses.

  Other staff, other schools, other families, the Chief of Staff, SROs and district roles outside an incident see nothing.
- **Every read is logged**: the nurse's plan list, the family's plans, each card and each card list. The tables are definer-only, as for visits.
- **A trap avoided.** The existing SafetyOS check `eduos_safety_lead()` trusts the table owner. Every definer runs as the table owner, so calling it from a definer would have opened cards to everyone during an incident. The card checks test the role directly instead. No existing definer calls it (checked).
- **Not in HO-02.** Break-glass access (HO-03) and care-plan attachments, such as the prescriber's document (HO-06).

## HO-03: emergency access (built)

`db/194_health_office_emergency_access.sql` and the emergency-access routes in `src/health-office-routes.js`, with web and Flutter screens.

- **Who.** A teacher of one of the learner's active courses, or the principal or VP of the learner's school. The superintendent can open it only while a SafetyOS incident is open at that school, and their access ends when the incident closes. Nobody else: not other teachers, other schools, families, learners, the Chief of Staff or SROs. Nurses already have the full record.
- **How.** The person picks the learner on the course page (web or app) and says briefly what's happening (3 to 200 characters).
- **What it opens.** For the district's window (default 30 minutes): **every active plan's action card, whether or not the family shared it**, and the **emergency contacts**. Contacts are the learner's guardians (custody restrictions applied), each with their verified phone, plus approved pick-up adults. Never the clinical text, visits or anything else.
- **Never extended.** Asking again while the window is open returns the same grant. Once it ends, a new reason opens a new one.
- **Told at once.** The school's nurses, principal and VP are notified straight away: "Teacher S1 opened emergency access to Alice's health card. Review it in the Health office." The notice doesn't include the reason or the condition.
- **Reviewed.** A queue for the school's nurses (the Health office) and principal or VP (the safety page). Each grant takes one review, **never by the person who opened it**. The queue shows how often the opener used emergency access in the last 30 days.
- **The family sees it.** The child's card shows who opened emergency access, their role, when, why, and whether it has been reviewed.
- **Logged.** Every read of the cards and contacts is logged with the grant's reason. Grants are never deleted, and the only change allowed is the one review. Definer-only, like the rest of the Health Office.

