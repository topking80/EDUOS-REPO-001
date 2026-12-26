# TRN-06 transportation eligibility and authorization: requirements (ENG-04)

Status: **requirements agreed (23 December 2026): the owner answered "Use all 12".** The
backlog marks TRN-06 "ENG-04 first" (`docs/MASTER-ROADMAP-PR-BACKLOG.md`, row
4.4). The owner reviews scope and privacy before any code. The open questions
at the end each carry a suggested answer.

## 1. Problem

A district decides which learners it carries by bus and why: a learner who
lives too far to walk, one whose walk crosses a dangerous road, one who attends
a program at another site, or one given a spare seat as a courtesy. Families
ask for a bus and want to know the answer and the reason.

EduOS today keeps only the result: a learner is on a route at a stop
(TRN-03). It keeps no reason, no school year, no rule, and no request from the
family. Nobody can tell whether a rider is meant to be on the bus, whether the
reason still holds this year, or why a family was told no. A principal can put
any learner of the school on any route, and nothing reminds anyone when a
learner's reason for riding has ended.

## 2. Who is involved

District schools only. Private-school links and homeschool families have no
district bus routes in EduOS and are out of scope.

- **Guardian:** asks for a bus for their child, gives the home address, and
  wants to know the answer and the reason in plain words.
- **Learner:** rides the bus. Sees their own bus and stop, as today.
- **Transport manager:** not a separate role in EduOS. It is the school's
  principal and vice principal at their own school, and the superintendent for
  the whole district (`eduos_transport_manager()`, permission
  `transport:manage`). They decide eligibility and put riders on routes.
- **Principal and vice principal:** the school's transport managers (above).
- **School secretary:** often takes paper requests at the front desk. Has no
  transport permission today; a secretary named to the dismissal crew (db/227)
  sees today's bus runs at their own school.
- **Driver:** drives the route. Sees each rider's name, grade, stop and, during
  the run, photo.
- **Superintendent:** sets the district's rules and answers a family's request
  for a second look.

## 3. Current behaviour (on `main` at 46d0cbbe)

- **Routes and stops.** `transport_routes`, `transport_stops` (db/012), with
  editing, retiring and history (db/265, db/285, db/352). A stop is a named
  pickup point; db/216 added an optional latitude and longitude per stop, used
  only for arrival notices (TRN-ETA).
- **Rider authorization (TRN-03, Verified, #419).** `transport_rider_assignments`
  (db/012) holds route, stop, learner, who and when, and revoke fields.
  `POST /api/transport/routes/:routeId/riders` and `DELETE
  .../riders/:studentId` in `src/transport-routes.js` let a transport manager
  put a learner of the route's school on an active route at one of its stops,
  and revoke. `db/231_transport_rider_guard.sql` holds the same rules on direct
  SQL. The row has no reason, school year or rule. Acceptance:
  `test/integration/transport-rider-authorization.test.js`.
- **No rider screen.** Neither the web app nor Flutter calls the rider routes.
  Assigning and revoking is API only today.
- **Who reads riders.** RLS on `transport_rider_assignments` (db/012, redefined
  in db/046): staff who can see the learner, the vice principal at the school,
  the route's driver, and the linked family. `GET /api/transport/today` gives
  the driver the manifest, school leaders and the dismissal crew run status,
  teachers their roster learners, and families their own children.
- **No home address anywhere.** `students` has none. `enrollment_applications`
  (db/062) keeps the guardian's name, email and phone, not an address.
  `enrollment_documents` can hold a `proof_of_residence` file, stored in the
  database, for enrolment review only.
- **No distance, walk zone, hazard route, attendance boundary or transport
  program** in `src/` or `db/`. The school's position exists only in
  `school_weather_points` (db/124), set for weather alerts.
- **No seat count** on a route or bus.
- **Custody.** `eduos_is_linked_student()` (db/202) already stops a guardian
  under a custody restriction from reading as a family where the school's
  setting says so.
- **Deletion and retention.** `eduos_purge_student()` (db/203) deletes a
  learner's rider rows and check-ins. `RETENTION_TRANSPORT_DAYS` (400 days,
  `src/retention.js`) covers bus runs and check-ins.
