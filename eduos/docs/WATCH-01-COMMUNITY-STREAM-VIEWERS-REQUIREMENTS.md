# WATCH-01: school event streams for viewers outside the district (ENG-04 brief)

Status: **owner answered question 1 on 19 December 2026 (section 10); questions 2 to 7 are open (section 9). Not ready for implementation.** No code has been written. The owner asked for this on 19 December 2026: "Create a app that let's people purchase live event or recorded show to watch like sports, musicals and other events that the school decides to stream this app should not be restricted to people with kids in the system since it could be grandparents or former students".

WATCH-01 is a proposed roadmap ID. It builds on OPS-12 (events, tickets and stream passes, `db/051`, `db/156`) and FIN-08 (event tickets).

## 1. Problem

- **Problem:** a grandparent, an aunt, a former student or a neighbour can't watch a school's game or musical in EduOS. Only accounts the district has already created can buy a pass, and EduOS doesn't play any video yet. There is nothing for recorded shows.
- **Users and context:** viewers who are not part of a district, a homeschool family or a private school. Schools in a district decide what is streamed and sell the passes. Homeschool families and private schools stay out of scope.
- **Current behavior (read from the code on `main` at #671):**
  - **Accounts:** sign-in is OIDC only, and provisioning is closed: an administrator must create the user and map the OIDC subject first (`src/auth.js:268-289`). There is no self sign-up, no password, no sign-in link, and no account type for someone outside a district.
  - **Who can buy:** only `pupil` and `parent` can buy tickets or passes (`src/clubs-sports-routes.js:240`). A parent needs an active link to a student at the event's school (`:278-281`). Paid checkout is for parents only (`src/commerce/service.js:144`).
  - **Who can watch:** stream access is limited to staff, parents and pupils at the event's school (`src/event-streaming-routes.js:236`). Stream audiences are `school`, `district` and `ticket_holders`; there is no public audience.
  - **Passes:** a per-event `stream_pass` or a `season_stream_pass` is sold as a ticket type and recorded as an order plus ticket rows for the buyer (`db/156`, `userHasStreamPass`).
  - **Playback:** the access gate checks the kill switch, then media consent, then the pass, and issues a 15-minute token (`src/event-streaming.js:17-57`). No streaming service is connected. The district's provider choice is stored but never called, and both clients say video isn't available yet (MOB-STREAM-01).
  - **Media consent:** the gate counts students tagged on uploaded media for the event who lack consent (`db/181`). "Masked" is a flag a lead sets; nothing blurs or removes anyone.
  - **Recordings:** `recording_allowed` is always false (`src/event-streaming-routes.js:218`). There is no replay, on-demand or archive feature.
  - **Payments:** the district's own processor (sandbox, PayPal, Square or BTCPay), off until the district turns commerce on, USD only, with refunds by the principal or superintendent (`db/065`, `db/066`, `src/commerce/`).
- **Desired outcome:** anyone the owner's answer to question 1 allows can make a viewer account, browse the events a school has chosen to stream publicly, buy a pass for a live event or a recorded show, and watch it in the web app or the phone app. A viewer never sees anything about students, staff or the school beyond the event listing.

## 2. Scope

**In scope:**
- **Viewer accounts:** a new account kind for people outside a district, kept apart from district, homeschool and private-school accounts the same way those are kept apart today (its own session kind and path allowlist, `src/auth.js:383-394`). A viewer account holds a name, a verified email and the viewer's purchases. It belongs to no district and has no role there.
- **A public audience for a stream:** a principal or superintendent marks an event's stream (or a season) as open to viewer accounts. The default stays school only, so nothing becomes public unless the school chooses it.
- **Event catalog for viewers:** published events whose stream is public: event title, kind (sport, play, concert and so on), school name, date and time, pass prices. Nothing else.
- **Buying a pass:** per-event and season passes through the district's existing payment processor and checkout, with the existing order, refund and money-split rules.
- **Watching:** the existing access gate, extended to viewer accounts, issues the playback token. Playing video needs a streaming service connected (question 3).
- **Recorded shows:** a school can offer the recording of an event after it ends, for a pass, only when the consent rule in question 4 is met.
- **Screens:** web first (a viewer sign-up, catalog, purchase and watch page), then Flutter.
- **Audit** for account creation, purchases, refunds, access granted or refused, and recording publication.

**Out of scope:**
- Chat, comments or reactions during a stream.
- Viewers seeing rosters, scores beyond what the event listing says, or any student's name or photo.
- Viewers joining a district, a family or a private school. A viewer account grants nothing inside a school.
- Downloading recordings.
- Facial recognition, automatic blurring by face, or any other blocked capability.
- Other currencies than USD until commerce supports them.

**Dependencies:** OPS-12 and `db/156` stream passes; commerce (`db/065`, `db/066`) turned on by the district with a live processor; a connected streaming service (question 3); the sign-in method in question 2.

## 3. Authority

| Action | Who | Boundary |
|---|---|---|
| Open a viewer account | Anyone with a verified email (answer 1) | The viewer's own account only |
| Mark a stream or season public | Principal or superintendent (same as stream setup today, `db/196`) | Own school (principal), own district (superintendent) |
| Set pass prices | The staff who set ticket types today (`EVENT_PUBLISH_ROLES`) | Own school |
| Publish a recording | Principal or superintendent, only once the consent rule is met | Own school |
| Refund a viewer | Principal (own school) or superintendent, as today | Audited |
| Buy and watch | A viewer account, a parent or a pupil | Only events marked public, for a viewer |
| See who bought passes | Staff who can see orders today | Own school; a viewer sees only their own |
| Students, staff, families | Unchanged | A viewer account gets 403 on every district route |

## 4. Acceptance criteria (testable)

1. A new person opens a viewer account, verifies the email and signs in. No district, school or role is created for them.
2. A viewer account gets 403 (or `district_context_required`) on every district, family and private-school route. Runtime-role integration tests cover a sample of each group and the route inventory.
3. The viewer catalog lists only published events whose stream is public, and returns only the listing fields in section 2. A school-only stream never appears.
4. A viewer buys a per-event pass in the sandbox processor, and the access gate then issues a token for that event only. A season pass covers each event in its season.
5. A viewer without a pass, with a refunded pass, or for a school-only stream is refused. A token issued to one viewer is refused for another.
6. The kill switch and the consent gate apply to viewers exactly as to parents.
7. A recording can be published only when the consent rule in question 4 is met; otherwise the publish request is refused. A viewer can watch a published recording with a pass until it is withdrawn or its availability ends.
8. A refund ends the viewer's access to that event or season.
9. Nothing a viewer receives (responses, receipts, emails, notifications) names a student.
10. A double click doesn't buy twice (the existing idempotency key).
11. Web screens pass axe and the `DESIGN.md` checks; Flutter has native screens and tests.

## 5. Safety and governance check

- New tables get ENABLE and FORCE ROW LEVEL SECURITY, a `tenant_isolation` policy and `eduos_close_to_chief_of_staff` and `eduos_close_to_volunteer` where they apply. Grants go only in `db/runtime_grants.template.sql`.
- A viewer session sets no district context, so no district RLS policy matches it. The catalog and the viewer's own purchases are read through definer functions that return only the listed fields.
- Nothing widens an existing district policy. Negative tests prove a viewer reads no student, staff, roster, media or order data apart from their own orders.
- Streaming children to strangers raises the stakes of media consent. The current gate counts tagged uploads and does not see who is actually on camera, and nothing blurs anyone. Question 4 asks the owner how strict the rule for public streams and recordings must be.
- The streaming service receives video and a playback token, never student data. Choosing and paying for a service is the district's decision.
- No vendor gets student-data access, and no compliance claim is made.

## 6. Verification

| Requirement | Evidence |
|---|---|
| Viewer sign-up and sign-in | Integration tests for the new session kind |
| Viewer kept out of district data | Negative integration tests as the runtime role; `test/route-inventory.test.js`; `test/integration/rls-coverage.test.js` |
| Public catalog fields only | Integration test on the definer and route output |
| Purchase, season pass, refund | `test/integration/event-tickets-paid-streams.test.js` extended with a viewer buyer in the sandbox |
| Access gate for viewers | Integration tests for pass, no pass, refunded, school-only stream, kill switch, consent |
| Recording consent rule | Integration tests for allowed and refused publication |
| Screens | Browser smoke with axe; Flutter analyze and tests (CI) |

## 7. Proposed slices (ENG-05)

1. **Viewer accounts:** the session kind, sign-up and sign-in (question 2), and the path allowlist. Negative tests first.
2. **Public audience and catalog:** the `public` stream audience set by a principal or superintendent, and the viewer catalog definer and route.
3. **Viewer purchase:** checkout and passes for a viewer buyer, refunds ending access.
4. **Viewer access:** the access gate for viewers.
5. **Web screens** for viewers and the public-stream setting; then **Flutter**.
6. **Streaming service connection** (question 3), so video plays for everyone, families included.
7. **Recorded shows** (question 4), after the service connection.

Each slice is one pull request, merged on green.

## 8. Defaults until the owner answers

- Question 2: no default; slice 1 waits for the answer.
- Questions 5 and 6: the existing payment, refund and money-split rules.
- Question 4: a recording is published only when every student tagged for the event has media consent.

## 9. Open questions for the owner

1. **Who can open a viewer account:** answered (section 10).
2. **How viewers sign in:** EduOS signs in only through the district's identity provider today. Viewers could sign in with an existing Google, Apple or Microsoft account, or with a one-time link emailed to them (new code that EduOS would own).
3. **Streaming service:** EduOS stores the district's choice (Mux, Cloudflare Stream, Vimeo or YouTube unlisted) but never connects to it, so no video plays today, for families either. Which service should it connect to first? The district opens and pays for that account.
4. **Students on camera:** for a public stream or a recording sold to people outside the school, should the event need media consent for every student taking part, or is the principal's decision per event enough?
5. **Prices and money:** schools set pass prices as they do for tickets today, and the existing split (85% school, 10% district, 5% state, after the 3% network fee) applies. Is that right for viewer sales?
6. **Refunds:** keep the existing rule (principal or superintendent refunds)? Should a recording that is withdrawn refund its buyers?
7. **How long recordings stay up:** until the school withdraws them, or a fixed time such as the end of the school year?

## 10. Owner decisions (19 December 2026)

1. **Who can open a viewer account:** "Anyone with an email". The email is verified before the account can buy. A school still chooses which streams are public.
