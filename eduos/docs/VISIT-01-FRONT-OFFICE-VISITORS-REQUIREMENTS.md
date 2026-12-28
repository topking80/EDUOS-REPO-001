# VISIT-01: front-office visitor sign-in and the visitor roster in an emergency (ENG-04 brief)

Status: **owner answered 11 and 12 December 2026 (sections 9 to 11); the build was approved 27 December 2026. The state offender list was answered 28 December 2026 (section 11) and works for Georgia.** Slice 1 is built: the desk signs visitors in and out on the web (`db/415_visitor_desk.sql`, `src/visitor-routes.js`). Slice 2 is built: each school's no-entry list, the name check and the office's decision (`db/416_visitor_no_entry_list.sql`). The check is a fixed set of spelling and nickname rules in the database. Slice 3 is built: the emergency roster, its readers and marks (`db/417_visitor_emergency_roster.sql`). Slice 4 is built: badges, and the volunteer and custody warnings (`db/418_visitor_badges_warnings.sql`). Slice 5 is built: ID images as uploaded files (`db/419_visitor_id_images.sql`). Slice 6 is built: the self sign-in tablet (`db/420_visitor_tablet.sql`, `public/visit/`). Slice 7 is built: the desk and the roster on the phone (`mobile/flutter/lib/ui/screens/visitor_screens.dart`). The state offender list is built for Georgia (`db/422_state_offender_list.sql`, `src/offender-lists.js`). Section 1 describes the code before it. The owner picked visitor management on 11 December 2026 after school secretaries got their phone tabs (#589).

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
- **Host notice and accountability** (answer 12, follow-up 1): the staff member being visited gets an in-app "Your visitor has arrived". When a visitor goes to a classroom or near students, the faculty there are responsible for accounting for them. That is people keeping track; EduOS records only whether a visitor is on site.
- **Volunteers:** when a volunteer signs in, the desk sees whether their certification (`db/259`) is current. An expired certification sends an automatic alert to the principal and the safety contact (answer 11).
- **Badges** (answer 8): each school chooses a printed badge, a numbered sticker or no badge.
- **Lockdown** (answer 7, follow-up 6): while a lockdown or a lockdown drill is live at the school, no new visit can start. Sign-in is refused at the desk and on the tablet.
- **Emergency roster:** once an incident is live at the school, everyone signed in and not signed out, each of whom can be marked accounted for, not found, or already left. This mirrors student roll call.
- **Guest speakers:** the visit-bound pass from the guest-speaker brief checks in and out at this same desk and appears on the same roster.
- **Retention** (answer 4, follow-up 4): visitor records, ID images included, are deleted after 60 days. Records from a day with a real emergency at the school follow the school's emergency-record retention (FED-07) instead. Legal directives, such as a legal hold, always come first, ID images included.
- **Audit** for every sign-in, sign-out, ID-image view, watch-list match and decision, roster read and accountability mark.
- Web first. Flutter for the desk's phone and tablet comes next.

**Out of scope:**
- Signing a student in or out, or releasing a student. Early dismissal and release stay at the pick-up desk. Signing in at the front office never lets anyone collect a child.
- Face matching, photos of the visitor, and voiceprints. These are blocked capabilities in EduOS. The ID image is stored as a record and is never used to match faces.
- Building camera capture in this work. The owner's camera decision (section 10, follow-up 2) is a change to an app-wide rule and needs its own brief and PR. Until it lands, the desk uploads a scanned ID image as a file.
- EduOS tracking where a visitor is in the building. The host and the faculty a visitor goes to account for them; EduOS records only whether the visitor is on site.
- Accounts for visitors, and any visitor-facing screen apart from the self sign-in tablet and the guest speaker's pass.
- Contractor onboarding, vendor access to EduOS, and background checks. Screening belongs to the district, as the guest-speaker brief already records.
- Texting or emailing visitors.

**Dependencies:** SAFE-01 to SAFE-05 (incidents, roll call and the board); the guest-speaker brief (rows 5.1 to 5.4) for passes; OPS-11 volunteers (`db/259` to `db/261`); custody settings (`db/202`); `historyMedia()` storage and ClamAV for ID images; the state's own public offender file (section 11); the separate camera change (section 10, follow-up 2) for capturing ID images with a camera.

## 3. Authority

| Action | Who | Boundary |
|---|---|---|
| Choose who works the desk | Principal (answer 5) | Own school only |
| Sign a visitor in or out | School secretary, principal, and staff the principal names | Own school only |
| Self sign-in | The visitor, on the school's front-desk tablet | Sees only their own entry, never the list |
| See today's visitor list | Desk staff and principal | Own school only |
| Choose who may view ID images | School (follow-up 5) | Own school only |
| View an ID image | The staff the school chose | Own school only; every view audited |
| Enter and keep the no-entry list | The school's SRO and principal (watch-list answer 1) | Own school only |
| Receive watch-list and volunteer alerts | Principal and the school's safety contact (SRO, or the person the principal names) | Own school only |
| Choose who sees the emergency roster | Principal (answer 6). The default is the principal, the SRO and the front desk, because not every school has an SRO | Own school only |
| See the emergency roster and mark visitors | The roster readers the principal chose, and the superintendent (read only) | Only while an incident is live at that school, plus its debrief afterwards |
| Turn custody warnings on | District, and a school for itself (answer 3), as in `db/202` | Own district or school |
| Choose the badge type | School (answer 8) | Own school only |
| Change or delete a past record | Nobody. A mistake gets a correcting entry; deletion runs only at the end of the 60 days | Audited |
| Teachers and other staff not named, families, students, volunteers | No access | Negative tests for each |

## 4. Watch lists and the AI cross-check

- **Lists:** a no-entry list that the SRO and principal at each school enter and keep, and the sex-offender list the state provides (answer 2, watch-list answer 1). Section 11 says how the state's list gets into EduOS.
- **When:** at every sign-in, by staff or by self sign-in, before the visit is shown as on site.
- **How:** an AI cross-check compares the visitor's name with the lists, catching spelling variations and nicknames. It returns "possible match" or "no match", with the list entry it matched.
- **What happens on a match:** the principal and the safety contact get an in-app warning at once. The desk sees "Please wait for the office", never the list entry or a reason. A person decides whether the visitor may come in, and that decision is recorded with their name.
- **What the AI never does:** it never decides on its own to admit or refuse someone, never uses the ID image or a face, never scores behaviour, and never looks at student records.
- **Where it runs:** inside EduOS (watch-list answer 2). Visitor names and list entries never leave EduOS for the check.
- **Self sign-in:** the tablet runs the same check and shows the visitor the same neutral "Please wait for the office".

## 5. How it fits the safety features already built

- **Lockdown, shelter, hold or evacuation goes live:** the school's board gains a "Visitors" section (a count on site, how many are accounted for, and the roster). The roster readers the principal chose see it on their Safety screen.
- **Lockdown:** no new visit starts while a lockdown or a lockdown drill is live (answer 7, follow-up 6). The desk and the tablet both show that visits are suspended.
- **During the alert:** a roster reader marks each visitor accounted for, not found, or left before the alert. This works like a student's roll-call entry: append-only, attributed to a named person, with the latest entry counting. The host, and the faculty in any classroom the visitor went to, help staff mark them.
- **Reunification:** visitors aren't released through the pick-up line. A parent who is also a visitor collects a child only through the pick-up desk, under its existing rules.
- **District alerts (SAFE-06, `db/282`):** a district alert to a school opens the same roster for that school.
- **Drills:** a drill uses the same roster, marked as a drill, so offices can practise it, and suspends new visits as a real lockdown does.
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
9. While a lockdown or a lockdown drill is live at the school, every sign-in, staff or self, is refused.
10. When an incident goes live, the roster lists every visitor who is signed in and not signed out, each exactly once, and only the readers the principal chose can see it.
11. A roster mark is recorded with who made it and when, and the latest mark wins. A mark on a visitor from another school or another incident is refused. The board's visitor count matches the roster.
12. A volunteer whose certification has expired sends an automatic alert to the principal and the safety contact.
13. A guest speaker's pass checks in at the desk and joins the roster. A revoked or expired pass is refused.
14. The host gets "Your visitor has arrived" when their visitor signs in.
15. A double click doesn't sign someone in twice. Signing out someone already signed out is refused, and nothing is lost.
16. ID images are scanned by ClamAV before storage, are never in a notification or an audit payload, and each view is audited. Only the staff the school chose can view one; anyone else gets 403.
17. Records and ID images older than 60 days are deleted. Records from a day with a real emergency follow the school's emergency-record retention. A record under legal hold is kept, with its ID image.
18. No response, notification or audit text contains a student's name, a watch-list reason, a custody detail or an ID number.
19. Web screens pass axe and the 44px target and keyboard checks in `DESIGN.md`. The Flutter screens have native tabs and tests.

## 7. Safety and governance check

- New tables get ENABLE and FORCE ROW LEVEL SECURITY, a `tenant_isolation` policy and school-boundary policies. Grants go only in `db/runtime_grants.template.sql`.
- Nothing widens an existing policy. Desk staff gain rights only on the new visitor tables, and a negative test proves who stays out. Reading custody restrictions for a warning goes through a definer that returns only "warn" or "don't warn".
- An ID image shows a government ID number. It is stored like other uploads, scanned, readable only by the roles in section 3, audited on every view, and deleted under the retention rules above. It never leaves EduOS.
- None of the blocked capabilities is involved. There is no face matching, no photo of the visitor, no tracking of where anyone is, and no behaviour scoring. This work adds no camera code; the camera change is separate (section 10, follow-up 2). The AI cross-check compares names of adults with lists and only raises a warning for a person to decide.
- No third-party data sharing: the cross-check runs inside EduOS, and visitor names and list entries never leave it.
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
| 60-day deletion, emergency-day retention and legal hold | Retention job tests |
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

## 10. Owner follow-up answers (11 December 2026)

1. **Location:** "if they are going to a classroom or around students then faculty needs to account for them." People keep track; EduOS doesn't track where a visitor is.
2. **Camera:** "camera need to used of a case by case basis where a teacher can assign them in task, teachers can use them for classroom work and instruction but kids faces are blurred, office staff can use them for administrative tasks." Office staff capturing an ID image is an administrative task.
   - **This changes an app-wide rule, so it is a separate change.** Today the repository forbids the camera: `AGENTS.md` ("The web app never uses ... the camera"), `DESIGN.md` ("no camera (`getUserMedia`)"), `ENG-04-REQUIREMENTS.md` ("Do not add camera access to school app workflows"), the pull-request template's governance checklist, the tests in `test/safety-32500.test.js` and `test/learning-32600.test.js`, and the `camera=()` permissions policy in the `Caddyfile`.
   - The camera change needs its own brief and PR. It covers who may use the camera and for what, how a teacher assigns it in a task, how students' faces are blurred before anything is stored, and how the rules, tests and permissions policy above change. Blurring finds faces in order to hide them; it must never identify anyone, because facial recognition stays blocked.
   - Until then, VISIT-01 takes the ID image as an uploaded file, such as a scan from a desk scanner. Capturing it on the self sign-in tablet waits for the camera change.
3. **Watch lists:** "the office staff are all aware." The office staff know the lists. Who keeps them in EduOS and where the AI check runs are answered in section 11.
4. **Emergency records:** "yes and it should always follow legal directives." Records from a day with a real emergency follow the school's emergency-record retention, and legal directives always come first, ID images included.
5. **Who views ID images:** "That is a school decision." Each school chooses which staff may view ID images.
6. **Drills:** "drills also." New visits stop during lockdown drills too.

## 11. Watch-list answers (12 December 2026)

1. **Who keeps the lists:** "The sro and principal at each school… the sate provides offender list." Each school's SRO and principal enter and keep its no-entry list. The state provides the sex-offender list.
2. **Where the AI check runs:** "through a Edos." The check runs inside EduOS.

3. **How the state's list gets in (28 December 2026):** "Connect to the state." The server copies the state's own public file once a day. It is off until the superintendent turns it on.

What that means state by state, from the states' own pages as read on 28 December 2026:

| Source | Can EduOS copy it by itself? |
| --- | --- |
| Georgia (Georgia Bureau of Investigation) | Yes. It publishes the whole list as one file at a fixed address. Built. |
| Iowa | Partly. It has a public search service limited to 50 requests an hour, with copies kept no longer than 14 days. Not built. |
| Florida | No. The download asks for contact details and a human check. |
| Virginia | No list file. A school can ask the State Police for notices about nearby addresses. |
| Texas, North Carolina | No file or service found. |
| The national public site (NSOPW) | No. Its terms bar automated searching, and its own answers say the browser is the only way to search. |

4. **The national site (28 December 2026):** the owner sent its address and then said "Add the button." The Visitors page links to it for the desk and the people who decide. It covers every state. A person types the name there; EduOS adds nothing to the address and records nothing about the search. The site says it encourages and permits such links.

Add a state only when its own agency publishes the whole list at a fixed address with no sign-in, form or human check, and its terms allow an automatic copy.

What is kept: each person's name and birth year. Addresses, photos and offences aren't. The copy is replaced daily and deleted once no district uses it; a visit keeps the entries it was close to and loses them when it is deleted. The list can be wrong or out of date, and many people share a name, so a person always compares the visitor's ID and decides.

Not verified: Georgia's file has not been opened by EduOS. The build environment can't reach the state's site, so the column names it accepts are the usual ones. If they differ, the screens say the file couldn't be read and nobody is checked against it.

## 12. Ready-to-implement check

- [x] The problem and desired outcome are clear: confirmed by the owner's answers.
- [x] Affected roles and authority are identified.
- [x] Scope, non-goals and dependencies are stated.
- [x] Acceptance criteria are testable.
- [ ] Data lifecycle and governance are addressed: retention, the watch-list keepers and the state's list are settled; camera capture needs its own change (section 10).
- [x] Verification evidence is identified.

## 13. What was not verified

This is a requirements draft. No code or tests were written or run for it. The "current behavior" notes come from reading `main` at #586.
