# WATCH-01: school event streams for viewers outside the district (ENG-04 brief)

Status: **owner answered all questions on 19 December 2026 (sections 10 and 11). Ready for implementation, slice by slice.** Slices 1, 1b, 2, 3 and 4 and the web screens of slice 5 are built: viewer accounts with Google, Apple and Microsoft sign-in (section 12), passkeys (section 13), public streams with the viewer catalog (section 14), buying passes (section 15), the access check for viewers (section 16), the web screens (section 17), and the server side of phone sign-in (section 18). The owner asked for this on 19 December 2026: "Create a app that let's people purchase live event or recorded show to watch like sports, musicals and other events that the school decides to stream this app should not be restricted to people with kids in the system since it could be grandparents or former students".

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
- **Desired outcome:** anyone with an email can make a viewer account, browse the events a school has chosen to stream publicly, buy a pass for a live event or a recorded show, and watch it in the web app or the phone app. A viewer never sees anything about students, staff or the school beyond the event listing.

## 2. Scope

**In scope:**
- **Viewer accounts:** a new account kind for people outside a district, kept apart from district, homeschool and private-school accounts the same way those are kept apart today (its own session kind and path allowlist, `src/auth.js:383-394`). A viewer account holds a name, a verified email and the viewer's purchases. It belongs to no district and has no role there.
- **A public audience for a stream:** a principal or superintendent marks an event's stream (or a season) as open to viewer accounts. The default stays school only, so nothing becomes public unless the school chooses it.
- **Event catalog for viewers:** published events whose stream is public: event title, kind (sport, play, concert and so on), school name, date and time, pass prices. Nothing else.
- **Buying a pass:** per-event and season passes through the district's existing payment processor and checkout, with the existing order, refund and money-split rules.
- **Watching:** the existing access gate, extended to viewer accounts, issues the playback token. Playing video needs the streaming service the district chooses (answer 3).
- **Recorded shows:** a school can offer the recording of an event after it ends, for a pass, only when the school's consent handling (answer 4) and the blur flags (section 11) are in place.
- **Screens:** web first (a viewer sign-up, catalog, purchase and watch page), then Flutter.
- **Audit** for account creation, purchases, refunds, access granted or refused, and recording publication.

**Out of scope:**
- Chat, comments or reactions during a stream.
- Viewers seeing rosters, scores beyond what the event listing says, or any student's name or photo.
- Viewers joining a district, a family or a private school. A viewer account grants nothing inside a school.
- Downloading recordings.
- Facial recognition, automatic blurring by face, or any other blocked capability.
- Other currencies than USD until commerce supports them.

**Dependencies:** OPS-12 and `db/156` stream passes; commerce (`db/065`, `db/066`) turned on by the district with a live processor; the streaming service the district chooses (answer 3); public OIDC sign-in and passkeys (answer 2).

## 3. Authority

| Action | Who | Boundary |
|---|---|---|
| Open a viewer account | Anyone with a verified email (answer 1) | The viewer's own account only |
| Mark a stream or season public | Principal or superintendent (same as stream setup today, `db/196`) | Own school (principal), own district (superintendent) |
| Set pass prices | The staff who set ticket types today (`EVENT_PUBLISH_ROLES`) | Own school |
| Publish a recording | Principal or superintendent, only once the consent rule is met | Own school |
| Refund a viewer | Principal, staff the principal names (answer 6), or superintendent | Own school; audited |
| Buy and watch | A viewer account, a parent or a pupil | Only events marked public, for a viewer |
| Rate a show | A viewer, parent or pupil who holds a pass for it | One rating each, changeable |
| Choose the streaming service and paywall rules | District (answer 3) | Own district |
| See who bought passes | Staff who can see orders today | Own school; a viewer sees only their own |
| Students, staff, families | Unchanged | A viewer account gets 403 on every district route |

## 4. Acceptance criteria (testable)

