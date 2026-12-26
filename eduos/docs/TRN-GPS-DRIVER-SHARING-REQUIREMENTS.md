# TRN-GPS driver location sharing on the phone: requirements (ENG-04)

Status: **owner answered all 8 questions on 24 December 2026 ("Use all 9", with one HSP-10 question); family-read removal (#992), phone sharing (#1005), iOS foreground-only setting (#1010) and server-side 3-hour cap (#1045) are merged.** Real-device and operational acceptance remain unverified; each change to TRN-GPS still goes in its own reviewed pull request.

The owner chose "a written plan first" on 24 December 2026, because `AGENTS.md`
says any change to active-run bus-level GPS (TRN-GPS) must be separately
reviewed. This brief covers only the EduOS phone app sending the bus position
during the driver's own active run, so the merged arrival notices (TRN-ETA)
can fire. The open questions at the end each carry a suggested answer.

## 1. Original problem (before the phone-sharing slice)

The API and database for the bus position (TRN-GPS, #357) and for driver-set
arrival notices (TRN-ETA, #358) are merged, but nothing sends a position. No
web or Flutter code calls `POST /api/transport/runs/:runId/bus-location`, so
no position is ever stored and no arrival notice ever fires. Families who
leave the house when "the bus is 10 minutes away" get nothing.

## 2. The rule this must stay inside

`AGENTS.md`, "Never cut", blocked capabilities, word for word:

> Active-run bus-level GPS (TRN-GPS) is limited to the bus and its active run:
> only the assigned driver's EduOS phone app posts it, it is stored per run and
> never per student, and it is cleared when the run ends; any change to it must
> be separately reviewed, and driver-controlled preset arrival notices (TRN-ETA)
> build on it. No background collection or tracking outside an active run.

The same list forbids real-time location tracking of named minors (student GPS
tracking) and off-duty or background GPS tracking of bus drivers. Nothing in
this brief collects a learner's location, a location outside an active run, or
a location while the app is in the background.

## 3. Who is involved

District schools only; private-school links and homeschool families have no
district bus routes.

- **Driver** (role `driver`): the route's assigned driver. Starts and finishes
  the run in the phone app and is the only one whose phone sends a position.
- **Substitute driver** on temporary coverage (TRN-04): drives and checks
  riders in, but the merged code refuses their position and presets (see
  question 7).
- **Guardian** (linked parent or guardian of a rider at a stop): receives the
  preset arrival notice, and can turn notices off.
- **Principal, vice principal** (their school), **superintendent** (the
  district): can read the latest bus position for runs they oversee, as today.
- **Learner**: nothing changes. No learner device location is ever read.

## 4. What exists on `main` (at 93512fa6)

- **Position table.** `eduos/db/215_transport_bus_gps.sql`:
  `transport_bus_positions`, one row per run (`run_id` primary key), latest
  fix overwrites the previous one, no trail, no student column. Forced RLS,
  `tenant_isolation`, closed to the chief of staff. Writes only by the run's
  driver for their own in-progress run at their school. A trigger deletes the
  row when the run's status leaves `in_progress`; nightly retention
  (`eduos_retention_feature_transport_gps`) deletes rows for finished runs,
  past days, or fixes older than 12 hours.
- **Arrival notices.** `eduos/db/216_transport_eta_alerts.sql`: optional
  `lat`/`lng` per stop (route data, not a learner's location), up to three
  per-run presets of 1 to 30 minutes (`transport_runs.arrival_alert_minutes`),
  `transport_arrival_alerts` so each stop and preset fires at most once per
  run, recipients from `eduos_transport_arrival_recipients()` (active
  guardians of riders assigned to that stop who have not opted out), guardian
  opt-out in `user_preferences.transport_arrival_alerts_enabled`.
- **Routes.** `eduos/src/transport-routes.js`:
  - `POST /api/transport/runs/:runId/bus-location`: `requireSession`, per-account
    limiter (60 a minute), CSRF, role `driver`, phone (bearer) session only
    (`app_session_required` otherwise); strict body (`lat`, `lng`, optional
    `accuracyM`, `headingDeg`, `speedMps`); `driversOpenRun()` requires the
    run's driver and the route's driver to be the caller, the caller's school,
    an active route, status `in_progress` and today. Audits `share_start` once
    per run, never the coordinates. Each post runs `evaluateArrivalAlerts()`:
    straight-line distance to each stop with riders and a location, at the
    reported speed (or 8 m/s when slower than 3 m/s), so a notice can come
    early, not late. The notice reads "{bus} is about {n} minutes from {stop}"
    and names no rider.
  - `GET /api/transport/runs/:runId/bus-location`: the run's driver, the
    school's principal or vice principal, the superintendent, and **a linked
    guardian of any rider on the route** get the latest `lat`/`lng`, accuracy,
    heading, speed and time. Audited as a read (see question 1).
  - `PUT /api/transport/runs/:runId/arrival-alerts`: the driver sets the run's
    presets. `GET`/`PUT /api/transport/arrival-alerts/preference`: the
    guardian's on/off switch.
  - `POST /api/transport/runs` starts today's run (after the pre-trip
    inspection); `POST /api/transport/runs/:runId/complete` finishes it
    (driver, or a principal for corrections), which clears the position.
- **Tests.** `eduos/test/integration/transport-bus-gps.test.js` (phone session
  only, one row, audit without coordinates, other driver `not_your_run`,
  another school or district hidden, past-day run refused, cleared on
  completion, retention, revoked rider, reassigned route),
  `eduos/test/integration/transport-eta-alerts.test.js` (fires once per stop
  and preset, only opted-in guardians at that stop, no rider names in text or
  audit), `eduos/test/integration/transport-substitute-handoff.test.js` (a
  substitute's position and presets are refused).
- **Clients.** The web app keeps location out on purpose: the Caddyfile sends
  `geolocation=()` and `test/safety-32500.test.js` and
  `test/role-apps-32400.test.js` fail on `navigator.geolocation` in
  `public/app/app.js`. The web Transport card already says "During a run, the
  driver's phone may share the bus's latest location" (`app.js`, run counts
  card). The guardian notice switch exists on the web (Account →
  Notifications) and in Flutter (`notification_settings_screen.dart`).

## 5. What is missing

- **No phone code sends a position.** `eduos/mobile/flutter/lib/ui/screens/driver_route_screen.dart`
  starts the run ("Pre-trip inspection & start run") and finishes it ("Finish
  run"), and its notice tells the driver "it does not use GPS or track
  anyone's location", which becomes untrue once this ships.
- **No location dependency.** `eduos/mobile/flutter/pubspec.yaml` has no
  location plugin (dependencies: `rive`, `flutter_svg`, `http`, `crypto`,
  `flutter_secure_storage`, `flutter_web_auth_2`, `url_launcher`,
  `video_player`). Flutter itself has no location API.
- **No permission entries.** `ios/Runner/Info.plist` and
  `android/app/src/main/AndroidManifest.xml` both say in a comment that no
  location permission is requested, and declare none.
- **No preset control.** No client calls `PUT .../arrival-alerts`, so every run
  has no presets and no notice can fire even with a position (backlog row 0.8).
- **No way to set a stop's location.** `lat`/`lng` are accepted only in the
  stop list of `POST /api/transport/routes`; the web route form does not send
  them, and stop edit and add (`PATCH`/`POST .../stops`) accept only name and
  time. `evaluateArrivalAlerts()` skips stops without a location, so most
  routes would get no notice (question 8).

## 6. Desired outcome

When the assigned driver starts today's run in the EduOS phone app, the app
sends the bus position to EduOS while the run screen is open, and stops when
the run ends. Guardians of riders at a stop receive the driver's preset notice
("Bus 12 is about 10 minutes from Oak & 3rd") once per preset. Nobody gets a
live map of the bus or of a child.

## 7. Proposed phone behaviour

Every point below stays inside the `AGENTS.md` rule in section 2.

- **Who posts.** Only the signed-in driver's EduOS phone app, only for a run
  the server reports as theirs and `in_progress` today. The server already
  refuses anyone else (`driversOpenRun()`, RLS); the app adds no second path.
- **Start.** Sharing is tied to the run. When the driver taps "Pre-trip
  inspection & start run" and the run starts, the app begins sharing. The
  first time, the app shows one plain sentence before the system prompt: "While
  your run is open, EduOS sends this bus's location so families get the
  arrival notices you set. It stops when you finish the run." Then the system
  "while using the app" prompt. If the driver declines, the run still works
  (check-ins never depend on location) and the screen says "Location is off:
  arrival notices won't be sent for this run."
- **Stop.** Sharing stops at once, and the app sends nothing more, when any of
  these happens: the driver taps "Finish run"; the driver taps "Stop sharing"
  (question 5); the server answers `run_not_in_progress`, `not_your_run`,
  `run_not_found` or `app_session_required` (a principal finished the run, the
  route was reassigned, the day changed); the driver signs out or the session
  ends; the driver leaves the run screen; or sharing has run 3 hours in one run
  (question 5), or until the server's `sharingEndsAt` on a linked field trip's
  day (section 10), when the app asks the driver to finish the run.
- **What the driver sees.** While sharing, a banner at the top of the run
  screen: "Sharing bus location for this run · last sent 10:42". When paused:
  "Location paused" with the reason (no signal, permission off, precise
  location off, phone was locked). A "Stop sharing" / "Resume sharing" button,
  44px or taller, labelled for screen readers. No map, no position figures.
  Nothing needs a tap while driving. Colours, type and words follow
  `DESIGN.md` and its checklist.
- **Phone locked, app in the background, app closed.** Sharing uses the
  foreground "while using the app" permission only. On iOS, without the
  location background mode, updates stop when the app leaves the screen or the
  phone locks. On Android, without a foreground service, updates stop when the
  app is backgrounded; Android 14 would require a `location`-type foreground
  service with its own notice to continue, and that is not built. Background
  collection is out of scope and is never built: no `UIBackgroundModes`
  `location`, no `ACCESS_BACKGROUND_LOCATION`, no foreground service. When the
  driver comes back to the open run screen, sharing resumes on its own. To
  keep sharing while the phone sits in its mount, the screen stays awake only
  while the run screen is open and sharing (question 4).
- **Offline.** A position is never put in the offline queue
  (`offline_queue.dart`): a stale position is useless and location is not a
  replayable write. Fixes taken without signal are dropped; the next fix after
  the signal returns is sent. Check-ins keep their own offline queue as today.
- **How often.** At most one post every 15 seconds, skipped when the bus has
  moved less than 25 m since the last post (question 6). That is at most 4 a
  minute against the server's limit of 60.
- **Accuracy.** Precise location is required; with "approximate" only, the app
  does not share and says so, because a fix that can be kilometres off would
  fire notices far too early. Fixes reporting worse than 100 m accuracy are not
  sent. Coordinates are rounded to 4 decimal places (about 11 m) and accuracy
  to whole metres before sending (question 6). Heading and speed are sent as
  the phone reports them (speed improves the estimate).
- **What families get.** Only TRN-ETA's preset notices, through
  `enqueueNotifications`, with no rider named, and only if the driver set
  presets and the stop has a location. Never a live map of the bus or of a
  child. No family screen calls the location read (question 1).

## 8. Scope

### In scope (one PR, roadmap item TRN-GPS, backlog row 0.7)

- `driver_route_screen.dart`: start, stop, pause and resume sharing, the
  banner and button, the corrected notice text.
- One location plugin, if the owner approves it (question 2), named and
  justified in the PR and added to `eduos/docs/THIRD-PARTY-NOTICES.md`.
- `Info.plist`: `NSLocationWhenInUseUsageDescription` only, and the comment
  updated. `AndroidManifest.xml`: `ACCESS_FINE_LOCATION` and
  `ACCESS_COARSE_LOCATION` only (Android 12 and later ask for both), and the
  comment updated.
- Keeping the screen awake while sharing, with a few lines of platform code
  (question 4).
- Dart tests (section 11), `eduos/docs/CODEBASE-MAP.md` (the driver screen now
  sends a position), the roadmap rows.

### Out of scope

- Any server, migration, RLS or grant change in this PR. Narrowing the
  guardian read (question 1) is its own separately reviewed TRN-GPS PR.
- Background or off-duty collection, foreground services, geofencing, trails,
  route history, replay of past positions.
- Any learner or guardian device location; any map for families; any
  location on the web app (it keeps `geolocation=()`).
- The preset picker (backlog row 0.8) and stop location entry (question 8).
- Substitute-driver sharing (question 7).

## 9. Dependencies

- Owner answers to the questions below.
- If question 1 is answered yes: the guardian-read narrowing PR merges first,
  so no family can read a position once phones start sending them.
- The Flutter scope reopened for this item (`MASTER-ROADMAP.md`, TRN suggested
  order).

## 10. Safety and governance check

- **Assigned driver only, active run only.** Server: `driversOpenRun()` and the
  `scope_insert`/`scope_update` policies (unchanged). App: shares only for the
  run the server returned as the driver's own, in progress, today; stops on any
  refusal.
- **Per run, never per student.** The body carries only `lat`, `lng`,
  `accuracyM`, `headingDeg`, `speedMps`; the server rejects any other key. The
  app sends no rider, stop or check-in with a position.
- **Cleared when the run ends.** Trigger on run status plus nightly retention
  (unchanged). The app stops sending at "Finish run" and on
  `run_not_in_progress`.
- **No background or off-duty collection.** Foreground permission only; no
  background mode, background permission or foreground service. Risk found in
  the merged code: the server accepts positions for an in-progress run until
  the school day ends, with no time cap, so a driver who forgets "Finish run"
  and drives home with the run screen open would still be sending. The app's
  3-hour stop (question 5) is the guard in this PR; a server-side cap would be
  a separate TRN-GPS change. (Built after the owner's answer of 25 December 2026:
  the server refuses positions 3 hours after the run's start, `sharing_time_up`.)
- **Field trip exception (owner, 26 December 2026, "Link the trip").** The
  school's principal, a vice principal acting as one, or the superintendent puts
  bus routes on a field trip (`db/405_trngps_field_trip_buses.sql`; web Field
  trips "Buses", phone "Trips and programs"). On the trip's date, while the trip
  is approved, a linked route's run takes the bus's position until 1 hour after
  the trip's planned return in the school's time zone, or 3 hours from the run's
  start if that is later. Daily runs, a run on another date, a planned or
  cancelled trip's run and an unlinked route keep the 3 hours. Every run still
  ends by itself: a trip returns the same day. The server sends the end to the
  run's own driver only, as `sharingEndsAt` on `GET /api/transport/today`, and
  the phone stops itself then (3 hours from its first position if the server
  sends none). Leads link and unlink only while the trip is planned or approved
  and hasn't passed; the route's own driver reads its links; nothing about a
  link reaches a family. Tests: `test/integration/field-trip-buses.test.js`,
  `mobile/flutter/test/bus_location_sharing_test.dart`.
- **No named-minor tracking.** No learner device is read. A guardian who could
  read the live bus position while their child is checked on board would in
  effect see the child's location, which is why question 1 proposes removing
  the guardian read.
- **Notifications.** Unchanged: bus label, minutes and stop name; no rider.
- **Tenant and school boundaries, CSRF, limiter order, grants.** Unchanged; no
  new route, table or grant in this PR.
- **No camera, no new web capability.**

## 11. Acceptance criteria and verification

| # | Criterion | Evidence |
|---|---|---|
| 1 | The assigned driver starts today's run; with permission granted the app posts the position and the banner shows "Sharing bus location for this run" | Dart widget test with a fake location source and fake API: run started → post to `/api/transport/runs/{id}/bus-location` with only the five keys |
| 2 | Coordinates are rounded to 4 decimals; fixes worse than 100 m and approximate-only fixes are not sent; at most one post per 15 s; no post under 25 m of movement | Dart unit test on the send decision |
| 3 | "Finish run" stops sharing; no post after it | Dart test |
| 4 | **Negative, run ended:** server answers `run_not_in_progress` (principal finished it, or the day changed) → the app stops and posts nothing more | Dart test; server side already covered in `transport-bus-gps.test.js` (completed and past-day runs) |
| 5 | **Negative, another driver:** a driver whose run is not theirs gets `not_your_run` and the app stops | Existing integration test (`otherDriver` → 403 `not_your_run`); Dart test for the stop |
| 6 | **Negative, substitute without the run:** a substitute on coverage is refused (403) and the app shows sharing is off for substitute runs | Existing `transport-substitute-handoff.test.js`; Dart test for the message |
| 7 | **Negative, family reading a location:** if question 1 is yes, `GET .../bus-location` and a direct `SELECT` as a linked guardian return no position | New integration test in the separate narrowing PR, replacing today's positive guardian assertions |
| 8 | Permission declined, or approximate only: the run and check-ins still work, nothing is posted, the screen says why | Dart test |
| 9 | Offline: no position enters the offline queue | Dart test on `offline_queue.dart` contents |
| 10 | App backgrounded or screen left: sharing stops; returning to the open run screen resumes it | Dart lifecycle test; real-device check (section 13) |
| 11 | Sharing stops after 3 hours in one run and asks the driver to finish | Dart test with a fake clock |
| 12 | Android manifest has no background location permission and no foreground service; `Info.plist` has no location background mode or "Always" key | Dart or Node static test reading both files |
| 13 | Accessibility: banner and button labelled, 44px targets, contrast | `flutter test` semantics checks; `DESIGN.md` checklist in the PR |
| 14 | Existing TRN-GPS, TRN-ETA and substitute integration tests stay green; web location bans stay green | CI integration and unit runs |

Report which of these ran locally separately from what CI runs.

## 12. Rollback

The change is app-only. To roll back, ship an app build without the sharing
code (or revert the PR); the server keeps refusing anything but the assigned
driver's in-progress run, and any stored position is deleted when the run ends
and by nightly retention. No data migration to undo. If store review or a
district objects before release, the PR is held, and nothing on the server
changes.

## 13. What can't be verified without a real device

- Real iOS and Android permission prompts, the "precise location" switch, and
  what each OS does to location updates when the phone locks or the app is
  backgrounded.
- Fix accuracy and timing on a moving bus, and whether notices arrive near the
  set minutes on real roads.
- Battery use with the screen kept awake for a full run.
- Store review: Apple's App Privacy answers (precise location, linked to the
  driver's account, app functionality) and Google Play's Data safety form must
  be updated. The EduOS app is also used by learners; if it is listed in
  Apple's Kids category or Google Play's Designed for Families programme, their
  location rules must be checked before submission. Not verified here.

## 14. Notes from reading the code

- `ENG-04-REQUIREMENTS.md` section 4 lists "bus-driver GPS tracking" as blocked
  without the "off-duty or background" words and without the TRN-GPS
  carve-out that `AGENTS.md` has. `AGENTS.md` wins; ENG-04's wording could be
  aligned in a separate docs fix.
- `POST .../bus-location` uses `INSERT … ON CONFLICT DO UPDATE`, which
  `AGENTS.md` warns applies the SELECT policy. It works here because the
  driver passes `scope_read` through `eduos_drives_run()`; covered by the
  "overwrites one row" test.
- The roadmap row for TRN-GPS says "guardian sees only own child's run", which
  matches the merged read but not this brief's "notices only" (question 1).

## Open questions for the owner

1. **Families and the bus position.** The merged `GET .../bus-location` and
   its RLS let a linked guardian read the live bus position, and the test
   asserts it. Suggested: yes, no family sees a map or a position in any app;
   a separate, reviewed TRN-GPS PR removes the guardian branch from the route
   and from `scope_read`, with a negative test, and merges before phones start
   sharing.
2. **New app dependency.** Flutter has no location API and `pubspec.yaml` has
   no location plugin. Suggested: yes, add one widely used plugin
   (`geolocator`), pinned, named with its reason in the PR and listed in
   `THIRD-PARTY-NOTICES.md`, rather than writing our own Swift and Kotlin
   location code.
3. **Foreground only.** Suggested: yes, sharing runs only while the run screen
   is open; when the phone locks, the app is backgrounded or it is closed,
   sharing pauses. No background mode, background permission or foreground
   service, now or in this item.
4. **Keep the screen awake.** Suggested: yes, keep the screen on only while the
   run screen is open and sharing, with a few lines of native code (no
   package), so a mounted phone keeps sending; it ends with the run or when
   the driver leaves the screen.
5. **Start and stop.** Suggested: yes, sharing starts when the driver starts
   the run (one explanation and the system prompt the first time), has a "Stop
   sharing" / "Resume sharing" button, and always stops at "Finish run", on any
   server refusal, at sign-out, and after 3 hours in one run, when the app
   asks the driver to finish the run.
6. **Rate and accuracy.** Suggested: yes, at most one post every 15 seconds,
   none under 25 m of movement, precise location required, fixes worse than
   100 m dropped, coordinates rounded to 4 decimals (about 11 m) in the app.
7. **Substitute drivers.** The merged code (db/344 and its test) refuses a
   substitute's position and presets, so substitute runs send no notices.
   Suggested: yes, keep that; the app tells a substitute "Location sharing is
   off for substitute runs", and any change gets its own review.
8. **The rest of TRN-ETA.** Notices also need the run's presets (no client
   calls `PUT .../arrival-alerts`) and stop locations (no screen sets them).
   Suggested: yes, two separate PRs after this one: the driver's preset picker
   (backlog row 0.8), and a manager field to type a stop's latitude and
   longitude by hand (no geocoding service), each with its own review.

## Owner's answers (24 December 2026)

The owner answered "Use all 9": all eight suggested answers above stand as written (the ninth was about HSP-10
reminders). Build order, one reviewed pull request each:

1. Remove the guardian's read of the live bus position (question 1), with a negative test, before any phone shares.
2. The driver's phone shares during the active run (questions 2 to 7): the `geolocator` package, foreground only, the
   screen kept on while sharing, start with the run, Stop and Resume, stop at Finish run, sign-out, any refusal or after
   3 hours, at most every 15 seconds and 25 metres, rounded to about 11 metres, refused for substitute drivers.
3. The driver's preset picker, then typed stop locations (question 8).

Slice 2 (merged, #1005; iOS foreground-only setting #1010): the driver's phone shares as section 7 says, in `driver_route_screen.dart` and
`lib/core/bus_location_sharing.dart`, with the Dart tests in `mobile/flutter/test/bus_location_sharing_test.dart`
(section 11 rows 1 to 11 and 13) and `test/trn-gps-foreground-only.test.js` (row 12).

Step 3, typed stop locations (merged, #1015): a principal or the superintendent types a stop's latitude and longitude by hand, or clears both, in the web and Flutter stop editors through `PATCH /api/transport/routes/:routeId/stops/:stopId`; only the managers' route list returns the numbers, and the audit names the field, never the coordinates.
Step 3, stop location reads (merged, #1043, migration 403): the runtime role can't select `transport_stops.lat`/`lng`, so no session reads them by direct SQL; managers get them from `eduos_transport_stop_locations`, `evaluateArrivalAlerts()` gets only distances from `eduos_transport_arrival_distances` for the assigned driver's open run, and the route history says a location was set, changed or cleared, never the numbers.
Step 3, the preset picker (merged, #1016): on the driver's own open run, the phone and web Route screens offer 2, 5 and 10
minutes (up to three, saved with one button before driving) through `PUT .../arrival-alerts`, `GET /api/transport/today`
returns `arrivalAlertMinutes` only when the run's and the route's driver are the caller, and substitute runs say notices are off.

Server-side 3-hour limit (merged, #1045): `POST .../bus-location` answers 409 `sharing_time_up` once a run started more than 3 hours ago, whether or not the phone restarted; the phone shows "Sharing stopped after 3 hours. Tap Finish run when the run is over." Presets and check-ins are not affected.
