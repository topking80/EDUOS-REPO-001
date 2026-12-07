# Before- and after-school programs (OPS-11, ENG-04 brief)

Status: **decided** (owner, 6 December; section 7). Built in slices (section 8).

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

## 7. Owner decisions (6 December)

1. **Model:** yes. A program is a school activity of kind `program`, reusing the activity and its staff list. Enrollment is a new record per learner, because many children in programs have no pupil account to join with.
2. **Fees:** each district and school decides whether a program charges a fee and how fees are applied or waived.
3. **Who runs programs:** on campus, the same certification rules apply as for staff. Programs, clubs and teams aren't limited to staff, so there is a **volunteer** category:
   - a volunteer sees only the names, dates and ages of the learners in their club, team or program, and enters their own data for it (attendance, pickup and drop-off);
   - a volunteer sees **no academic data**, only eligibility indicators set by the school's administrative staff;
   - the district keeps a log of volunteers' access.
4. **Alerts:** when a child is not checked in, the parents and the staff scheduled to be there are told. Parents respond with the child's status. If the child is still listed as missing after that, it is escalated to the school.
5. **Pickup:** clubs, teams and programs keep their own attendance, pickup and drop-off records, tied back to the school. They don't need school staff to run, but when a child is reported missing, the school is told.

6. **Field trips** (owner, 6 December): the same flows work for field trips: the roll, the missing-child escalation, drop-off and pickup records, and volunteers (as chaperones).

**Kept from the never-cut rules:** a release at pickup still checks the school's authorized adults, custody orders and do-not-release flags (`db/013`, `db/200`), so there's one list of who may collect a child. Notifications carry no names, times or reasons.

## 8. Slices (ENG-05)

| Slice | Scope | Depends on |
|---|---|---|
| 1 | Programs (days, times, capacity) and enrollment: a parent requests for their own child, a principal or vice principal approves or declines, either withdraws. A full program refuses approval. | — |
| 2b | **Built as records.** Fees and waivers, set by the school or the district: a fee per program or trip, and a waiver per child up to the fee with a coded reason. Collecting the money (through the commerce sandbox) is not built. | 1 |
| 2a | **Built (leads plan; teacher proposals later).** Field trips: a one-day outing of kind `field_trip` with a date, departure and return times and a destination. A teacher or lead plans it, the principal or vice principal approves it, and each child goes only with a parent's permission. | 1 |
| 3a | **Built.** The roll (each program day, each trip): staff and leads mark each child present, late, excused or absent for today at the school (its time zone). | 1, 2a |
| 3b | **Built (owner answers, 7 December).** The missing-child flow: 15 minutes after the start (or departure), a child with no present, late or excused mark (absent counts) is an alert; the parents and the activity's staff list get a neutral notice; a parent replies `with_me`, `on_the_way` or `unknown_whereabouts`; with no check-in and no `with_me`, 15 minutes after the notice (after the reply for `on_the_way`), or at once on `unknown_whereabouts`, the principal and vice principals are told. A job runs it every `MISSING_CHILD_INTERVAL_SECONDS` (default 60; 0 = off). | 3a |
| 4 | **Built.** Drop-off and pickup records per program or trip, with the school's release checks (the pass, approved adult, do-not-release flag, custody order and photo-ID check run as at the school's pick-up desk, and the program record points at the school's release). Append-only. | 3 |
| 5a | **Built.** The `volunteer` role (`db/259`): closed by default, one school, certified by the school's leads with an expiry, assigned to a program or trip, never on the activity's staff list. | 1 |
| 5b-1 | **Built.** The volunteer's limited view: names, grade levels and the forms on file (physical, permission slips, trip permission), only for an assigned activity with a live certification; every read is logged for the district. | 5a |
| 5b-2a | **Built.** A volunteer marks today's roll and records drop-offs for an assigned activity, with the school's rules (today, a child on the activity). | 5b-1 |
| 5b-2 | Owner answers (7 December): eligibility indicators are sports physical, grades (as eligible or not, never the grades), parent approval and every form on file; age shows for learners below grade 6 and grade level from grade 6 up (students have no birth date yet, so this needs one); a volunteer enters pick-up and drop-off only for the club they belong to, under district oversight, and never gets missing-child notices. Not yet built. | 5b-1 |

Slices 3, 4 and 5 serve programs and field trips alike.