1. A new person opens a viewer account, verifies the email and signs in. No district, school or role is created for them.
2. A viewer account gets 403 (or `district_context_required`) on every district, family and private-school route. Runtime-role integration tests cover a sample of each group and the route inventory.
3. The viewer catalog lists only published events whose stream is public, and returns only the listing fields in section 2. A school-only stream never appears.
4. A viewer buys a per-event pass in the sandbox processor, and the access gate then issues a token for that event only. A season pass covers each event in its season.
5. A viewer without a pass, with a refunded pass, or for a school-only stream is refused. A token issued to one viewer is refused for another.
6. The kill switch and the consent gate apply to viewers exactly as to parents.
7. A recording can be published only once the school has handled consent for the event (answer 4); otherwise the publish request is refused. A viewer can watch a published recording with a pass until it is withdrawn or its availability ends.
8. A refund ends the viewer's access to that event or season.
9. Nothing a viewer receives (responses, receipts, emails, notifications) names a student.
10. A double click doesn't buy twice (the existing idempotency key).
11. Web screens pass axe and the `DESIGN.md` checks; Flutter has native screens and tests.

## 5. Safety and governance check

- New tables get ENABLE and FORCE ROW LEVEL SECURITY, a `tenant_isolation` policy and `eduos_close_to_chief_of_staff` and `eduos_close_to_volunteer` where they apply. Grants go only in `db/runtime_grants.template.sql`.
- A viewer session sets no district context, so no district RLS policy matches it. The catalog and the viewer's own purchases are read through definer functions that return only the listed fields.
- Nothing widens an existing district policy. Negative tests prove a viewer reads no student, staff, roster, media or order data apart from their own orders.
- Streaming children to strangers raises the stakes of media consent. The school handles consent and parents get notice (answer 4). The current gate counts tagged uploads and does not see who is actually on camera. Blur is a flag the crew follows by hand; EduOS never processes faces (section 11).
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

1. **Viewer accounts:** the session kind, sign-up and sign-in with Google, Apple and Microsoft (answer 2), and the path allowlist. Negative tests first. Passkeys follow as their own slice (1b).
2. **Public audience and catalog:** the `public` stream audience set by a principal or superintendent, and the viewer catalog definer and route.
3. **Viewer purchase:** checkout and passes for a viewer buyer, refunds ending access.
4. **Viewer access:** the access gate for viewers.
5. **Web screens** for viewers and the public-stream setting; then **Flutter**.
6. **Streaming service connection** (answer 3), so video plays for everyone, families included.
7. **Recorded shows**, after the service connection, with the crew blur flag (section 11).
8. **Star ratings and the New and Popular lists** (section 8).
9. **Refund delegates and the district and school breakdown record** (answers 5 and 6).

Each slice is one pull request, merged on green.

## 8. Owner additions (19 December 2026)

- **Star ratings:** a viewer who bought a pass can rate a show from 1 to 5 stars, once, and change the rating. The catalog shows the average and the count. No written reviews, so nothing anyone writes about a student can appear.
- **New and popular:** the catalog has a "New" list (most recently published) and a "Popular" list (most passes sold in the last 30 days, counted per show, never per person).

## 9. Questions

All were answered on 19 December 2026 (sections 10 and 11).

## 10. Owner decisions (19 December 2026)

1. **Who can open a viewer account:** "Anyone with an email". Later the same day: "Anyone should be able to access but only information the school says will be available." The catalog shows only what the school publishes for each event.
2. **Sign-in:** "Yes all three and the ability to use passkeys": Google, Apple and Microsoft accounts, and passkeys.
3. **Streaming service and paywall:** "the district will need to choose how or with whom the will be streamed and the paywall restrictions." The district picks the service and sets the paywall rules; the school marks streams public within them.
4. **Students on camera:** "Students need permission/ or notice to parents when signing up and that consent is handled by the school because it should not need unanimous consent to proceed with this function but allow for student blur options." Parents get notice, or are asked for permission, when their child signs up for a streamed activity; the school handles consent; a stream goes ahead without every student's consent, and a student can be blurred (section 11).
5. **Prices and money split:** "that is the current pricing procedure always give the district and school a breakdown record." The existing split applies, and every viewer sale gives the district and the school a breakdown record.
6. **Refunds:** "They can be handled by the school principal or delegate." A principal can name staff at their school to handle refunds.
7. **How long recordings stay up:** "as long as the school allows since this could be a new revenue source."

