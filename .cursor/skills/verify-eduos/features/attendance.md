# Attendance

Attendance lets staff review a school's attendance and families see attendance tied to their linked children.

## Sub-features

- `attendance-read` lists attendance visible to the signed-in role.
- `attendance-day` summarizes daily attendance for staff.
- `attendance-acknowledge` lets an authorized family acknowledge an event.

## How to get to it (user POV)

- Sign in at `/app/` as a teacher or principal and open **Attendance**.
- Sign in as a parent and open the child's attendance view.

## Driving it with control-eduos

Preconditions:

- Demo accounts `teacher`, `principal`, and `parent` exist in `dev/demo-fixture.js`.
- Attendance is school-scoped by the API; parent visibility depends on active `student_user_links`.

- **Read staff attendance.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/attendance/day --as teacher`. Status is 200 and the response is scoped to Riverside Elementary.
- **Read family attendance.** Run `node .cursor/skills/verify-eduos/control-eduos.mjs api GET /api/attendance --as parent`. Status is 200 and any returned event belongs to a linked child.
- **Confirm UI entry.** Open `/app/` as teacher and select **Attendance**; compare the rendered day view with the API response.

## Gotchas

- The fixture may contain no attendance event on the current day. An empty result is valid; it does not prove event creation or acknowledgement.
- Creating attendance is a sensitive write. If testing it, use `POST /api/attendance` with CSRF, then verify the row with a read-only `db-check` and remove no evidence.
- Acknowledgement requires a real event ID and uses `POST /api/attendance/:eventId/acknowledge`; do not invent IDs.
