// HSP-04: parent-managed outside sites and a syllabus, in a family session (db/271).
// Link-out only: EduOS stores the address the parent chose, never a login for it, and
// pulls nothing from the site. The parent grades by hand against the syllabus.
//
//   GET   /api/homeschool/learners/:id/syllabus        ?courseId: the learner's sites and syllabus items
//   POST  /api/homeschool/learners/:id/resources       {title, url, provider?, notes?}
//   PATCH /api/homeschool/resources/:id                {title?, url?, provider?, notes?}
//   POST  /api/homeschool/resources/:id/archive
//   POST  /api/homeschool/courses/:id/syllabus-items   {title, kind?, dueOn?, points?, resourceId?, notes?}
//   PATCH /api/homeschool/syllabus-items/:id           {title?, kind?, dueOn?, points?, resourceId?, notes?}: not once graded
//   POST  /api/homeschool/syllabus-items/:id/archive
//   POST  /api/homeschool/syllabus-items/:id/grade     {doneOn, score?, maxScore?, gradeLabel?, notes?}: writes a family_work row
//
// Anyone with authority over the learner reads. The owner, or a co-educator teaching
// the learner, writes. Audit detail carries ids only: never an address or a note.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { rows, one, validId, cleanText, HttpError } from "./role-app-util.js";
import { family, familyAudit } from "./homeschool-routes.js";
import { DAY, learner, mustTeach, ymd } from "./homeschool-learning-routes.js";

const KINDS = ["assignment", "project", "test", "reading", "activity", "certificate"];
// Same shape as the database check: https, no login in the address, no spaces.
const urlOk = v => {
  if (typeof v !== "string" || v.length > 2000 || !/^https:\/\/[^/@\s]+(\/\S*)?$/.test(v)) return false;
  try { return new URL(v).protocol === "https:"; } catch { return false; }
};
const noteOk = (v, n) => v == null || (typeof v === "string" && v.length <= n);
const pointsOk = v => v == null || (typeof v === "number" && v > 0 && v <= 10000);

const resourceOut = r => ({ id: r.id, learnerId: r.learner_id, title: r.title, url: r.url, provider: r.provider, notes: r.notes });
const itemOut = i => ({ id: i.id, courseId: i.course_id, resourceId: i.resource_id, position: i.position, title: i.title, kind: i.kind, dueOn: ymd(i.due_on),
  points: i.points == null ? null : Number(i.points), notes: i.notes,
  status: i.graded ? "graded" : "planned",
  grade: i.graded ? { workId: i.work_id, doneOn: ymd(i.done_on), score: i.score == null ? null : Number(i.score),
    maxScore: i.max_score == null ? null : Number(i.max_score), gradeLabel: i.grade_label } : null });

const ITEM_SQL = `SELECT i.*, (w.id IS NOT NULL AND w.voided_at IS NULL) AS graded, w.done_on, w.score, w.max_score, w.grade_label
  FROM family_syllabus_items i LEFT JOIN family_work w ON w.id = i.work_id`;

export function registerHomeschoolSyllabusRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `hss:${req.actor?.userId}` });

  const resourceOf = async (c, l, id) => {
    if (!validId(id)) throw new HttpError(400, "invalid_resource_id");
    const r = await one(c, "SELECT * FROM family_resources WHERE id=$1 AND learner_id=$2 AND archived_at IS NULL", [id, l.id]);
    if (!r) throw new HttpError(404, "resource_not_found");
    return r;
  };
  // The item, its learner, and a check that the signed-in member may teach that learner.
  const itemFor = async (c, id) => {
    if (!validId(id)) throw new HttpError(400, "invalid_item_id");
    // Check the learner's read access and teaching authority before taking a write lock.
    // A read-only family viewer can SELECT the item but cannot SELECT ... FOR UPDATE;
    // locking first would make PostgreSQL hide the row and incorrectly return 404.
    const visible = await one(c, `${ITEM_SQL} WHERE i.id=$1 AND i.archived_at IS NULL`, [id]);
    if (!visible) throw new HttpError(404, "item_not_found");
    mustTeach(await learner(c, visible.learner_id));
    const locked = await one(c, "SELECT id FROM family_syllabus_items WHERE id=$1 AND archived_at IS NULL FOR UPDATE", [id]);
    if (!locked) throw new HttpError(404, "item_not_found");
    // Re-read after acquiring the lock so grading/editing observes the committed winner.
    const current = await one(c, `${ITEM_SQL} WHERE i.id=$1 AND i.archived_at IS NULL`, [id]);
    if (!current) throw new HttpError(404, "item_not_found");
    return current;
  };

  app.get("/api/homeschool/learners/:id/syllabus", requireSession, family(async (c, req) => {
    const l = await learner(c, req.params.id), courseId = req.query.courseId;
    if (courseId !== undefined && !validId(courseId)) throw new HttpError(400, "invalid_course_id");
    const resources = await rows(c, "SELECT * FROM family_resources WHERE learner_id=$1 AND archived_at IS NULL ORDER BY created_at, id", [l.id]);
    const items = await rows(c, `${ITEM_SQL} WHERE i.learner_id=$1 AND i.archived_at IS NULL AND ($2::uuid IS NULL OR i.course_id=$2)
      ORDER BY i.course_id, i.position, i.created_at LIMIT 1000`, [l.id, courseId ?? null]);
    return { canTeach: ["full", "educational"].includes(l.authority), resources: resources.map(resourceOut), items: items.map(itemOut) };
  }));

  app.post("/api/homeschool/learners/:id/resources", requireSession, limiter, requireCsrf, family(async (c, req) => {
    const l = await learner(c, req.params.id); mustTeach(l);
    const b = req.body || {};
    if (!cleanText(b.title, 160) || !urlOk(b.url) || (b.provider != null && !cleanText(b.provider, 120, 2)) || !noteOk(b.notes, 1000))
      throw new HttpError(400, "invalid_resource", { hint: "title, an https url with no login in it, provider, notes" });
    const r = await one(c, "INSERT INTO family_resources(family_id, learner_id, title, url, provider, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
      [req.actor.familyId, l.id, b.title.trim(), b.url, b.provider?.trim() ?? null, b.notes ?? null, req.actor.userId]);
    await familyAudit(c, req, "create", "family_resource", r.id, `learner=${l.id}`);
    return resourceOut(r);
  }, 201));

  app.patch("/api/homeschool/resources/:id", requireSession, limiter, requireCsrf, family(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_resource_id");
    const r0 = await one(c, "SELECT * FROM family_resources WHERE id=$1 AND archived_at IS NULL", [req.params.id]);
    if (!r0) throw new HttpError(404, "resource_not_found");
    mustTeach(await learner(c, r0.learner_id));
    const b = req.body || {};
    if ((b.title !== undefined && !cleanText(b.title, 160)) || (b.url !== undefined && !urlOk(b.url)) || (b.provider != null && !cleanText(b.provider, 120, 2)) || !noteOk(b.notes, 1000))
      throw new HttpError(400, "invalid_resource");
    const r = await one(c, `UPDATE family_resources SET title=coalesce($2, title), url=coalesce($3, url),
        provider=CASE WHEN $4 THEN $5 ELSE provider END, notes=CASE WHEN $6 THEN $7 ELSE notes END WHERE id=$1 RETURNING *`,
      [r0.id, b.title?.trim() ?? null, b.url ?? null, "provider" in b, b.provider?.trim() ?? null, "notes" in b, b.notes ?? null]);
    await familyAudit(c, req, "update", "family_resource", r.id, Object.keys(b).join(","));
    return resourceOut(r);
  }));

  app.post("/api/homeschool/resources/:id/archive", requireSession, limiter, requireCsrf, family(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_resource_id");
    const r0 = await one(c, "SELECT * FROM family_resources WHERE id=$1 AND archived_at IS NULL", [req.params.id]);
    if (!r0) throw new HttpError(404, "resource_not_found");
    mustTeach(await learner(c, r0.learner_id));
    await c.query("UPDATE family_resources SET archived_by=$2, archived_at=now() WHERE id=$1", [r0.id, req.actor.userId]);
    await familyAudit(c, req, "archive", "family_resource", r0.id, `learner=${r0.learner_id}`);
    return { archived: true };
  }));

  app.post("/api/homeschool/courses/:id/syllabus-items", requireSession, limiter, requireCsrf, family(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_course_id");
    const k = await one(c, "SELECT id, learner_id FROM family_courses WHERE id=$1", [req.params.id]);
    if (!k) throw new HttpError(404, "course_not_found");
    const l = await learner(c, k.learner_id); mustTeach(l);
    const b = req.body || {}, kind = b.kind ?? "assignment";
    if (!cleanText(b.title, 200) || !KINDS.includes(kind) || (b.dueOn != null && !DAY(b.dueOn)) || !pointsOk(b.points) || !noteOk(b.notes, 2000))
      throw new HttpError(400, "invalid_item", { hint: "title, kind, dueOn, points above 0, notes, resourceId" });
    const resourceId = b.resourceId == null ? null : (await resourceOf(c, l, b.resourceId)).id;
    // One writer per course at a time, so two requests can't take the same next position.
    await c.query("SELECT pg_advisory_xact_lock(hashtext('family-syllabus'), hashtext($1::text))", [k.id]);
    const pos = (await one(c, "SELECT coalesce(max(position), 0) + 1 AS n FROM family_syllabus_items WHERE course_id=$1", [k.id])).n;
    if (pos > 1000) throw new HttpError(409, "syllabus_full");
    const i = await one(c, `INSERT INTO family_syllabus_items(family_id, learner_id, course_id, resource_id, position, title, kind, due_on, points, notes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [req.actor.familyId, l.id, k.id, resourceId, pos, b.title.trim(), kind, b.dueOn ?? null, b.points ?? null, b.notes ?? null, req.actor.userId]);
    await familyAudit(c, req, "create", "family_syllabus_item", i.id, `course=${k.id}`);
    return itemOut({ ...i, graded: false });
  }, 201));

  app.patch("/api/homeschool/syllabus-items/:id", requireSession, limiter, requireCsrf, family(async (c, req) => {
    const i0 = await itemFor(c, req.params.id);
    if (i0.graded) throw new HttpError(409, "item_already_graded");
    const b = req.body || {};
    if ((b.title !== undefined && !cleanText(b.title, 200)) || (b.kind !== undefined && !KINDS.includes(b.kind)) || (b.dueOn != null && !DAY(b.dueOn))
      || !pointsOk(b.points) || !noteOk(b.notes, 2000)) throw new HttpError(400, "invalid_item");
    const resourceId = b.resourceId == null ? null : (await resourceOf(c, await learner(c, i0.learner_id), b.resourceId)).id;
    const i = await one(c, `UPDATE family_syllabus_items SET title=coalesce($2, title), kind=coalesce($3, kind),
        due_on=CASE WHEN $4 THEN $5 ELSE due_on END, points=CASE WHEN $6 THEN $7 ELSE points END, notes=CASE WHEN $8 THEN $9 ELSE notes END,
        resource_id=CASE WHEN $10 THEN $11 ELSE resource_id END WHERE id=$1 RETURNING *`,
      [i0.id, b.title?.trim() ?? null, b.kind ?? null, "dueOn" in b, b.dueOn ?? null, "points" in b, b.points ?? null, "notes" in b, b.notes ?? null, "resourceId" in b, resourceId]);
    await familyAudit(c, req, "update", "family_syllabus_item", i.id, Object.keys(b).join(","));
    return itemOut({ ...i, graded: false });
  }));

  app.post("/api/homeschool/syllabus-items/:id/archive", requireSession, limiter, requireCsrf, family(async (c, req) => {
    const i0 = await itemFor(c, req.params.id);
    await c.query("UPDATE family_syllabus_items SET archived_by=$2, archived_at=now() WHERE id=$1", [i0.id, req.actor.userId]);
    await familyAudit(c, req, "archive", "family_syllabus_item", i0.id, `course=${i0.course_id}`);
    return { archived: true };
  }));

  // Grading records ordinary work, so reports and exports already carry it. Voiding that work
  // (POST /api/homeschool/work/:id/void) puts the item back to planned and it can be graded again.
  app.post("/api/homeschool/syllabus-items/:id/grade", requireSession, limiter, requireCsrf, family(async (c, req) => {
    const i0 = await itemFor(c, req.params.id);
    if (i0.graded) throw new HttpError(409, "item_already_graded");
    const b = req.body || {};
    const max = b.maxScore ?? (i0.points == null ? null : Number(i0.points));
    const hasScore = b.score != null;
    if (!DAY(b.doneOn) || b.doneOn > req.today || (hasScore && !(typeof b.score === "number" && b.score >= 0 && typeof max === "number" && max > 0 && b.score <= max * 2))
      || (b.maxScore != null && !(typeof b.maxScore === "number" && b.maxScore > 0 && b.maxScore <= 10000)) || (b.gradeLabel != null && !cleanText(b.gradeLabel, 20))
      || (!hasScore && b.gradeLabel == null) || !noteOk(b.notes, 2000))
      throw new HttpError(400, "invalid_grade", { hint: "doneOn (not in the future), a score (with points on the item or maxScore) or a gradeLabel, notes" });
    const res = i0.resource_id ? await one(c, "SELECT title, provider FROM family_resources WHERE id=$1", [i0.resource_id]) : null;
    const src = res ? (res.provider || res.title).trim() : null;
    const w = await one(c, `INSERT INTO family_work(family_id, learner_id, course_id, title, kind, done_on, score, max_score, grade_label, notes, provenance, source, recorded_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [req.actor.familyId, i0.learner_id, i0.course_id, i0.title, i0.kind, b.doneOn, hasScore ? b.score : null, hasScore ? max : null, b.gradeLabel?.trim() ?? null,
        b.notes ?? null, src && src.length >= 2 ? "external" : "parent_entered", src && src.length >= 2 ? src : null, req.actor.userId]);
    // Only an ungraded item (or one whose work was voided) takes the link; a race loses here and the work row rolls back.
    const linked = await one(c, `UPDATE family_syllabus_items SET work_id=$2 WHERE id=$1
        AND (work_id IS NULL OR EXISTS (SELECT 1 FROM family_work w WHERE w.id = family_syllabus_items.work_id AND w.voided_at IS NOT NULL)) RETURNING id`, [i0.id, w.id]);
    if (!linked) throw new HttpError(409, "item_already_graded");
    await familyAudit(c, req, "grade", "family_syllabus_item", i0.id, `work=${w.id}`);
    return itemOut({ ...i0, work_id: w.id, graded: true, done_on: w.done_on, score: w.score, max_score: w.max_score, grade_label: w.grade_label });
  }));
}
