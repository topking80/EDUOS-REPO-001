# LRN-06 differentiated instruction: requirements (ENG-04)

Status: **requirements agreed (23 December 2026).** The backlog marks LRN-06
"ENG-04 first: scope and privacy review with the owner before any code"
(`docs/MASTER-ROADMAP-PR-BACKLOG.md`, row 8.6). The owner reviewed this brief
and chose every suggested answer ("Go with all six"). Slices 1 (server), 2 (web) and 3 (Flutter) are built.

## 1. Problem

A teacher often wants different students in one class to do different versions
of the same piece of work: a shorter reading, extra practice, a harder
extension, a later due date for students who need more time. EduOS gives every
student in a course the same assignment, with one set of instructions, one due
date and one set of quiz questions. The only per-student setting is
`student_accommodations` (extra time on quizzes, read aloud, a note).

## 2. Who is involved

District schools, and private schools and homeschool families that use courses
(same course model).

- **Teacher and co-teachers** of a course (`eduos_can_manage_course`, co-teachers
  from db/208): make the groups and the versions.
- **Learner:** sees and does only their own version.
- **Family** linked to the learner: sees the learner's own version, as they see
  assignments today.
- **Principal and vice principal** of the school: read the course's groups and
  versions, as they read course work today.

## 3. Current behaviour (on `main` at 8dd3b0bd)

- `assignments` (db/002, course fields from db/014:144) has one `instructions`,
  `due_at`, `points_possible` and set of `quiz_items` per assignment. Its only
  row policy is `tenant_isolation`; routes filter reads with
  `eduos_can_see_assignment` (db/014:511).
- A learner's work list, progress and gradebook come from `courseGradeData`
  (`src/learning-service.js:75`), which takes every published or closed
  assignment in the course. Totals come from `courseGrade` (`src/gradebook.js`).
- School-wide lists with no course filter also show assignments: the legacy
  `/api/assignments` list (`src/server.js:1304`), the family summary
  (`server.js:400`), Student 360 (`server.js:1636`) and the home counts
  (`src/home-routes.js:79`).
- There is no student-group table for learning. LRN-08 interventions and LRN-09
  screener bands are records about one student, not class groups, and are not
  reused here.
- Neither the web app nor Flutter has a screen to create an assignment or quiz;
  that is API only (`POST /api/learning/assignments`).
- No notification is sent when a course assignment is published.

## 4. Desired outcome

A teacher puts students in a course into groups they name, then gives an
assignment a version for each group. Each learner, and their family, sees only
the version meant for them. Grading, retakes, extra time and the gradebook work
the same as today, on the learner's own version.

## 5. Scope

In scope:

- Course groups: create, rename, archive; add and remove learners enrolled in
  the course.
- Assignment versions: for an assignment, one version per group that can
  change the instructions, the due date and the quiz questions. Learners in no
  targeted group get the base assignment.
- Every read path in section 3 shows a learner only their own version, and
  never another group's instructions or questions.
- Web screens for teachers (groups, versions) and the learner's version on the
  web and Flutter.

Out of scope:

- Any suggestion, sorting or placement of learners into groups by EduOS or an
  AI. The teacher picks every learner by hand (governance: no profiling of
  minors; Wave 8: AI never makes consequential decisions about learners).
- Labels or levels on a learner record. A group belongs to one course and is
  never copied onto the learner's profile, Student 360 or reports.
- Notifications (none are sent today for course assignments).
- LTI and mesh assignment paths (`mesh-routes.js`, db/099): they keep the base
  assignment until a later slice.

## 6. Dependencies

Courses, enrolments and co-teachers (db/014, db/208); quizzes and the question
bank (db/014, db/309); accommodations (db/014:201); the purge helper
`eduos_purge_rows` (db/203).

## 7. Authority

| Action | Who |
|---|---|
| Make, rename or archive a group; add or remove learners | The course's teachers and co-teachers |
| Make or change a version | The assignment's managers (`eduos_can_manage_assignment`) |
| Read groups and versions | The course's teachers, co-teachers, and the school's principal and vice principal |
| Read one version | A learner in its group, and their linked family |

## 8. Acceptance criteria

- A learner in group A sees version A's instructions, due date and questions,
  and cannot read version B by id, list or quiz route (negative test per path).
- A family sees only their child's version.
- A teacher of another course, another school's staff and another district get
  nothing (negative tests).
- A learner can be added only if enrolled in the course.
- A submitted or graded attempt keeps the version it was made on, even if the
  learner later moves group.
- The gradebook total for each learner uses their own version's work.
- Extra time and retakes apply to the learner's version.
- Archiving a group never deletes submitted work.
- Every change writes an audit event.

## 9. Data lifecycle

