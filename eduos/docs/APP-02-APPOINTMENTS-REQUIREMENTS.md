# APP-02: parent–teacher appointments (ENG-04 brief)

Status: **server part (db/434), web screens and phone screens built, 31 December 2026; phone screens not yet tried on a device.** The owner approved building it with the **assumed** defaults below. Source read at main `c99981e54027e5b6f8b72f3ec66cabc49a9f27d7`. Choices marked **assumed** are defaults for the owner to change.

## 1. Problem

- **Problem:** a guardian who wants to meet a teacher has to ask by message and agree a time back and forth. Nothing records which times a teacher offers, which are taken, or that a meeting was cancelled.
- **Users and context:** district-school guardians, teachers, principals and vice principals.
- **Behavior before db/434 (source audit):**
  - No route or table offers or books a meeting between a guardian and a teacher.
  - `GET`/`POST /api/family/messages` (`src/server.js`) lets a guardian message any teacher or principal at the child's school, and a teacher message guardians of children on their roster.
  - `course_meetings` (`db/172`) is the class timetable; the homeschool calendar's "appointment" kind is a family's own entry; visitor routes record people at the door. None of these offers bookable times.
- **Desired outcome:** a teacher offers times, a guardian books one for their child, and both see the booking or its cancellation in EduOS.

## 2. Scope

- **In scope (when built):** district schools; a teacher's own offered times; booking and cancelling by a guardian; cancelling by the teacher or a school lead; web and Flutter screens; a neutral notification.
- **Out of scope:** video or call links; syncing to an outside calendar; payments; automatic booking or suggested times; counselor, nurse and support-plan meetings; homeschool and private schools; a free-text reason from the family; interpreter requests (see [I18N-01](I18N-01-GUARDIAN-LANGUAGES-REQUIREMENTS.md)).
- **Dependencies:** `teacher_student_rosters`; `eduos_is_linked_student` and the custody functions (`db/202`, `db/205`); `enqueueNotifications`; `schools.timezone`. A new migration is needed, so building starts only after the owner approves it.

| Action | Who |
|---|---|
| Offer or withdraw a time | The teacher, for themselves only |
| See open times | A linked guardian, only for teachers who have that child on their roster |
| Book | That guardian, for that child |
| Cancel a booking | The guardian who booked, the teacher, or the school's principal or vice principal |
| See bookings | The guardian their own; the teacher their own; school leads their school |
| Superintendent, pupil, other roles | No access (**assumed**) |

A guardian does not see who holds a taken time, and one guardian does not see another guardian's booking for the same child (**assumed**).

## 3. Rules

- A time belongs to one school and one teacher, with a start, an end and a short place ("Room 12", "Phone").
- Times are entered in the school's local time and stored as instants. A local time that the clock skips is refused. A time that happens twice takes the first one.
- One active booking per time. A teacher cannot offer overlapping times. A guardian cannot hold two overlapping bookings, across children or schools.
- Booking needs an active parent or guardian link and no custody restriction in force for that guardian and child, **whether or not** the school extends restrictions to the parent app (**assumed**: a meeting is contact with the school about the child, so the stricter rule applies).
- If the link, the custody position or the roster entry stops qualifying, the booking is treated as cancelled for both sides.
- Nothing is deleted. A withdrawn time or cancelled booking keeps who and when.

## 4. Acceptance criteria

- **Happy path:** a teacher offers 15:00–15:15; a guardian of a child on that roster books it; both see it; either cancels; the time is open again unless the teacher withdrew it.
- **Authorization:** a guardian of another child, a custody-restricted guardian, a revoked link, a pupil, a teacher without the child on their roster, another teacher, another school and another district can neither see nor change the time or booking.
- **Negative cases:** two guardians booking the same time at once give one success and one 409; a repeated request does not create a second booking; a past or withdrawn time cannot be booked; overlapping offers and overlapping bookings are refused; 14 March 2027 and 7 November 2027 in `America/New_York` behave as section 3 says.
- **Failure and recovery:** a lost reply can be retried safely; a failed notification never undoes or hides a booking.
- **Data lifecycle:** new data is the offered times and bookings only. They are kept and held like other school records; the retention period is the owner's decision. No export in the first version.
- **User experience:** web and Flutter; keyboard, screen reader, 44px targets, larger text and high contrast as in [`DESIGN.md`](../../DESIGN.md); times always show the date and the school's time.
- **Operations:** audit events for offer, withdraw, book and cancel, holding ids only. Anything leaving EduOS says only "You have a new EduOS notification".

## 5. Safety and governance

Forced row-level security and runtime grants on both new tables, with guardians reaching open times through a function that returns no other family's data. CSRF and a per-account limit on every write. No public roster, no outside sharing, no new dependency. LIVE-01 stays **HOLD**.

## 6. Verification

| Requirement | Evidence |
|---|---|
| Who can see, book and cancel | Integration tests as the runtime role, positive and negative, two schools and two districts |
| Races, repeats and overlaps | Integration tests with concurrent requests |
| Time zone and clock changes | Unit and integration tests on the two dates above |
| Migration and grants | `migration-grants`, `rls-coverage` and upgrade-path tests |
| Screens | Browser smoke with axe; Flutter widget tests; device check left to the owner |

## 7. Slices, one PR each

1. Migration, API, grants and integration tests.
2. Web screens for teacher and guardian, plus a principal and vice-principal list with cancel.
3. Flutter screens for teacher and guardian.

## 8. Owner decisions

On 31 December 2026 the owner approved the server slice with: the two new tables; any custody restriction in force blocks booking; booking limited to the child's own teachers; records kept (nothing deletes them) until a retention period is set.

Still open: that retention period.
