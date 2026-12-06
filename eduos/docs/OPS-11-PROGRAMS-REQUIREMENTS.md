# Before- and after-school programs (OPS-11, ENG-04 brief)

Status: **waiting for owner decisions** (section 6). Nothing is built until they are made.

## 1. Problem

The roadmap lists OPS-11, before- and after-school programs (enrollment, attendance, pickup), as "Planned / Missing (unverified)". A source audit on 6 December found no program, aftercare or extended-day tables or routes. It did find three pieces a program would build on:

- **Clubs and sports** (`db/051`, `db/152`, `src/clubs-sports-routes.js`, `src/activity-operations-routes.js`):
  - activities of kind `club` or `sport`, with staff (`advisor`, `coach`) and memberships (`pending`, `active`, `declined`, `withdrawn`);
  - events, and attendance at those events (`present`, `late`, `excused`, `absent`) taken by the activity's staff.
- **Car pick-up** (`db/013`, `db/200`–`db/205`, `src/pickup-routes.js`):
  - authorized adults and pick-up passes;
  - custody and do-not-release flags;
  - a release log, and staff verification of a photo ID by eye.
- **The dismissal and transport crew** (`db/227`): staff a principal names to run the car line at their school.

A program differs from a club in three ways:
- it runs every school day;
- a parent may be paying for it;
- the child leaves the program, not the school day, so the release happens later and often by a different adult.

## 2. Users

| Who | What they would do |
|---|---|
| Parent / guardian | Ask to enroll their child, see the days enrolled, and see check-in and pickup |
| Program staff | Take the day's roll, and release each child to an authorized adult |
| Principal / vice principal | Create programs, approve enrollments, and name program staff |
| District | Read every school's programs and counts |
| Learner | No new screen proposed |

## 3. Proposed scope (for the owner to confirm)

1. **Model:**
   - A program is a school activity of a new kind, `program`, with set days of the week, a start and end time, and a capacity.
   - It reuses activity staff, memberships and event attendance, so the roll, the staff list and the parent's view work as they do for clubs.
2. **Enrollment:**
   - A parent asks; the principal or vice principal approves or declines.
   - A full program keeps further requests pending.
   - Withdrawal is kept, never deleted.
3. **Daily roll:** program staff mark each enrolled child present, late, excused or absent for that day's session.
4. **Pickup:**
   - The child leaves through the existing car pick-up flow: the same authorized adults, passes, custody and do-not-release checks, and release log. There is no second list of who may collect a child.
   - Program staff use the pick-up desk for their program's children only, during the session.
5. **Absent and not picked up:**
   - If an enrolled child isn't marked present within a set time after the session starts, the program staff and the office see it.
   - The same applies if a child is still checked in at the end time.
   - Guardians get a neutral notice only if the owner decides so (question 4).
6. **Not proposed:**
   - fees and payments;
   - outside providers' staff having EduOS accounts;
   - any location, photo or biometric collection;
   - any scoring of children.

## 4. Acceptance criteria

- A parent can request enrollment only for their own child. A custody-restricted parent or an ended guardian link (`db/118`, `db/182`) can't.
- Program staff see only their program's enrolled children, at their school, and only the roll and pickup they need. They don't see grades, health or discipline.
- A release at the end of a program uses the same checks as car pick-up: an unauthorized adult, a do-not-release flag or an unacknowledged custody order blocks it, and the release log records it.
- Another school, another district and another family get nothing (API and direct SQL as the runtime role).
- New tables have forced RLS, tenant isolation, restrictive role policies and the chief-of-staff lockout. Grants are only in `runtime_grants.template.sql`, with no DELETE.
- Notifications carry no names, times or reasons, only "open EduOS".

## 5. Safety and governance

- **Minors' pickup is safety-critical.** Reusing the car pick-up checks keeps one source of truth for who may collect a child. Building a second list would let the two disagree.
- **Not in scope:**
  - real-time location of children or adults;
  - photo or face capture;
  - predictive or behavioural scoring.
- **Outside providers:** if the district contracts a provider (a YMCA, for example), giving that provider's staff accounts would mean a vendor reading children's data. That needs the owner's and the district's authorization and is excluded unless decided (question 3).

## 6. Owner decisions needed

1. **Reuse or separate:** should a program be a new kind of school activity (reusing staff, memberships and attendance), as proposed, or a separate model?
2. **Fees:** are any programs paid? If so, are fees in scope now (through the existing commerce sandbox), or later?
3. **Who runs programs:** only school staff, or also staff of an outside provider with EduOS accounts limited to their program? The second is a vendor data-access decision.
4. **Alerts:** when an enrolled child isn't checked in, or is still there at the end time, who is told? The program staff and the office, as proposed? Guardians too, by a neutral notice?
5. **Pickup:** should program staff use the existing pick-up desk for their program's children, as proposed? Or must every program release go through the named dismissal crew?