## 11. Follow-up decision (19 December 2026)

- **Student blur:** blurring one named student automatically would need the software to recognise that student's face, which is facial recognition, a blocked capability in EduOS. The proposal: the school sets a per-student "blur or keep off camera" flag on a streamed event, the streaming crew sees the flagged students before and during the event, and blurs them or keeps them out of shot by hand in their streaming software. EduOS stores the flag and shows it to the crew; it never processes faces. Owner: "Yes, a flag for the crew".

## 12. Slice 1 as built

- **Where:** `db/336_watch01_viewer_accounts.sql`, `src/viewer-auth.js`, the session guard in `src/auth.js`, and the viewer page at `/watch/`.
- **Sign-up and sign-in:** `GET /auth/viewer/:provider/login` and its callback (Apple answers with a form POST). The first sign-in with a provider identity opens the account. It needs an email the provider vouches for: Google's and Apple's `email_verified`, Microsoft's `xms_edov` unless the operator trusts the provider's email (`VIEWER_<PROVIDER>_EMAIL_VERIFICATION`). A provider is on only when its client ID is set; no credentials ship with EduOS.
- **Kept apart:** viewer accounts, identities, sessions, sign-in state and the audit log are their own tables with forced row security. The runtime role has no table grants on them, only the definer functions. A viewer session reaches `/api/viewer`, `/api/csrf` and sign-out; every other route answers `district_context_required`, and no district, family or private-school session reaches `/api/viewer` (`viewer_context_required`).
- **Audit:** `viewer_audit_events` records sign-up, sign-in and sign-out.
- **Shortcut:** one account per provider identity. The same email through Google and Microsoft opens two accounts. Passkeys (slice 1b) add a second way into one account; linking two providers to one account isn't built.
- **Tests:** `test/integration/viewer-accounts.test.js`, `test/viewer-auth.test.js`, `test/browser/watch-page.test.js`.

## 13. Slice 1b as built: passkeys