- **Accommodations.** `student_accommodations` (db/014) is the per-learner
  record that LRN-07 (special education and accommodations) builds on.

## 4. Desired outcome

1. The superintendent sets the district's eligibility rules once: walking
   distance limits by grade, a list of hazard routes, a list of programs that
   carry transport, and whether courtesy riders are allowed.
2. For each learner and school year, a transport manager records a decision:
   eligible (with its basis) or not eligible. Every decision is kept, with who
   made it and when.
3. A guardian asks for a bus in the family app, gives the home address, and
   sees the answer and its basis in plain words. They can ask for one second
   look.
4. Putting a learner on a route shows whether they have a current decision.
   Nothing puts a learner on, or takes a learner off, a bus automatically.
5. Transport managers see a list of riders whose decision has ended or says
   not eligible, and act on each by hand.

## 5. Scope

### In scope

- District rules: distance limits per grade band, hazard route list, program
  list, courtesy on or off, and whether a rider needs a current decision
  (warn or require).
- Eligibility decisions per learner per school year, append-only, with a basis
  and, for distance, the distance the manager measured.
- The learner's home address, given by the guardian or typed by a transport
  manager, as a closed record.
- Guardian requests and one review by the superintendent.
- The check at rider assignment (warn or refuse, per the district setting) and
  the "riding without current eligibility" list.
- Web screens for managers and guardians, including assigning and revoking
  riders through the existing TRN-03 routes. Flutter screens for guardians and
  a read view for managers.

### Out of scope

- **TRN-10, accessible transportation accommodations.** It depends on LRN-07.
  It joins here later as a fifth basis, "required by the learner's plan",
  recorded on the same decision with no plan detail, and read from LRN-07's
  record (`student_accommodations` or its successor), never copied into
  transport tables.
- Any transport tied to a learner's housing situation or foster placement.
  That is sensitive (housing and legal matters) and needs its own brief.
- Measuring distance from any device location, the bus position (TRN-GPS) or a
  map or geocoding service. See open question 3.
- Route planning or optimisation, seat counts, and any scoring, ranking or
  prediction about learners.
- Automatic assignment or removal of riders, and moving decisions between
  schools or districts.
- Fees for riding.
- Attendance boundaries and school assignment (which school a learner attends).
  TRN-06 decides only whether a learner rides to the school they already
  attend.

## 6. Dependencies

