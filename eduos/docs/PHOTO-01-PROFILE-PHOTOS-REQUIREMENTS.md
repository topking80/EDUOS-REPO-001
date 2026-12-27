# PHOTO-01: profile photos for everyone, shown in attendance and transportation (ENG-04 brief)

Status: **owner answered 9 December 2026 and again later the same day (section 9); the readings marked "assumed" need a yes**. No code has been written. This brief follows `ENG-04-REQUIREMENTS.md`. There is no roadmap row for it yet.

## 1. Problem

- **Problem:** a roll or a boarding list shows names only. A teacher with a substitute class, or a driver on a new route, cannot tell by sight which child a name belongs to. The owner wants a real photo on every person's profile, shown in attendance and transportation.
- **Users and context:** everyone with a profile (students, guardians, staff, bus drivers), and the teachers, drivers and office staff who see the photo while they work.
- **Current behavior (read from the repo, not traced through the code):**
  - No person has a profile photo. `docs/product/school-avatar-creator.md` covers an illustrated school identity, not people.
  - Photos on student history items are stored in a private bucket and scanned by ClamAV (`docs/MEDIA-STORAGE.md`, `src/history-media-routes.js`, `src/history-image.js`). Family photos are MEDIA-02.
  - Attendance rolls and driver boarding lists show no image.
- **Desired outcome (to confirm):** each person has at most one current profile photo, taken when the profile is created. The photo is shown to a human on the attendance roll and on the active-run boarding list, and nowhere it is not needed. With no photo, EduOS shows the generated initials avatar.

## 2. Scope

- **In scope (proposed):** one current photo per person, stored in the existing private bucket with the virus scan; an upload and replace flow; display on the teacher roll, the assigned driver's active-run list, and the pickup and dismissal check; a missing-photo notification; the initials fallback; a district and school restriction setting; withdrawal and retention.
- **Out of scope:** any matching, search or identification by face, including "is this the same person" checks at pickup; photo galleries; photos in notifications, exports to third parties or analytics; any other screen until the owner asks.
- **Dependencies:** the media pipeline and ClamAV; consent records for what a family controls; the attendance and transportation read paths.
- **Authority (owner decisions, section 9):** the school administrator creates and updates a photo; a student's change needs guardian approval.

## 3. Acceptance criteria (proposed, testable)