- **Where:** `db/337_watch01_viewer_passkeys.sql`, `src/webauthn.js` (the WebAuthn checks with Node's own crypto, no new dependency), the passkey routes in `src/viewer-auth.js`, and the Passkeys card on `/watch/`.
- **Adding one:** a viewer who signed in with Google, Apple or Microsoft in the last 10 minutes asks `POST /api/viewer/passkeys/options` and sends the browser's answer to `POST /api/viewer/passkeys`. EduOS asks for no attestation, needs user verification and a discoverable credential, and keeps the public key (ES256 or RS256, and since SEC-09 slice 7 also ML-DSA-65 or ML-DSA-44, which are quantum-safe and asked for first; `db/391`), the counter and a name the viewer chose. At most 10 per account. A passkey session can't add another passkey.
- **Signing in:** `POST /auth/viewer/passkey/options` gives a one-time challenge, and `POST /auth/viewer/passkey` checks the answer: this site's origin (the request's and the browser's), the relying party, user verification, the signature against the stored key, and a counter that goes up. The counter moves in the same statement that starts the session.
- **Removing one:** `POST /api/viewer/passkeys/:id/remove` marks it removed. It never signs in again, and the row stays.
- **No passkey-only sign-up:** an account still starts from a provider-verified email.
- **Tests:** `test/webauthn.test.js` and `test/integration/viewer-passkeys.test.js`, with a software passkey (`test/helpers/fake-passkey.js`); `test/browser/watch-page.test.js` covers the card.

## 14. Slice 2 as built: public streams and the catalog

- **Where:** `db/340_watch01_public_streams.sql`, `src/event-streaming-routes.js`, `GET /api/viewer/events` in `src/viewer-auth.js`, and the Coming up card on `/watch/`.
- **The district decides first (answer 3):** `PUT /api/stream-provider/public-streams {allowed}` by the superintendent or IT admin, audited. It's off until the district turns it on, and `GET /api/stream-provider` shows it.
- **The school marks a stream public:** `PUT /api/events/:id/stream` takes `audience: "public"` from a principal or superintendent (db/196). The database refuses it while the district switch is off (`public_streams_not_allowed`). It also refuses it, and any later new title, when the event's title names one of the school's students (`public_stream_title_names_student`, the same whole-word check as db/270). That check can catch a word that is also a student's first name; the school then rewords the title.
- **The catalog:** for a viewer session only. It lists published events whose latest stream is public, not ended or cancelled, and not over, in active schools of districts that allow it. Each item has the title, kind, school name, times, whether it's live, the access mode, and the open stream-pass and season-pass prices (no pass names, no description, no venue). Turning the district switch off hides that district's streams at once.
- **Not yet:** viewers can't watch (slice 4). The district switch doesn't yet set paywall rules beyond on or off.

## 15. Slice 3 as built: buying a pass

- **Where:** `db/350_watch01_viewer_passes.sql`, `src/viewer-passes.js`, and `test/integration/viewer-passes.test.js`.
- **The buyer:** every order, payment, receipt, audit event and EDAL entry names a `users` row, and a viewer has none. So the first time a viewer buys, EduOS makes one buyer row for them (issuer `urn:eduos:viewer`, which no identity provider uses, so it never signs in). A trigger refuses it as a member of any district, homeschool family or private school.
- **Buying:** `POST /api/viewer/passes {ticketTypeId, idempotencyKey, paymentMethod}`. The catalog now names each pass's ticket type. EduOS first checks that the pass is on sale and priced, and that its event's stream (or, for a season pass, a stream in its season) is public, not over, in a district that allows public streams. Then the district's own checkout runs in the event's district and school, as the buyer row with the role `viewer`: the same hold, processor, idempotency key, fees, money split, EDAL settlement and receipt as a parent's purchase. A replay with the same key returns the same order and payment.
- **Confirming:** `POST /api/viewer/passes/:orderId/confirm {testOutcome}` (sandbox outcomes only for a sandbox payment). The answer has the receipt number and no ticket codes.
- **The viewer's passes:** `GET /api/viewer/passes` lists their orders across districts: event title, school, start time, pass kind, price, and order and payment status.
- **Limits the database keeps:** the `viewer` role can order one stream pass or season stream pass at a time and nothing else (a restrictive policy on `event_ticket_orders`). The existing "own orders only" policies show a viewer only their own orders, payments and receipts.
- **Refunds:** staff refund a viewer's payment the existing way (`POST /api/commerce/payments/:id/refund`). The order and its pass become refunded, and the viewer's list shows it.
- **What staff see:** a principal or superintendent sees the sale in the commerce report with the viewer's display name, as for any buyer.
- **Not yet:** free passes aren't offered to viewers. Hosted processors (PayPal, Square, BTCPay) send the viewer back to `/watch/`, which confirms the payment on return (section 17); only the sandbox is tested.

## 16. Slice 4 as built: the access check for viewers

- **Where:** `db/351_watch01_viewer_watch.sql`, `src/viewer-watch.js`, and `test/integration/viewer-watch.test.js`.
- **Asking to watch:** `POST /api/viewer/events/:id/access`. EduOS first finds the event's district and school, only while its latest stream is public, not over, in a district that allows public streams (`eduos_viewer_event_place`). Anything else, a school-only stream included, is "not found". Then the district's own gate runs in that district and school as the viewer's buyer row: the kill switch, then media consent, then the pass (`evaluateStreamAccess`, `userHasStreamPass`). A free public stream needs no pass. A paid one needs the viewer's own paid, unrefunded stream pass or season pass. Grants and refusals are audited with `viewer=1`.
- **The token:** 15 minutes, naming the event, the stream, the district, the buyer row and the viewer. `GET /api/viewer/events/:id/stream/verify?token=` checks it against the signed-in viewer, then runs the whole check again, so the kill switch, a media-consent change, the district switch, the school taking the stream back from the public, or a refund ends access at once. Another viewer's token, or a token for another event, is refused.
- **Not yet:** the video itself. No streaming service is connected yet (slice 6), so the token is what a player will present. The screens come in slice 5.

## 17. Slice 5 (web) as built: buying and watching on `/watch/`

- **Where:** `public/watch/` and `test/browser/watch-page.test.js`. `GET /api/viewer/passes` now also gives each order's payment id.
- **Coming up:** each event has a Watch button and one Buy button per pass on sale ("Buy event pass, $8.00", "Buy season pass, $25.00").
- **Buying:** Buy starts the checkout with a fresh idempotency key. In the sandbox a Finish card says that no real money moves and offers Complete test payment or Not now. A hosted payment page (PayPal, Square, Bitcoin) opens instead, and on the way back `/watch/?commerce_return=` confirms that payment once; a cancelled return says nothing was charged.
- **Your passes:** each order with its pass kind, school, price and status (Paid, Waiting for payment, Refunded, Refund in progress, Not paid).
- **Watching:** Watch asks the access check (section 16). A refusal is said in plain words (no pass, not started yet, being prepared, not open to viewers). With access, a Watching card says the pass works and that the video plays there once the school connects its streaming service (slice 6).
- **Where answers show (22 December 2026):** the Finish and Watching cards open inside the event whose button was pressed, and closing one or paying puts focus back on that event. A message stays at the bottom of the screen until the next press. The cards move for 220 ms and messages for 200 ms; nothing moves under reduced motion.
- **Staff screens (the public-stream setting):** in the district web app's events and tickets screen, the superintendent or IT admin gets a Public streams card with one switch ("Let schools stream to viewers outside the district"), and the livestream settings' Audience list gains "Public: anyone with a viewer account", with a line saying what that means and that a title naming a student can't be public. The two refusals from db/340 have plain messages.
- **Checks:** the browser test runs the page under the production CSP and axe (WCAG 2.2 A/AA) at 390px and 1280px, signed out, signed in, at checkout and while watching. State stays in memory; no `localStorage`.
- **Not yet:** the phone app (slice 5, Flutter).

## 18. Slice 5 (phone) part 1 as built: viewer sign-in for the phone app

- **Where:** `db/354_watch01_viewer_native_sign_in.sql`, `src/viewer-auth.js`, and `test/integration/viewer-native.test.js`. The owner chose the phone app's own sign-in on 21 December 2026 ("Own sign-in").
- **How:** the same pattern as a district sign-in on the phone (db/037, RFC 8252). The app opens the system browser to `/auth/viewer/:provider/login?next=native` with its own PKCE challenge and a redirect listed in `NATIVE_APP_REDIRECT_URIS`. After Google, Apple or Microsoft, the server opens the account if it's new and sends the app a single-use code that lasts 60 seconds, with no browser session and no cookie. The app redeems it at `POST /auth/viewer/native/token` with its verifier. One definer consumes the code, checks the verifier, the expiry and that the account is on, and starts the viewer session in the same statement. The app then sends the session as `Authorization: Bearer`, with the session's CSRF token on writes, and it reaches only the viewer routes, like a browser viewer session.
- **Refused:** an unregistered redirect, a malformed challenge, a wrong verifier, a second redemption, an expired code, a viewer code at the district exchange, and everything while `NATIVE_APP_REDIRECT_URIS` is empty.
- **Not yet:** the phone app's screens (section 19). Passkeys on the phone.

## 19. Slice 5 (phone) part 2 as built: the viewer screens in the phone app

- **Where:** `mobile/flutter/lib/core/auth_service.dart` (`signInViewer`, `viewerProviders`), `lib/app/app_controller.dart` (`signInViewer`, `isViewer`), `lib/ui/sign_in_screen.dart`, `lib/ui/viewer_home_screen.dart`, and `test/viewer_home_test.dart`.
- **Sign-in:** the sign-in screen lists the viewer options the server turns on (`GET /api/viewer/providers`) as "Continue with Google", Apple or Microsoft, under the school sign-in. The app signs in as section 18 describes and keeps the session marked as a viewer, so a reopened app goes straight to the viewer screens after `GET /api/viewer/me`.
- **Screens:** upcoming public events with Watch and a Buy button for each pass, and Your passes with their status. Buying uses the app's existing payment sheet, confirmed through `POST /api/viewer/passes/:id/confirm`: the sandbox's Pay button, or the payment company's page in the browser and then "I've paid: check status". Watch shows the school's answer (the pass works, or why not). Video isn't played: no streaming service is connected yet (slice 6).
- **Kept out:** a viewer session never loads the district profile, alerts, notifications, push or the offline queue; the app calls only `/api/viewer/*`, `/api/csrf` and `/auth/logout` for it.
- **Not yet:** passkeys on the phone, and video (slice 6).

## 20. Slice 6 part 1 as built: signed playback from the district's streaming service

- **Where:** `src/stream-playback.js`, `db/356_watch01_stream_playback.sql`, the access answers in `src/event-streaming-routes.js` and `src/viewer-watch.js`, the stream and provider cards in `public/app/app.js`, and `test/stream-playback.test.js` and `test/integration/stream-playback.test.js`. The owner said to start on 21 December 2026 ("Start it").
- **How:** the district picks Mux and pastes a Mux URL signing key (its ID and private key) into the Livestream provider card, sealed like before. A principal pastes the Mux playback ID of the event's live stream into the stream card. When the stream gate lets a family member or a viewer in, the answer carries `playback`: Mux's own signed HLS address (`https://stream.mux.com/<playback ID>.m3u8?token=…`), good until the stream token's expiry. EduOS signs the token itself and makes no call to Mux. The token names only the playback ID, the video audience, the key ID and the expiry, never who watches or any student.
- **Kept the same:** the gate decides first (kill switch, then media consent, then the pass), so a refused request gets no address. The runtime role still can't read the credentials: one definer returns them, only for a live stream in the caller's own district.
- **Without a connection:** `playback` is null and `playbackReason` says why (no playback ID, no service, a service EduOS can't sign for yet, missing or unreadable key).
- **Not yet:** a video player on the web and the phone (part 2, which needs a player for HLS video); Cloudflare Stream, Vimeo and "other" (Cloudflare's docs don't yet confirm which ID a signed live token names); renewing the address while someone keeps watching.

## 21. Slice 6 part 2 as built: the web video player

- **Where:** `public/watch/` (the viewer page), the family Tickets page's Watch stream card in `public/app/app.js`, `src/csp.js` and `Caddyfile`, and `test/browser/watch-page.test.js`. The owner said to start the players on 21 December 2026 ("Start them now"), web first.
- **How:** Watch puts the signed address from section 20 into the browser's own video player, with no new package. Playback starts when the person presses play. About a minute before the address runs out, the page asks the stream check again. If it says no (a refund, the stream switched off, or closed to the public), the video stops and the page says why. A video that fails asks again, at most every 30 seconds. The Content Security Policy now lets video load from Mux (`media-src https://*.mux.com`, as Mux documents), and nothing else changes.
- **Browsers:** Safari, iPhone, Android and newer Chrome play the stream. A browser that can't (Firefox) gets a note to use another browser or the EduOS app.
- **Not yet:** the phone app's player (the next pull request, with Flutter's `video_player`).

## 22. Slice 6 part 3 as built: the phone video player

- **Where:** `mobile/flutter/lib/ui/stream_player.dart`, used by the viewer screen (`viewer_home_screen.dart`) and the family Tickets screen (`screens/tickets_screen.dart`), and `test/viewer_home_test.dart` and `test/commerce_tickets_test.dart`. The owner approved Flutter's `video_player` package on 21 December 2026 ("Start them now", answering the question that named it).
- **How:** Watch opens a sheet that plays the signed address from section 20 with `video_player` (`2.9.5`, the newest that runs on the app's Flutter 3.24). Nothing plays until the person presses Play. About a minute before the address runs out, the app asks the stream check again. If it says no (a refund, the stream switched off, closed to the public), the video stops and the sheet says why. A video that fails asks again, at most every 30 seconds. Without a connected service, the sheet says the video comes once the school connects one.
- **Not yet:** passkeys on the phone; recordings and the crew's blur flag (slice 7).

## 23. Slice 7 part 1 as built: the crew's blur flag

- **Where:** `db/360_watch01_stream_blur_flags.sql`, two routes in `src/event-streaming-routes.js`, the "Students to blur or keep off camera" card on the web Ticketing & revenue page (`public/app/app.js`), and `test/integration/stream-blur-flags.test.js`. The owner said to start on 21 December 2026 ("Start it"), as section 11 describes.
- **Flags:** the school's principal or the superintendent flags a student of the event's school (`PUT /api/events/:id/stream/blur`, `{ studentId, blur }`). No reason is taken or stored. Each flag and each removal is in the audit log.
- **The crew's list:** `GET /api/events/:id/stream/blur-list` gives each student to blur, and why: the school's flag, media consent not approved for the event or its activity, or both. The crew is the event's school's principals and vice principals, the superintendent, whoever created the event, and the coaches and advisors of the event's activity. Families, students, other teachers, other schools, other districts and viewers can't read it. The runtime role has no access to the table; the definers decide.
- **By hand:** the crew blurs these students or keeps them out of shot in their own streaming software. EduOS never looks at faces or images.
- **Not yet:** the list on the phone app.

## 24. Slice 7 part 2 as built: recorded shows (server)

- **Where:** `db/361_watch01_stream_recordings.sql`, routes in `src/event-streaming-routes.js` and `src/viewer-watch.js`, and `test/integration/stream-recordings.test.js`. The owner said to start on 21 December 2026 ("Start it").
- **Publishing:** once the event and its stream are over, the school's principal or the superintendent pastes the streaming service's playback ID for its recording (`PUT /api/events/:id/stream/recording`, `{ playbackId, availableUntil?, unconsentedMinorsMasked? }`). With no last day it stays up as long as the school allows (answer 7). Publishing is refused while participants lack approved media consent, unless the lead says they're hidden in this recording. The live stream's masking doesn't carry over, since the recording is its own video. Publishing again replaces the recording; `POST /api/events/:id/stream/recording/withdraw` takes it down. Both are in the audit log. Teachers, families, students, other schools and other districts can't publish, withdraw or see it.
- **Watching:** `POST /api/events/:id/recording/access` (families and staff) and `POST /api/viewer/events/:id/recording/access` (viewers) run the live stream's own gate, as if live: media consent each time, then the same event or season pass. Mux signs the recording's playback ID with the district's key (db/356's reader now also answers for a published recording). Withdrawing it, or its last day passing, ends access at once.
- **Viewers:** `GET /api/viewer/recordings` lists public recorded shows with their passes, and a viewer can buy a pass for one after the event. The live stream of an ended event stays closed.
- **Not stored:** the video. It stays with the streaming service; EduOS keeps only the playback ID. No downloads, and nothing reads images.
- **Not yet:** the screens (section 25).

## 25. Slice 7 part 2 as built: recorded-show screens

- **Staff (web):** the Ticketing & revenue page gets a Recorded show card for a school's principal or the superintendent. They pick an event that has ended, paste the recording's playback ID, can set a last day, and tick that students without media consent are hidden in the recording. The card says whether a recording is offered and until when, and Take the recording down asks first. Refusals have plain messages (not over yet, consent not handled, playback ID).
- **Families:** `GET /api/commerce/shop` also lists the recorded shows the family's schools offer (`recordings`). The web Tickets page and the phone app's Tickets screen show them under Recorded shows, with Watch recording, which plays through `POST /api/events/:id/recording/access`.
- **Viewers:** `/watch/` and the phone app's viewer screen get a Recorded shows list from `GET /api/viewer/recordings`, with Watch and Buy as for upcoming events. The player says "Recording of" the event and renews the same way.
- **Checks:** the browser test watches a recording on `/watch/` under the production CSP and axe; the Flutter tests watch one as a viewer and as a family. State stays in memory.
- **Not yet:** a family buying a pass after the event (the family ticket route still sells only for upcoming events). A family who bought one for the live stream watches the recording with it.

## 26. Slice 8 as built: star ratings and the New and Popular lists (server)

- **Where:** `db/365_watch01_show_ratings.sql`, routes in `src/viewer-watch.js`, `src/viewer-auth.js` and `src/event-streaming-routes.js`, and `test/integration/show-ratings.test.js`. The owner said to start on 22 December 2026 ("Start it").
- **Rating:** whoever holds a stream pass for the show or its season (paid or free of charge, not refunded) gives it 1 to 5 stars and can change them: viewers with `PUT /api/viewer/events/:id/rating`, parents and pupils with `PUT /api/events/:id/rating`, each `{ stars }`. `GET` on the same path gives their own stars. One rating each, changed in place; only the number is kept, so there are no written reviews. Staff can't rate. Each rating is in the audit log. A free show has no pass, so it can't be rated yet.
- **What viewers see:** `GET /api/viewer/events` and `GET /api/viewer/recordings` carry each show's `rating: { average, count }`, never who rated.
- **The lists:** `GET /api/viewer/shows` gives `new` (recorded shows, newest published first) and `popular` (shows with stream passes sold in the last 30 days, most first). Up to 10 each. Sales only set the order: no number is returned, and nothing is counted per person.
- **Not yet:** the screens (section 27).

## 27. Slice 8 as built: rating and list screens

- **Viewers (`/watch/` and the phone):** each show's line gives its stars and how many ratings ("★ 4.5 (2 ratings)"). Popular this month and New recordings sit under Coming up, each hidden when empty, with Watch and Buy as elsewhere. A show the viewer holds a paid pass for gets a Rate list on the web and five star buttons on the phone; nobody else gets one.
- **Families:** each recorded show on the web Tickets page and the phone Tickets screen has a Rate choice. Without a pass for the show the answer says only someone with a pass can rate it.
- **Checks:** the browser test rates a show on `/watch/` under the production CSP and axe; the Flutter tests rate as a viewer and as a family.
- **Not yet:** a Rate choice for a season-pass holder on the shows of that season other than the one it was bought from (the server already accepts it).

## 28. Slice 9, part 1 as built: each sale's breakdown record

- **Where:** `GET /api/commerce/report` in `src/commerce-routes.js`, the Payments card on the web Ticketing & revenue page, and `test/integration/viewer-passes.test.js`. The owner said to start on 22 December 2026 ("Start refunds").
- **What it shows:** each payment in the school's report (principal) and the district's (superintendent) carries `breakdown`, its own ledger lines (db/065): the school, district and state shares, sales tax and fees, and a refund's lines when there is one. Every viewer sale has had these lines since slice 3 (db/350); this makes each one readable as a record, under Breakdown on the payment. The ledger's read rules decide who sees them, unchanged.
- **Not yet:** refund helpers (section 29).

## 29. Slice 9, part 2 as built: refund helpers

- **Where:** `db/368_watch01_viewer_refund_helpers.sql`, routes in `src/commerce-routes.js`, the Viewer refunds card on the web Ticketing & revenue page, and `test/integration/viewer-refund-helpers.test.js`. The owner chose on 22 December 2026: "Helper asks, principal confirms".
- **Naming:** a school's principal, or the superintendent for any school, names a vice principal, teacher or school secretary at that school as a helper, until a day within 90 days (`PUT /api/commerce/viewer-refund-helpers`), and can remove them. Nobody names themselves.
- **Asking:** a helper sees that school's viewer sales only (`GET /api/commerce/viewer-sales`), never a family's sale or another school's, and asks for a refund (`POST /api/commerce/viewer-sales/:id/refund-request`), once per sale while it waits.
- **Confirming:** the principal or superintendent sees the waiting requests (`GET /api/commerce/viewer-refund-requests`) and refunds or declines each one. A refund runs the district's own refund as them, so the payment, ticket and ledger rules are unchanged, the sale is refunded once, and its refund lines join its breakdown. Nobody confirms their own request. A helper gets no report and can't confirm.
- **Logged:** naming, removing, asking, confirming and declining are each in the audit log.
- **Not yet:** helpers and requests on the phone app.