- Merged: TRN-03 rider authorization (#419, db/231), TRN-01 route and stop
  editing (db/265, db/285), custody scope (db/202), learner records deletion
  (db/203), the notification outbox (`enqueueNotifications`).
- An appeal pattern to copy: athletic sanction appeals (db/383).
- The owner's answers to the open questions.

## 7. Authority

"School" means the learner's own school. Nothing below reaches another school
or district.

| Action | Guardian | Learner | Transport manager (principal, VP) | School secretary | Driver | Superintendent | Everyone else |
|---|---|---|---|---|---|---|---|
| Set district rules | No | No | No | No | No | Yes | No |
| Ask for a bus (request) | Own child, not under a custody restriction | No | Enters a paper request for a family | No (open question 10) | No | Any school | No |
| Give or change the home address | Own child | No | Learners at the school | No | No | Any school | No |
| Read the home address | Own child | No | Learners at the school | No | No | Any school | No |
| Record an eligibility decision | No | No | Learners at the school | No | No | Any school | No |
| See the decision and basis | Own child, plain words | No | Learners at the school | No | No | Any school | No |
| See the measured distance | Own child | No | Learners at the school | No | No | Any school | No |
| Ask for a second look | Own child, once per decision | No | No | No | No | No | No |
| Decide a second look | No | No | No | No | No | Yes | No |
| Put a learner on a route or revoke (TRN-03) | No | No | Yes | No | No | Yes | No |
| See "riding without current eligibility" | No | No | Their school | No | No | Counts per school, and any school's list | No |
| See the bus and stop | Own child (today) | Own (today) | Yes (today) | Crew: today's runs (today) | Riders on their route: name, grade, stop, photo during the run (today) | Yes (today) | Teachers: roster learners (today) |

Everyone else gets nothing new: teachers, counsellors, nurses, the chief of
staff, IT administrators, the dismissal crew, volunteers, other districts,
vendors and every AI feature. A guardian under a custody restriction where the
school's setting covers the family app (db/202) cannot ask, read or get
notices. A principal at another school reads nothing about a learner here.

## 8. Acceptance criteria

### Happy path

- Given the superintendent has set a walking limit of 1.5 miles for grades K
  to 5, when the principal at S1 records "Eligible, distance, 2.1 miles" for a
  grade 3 learner for 2026-27, then the decision is stored with who and when,
  and the guardian sees "Eligible for the bus: lives more than 1.5 miles from
  school."
- Given a guardian, when they ask for a bus for their child with a home
  address, then the request shows to the school's transport managers as
  waiting, and the guardian sees "Received".
- Given a decision of "Not eligible", when the guardian asks for a second look
  with a short note, then the superintendent sees it, decides it, and the
  guardian sees the answer.
- Given the district setting "warn", when a manager puts a learner with no
  current decision on a route, then the assignment succeeds and the answer
  carries a warning; with "require", the same call answers
  `eligibility_required` and stores nothing.
- Given a rider whose 2025-26 decision ended, when the 2026-27 school year
  starts, then the learner appears on the managers' "riding without current
  eligibility" list and is still on the route.

### Authorization and negative cases

- A teacher, driver, counsellor, nurse, crew member, school secretary, chief
  of staff or IT administrator asking for a home address, a decision or a
  request gets 404, in the API and as the runtime role in direct SQL.
- A principal or vice principal at S2, or anyone in another district, reads and
  writes nothing for an S1 learner.
- A guardian of learner A cannot read or change anything for learner B, on the
  same bus or not.
- A guardian under a custody restriction cannot ask, read the address or
  decision, or get notices.
- A guardian cannot record a decision, and cannot ask for a second look twice
  on the same decision.
- The driver's manifest carries exactly the fields it carries today (name,
  grade, stop, and photo during the run). No address, basis, distance,
  courtesy flag or request crosses to the driver, tested by field list.
- A decision of "Not eligible", or a decision ending, never revokes a rider;
  a decision of "Eligible" never creates one. Tested by counting rider rows
  before and after.
- No route, table or function accepts a latitude, longitude or device position
  for a learner or a home address.

### Failure and recovery

- An address that is empty, too long or has control characters is refused
  with `invalid_address`; a distance outside 0 to 100 is refused.
- Two managers recording at once: both decisions are kept (append-only); the
  latest is the answer. No `INSERT … ON CONFLICT`.
- A basis that names a hazard or program not on the district's list is
  refused.
- Writes are never queued offline in Flutter; a failed save says so.

### User experience

