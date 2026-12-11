# VISIT-01: front-office visitor sign-in and the visitor roster in an emergency (ENG-04 brief)

Status: **draft for the owner; not ready for implementation.** No code has been written. The owner picked visitor management on 11 December 2026 after school secretaries got their phone tabs (#589). The decisions in section 9 are the owner's.

VISIT-01 is a proposed roadmap ID. It covers the everyday visitor at the front office. It does not replace the guest-speaker brief (`TEACHER-GUEST-SPEAKER-REQUIREMENTS.md`, backlog rows 5.1 to 5.4). Instead it builds the visitor list and the emergency roster that brief asks for (row 5.4, TEACH-VISITOR), so that a guest speaker's pass checks in at the same desk.

## 1. Problem

- **Problem:** the school office can't record who is in the building who isn't a student or staff member. A parent dropping off a lunch, a contractor fixing the boiler, a volunteer for an afternoon club and a delivery driver are all signed in on paper or not at all. During a lockdown or evacuation, leaders can account for students and rooms in EduOS, but not for visitors.
- **Users and context:** district schools only. The school secretary works the front desk, with the principal and vice principal. Homeschool families and private schools are separate contexts and stay out.
- **Current behavior (read from the code on `main` at #586):**
  - No table, route or screen mentions visitors (`db/`, `src/`, `public/app/` and the Flutter app were searched).
  - The secretary role (`src/policy.js`) can read schools, branding and safety. It can report a room's status during an alert (`src/safety-rooms.js`) and can serve on the dismissal crew (`db/227`).
  - During an incident, teachers record roll call for students, adults in each room report counts and status (`db/119`), and leads see a board of students missing, injured, extra and unaccounted (`/api/safety/incidents/:id/board`). Room reports count adults in the room, but nobody counts visitors.
  - Pick-up release goes through the pick-up desk with approved adults, custody restrictions (`db/200` to `db/205`) and early dismissals. Signing in at the front office has nothing to do with that today.
  - Volunteers have their own role, certification with an expiry date and activity roster (`db/259` to `db/261`).
- **Desired outcome (to confirm):** the front office signs visitors in and out in EduOS. Staff can see who is on site now. When an alert goes live at the school, the leads, the SRO and the front office get a roster of every visitor who is signed in and hasn't left, and can mark each visitor as accounted for.

## 2. Scope

**In scope (proposed):**
- Sign a visitor in at their school: name, kind of visitor, why they're here, and who or what they're visiting (a staff member or an office).
- Sign them out, and see today's list (on site now, and those who left).
- An end-of-day list of visitors who never signed out, for the office to close.
- An emergency roster: once an incident is live at the school, everyone signed in and not signed out, each of whom can be marked accounted for, not found, or already left. This mirrors student roll call.
- Guest speakers: the visit-bound pass from the guest-speaker brief checks in and out at this same desk and appears on the same roster.
- Volunteers: when a volunteer signs in, the desk sees whether their certification is current (`db/259`). Nothing else about them is shown.
- Audit for every sign-in, sign-out, roster read and accountability mark.
- Web first. Flutter for the secretary's phone and tablet comes next.

**Out of scope:**
- Signing a student in or out, or releasing a student. Early dismissal and release stay at the pick-up desk. Signing in at the front office never lets anyone collect a child.
- Any camera, photo, face matching or voiceprint. These are blocked capabilities in EduOS.
- Tracking where a visitor is in the building. A visitor is either on site or not.
- Accounts for visitors, and any visitor-facing screen (apart from the guest speaker's pass, which that brief covers).
- Contractor onboarding, vendor access to EduOS, and background checks. Screening belongs to the district, as the guest-speaker brief already records.
- Texting or emailing visitors.

**Dependencies:** SAFE-01 to SAFE-05 (incidents, roll call and the board); the guest-speaker brief (rows 5.1 to 5.4) for passes; OPS-11 volunteers (`db/259` to `db/261`).

## 3. Authority (proposed, to confirm in section 9)

| Action | Who | Boundary |
|---|---|---|
| Sign a visitor in or out | School secretary, principal (vice principals sign in as principal) | Own school only |
| See today's visitor list | School secretary, principal, the school's SRO | Own school only |
| See the emergency roster and mark visitors | School secretary, principal, the school's SRO, the superintendent (read only) | Only while an incident is live at that school, plus its debrief afterwards |
| See past visitor records | Principal, superintendent | Own school, or own district |
| Change or delete a past record | Nobody. A mistake gets a correcting entry. | Audited |
| Teachers, other staff, families, students, volunteers | No access | Negative tests for each |

## 4. How it fits the safety features already built

- **Lockdown, shelter, hold or evacuation goes live:** the school's board gains a "Visitors" section (a count on site, how many are accounted for, and the roster). The front office gets the same roster on its Safety screen. The roster shows who signed in, not where they are.
- **During the alert:** a staff member marks each visitor accounted for, not found, or left before the alert. This works like a student's roll-call entry: append-only, attributed to a named person, with the latest entry counting.
- **New sign-ins during an alert:** proposed to be refused while a lockdown is live, because the doors are locked. The owner decides (section 9).
- **Reunification:** visitors aren't released through the pick-up line. A parent who is also a visitor collects a child only through the pick-up desk, under its existing rules.
- **District alerts (SAFE-06, `db/282`):** a district alert to a school opens the same roster for that school.
- **Drills:** a drill uses the same roster, marked as a drill, so offices can practise it.
- **Room reports:** these keep counting adults per room. A visitor isn't linked to a room.
- **Notifications:** none go to families about visitors. If the owner wants the host staff member told "Your visitor has arrived", that message names no student and gives no reason for the visit.

## 5. Acceptance criteria (proposed, testable)

1. A secretary signs a contractor in, and the contractor shows as on site. Once signed out, they move to "left", with both times and both staff names recorded.
2. A secretary at school A can't sign in, see or sign out a visitor at school B. A principal from another district gets nothing. These are runtime-role integration tests across two schools and two districts.
3. A teacher, nurse, counselor, librarian, parent, student or volunteer gets 403 on every visitor route.
4. When an incident goes live at the school, the roster lists every visitor who is signed in and not signed out, each exactly once. A visitor signed out before the alert isn't on it.
5. A mark (accounted for, not found, left) is recorded with who made it and when, and the latest mark wins. A mark on a visitor from another school or another incident is refused.
6. The board's visitor count matches the roster.
7. A volunteer whose certification has expired shows that at the desk, and what happens next is the owner's decision (section 9).
8. A guest speaker's pass checks in at the desk and joins the roster. A revoked or expired pass is refused.
9. A double click doesn't sign someone in twice. Signing out someone already signed out is refused, and nothing is lost.
10. No response, notification or audit text contains a student's name, a reason for the visit beyond its category, or anything about custody.
11. Records follow the retention period the owner sets, and a legal hold blocks deletion.
12. Web screens pass axe and the 44px target and keyboard checks in `DESIGN.md`. The Flutter screens have native tabs and tests.

## 6. Safety and governance check

- New tables get ENABLE and FORCE ROW LEVEL SECURITY, a `tenant_isolation` policy and school-boundary policies. Grants go only in `db/runtime_grants.template.sql`.
- Nothing widens an existing policy. The secretary gains rights only on the new visitor tables, and a negative test proves who stays out.
- None of the blocked capabilities is involved: no camera, photos, face matching, location tracking or scoring.
- Visitor data is about adults. It never joins student records, apart from the existing pick-up rules for a parent collecting a child.
- Any check against a list (section 9, questions 2 and 3) shows the desk only what it needs to act, and never a report or finding.

## 7. Verification

| Requirement | Evidence |
|---|---|
| Sign in and out, and today's list | API integration tests as the runtime role |
| School and district boundary; roles that must stay out | Positive and negative integration tests |
| Emergency roster and marks | Integration tests with a live incident, a drill and a closed incident |
| Board count | Integration test on `/api/safety/incidents/:id/board` |
| Wording | The existing notification word check, and response-shape tests |
| Grants and RLS | `test/migration-grants.test.js`, `test/integration/rls-coverage.test.js` |
| Screens | Browser smoke with axe; Flutter analyze and tests |

## 8. Ready-to-implement check

- [ ] The problem and desired outcome are clear: needs the owner to confirm section 1.
- [ ] Affected roles and authority are identified: proposed in section 3; questions 5 and 6 are open.
- [ ] Scope, non-goals and dependencies are stated: proposed above.
- [ ] Acceptance criteria are testable: proposed above.
- [ ] Data lifecycle and governance are addressed: not yet (questions 1 to 4).
- [ ] Verification evidence is identified: yes.

## 9. Decisions for the owner

These change what is stored, who sees it or how the desk works, so they are the owner's:

1. **ID checks:** should the desk (a) record nothing about ID, (b) record only "ID seen" with the staff member's name, or (c) record the ID type? This brief proposes never storing an ID number, a copy or a scan. Scanning would also need a camera or a scanner, and the web app doesn't use the camera.
2. **Watch-list checks:** should signing in check anyone against a list? Possible lists are a district no-entry or trespass list kept by named district staff, or a state sex-offender registry looked up by staff outside EduOS, with only "checked" recorded. If so, who keeps the list, what the desk sees on a match ("see the principal" or the reason), and whether a match blocks sign-in or only alerts the principal.
3. **Custody restrictions:** when a parent signs in, should the desk be warned that a restriction applies to them? This uses court-order data that is closely held today (`db/202`), so this brief proposes no warning unless the owner asks for one.
4. **Data kept and retention:** this brief proposes name, kind, purpose category with an optional short note, host, the times and the staff names. Should the record also keep a phone number, a company name, or a vehicle? How long are records kept: until the end of the school year, a set number of years, or the safety-record rule (FED-07)?
5. **Who works the desk:** the secretary and the principal only, or others named by the principal (for example a front-desk aide)?
6. **Who sees the emergency roster:** the leads, the SRO and the front office as proposed, or also the dismissal crew or every staff member at the school?
7. **Sign-ins during a lockdown:** refuse new sign-ins while a lockdown is live, or allow them with a warning?
8. **Badges:** a printed badge (this needs a printer at each desk), a written sticker with a number the system gives, or no badge?
9. **Self sign-in:** should visitors sign themselves in on a front-desk tablet, or only staff sign them in? A tablet raises questions about who can read the list on it.
10. **Visitor kinds in the first release:** parent or guardian, contractor, volunteer, guest speaker, delivery, other. Should any wait?
11. **Volunteers with an expired certification:** should sign-in be blocked, or allowed with a warning to the principal?
12. **Telling the host:** should the staff member being visited get an in-app "Your visitor has arrived"?

## 10. What was not verified

This is a requirements draft. No code or tests were written or run for it. The "current behavior" notes come from reading `main` at #586.
