# VISIT-01: front-office visitor sign-in and the visitor roster in an emergency (ENG-04 brief)

Status: **owner answered 11 December 2026 (section 9); follow-up questions remain (section 10). Not ready for implementation.** No code has been written. The owner picked visitor management on 11 December 2026 after school secretaries got their phone tabs (#589).

VISIT-01 is a proposed roadmap ID. It covers the everyday visitor at the front office. It does not replace the guest-speaker brief (`TEACHER-GUEST-SPEAKER-REQUIREMENTS.md`, backlog rows 5.1 to 5.4). Instead it builds the visitor list and the emergency roster that brief asks for (row 5.4, TEACH-VISITOR), so that a guest speaker's pass checks in at the same desk.

## 1. Problem

- **Problem:** the school office can't record who is in the building who isn't a student or staff member. A parent dropping off a lunch, a contractor fixing the boiler, a volunteer for an afternoon club and a delivery driver are all signed in on paper or not at all. Nothing checks a visitor against the people a school or district has said may not come in. During a lockdown or evacuation, leaders can account for students and rooms in EduOS, but not for visitors.
- **Users and context:** district schools only. The front desk is worked by the school secretary and the staff the principal names. Homeschool families and private schools are separate contexts and stay out.
- **Current behavior (read from the code on `main` at #586):**
  - No table, route or screen mentions visitors (`db/`, `src/`, `public/app/` and the Flutter app were searched).
  - The secretary role (`src/policy.js`) can read schools, branding and safety. It can report a room's status during an alert (`src/safety-rooms.js`) and can serve on the dismissal crew (`db/227`).
  - During an incident, teachers record roll call for students, adults in each room report counts and status (`db/119`), and leads see a board of students missing, injured, extra and unaccounted (`/api/safety/incidents/:id/board`). Room reports count adults in the room, but nobody counts visitors.
  - Pick-up release goes through the pick-up desk with approved adults, custody restrictions (`db/200` to `db/205`) and early dismissals. How far a custody restriction reaches is already a district setting that a school can extend (`db/202`).
  - Volunteers have their own role, certification with an expiry date and activity roster (`db/259` to `db/261`).
  - Uploaded files already go through `historyMedia()` storage with ClamAV scanning (`src/clamav-scanner.js`). The web app never uses the camera.
- **Desired outcome:** the front desk signs every visitor in and out in EduOS, recording the type of ID and an image of it. Each name is checked against the school's and district's watch lists, and the principal and the school's safety contact are warned about a match. Staff can see who is on site now. During a lockdown no new visits start. When an alert goes live, the roster readers the principal chose see every visitor who is signed in and hasn't left, and can mark each one accounted for. Records are deleted after 60 days.

## 2. Scope

**In scope:**
- **All visitor types** (owner, answer 10): parent or guardian, contractor, volunteer, guest speaker, delivery and other.
- **Sign-in** at the front desk by staff, or by the visitor on a front-desk tablet (answer 9). It records the name, the visitor type, the reason for the visit, who or what they're visiting (a staff member or an office), the **type of ID** and an **image of the ID** (answer 1).
- **Watch-list checks** at every sign-in, self sign-in included (answers 2 and 9). An AI cross-check compares the visitor's name with the watch lists (section 4). A possible match warns the principal and the school's safety contact (the SRO, or the person the principal names where a school has no SRO). The match is a warning for people to check, never an automatic decision about a person.
- **Custody warnings** when a parent with a court restriction signs in, only where the district or the school turns them on (answer 3). These follow the same district-then-school setting as `db/202`, and are off by default.
- **Sign-out**, today's list (on site now, and those who left), and an end-of-day list of visitors who never signed out, for the office to close.
- **Host notice** (answer 12): the staff member being visited gets an in-app "Your visitor has arrived". The host is accountable for knowing where their visitor is while on site (see section 10, question 1).
- **Volunteers:** when a volunteer signs in, the desk sees whether their certification (`db/259`) is current. An expired certification sends an automatic alert to the principal and the safety contact (answer 11).
- **Badges** (answer 8): each school chooses a printed badge, a numbered sticker or no badge.
- **Lockdown** (answer 7): while a lockdown is live at the school, no new visit can start. Sign-in is refused at the desk and on the tablet.
- **Emergency roster:** once an incident is live at the school, everyone signed in and not signed out, each of whom can be marked accounted for, not found, or already left. This mirrors student roll call.
- **Guest speakers:** the visit-bound pass from the guest-speaker brief checks in and out at this same desk and appears on the same roster.
- **Retention** (answer 4): visitor records, ID images included, are deleted after 60 days, unless a legal hold applies (section 10, question 4).
- **Audit** for every sign-in, sign-out, ID-image view, watch-list match and decision, roster read and accountability mark.
- Web first. Flutter for the desk's phone and tablet comes next.

**Out of scope:**
- Signing a student in or out, or releasing a student. Early dismissal and release stay at the pick-up desk. Signing in at the front office never lets anyone collect a child.
- Face matching, photos of the visitor, and voiceprints. These are blocked capabilities in EduOS. The ID image is stored as a record and is never used to match faces.
- Camera access inside the EduOS apps (see section 10, question 2 for how the ID image gets in).
- EduOS tracking where a visitor is in the building. The host knows where their visitor is; EduOS records only whether the visitor is on site.
- Accounts for visitors, and any visitor-facing screen apart from the self sign-in tablet and the guest speaker's pass.
- Contractor onboarding, vendor access to EduOS, and background checks. Screening belongs to the district, as the guest-speaker brief already records.
- Texting or emailing visitors.

**Dependencies:** SAFE-01 to SAFE-05 (incidents, roll call and the board); the guest-speaker brief (rows 5.1 to 5.4) for passes; OPS-11 volunteers (`db/259` to `db/261`); custody settings (`db/202`); `historyMedia()` storage and ClamAV for ID images; an approved source for each watch list (section 10, question 3).

## 3. Authority

| Action | Who | Boundary |
|---|---|---|
| Choose who works the desk | Principal (answer 5) | Own school only |
| Sign a visitor in or out | School secretary, principal, and staff the principal names | Own school only |
| Self sign-in | The visitor, on the school's front-desk tablet | Sees only their own entry, never the list |
| See today's visitor list | Desk staff and principal | Own school only |
| View an ID image | To confirm (section 10, question 5) | Own school only; every view audited |
| Keep the district watch list | To confirm (section 10, question 3) | Own district only |
| Receive watch-list and volunteer alerts | Principal and the school's safety contact (SRO, or the person the principal names) | Own school only |
| Choose who sees the emergency roster | Principal (answer 6). The default is the principal, the SRO and the front desk, because not every school has an SRO | Own school only |
| See the emergency roster and mark visitors | The roster readers the principal chose, and the superintendent (read only) | Only while an incident is live at that school, plus its debrief afterwards |
| Turn custody warnings on | District, and a school for itself (answer 3), as in `db/202` | Own district or school |
| Choose the badge type | School (answer 8) | Own school only |
| Change or delete a past record | Nobody. A mistake gets a correcting entry; deletion runs only at the end of the 60 days | Audited |
| Teachers and other staff not named, families, students, volunteers | No access | Negative tests for each |

## 4. Watch lists and the AI cross-check

- **Lists:** a district no-entry list and a state sex-offender registry check (answer 2). Where the registry data comes from, and who keeps the district list, are still open (section 10, question 3).
- **When:** at every sign-in, by staff or by self sign-in, before the visit is shown as on site.
- **How:** an AI cross-check compares the visitor's name with the lists, catching spelling variations and nicknames. It returns "possible match" or "no match", with the list entry it matched.
- **What happens on a match:** the principal and the safety contact get an in-app warning at once. The desk sees "Please wait for the office", never the list entry or a reason. A person decides whether the visitor may come in, and that decision is recorded with their name.
- **What the AI never does:** it never decides on its own to admit or refuse someone, never uses the ID image or a face, never scores behaviour, and never looks at student records.
- **Where it runs:** inside EduOS, or through a service the district has approved. Visitor names never go to an unapproved third party (section 10, question 3).
- **Self sign-in:** the tablet runs the same check and shows the visitor the same neutral "Please wait for the office".

## 5. How it fits the safety features already built

- **Lockdown, shelter, hold or evacuation goes live:** the school's board gains a "Visitors" section (a count on site, how many are accounted for, and the roster). The roster readers the principal chose see it on their Safety screen.
- **Lockdown:** no new visit starts while a lockdown is live (answer 7). The desk and the tablet both show that visits are suspended.
- **During the alert:** a roster reader marks each visitor accounted for, not found, or left before the alert. This works like a student's roll-call entry: append-only, attributed to a named person, with the latest entry counting. The host's knowledge of where their visitor is helps staff mark them.
- **Reunification:** visitors aren't released through the pick-up line. A parent who is also a visitor collects a child only through the pick-up desk, under its existing rules.
- **District alerts (SAFE-06, `db/282`):** a district alert to a school opens the same roster for that school.
- **Drills:** a drill uses the same roster, marked as a drill, so offices can practise it.
- **Room reports:** these keep counting adults per room. A visitor isn't linked to a room.
- **Notifications:** none go to families about visitors. Watch-list, custody and volunteer alerts, and the host's "Your visitor has arrived", say only that someone needs the office or has arrived. They carry no list name, offence, court order or student name; the details stay in EduOS.

## 6. Acceptance criteria (testable)

1. Desk staff sign a contractor in with an ID type and an ID image, and the contractor shows as on site. Once signed out, they move to "left", with both times and both staff names recorded.
2. Only staff the principal named can work the desk. A staff member who isn't named gets 403.
3. Desk staff at school A can't sign in, see or sign out a visitor at school B. A principal from another district gets nothing. These are runtime-role integration tests across two schools and two districts.
4. A teacher or other staff member who isn't named, a parent, a student or a volunteer gets 403 on every visitor route.
5. The self sign-in tablet creates only the visitor's own entry and can't read the list or any ID image.
6. A name that matches a watch-list entry warns the principal and the safety contact, and the desk and the tablet show only "Please wait for the office". The visit doesn't show as on site until a named person decides, and that decision is recorded.
7. A name with no match signs in without delay. The cross-check never reads a face, the ID image or student data.
8. With custody warnings off, nothing about custody is shown. With them on for the district or the school, the warning reaches the people that setting names and says nothing about the order.
9. While a lockdown is live at the school, every sign-in, staff or self, is refused. A drill follows the school's drill rule (section 10, question 6).
10. When an incident goes live, the roster lists every visitor who is signed in and not signed out, each exactly once, and only the readers the principal chose can see it.
11. A roster mark is recorded with who made it and when, and the latest mark wins. A mark on a visitor from another school or another incident is refused. The board's visitor count matches the roster.
12. A volunteer whose certification has expired sends an automatic alert to the principal and the safety contact.
13. A guest speaker's pass checks in at the desk and joins the roster. A revoked or expired pass is refused.
14. The host gets "Your visitor has arrived" when their visitor signs in.
15. A double click doesn't sign someone in twice. Signing out someone already signed out is refused, and nothing is lost.
16. ID images are scanned by ClamAV before storage, are never in a notification or an audit payload, and each view is audited.
17. Records and ID images older than 60 days are deleted. A record under legal hold is kept.
18. No response, notification or audit text contains a student's name, a watch-list reason, a custody detail or an ID number.
19. Web screens pass axe and the 44px target and keyboard checks in `DESIGN.md`. The Flutter screens have native tabs and tests.

## 7. Safety and governance check

- New tables get ENABLE and FORCE ROW LEVEL SECURITY, a `tenant_isolation` policy and school-boundary policies. Grants go only in `db/runtime_grants.template.sql`.
- Nothing widens an existing policy. Desk staff gain rights only on the new visitor tables, and a negative test proves who stays out. Reading custody restrictions for a warning goes through a definer that returns only "warn" or "don't warn".
- An ID image shows a government ID number. It is stored like other uploads, scanned, readable only by the roles in section 3, audited on every view, and deleted at 60 days. It never leaves EduOS.
- None of the blocked capabilities is involved. There is no face matching, no photo of the visitor, no camera in the apps, no tracking of where anyone is, and no behaviour scoring. The AI cross-check compares names of adults with lists and only raises a warning for a person to decide.
- No unapproved third-party data sharing: the cross-check and any registry lookup run in EduOS or through a service the district approved.
- Visitor data is about adults. It never joins student records, apart from the existing pick-up rules for a parent collecting a child.

## 8. Verification

| Requirement | Evidence |
|---|---|
| Sign in and out, ID type and image, today's list | API integration tests as the runtime role; upload and ClamAV tests |
| Desk staff chosen by the principal; school and district boundary; roles that stay out | Positive and negative integration tests |
| Self sign-in tablet | Integration tests that it writes one entry and reads nothing else |
| Watch-list check and warnings | Tests with a matching name, a near spelling, no match and an unavailable check, and that the desk sees only the neutral message |
| Custody warning setting | Tests with the setting off, on for the district, and on for one school |
| Lockdown suspension | Tests with a live lockdown, a drill and a closed incident |
| Emergency roster, marks and board count | Integration tests on the roster and `/api/safety/incidents/:id/board` |
| Volunteer alert and host notice | Integration tests and the existing notification word check |
| 60-day deletion and legal hold | Retention job tests |
| Grants and RLS | `test/migration-grants.test.js`, `test/integration/rls-coverage.test.js` |
| Screens | Browser smoke with axe; Flutter analyze and tests |

## 9. Owner decisions (11 December 2026)

1. **ID:** record the ID type and an image of the ID.
2. **Watch lists:** yes. The SRO and the principal both get warnings.
3. **Custody warnings:** decided case by case by the school and the district (a setting, off by default).
4. **Retention:** records are kept for 60 days.
5. **Desk staff:** the staff the principal decides.
6. **Emergency roster readers:** the principal, the SRO and the front desk for now, but the principal decides, because not all schools have an SRO and some use a teacher or other staff in that role.
7. **Lockdown:** all new visits are suspended during a lockdown.
8. **Badges:** every option is available, and the school chooses.
9. **Self sign-in:** yes, and names are AI cross-checked for warnings.
10. **Visitor types:** all of them are covered.
11. **Expired volunteers:** automatic alerts are sent.
12. **Host notice:** yes, and the host is also responsible for knowing where their visitor is.

## 10. Follow-up questions for the owner

1. **Location:** this brief reads answer 12 as "the host is accountable for where their visitor is", with EduOS recording only whether the visitor is on site. Did you mean that, or should EduOS itself track where a visitor is in the building?
2. **Getting the ID image in:** the EduOS apps don't use the camera (`AGENTS.md`). Can the ID image come from a scanner at the desk, uploaded as a file? On the self sign-in tablet, how should the visitor provide it?
3. **Watch-list sources:** who keeps the district no-entry list? Where does the sex-offender registry data come from (a state service the district approves, or staff looking it up and recording the result)? Does the AI cross-check run inside EduOS, or through a service the district approves?
4. **Retention and incidents:** should a visitor's record from a day with a real incident follow the incident's safety-record retention (FED-07) instead of 60 days? Does a legal hold keep ID images too?
5. **Who may view ID images:** desk staff, the principal and the safety contact, or fewer?
6. **Drills:** during a lockdown drill, should new visits be suspended too, or only during a real lockdown?

## 11. Ready-to-implement check

- [x] The problem and desired outcome are clear: confirmed by the owner's answers.
- [ ] Affected roles and authority are identified: mostly; ID-image readers and the watch-list keeper are open (section 10, questions 3 and 5).
- [x] Scope, non-goals and dependencies are stated.
- [x] Acceptance criteria are testable.
- [ ] Data lifecycle and governance are addressed: retention is set at 60 days; incident records, legal holds, watch-list sources and the ID-image path are open (section 10, questions 2 to 4).
- [x] Verification evidence is identified.

## 12. What was not verified

This is a requirements draft. No code or tests were written or run for it. The "current behavior" notes come from reading `main` at #586.