- Web: a Transport eligibility card for managers (rules for the
  superintendent, requests, decisions, the "riding without current
  eligibility" list, and assigning or revoking riders); the family's bus card
  gains "Ask for the bus" and the answer. Flutter: the guardian's request and
  answer; the manager's read view.
- Labels, keyboard, focus, contrast and 44px targets per `DESIGN.md`; axe in
  the browser smoke test.
- Words: "Ask for the bus", "Received", "Eligible for the bus", "Not eligible
  for the bus", "Courtesy seat for 2026-27", "Ask for a second look". The
  basis is said plainly ("lives more than 1.5 miles from school", "the walk
  crosses Route 9", "attends the Career Center"). No code words.

### Operations

- Audit events carry IDs, the school year and counts only, never an address,
  a distance, a note or a basis.
- Notifications: the guardian gets "Bus eligibility update for Alice. Open
  EduOS to see it." Email, SMS and push say only "You have a new EduOS
  notification. Open the EduOS app to read it." No address, basis or decision
  in any notice. Managers get "New bus request at <school>."

## 9. Data lifecycle

| Data | Class | Stored where | Kept |
|---|---|---|---|
| District rules (limits per grade band, hazard list, program list, courtesy on or off, warn or require) | Settings | One district row, changes audited | While in use |
| Eligibility decision (learner, school, school year, outcome, basis, named hazard or program, measured distance, who, when) | Learner record | New append-only table, forced RLS, school scope | The school year it covers plus `RETENTION_TRANSPORT_DAYS`; deleted with the learner's records (db/203) |
| Home address (street, unit, city, postal code) | Sensitive: safety and access | New table of its own, forced RLS, closed to every role but those in section 7 | One current address per learner. A replaced address is deleted at once. Deleted when the learner's records are deleted or the learner leaves the school |
| Guardian request and second look (note up to 500 characters, status, who, when) | Learner record | New table, forced RLS | Same as the decision |
| Reads of a home address | Log | Audit events with IDs only | The audit period |

- **No deletes by the runtime role** except replacing the address. Decisions
  and requests are corrected by adding a row.
- **Transfers.** Nothing moves to another school or district. A learner who
  changes school needs a new decision at the new school. The address is not
  part of learner transfer packages.
- **Export.** The learner records export leaves out the home address (the
  guardian gave it and holds it) and gives decisions as outcome, basis and
  school year only.
- **Consent.** The guardian provides the address to ask for transport. It is
  used for that alone, shown to no one else, and sent to no third party.

## 10. Safety and governance checks

- Forced RLS and `tenant_isolation` on every new table, with
  `eduos_close_to_chief_of_staff()` where it applies; grants only in
  `runtime_grants.template.sql`.
- Any definer uses `SET search_path = public, pg_temp`, tests the role with
  `eduos_ctx_role()`, and never calls an owner-trusting helper.
- CSRF on every write; per-account limiters after `requireSession`.
- **No location tracking of a child.** Distance comes from the stored address,
  the school and route stops, measured by a person. No GPS, no device
  location, and the bus position (TRN-GPS) is never read for eligibility.
- **No third-party sharing.** No address goes to a map, routing or geocoding
  service.
- **No automatic decisions.** EduOS never decides eligibility, never assigns or
  removes a rider, and never ranks or scores learners for seats. A person makes
  every decision.
- **No profiling.** A decision is about one school year's ride, never a label
  on the learner's profile, Student 360 or reports.
- Notifications carry no address, basis or decision.
- No compliance claim: EduOS does not say a district meets any state's
  transportation rules. The district sets its own limits.
- No camera, no `prompt`/`confirm`/`alert`/`localStorage` in the web app.

## 11. Verification evidence

| Requirement | Evidence |
|---|---|
| Who reads and writes decisions, addresses and requests | Runtime-role integration tests: S1 principal, VP and superintendent yes; S2 principal, teacher, driver, crew, secretary, counsellor, nurse, chief of staff, IT, other district, guardian of another learner, restricted guardian no; direct SQL refused |
| Driver manifest unchanged | Field-list test on `GET /api/transport/today` for the driver |
| No automatic assignment or removal | Rider row counts before and after decisions and year end |
| Warn and require at assignment | Integration test of `POST /api/transport/routes/:routeId/riders` under each setting |
| No location input | Route validation tests and a schema check for location columns on the new tables (as `test/role-apps-32400.test.js` does) |
| Migrations and grants | `test/migration-grants.test.js`, `test/integration/rls-coverage.test.js`, populated upgrade |
| No sensitive words | Notification body and audit detail scans for a seeded address and note |
| Retention and deletion | Records purge removes decisions, requests and the address |
| Screens | Browser smoke with axe per role; Flutter tests |

Tests that need PostgreSQL, a browser or Flutter run in CI; each PR reports
what was run locally separately.

## 12. Slice plan

One slice per PR, branched from `main`.

1. **Rules and decisions (smallest useful piece, server).** The district rules
   row and the append-only decision table; the superintendent sets rules; a
   transport manager records decisions for learners at the school; the rider
   assignment answer warns or refuses per the setting; the "riding without
   current eligibility" list. No address yet: the manager types the distance
   they measured. Negative tests as section 8.
   **Built (db/386):** `transport_eligibility_rules` and
   `transport_eligibility_decisions`; `GET`/`PUT /api/transport/eligibility/rules`,
   `GET`/`POST /api/transport/eligibility/students/:studentId/decisions`,
   `GET /api/transport/eligibility/riders-without-current`; the warning or
   `eligibility_required` at `POST /api/transport/routes/:routeId/riders`, also
   held by the db/231 guard. Limits are stored per grade (a band is the grades
   that share one). A decision is for this school year or the next. Guardians
   read nothing yet (slice 3). Acceptance:
   `test/integration/transport-eligibility.test.js`.
2. **Home address (server).** The closed address table; the guardian and
   managers give, change and read it; replace deletes the old one; records
   deletion removes it; the export leaves it out.
   **Built (db/388):** `transport_home_addresses`, one current address per learner (street, unit, city,
   postal code), behind definers; `GET`/`PUT /api/transport/eligibility/students/:studentId/home-address`
   for the linked parent or guardian, the principal or vice principal at the learner's school and the
   superintendent, 404 for everyone else. A guardian under a custody restriction gets nothing, whatever
   the school's custody scope. Replacing deletes the old row; a change of the learner's school, records
   deletion (db/203) or `records_deleted_at` removes it. The records export leaves it out; audit rows
   carry IDs only. Nothing geocodes or measures from it. Acceptance:
   `test/integration/transport-home-address.test.js`.
3. **Guardian requests and second look (server).** Requests with the address
   and a note; the manager's decision answers the request; one second look,
   decided by the superintendent; neutral notices.
   **Built (db/389):** append-only `transport_eligibility_requests`,
   `transport_eligibility_second_looks` and `transport_eligibility_second_look_answers`, behind definers;
   `GET`/`POST /api/transport/eligibility/students/:studentId/requests` (the linked guardian, never under a custody
   restriction; the principal or vice principal enters a paper request, marked as entered by the school; the
   superintendent at any school), `GET /api/transport/eligibility/requests` (waiting requests for the school's
   managers), `POST /api/transport/eligibility/students/:studentId/decisions/:decisionId/second-look` (the guardian,
   once per current "not eligible" decision), `GET /api/transport/eligibility/second-looks` and
   `POST /api/transport/eligibility/second-looks/:secondLookId/answer` (the superintendent only). The request saves
   its address through slice 2's record; one open request per child per school year; a request's answer is the
   latest decision for its learner, school and year made after it, in plain words for the family. The
   superintendent's answer is a new decision through slice 1's path and gets no second look. Notices say only "A new
   bus request is waiting.", "A bus decision is waiting for a second look." and "There's an update on your bus
   request for <first name>. Open EduOS to see it." The records export gives the year, program and dates, never a
   note. Nothing adds or removes a rider. Acceptance: `test/integration/transport-requests.test.js`.
4. **Web screens.** Managers' Transport eligibility card (rules, requests,
   decisions, the list, and assigning or revoking riders through the existing
   TRN-03 routes); the family's "Ask for the bus" and answer.
   **Built (web only, no server change):** `busEligibilityPanel()` in `public/app/app.js`, in the Transport view for
   the principal, vice principal and superintendent: the district rules (the superintendent edits them; managers read
   them), waiting requests with Answer, the riding without current eligibility list (the superintendent's counts per
   school, then one school's list) with Open and Take off the bus, a learner search, and one learner's decisions with
   Record decision, home address, requests, paper request entry and Put on a bus, which shows the district's warning or
   refusal in plain words. The superintendent also sees second looks waiting, with Decide for the reviewed decision's
   school year. `familyBusCard()` in the family's Arrival view: per child, Received or the answer in plain words with
   the measured walk, Ask for a second look on a "not eligible" answer, and Ask for the bus (school year without an open
   request, address, optional program and note). A child the API refuses (a custody restriction, no district bus) gets
   no card. Drivers and every other role see nothing new. The family can't read the district's program list, so the
   program is typed and checked by the API (`program_not_listed`). Acceptance: the TRN-06 slice 4 block in
   `test/browser/app-smoke.test.js`, with axe.
5. **Flutter screens.** The guardian's request and answer; the manager's read
   view.
   **Built (Flutter only, no server change):** `mobile/flutter/lib/ui/screens/bus_eligibility_screens.dart`.
   `FamilyBusCard` in the family's Arrival tab, one per child from `/api/home`: Received or the answer in plain words
   with the measured walk, Ask for a second look on a "not eligible" answer, and Ask for the bus (this school year or the
   next without an open request, the address on file filled in, the program typed by name, an optional note). A child the
   API refuses gets no card, and its address is never read. `BusEligibilityEntry` in the Transport tab for the principal,
   vice principal and superintendent opens a read-only view: requests waiting, riding without current eligibility (the
   superintendent's counts per school, then one school's list) and one learner's decisions. Decisions, rules, addresses,
   paper requests, second looks and riders stay on the web. Drivers and every other role see nothing new; no new tab.
   Writes are never queued offline; a failed save says nothing was saved. Acceptance:
   `mobile/flutter/test/bus_eligibility_test.dart`.

## 13. Notes from reading the code

- TRN-03 is the authorization record and TRN-06 builds on it, not beside it:
  the decision explains a rider row, it does not replace it.
- There is no transport manager role. Using the principal, vice principal and
  superintendent keeps the existing `transport:manage` permission and
  `eduos_transport_manager()` policies. A vice principal's session runs as
  `principal` with membership role `vice_principal` (`src/auth.js`), so VPs
  already assign riders today.
- No web or Flutter screen assigns riders yet, so slice 4 is the first place a
  manager can do it without the API.
- Stop coordinates (db/216) exist for arrival notices. Using them, or the
  weather point (db/124), to compute a learner's distance would widen their
  purpose; this brief keeps distance a measured number typed by a person (open
  question 3).
- No seat count exists, so courtesy riders cannot be limited by EduOS; the
  manager decides by hand.

## Owner's answers (23 December 2026)

The owner answered "Use all 12": every suggested answer in the open questions below is decided as written. The questions stay below as the record of what was asked.

## Open questions for the owner

1. **Who decides eligibility?** Suggested: the school's transport managers
   (principal and vice principal) decide for their school, and the
   superintendent may decide for any school. No new transport director role in
   these slices.
2. **Which rule types?** Suggested: four bases for "eligible": distance (the
   walk is longer than the district's limit for the learner's grade band),
   hazard route (the walk crosses a hazard on the district's list), special
   program (a district-listed program at another site), and courtesy rider
   (a spare seat, only where the district allows it). "Required by the
   learner's plan" waits for TRN-10.
3. **How is distance measured without tracking a child?** Suggested: from
   stored addresses and route stops only, never GPS. The manager measures the
   walking distance from the home address to the school, or to the nearest
   stop, with the district's own map, and types it in. EduOS sends no address
   to a map or geocoding service, and never reads a device location or the bus
   position for this.
4. **Does an eligibility change ever remove a rider automatically?**
   Suggested: never. An ended or "not eligible" decision puts the learner on
   the "riding without current eligibility" list, and a manager revokes by
   hand. An "eligible" decision never assigns a route either.
5. **Must a rider have a current decision before being put on a route?**
   Suggested: the superintendent chooses warn or require; districts already
   on EduOS start on warn, new districts on require, so no current rider is
   refused at the upgrade.
6. **How does a guardian ask?** Suggested: in the family app, per child: the
   home address, the program if one applies, and an optional short note. One
   open request per child per school year. The guardian sees "Received", then
   the answer and its basis in plain words.
7. **Can a guardian contest a "not eligible"?** Suggested: yes, one second
   look per decision, with a note, decided by the superintendent, whose answer
   stands.
8. **How long does a decision last?** Suggested: one school year. Renewing is a
   new decision; the end of the year ends nothing on the bus (question 4).
9. **What does the driver see?** Suggested: nothing new. Name, grade, stop,
   and the photo during the run, as today. Never the address, basis, distance,
   courtesy status or request.
10. **May a school secretary enter a family's paper request?** Suggested: not
    in these slices. The principal or vice principal enters a paper request,
    marked as entered by the school. A secretary role can be added later with
    its own review.
11. **Courtesy riders.** Suggested: off unless the superintendent turns them
    on; decided by hand for one school year; when the bus is full, the manager
    revokes by hand. EduOS keeps no seat count yet.
12. **Who may hold the home address, and for how long?** Suggested: only the
    linked guardian, the school's transport managers and the superintendent;
    one current address per learner; a replaced address is deleted at once;
    the address is deleted with the learner's records or when the learner
    leaves the school, and never leaves EduOS.