Groups and versions live with the course. A learner's membership is deleted
with their learning records by `eduos_purge_rows`. Versions are deleted with
their assignment.

## 10. Safety and governance checks

- Forced RLS on every new table, `tenant_isolation`, grants only in
  `runtime_grants.template.sql`.
- No automatic or AI grouping; no level or label on a learner record.
- Group names never leave EduOS and never go in a notification.

## 11. Slice plan

1. **Server:** groups, versions, and every read path in section 3 filtered to
   the learner's own version, with negative tests for each path. **Built:**
   `db/374_lrn06_course_groups.sql`, `src/course-group-routes.js`, the read
   paths in `src/learning-routes.js`, `src/learning-service.js`,
   `src/server.js` and `src/home-routes.js`, and
   `test/integration/lrn06-course-groups.test.js`. EduOS has no course-end or
   year-close job, so the course's teacher deletes the groups at course end
   (`DELETE /api/learning/courses/:id/groups`).
2. **Web:** teacher screens for groups and versions; learner and family see
   their version. **Built** in `public/app/app.js`: on the course page a Groups
   card (the course's teacher makes, renames and archives groups and ticks each
   learner; principals and co-teachers read them) and a New assignment card
   (classwork or a quiz with multiple-choice, short-answer and number questions,
   saved as a draft or published; a draft gets a Publish button through the
   existing `PATCH /api/assignments/:id`); on the assignment page a Versions card
   for its managers. Learner and family screens are unchanged: the server already
   sends them only their own version. Covered in `test/browser/app-smoke.test.js`.
3. **Flutter:** learner and family see their version; teacher groups screen. **Built**
   in `mobile/flutter/lib/ui/screens/course_groups_screen.dart`: on the course screen a Groups card for its
   managers (the course's teacher makes, renames and archives groups and ticks each learner; a principal reads
   them), and on the assignment screen a Versions card for its managers (make, change and delete a group's
   instructions and due date). A version's own quiz questions and a new assignment are made on the web; the phone
   never sends a version's questions, so they stay as they are. Learner and family screens are unchanged: the
   server already sends them only their own version. Covered in `mobile/flutter/test/course_groups_test.dart`.

Follow-ups to slice 1 (server, `test/integration/lrn06-followups.test.js`):

- The legacy `GET /api/assignments` list gives a family whose children at the
  school get different versions one row per child, each with that child's own
  instructions and due date and labelled with the child (`student_id`,
  `student_name`); otherwise one row, as before. A child the family is kept
  from by a custody restriction is never listed.
- The learner records export (`POST /api/students/:id/records-export`) gives
  each submission and quiz attempt the instructions and due date of the version
  it was made on, never a group or version id or a group's name.
  Course group memberships are left out of the export entirely, because an
  export can reach the family (owner, 23 December 2026: "Leave them out").
- The gradebook (`courseGradeData`) reads every learner's own version due
  dates for the course in one query, `eduos_course_version_dues`
  (`db/376_lrn06_followups.sql`), with the same results and access checks as
  one `eduos_learner_version_of` call per learner per assignment. On a course
  of 30 learners and 40 assignments: about 0.1 s instead of about 12 s.
- The teacher dashboard (`src/teacher-dashboard-routes.js`) and class plans
  (`src/class-plan-routes.js`) compute no per-learner due, overdue or missing
  work, so nothing there changes. Class plans show staff the base assignment.

## Owner's answers (23 December 2026)

The owner answered "Go with all six". The rule that only the teacher places
learners, by hand, holds in every slice.

1. Group names are shown to staff only. Learners and families never see them.
2. A version can change the instructions, the due date and the quiz questions.
   Points and grade category stay the base assignment's.
3. A learner is in at most one group per course at a time.
4. Work already submitted stays on the version it was made on; unsubmitted work
   follows the learner to the new group's version.
5. Slice 2 adds a web screen to create an assignment, with versions in it.
6. Groups are deleted when the course ends or the school year closes.

## Open questions for the owner (answered above)

1. **Group names:** staff only (suggested), or also shown to learners and
   families? A name like "Extra support" can work as a label on a child.
2. **What a version can change:** instructions, due date and quiz questions
   (suggested), or also points and grade category? Keeping points the same keeps
   grades comparable across the class.
3. **Groups per learner:** one group per course at a time (suggested), or
   several groups with the teacher choosing which one each assignment uses?
4. **Moving a learner:** work already submitted stays on its version and
   unsubmitted work moves to the new group's version (suggested)?
5. **Assignment screen:** EduOS has no screen to create an assignment yet.
   Should slice 2 add one on the web, with versions in it (suggested), or only
   a versions screen on top of the API?
6. **Keeping groups:** deleted when the course ends or the school year closes
   (suggested), or kept with the course for reference?