- **Happy path:** given a student with a published photo, when their teacher opens that class's roll, then the photo shows beside the name; when the assigned driver opens the active run, the rider's photo shows beside the name. At dismissal, the staff member sees the child's photo and the photo of the authorized pickup person.
- **Authorization:** a photo is readable only by the people who can already open that person's record in that context. The driver sees photos only for riders on their own active run.
- **Negative cases:** a teacher of another class, a driver of another bus or a run that has ended, a pickup person whose custody is restricted (cannot approve their own child's photo change), a parent of another child, another school's administrator and a district user without scope each get 403 or no image. A student's replacement is not shown until a guardian approves it.
- **Failure and recovery:** a failed or infected upload is refused and the previous photo stays; ClamAV down refuses the upload (fails closed); a double click does not create two photos.
- **Data lifecycle:** location data (EXIF) is stripped on upload; the photo follows the school's retention rule and is removed when the person leaves, subject to a legal hold; withdrawal removes it from every screen.
- **User experience:** an upload and approval flow in the web app and Flutter, an alt text that names the person, the initials fallback, and the accessibility rules in `DESIGN.md`.
- **Operations:** an audit event for upload, replace, approval and removal. A read log for a photo opened outside a roll or run, if the owner wants one.

## 4. Safety and governance check

- This is a photo of a child, so every rule in `AGENTS.md` for child data applies: forced RLS on the new table, a `tenant_isolation` policy, grants only in `db/runtime_grants.template.sql`, and a school boundary tested across two schools.
- **Display only.** The photo is shown to a person and never used to match or identify anyone. Facial recognition and voiceprints are blocked capabilities. The code has no field, endpoint or job that compares photos, and a test proves it.
- A family controls their child's photo, so consent, withdrawal and retention are part of the first slice (section 9, question 1 raises a conflict with the emergency rule).
- A photo is never carried in a notification, and the file name holds no name.
- Staff and driver photos are adult data, with their own consent rule (section 9, question 3).

## 5. Verification

| Requirement | Evidence |
|---|---|
| Upload, scan, replace | integration test with the media pipeline and a failing scan |
| Guardian approval for a student | integration test: not shown until approved |
| Roll and run display | integration tests for the roll and the active run |
| Boundaries | negative tests above, across two schools and two buses |
| Restriction setting | integration test with a school and a district restriction |
| EXIF stripped | unit test on a photo with GPS data |
| No face matching | test that no route or job reads a photo for comparison |
| Web and Flutter | browser smoke with axe; a Dart test (owner) |

## 6. Ready-to-implement check

- [ ] The problem and desired outcome are clear: needs the owner to confirm section 1.
- [x] Affected roles and authority are identified: the school administrator, guardian approval, teacher and driver readers.
- [x] Scope, non-goals and dependencies are stated.
- [x] Acceptance criteria are testable.
- [ ] Data lifecycle and governance: addressed with the owner's answers; the two readings marked "assumed" in section 9 need a yes.
- [x] Verification evidence is identified.

## 7. What was not verified

- How the media pipeline would store a photo that belongs to a person and not to a history item was not traced.
- Which attendance and transportation endpoints return the data a photo would attach to was not read.
- How consent records and retention settings are represented today was not checked.
- Whether staff and drivers have a profile table that could hold a photo reference was not checked.

## 8. Questions for the owner

1. Who is covered: students only, or everyone?
2. Who takes the photo, and who may change it?
3. Is it opt-in or required?
4. Does the driver see photos only on the active run?
5. Is the initials avatar the fallback?

## 9. Owner decisions (9 December 2026)

1. **Everyone** has a profile photo.
2. The photo is taken **when the profile is created**. The **school administrator** can update it, and a **student's** update needs **guardian approval**.
3. A photo is **required for emergency** use, and the **district and school can restrict** its use.
4. The driver sees photos only for the active run, the assigned driver only: **confirmed**.
5. The **initials avatar is the fallback**: confirmed.

**Answers to the follow-up questions (9 December, second round):**

1. **Emergency and consent: yes, "to ensure correct identification."** Assumed reading: a photo must exist for every person, a family cannot withdraw it, and staff may see it during an active emergency alert. A family can still ask that it be hidden from screens other than the roll, the active run and pickup. Needs a yes.
2. **Restrictions: "those are all good options."** The district and a school can each restrict showing a photo on the roll, on the run and at pickup, and restrict taking one. Assumed: where they disagree, the stricter rule wins. Needs a yes.
3. **Adults: yes.** Staff, drivers and guardians approve their own photo.
4. **Guardian approval follows the custody rules** (db/205). A guardian whose custody is restricted cannot approve; the same check as pickup authorization.
5. **Existing people:** a profile with no photo creates a **missing-photo notification** to the person (or guardian) and to the school administrator. The notice carries no sensitive words and no name of a child.
6. **Where it shows: roll, active run, and pickup and dismissal.** At pickup the staff member sees the photo of the child and of the authorized pickup person. It stays a picture for a person to look at: nothing compares a photo with the person at the door.

**Slice 6 (withdrawal and emergency), built 19 December:**
- A linked guardian (custody rules apply) can withdraw or restore the photo. Withdrawal hides it from the teacher roll, the bus run and the pick-up queue; the family and the school's leaders still see it.
- Owner decision, no withdrawal during an active emergency: the photo stays visible to staff, and the withdrawal takes effect when the alert ends.
- Assumed: "emergency" means a live, non-drill district alert that includes the learner's school. A drill does not count. A school's own incident is not read yet.
- Assumed: the same alert also lifts a roll, run or pickup restriction so children can be identified; taking a new photo stays restricted. This is a reading of "required for emergency but can be restricted". Needs a yes.

## 10. Adults' own photos (slice 7, ENG-04 scoping, 26 December 2026)

Slices 1–6 are on `main` (students; driver on the active run, `db/313`; pickup crew, `db/324`; restrictions, `db/325`; missing-photo notices, `db/326`; withdrawal, `db/327`). Section 9, answer 3 says adults approve their own photo, but the brief never says who sees an adult's photo or where. **Nothing is built for adults.**

**What the code shows (read from `main`, not run):** a pickup adult is a `pickup_adults` row (`db/013`): a name the family lists, not necessarily an EduOS user, so the pickup screen cannot show "their" photo from a profile. Staff, drivers and guardians are users.

**Two different features hide in "adults":**

- **A. A user's own photo** (staff, driver, guardian): taken at profile creation, approved by that person, shown where staff already need to know who someone is.
- **B. A listed pickup adult's photo:** a family uploads or approves a photo of a person who has no account, so the pickup crew can see who should be at the door.

**Questions for the owner (recommended default first):**

1. Build A first, B later? *Recommended: A first. B involves a photo of a person who never agreed to an account, so it needs its own consent step.*
2. Who sees a staff member's or driver's photo? *Recommended: the school's principal and vice principal, plus the family of a rider only for their child's assigned driver on the active run. Not other staff, not the district.*
3. Who sees a guardian's photo? *Recommended: the school's leaders and the pickup crew, only at pickup, for guardians authorized for that child.*
4. Can an adult withdraw their photo? *Recommended: yes, any time, no approval. This differs from students, where the emergency rule blocks a family from withdrawing.*
5. Is a photo required for an adult? *Recommended: no; the initials avatar is the fallback.*

**Out of scope:** matching or identifying anyone by face; photos in notifications or exports; any other screen.

**Not verified:** how profiles are created for staff and drivers today, and whether a profile table could hold a photo reference.

**Owner answers (26 December 2026):** 1. **Yes**: build A (a user's own photo) first; B (a listed pickup adult) later. 2. **Yes**: a staff member's or driver's photo is seen by the school's principal and vice principal, and by the family of a rider only for their child's assigned driver on the active run; not by other staff or the district.
3. **Guardians' photos** are seen by the school's leaders, and by the pickup crew only at pickup for guardians authorized for that child. 4. **An adult may withdraw their own photo at any time**, with no approval. 5. **A photo is required for an adult.** Assumed reading (needs a yes): withdrawal is allowed, and an adult with no photo, withdrawn or never added, gets the same neutral missing-photo notice as a student; nothing blocks sign-in.

**Slice 7a built (`db/407`):** own photo, confirm, withdraw; leaders' view; the family's view of the assigned driver on an active run. **Left for 7b:** the pickup crew seeing an authorized guardian, the missing-photo notice for adults, and the driver's id on the family transport view so the family screen can ask for the photo.

**Slice 7b built (`db/408`):** the pickup crew sees an authorized guardian's photo on the pass screen (`adult.photo`) for a pass verified today; the family transport view carries `driverPhoto` while the run is in progress.

**Slice 7c built (`db/409`):** the weekly neutral notice to an adult with no photo. Slice 7 is complete for a user's own photo (feature A). **Not built:** feature B (a photo of a listed pickup adult who has no account), which needs its own consent step.

**Two districts (`db/412`, owner decision of 27 December 2026):** an adult who works in two districts keeps one approved photo in each, confirms and withdraws them separately, and is reminded for each district that has photos on. Neither district sees the other's.

**Screens (27 December 2026, no migration):** Account on the web has "Your profile photo", where an adult adds, confirms and withdraws their own photo; the weekly notice opens it. The phone's Account confirms and withdraws, and points to the website to add one, because the app has no photo picker. An authorized guardian's photo shows where staff check a pick-up pass, and the driver's on the family's bus view while the run is on, on both. **Not built:** a screen where a school's leaders look through staff photos (the server already allows them to see one).
