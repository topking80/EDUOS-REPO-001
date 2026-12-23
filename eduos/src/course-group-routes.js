// LRN-06 slice 1: course groups and assignment versions (db/375,
// docs/LRN-06-DIFFERENTIATED-INSTRUCTION-REQUIREMENTS.md).
//
// GET    /api/learning/courses/:id/groups          the course's groups and who is in each (staff who read them)
// POST   /api/learning/courses/:id/groups          { name }: a new group (the course's teacher)
// DELETE /api/learning/courses/:id/groups          the course has ended: delete all its groups
// PATCH  /api/learning/groups/:id                  { name } rename, or { archived: true }
// PUT    /api/learning/groups/:id/members          { studentIds }: the group's whole list, placed by hand
// POST   /api/learning/assignments/:id/versions    { groupId, instructions?, dueAt?, items? }
// PATCH  /api/learning/versions/:id                { instructions?, dueAt?, items? } (null: back to the base's)
// DELETE /api/learning/versions/:id
//
// Only the course's teacher places learners, one by one; nothing here suggests
// or sorts them. Groups are for staff: no learner or family route returns a
// group, its name or its id, and a group never goes on a learner's record.
// Versions are read in GET /api/learning/assignments/:id (managers only).
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { requirePermission } from "./policy.js";
import { audit, rows, one, validId, cleanText, HttpError } from "./role-app-util.js";
import { wrap, created, assignmentFor, lockQuizContent, checkQuizItems, addQuizItems, standardsById } from "./learning-routes.js";

const MAX_MEMBERS = 300;
const validDue = v => v === null || (typeof v === "string" && !Number.isNaN(Date.parse(v)));
const validInstructions = v => v === null || (typeof v === "string" && v.length <= 10000);

async function groupCourse(client, courseId) {
  if (!validId(courseId)) throw new HttpError(400, "invalid_course_id");
  const c = await one(client, `SELECT id,eduos_course_group_reader(id) AS reads,eduos_course_group_teacher(id) AS places FROM courses WHERE id=$1`, [courseId]);
  if (!c?.reads) throw new HttpError(404, "course_not_found");
  return c;
}
async function placedGroup(client, groupId) {
  if (!validId(groupId)) throw new HttpError(400, "invalid_group_id");
  const g = await one(client, `SELECT id,course_id,name,archived_at,eduos_course_group_teacher(course_id) AS places FROM course_groups WHERE id=$1 FOR UPDATE`, [groupId]);
  if (!g) throw new HttpError(404, "group_not_found");
  if (!g.places) throw new HttpError(403, "course_teacher_only");
  return g;
}
async function managedVersion(client, versionId) {
  if (!validId(versionId)) throw new HttpError(400, "invalid_version_id");
  const v = await one(client, `SELECT v.id,v.assignment_id FROM assignment_versions v WHERE v.id=$1`, [versionId]);
  if (!v) throw new HttpError(404, "version_not_found");
  const a = await assignmentFor(client, v.assignment_id);
  if (!a.can_manage) throw new HttpError(404, "version_not_found");
  return { v, a };
}
/** A version's own questions: shape, standards, and only on a quiz. */
async function checkVersionItems(client, a, items) {
  if (items === undefined || items === null) return;
  if (a.kind !== "quiz" || !Array.isArray(items) || items.length > 50) throw new HttpError(400, "invalid_version_items");
  checkQuizItems(items);
  await standardsById(client, [...new Set(items.map(i => i.standardId).filter(Boolean))]);
}
async function replaceVersionItems(client, req, a, versionId, items) {
  await lockQuizContent(client, a.id, true);
  if ((await one(client, `SELECT eduos_assignment_version_has_work($1) AS w`, [versionId])).w) throw new HttpError(409, "version_has_work");
  await client.query(`SELECT eduos_assignment_version_remove($1,true)`, [versionId]);
  await addQuizItems(client, req.actor.districtId, a.id, items, versionId);
}

