# B8: Family SMS and push for reunification and referrals — plan

**Status:** plan only. No code, dependency or setting changes until the owner approves it.
**Owner decisions needed:** the five marked **Decision** below.
**Related:** `docs/PUSH.md`, `src/notify.js`, `src/notify-dispatch.js`, `src/notify-twilio.js`, `src/notify-routes.js`, `db/069_notification_sms_verification.sql`, `AGENTS.md` (notifications carry no sensitive words).

## Finding: most of B8 already exists

The B8 brief asked for provider choice, consent tables, templates, rate limits and audit. Main already has them:

| Brief item | Already on main |
|---|---|
| Provider | **Twilio** for SMS (`src/notify-twilio.js`: Verify for the phone, Messaging for sends) and **APNs/FCM** for push, sent directly or through the publisher's relay (`docs/PUSH.md`). OneSignal or Infobip would add a vendor without adding a capability. |
| Consent records | `user_preferences` (db/069): a verified E.164 phone, `sms_notifications_enabled` and `sms_notifications_consented_at`. CHECKs make SMS impossible without a verified phone; existing users start opted out. Every change writes a `notification.preference.update` audit event. |
| No student names in SMS | Every external row carries only "You have a new EduOS notification. Open the EduOS app to read it." (`EXTERNAL_TEXT`). The Twilio adapter sends that fixed text whatever the row holds, and push sends the same. The title with the child's name stays in-app. |
| Reunification and pickup | `src/pickup-routes.js` already notifies the learner's guardians on release (kind `pickup`), in-app with the detail and externally with the generic line. Release isn't held by quiet hours: only callers that pass `notBefore` are (the day planner today). |
| Referrals | `src/counselor-interventions-routes.js` notifies the **assigned staff member** (kind `student_support`), with generic wording. Families are not notified of referrals, which is right: a referral is sensitive. |
| Rate limits and retries | The dispatcher claims rows in batches with leases, retries with back-off (30 s up to 1 h, 5 attempts) and re-reads consent and the phone just before each send. |
| Audit | Outbox rows keep `ref_type`/`ref_id`, so delivery counts per incident come from the outbox. Consent changes are audited. |

So the plan below is only the real gaps.

## Gaps

### 1. Carrier STOP isn't recorded

**Done in #407** (adapter, dispatcher, audit and tests). Still pending: the settings screens' "text START to resume" note (web app and Flutter).

**Case:** a parent replies STOP. Twilio blocks the number at the carrier and refuses later sends with HTTP 400 and error code **21610**. The adapter marks that one row `failed`. The parent's `sms_notifications_enabled` stays `true`, so:
- every later notice fails the same way;
- the app still shows SMS as on;
- nothing records that consent was withdrawn.

**Fix:**
- In `createTwilioSmsAdapter`, return `{ status: "failed", optedOut: true }` when `error.providerCode === 21610`. The client already parses `body.code` into `providerCode`.
- `notify-dispatch.js` (owner role) then sets `sms_notifications_enabled = false` for that user and district, keeps `sms_notifications_consented_at` as history, and writes a `notification.preference.carrier_opt_out` audit event (IDs only).
- The app shows SMS as off. Turning it back on in EduOS is fine; the parent must also text START to Twilio, and the settings screen says so.

**Tests:**
- An adapter unit test: 21610 gives an opt-out, while other 400s don't.
- An integration test: a stubbed 21610 leaves the preference off and one audit row, and the next notice creates no SMS send.

### 2. SMS goes out for every kind, or none

**Case:** a parent who opts into SMS to hear about reunification also gets an SMS for every announcement and message. Many will turn SMS off, and then miss the release notice that matters.

**Fix:** a per-kind channel choice. **Decision 1** picks the shape:
- **(a) Recommended:** one extra setting, "SMS for urgent notices only", where urgent means `pickup`, `safety` and `transport`. That's one column (`sms_urgent_only boolean NOT NULL DEFAULT false`) in a new migration on `user_preferences`, and the dispatcher's claim skips non-urgent SMS rows for those users.
- **(b)** A full per-kind matrix. More flexible; more UI, and more to test.

### 3. US carrier registration (A2P 10DLC) 🔑

US carriers block or throttle application SMS from 10-digit numbers that aren't registered for A2P 10DLC.

**Decision 2:** who registers. This is the district or the publisher in Twilio's console. Other options are a toll-free number (verification required) or a short code, which costs more and has the highest throughput.

No code change: `TWILIO_MESSAGING_SERVICE_SID` already lets a Messaging Service, with its registered sender pool and queueing, do the sending.

### 4. Burst size for a school-wide reunification

A whole-school reunification can release hundreds of learners in an hour. That's one generic SMS per opted-in guardian per release, and it's sent as releases happen, not in one burst. 10DLC throughput depends on the brand's trust score (Twilio documents the per-tier limits). A Messaging Service queues above that limit instead of failing.

**Proposed:**
- record `accepted` and the queue delay in the delivery report;
- add a Prometheus gauge for pending SMS rows older than 2 minutes, with an alert in `monitoring/` beside the queue alerts (`docs/OPERATIONS-QUEUE-ALERTS.md`).

**Decision 3:** whether pickup and safety SMS rows are claimed ahead of other kinds. Recommended: yes, a `kind IN (…) DESC` term in the claim's `ORDER BY`.

### 5. Optional wording per kind

**Decision 4:** keep one generic line for every kind (today; safest), or allow a fixed line for `pickup` only: "A pickup update for your family is in EduOS."
- **What it gains:** the parent knows to open the app now.
- **What it risks:** it reveals that a pickup event happened, though still no name, time or adult.

Recommended: keep the generic line. The plugin brief's example, "your child has been released to …", is **not** proposed: it puts a release and an adult's identity into an SMS, which the notification rule forbids.

### 6. Families without an EduOS account

Guardians who never activated an account get nothing from EduOS. That's correct under consent rules, but it's a gap during a reunification.

**Decision 5:** whether EduOS should hand counts, not contacts, to the district's existing mass-notification system, or whether that stays entirely with the district. Recommended: it stays with the district for now. A feed of guardian phone numbers to another vendor would be new third-party data sharing and needs its own review.

## Delivery

One PR per gap, smallest first:

1. **STOP handling (gap 1):** adapter, dispatcher, audit and tests. No migration.
2. **Urgent-only SMS (gap 2a):** a migration (one column on `user_preferences`), the preferences route and the web and Flutter settings, with negative tests. The runtime role already has **table-level** `UPDATE` on `user_preferences` (`runtime_grants.template.sql`), so the column needs no grant. (The routes themselves write every column of that table, the phone pair included after a Twilio check, so narrowing the grant would protect nothing.)
3. **Queue gauge, alert and urgent-first claim (gaps 3 and 4).**

Each PR keeps the existing rules:
- External text stays fixed.
- Consent is re-read at send time.
- Audit events carry IDs and counts only.
- Rate-limit tests use isolated actors.
- The roadmap row is updated.

## Not in scope

- Any SMS or push that names a learner, an adult, a time or a place.
- Inbound SMS commands beyond the carrier's own STOP/START.
- Location of any kind (blocked capability).
- New providers. Changing provider would be a separate, reviewed vendor decision.