export function registerCourseGroupRoutes(app) {
  // Per account, after requireSession.
  const limiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `course-groups:${req.actor.userId}` });
  const read = [requireSession, requirePermission("learning", "read")];
  const write = [requireSession, limiter, requireCsrf, requirePermission("learning", "teach")];

  app.get("/api/learning/courses/:id/groups", ...read, wrap(async (client, req) => {
    const c = await groupCourse(client, req.params.id);
    const groups = await rows(client, `SELECT id,name,archived_at,created_at FROM course_groups WHERE course_id=$1 ORDER BY archived_at IS NOT NULL,lower(name)`, [c.id]);
    const members = await rows(client, `SELECT m.group_id,m.student_id,s.display_name FROM course_group_members m
        LEFT JOIN eduos_course_students($1) s ON s.student_id=m.student_id WHERE m.course_id=$1 ORDER BY s.display_name`, [c.id]);
    await audit(client, req, "read", "course_groups", c.id, `n=${groups.length}`);
    return { courseId: c.id, canPlace: c.places, groups: groups.map(g => ({ id: g.id, name: g.name, archivedAt: g.archived_at, createdAt: g.created_at,
      members: members.filter(m => m.group_id === g.id).map(m => ({ studentId: m.student_id, name: m.display_name ?? null })) })) };
  }));

  app.post("/api/learning/courses/:id/groups", ...write, wrap(async (client, req) => {
    const name = req.body?.name;
    if (!cleanText(name, 60)) throw new HttpError(400, "invalid_group");
    const c = await groupCourse(client, req.params.id);
    if (!c.places) throw new HttpError(403, "course_teacher_only");
    const g = await one(client, `INSERT INTO course_groups(district_id,course_id,name,created_by) VALUES($1,$2,$3,$4) RETURNING id,name,created_at`,
      [req.actor.districtId, c.id, name.trim(), req.actor.userId]);
    await audit(client, req, "create", "course_group", g.id);
    return created({ id: g.id, name: g.name, createdAt: g.created_at, members: [] });
  }));

  // When the course ends or the school year closes, its groups are deleted.
  // Versions stay, with no group, for the work made on them.
  // shortcut: the course's teacher deletes them here; EduOS has no course-end or year-close job yet, run this from it when one exists.
  app.delete("/api/learning/courses/:id/groups", ...write, wrap(async (client, req) => {
    const c = await groupCourse(client, req.params.id);
    if (!c.places) throw new HttpError(403, "course_teacher_only");
    const r = await client.query(`DELETE FROM course_groups WHERE course_id=$1`, [c.id]);
    await audit(client, req, "delete", "course_groups", c.id, `n=${r.rowCount}`);
    return { deleted: r.rowCount };
  }));

  app.patch("/api/learning/groups/:id", ...write, wrap(async (client, req) => {
    const { name, archived } = req.body || {};
    if ((name !== undefined && !cleanText(name, 60)) || (archived !== undefined && archived !== true) || (name === undefined) === (archived === undefined))
      throw new HttpError(400, "invalid_group_update", { hint: "Send a new name, or archived: true." });
    const g = await placedGroup(client, req.params.id);
    if (g.archived_at) throw new HttpError(409, "group_archived");
    if (name !== undefined) {
      await client.query(`UPDATE course_groups SET name=$2,updated_at=now() WHERE id=$1`, [g.id, name.trim()]);
      await audit(client, req, "rename", "course_group", g.id);
      return { id: g.id, name: name.trim() };
    }
    // Archived: its learners go back to the base assignment; work and versions stay.
    const left = await client.query(`DELETE FROM course_group_members WHERE group_id=$1`, [g.id]);
    await client.query(`UPDATE course_groups SET archived_at=now(),updated_at=now() WHERE id=$1`, [g.id]);
    await audit(client, req, "archive", "course_group", g.id, `members_removed=${left.rowCount}`);
    return { id: g.id, archived: true };
  }));

  app.put("/api/learning/groups/:id/members", ...write, wrap(async (client, req) => {
    const ids = req.body?.studentIds;
    if (!Array.isArray(ids) || ids.length > MAX_MEMBERS || !ids.every(validId) || new Set(ids).size !== ids.length) throw new HttpError(400, "invalid_student_ids");
    const g = await placedGroup(client, req.params.id);
    if (g.archived_at) throw new HttpError(409, "group_archived");
    const enrolled = ids.length ? await rows(client, `SELECT student_id FROM course_enrollments WHERE course_id=$1 AND status='active' AND student_id=ANY($2::uuid[])`, [g.course_id, ids]) : [];
    if (enrolled.length !== ids.length) throw new HttpError(400, "student_not_enrolled");
    // One group per learner per course: a listed learner in another group moves here.
    const gone = await rows(client, `DELETE FROM course_group_members WHERE course_id=$1 AND ((group_id=$2 AND NOT (student_id=ANY($3::uuid[])))
        OR (group_id<>$2 AND student_id=ANY($3::uuid[]))) RETURNING group_id`, [g.course_id, g.id, ids]);
    const added = ids.length ? await client.query(`INSERT INTO course_group_members(course_id,student_id,group_id,district_id,added_by)
        SELECT $1,x,$2,$3,$4 FROM unnest($5::uuid[]) x ON CONFLICT (course_id,student_id) DO NOTHING`, [g.course_id, g.id, req.actor.districtId, req.actor.userId, ids]) : { rowCount: 0 };
    const moved = gone.filter(r => r.group_id !== g.id).length;
    await audit(client, req, "set_members", "course_group", g.id, `members=${ids.length};added=${added.rowCount};removed=${gone.length - moved};moved_in=${moved}`);
    return { id: g.id, members: ids.length };
  }));

  app.post("/api/learning/assignments/:id/versions", ...write, wrap(async (client, req) => {
    const { groupId, instructions = null, dueAt = null, items } = req.body || {};
    if (!validId(groupId) || !validInstructions(instructions) || !validDue(dueAt)) throw new HttpError(400, "invalid_version");
    const a = await assignmentFor(client, req.params.id);
    if (!a.can_manage) throw new HttpError(403, "not_your_assignment");
    if (!a.course_id) throw new HttpError(409, "not_course_work");
    await checkVersionItems(client, a, items);
    if (!(await one(client, `SELECT eduos_assignment_version_group_ok($1,$2) AS ok`, [a.id, groupId])).ok) throw new HttpError(400, "group_not_in_course");
    const v = await one(client, `INSERT INTO assignment_versions(district_id,assignment_id,group_id,instructions,due_at,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.actor.districtId, a.id, groupId, instructions, dueAt, req.actor.userId]);
    if (items?.length) await replaceVersionItems(client, req, a, v.id, items);
    await audit(client, req, "create", "assignment_version", v.id, `assignment=${a.id};items=${items?.length || 0}`);
    return created({ id: v.id, groupId, instructions, dueAt, ownQuestions: Boolean(items?.length) });
  }));

  app.patch("/api/learning/versions/:id", ...write, wrap(async (client, req) => {
    const b = req.body || {};
    if ((b.instructions !== undefined && !validInstructions(b.instructions)) || (b.dueAt !== undefined && !validDue(b.dueAt)) ||
        [b.instructions, b.dueAt, b.items].every(x => x === undefined)) throw new HttpError(400, "invalid_version_update");
    const { v, a } = await managedVersion(client, req.params.id);
    // items: [] (or null) goes back to the base questions.
    if (b.items !== undefined) await checkVersionItems(client, a, b.items ?? []);
    await client.query(`UPDATE assignment_versions SET instructions=CASE WHEN $2 THEN $3 ELSE instructions END,
        due_at=CASE WHEN $4 THEN $5::timestamptz ELSE due_at END,updated_at=now() WHERE id=$1`,
      [v.id, b.instructions !== undefined, b.instructions ?? null, b.dueAt !== undefined, b.dueAt ?? null]);
    if (b.items !== undefined) await replaceVersionItems(client, req, a, v.id, b.items ?? []);
    await audit(client, req, "update", "assignment_version", v.id, `assignment=${a.id};items=${b.items === undefined ? "kept" : (b.items ?? []).length}`);
    return { id: v.id, updated: true };
  }));

  app.delete("/api/learning/versions/:id", ...write, wrap(async (client, req) => {
    const { v, a } = await managedVersion(client, req.params.id);
    await lockQuizContent(client, a.id, true);
    if ((await one(client, `SELECT eduos_assignment_version_has_work($1) AS w`, [v.id])).w) throw new HttpError(409, "version_has_work");
    await client.query(`SELECT eduos_assignment_version_remove($1,false)`, [v.id]);
    await audit(client, req, "delete", "assignment_version", v.id, `assignment=${a.id}`);
    return { deleted: true };
  }));
}
