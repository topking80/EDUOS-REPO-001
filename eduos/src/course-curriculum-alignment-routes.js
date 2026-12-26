import { rateLimit } from "express-rate-limit";
import { validText } from "./association-membership-routes.js";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const view = row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));

export function parseCurriculumInput(action, body = {}) {
  const valid = action === "propose"
    ? keysOnly(body, ["state_standard_set_id", "note"]) && validId(body.state_standard_set_id)
      && (body.note === undefined || validText(body.note, 500))
    : action === "retire"
      ? keysOnly(body, ["retire_reason"]) && validText(body.retire_reason, 500)
      : keysOnly(body, []);
  if (!valid) throw new HttpError(400, "invalid_curriculum_alignment_input");
  return body;
}

async function requireCourse(client, id) {
  const course = await one(client, `SELECT id FROM courses WHERE id = $1
    AND eduos_can_manage_course(id)`, [id]);
  if (!course) throw new HttpError(404, "course_not_found");
}

async function requirePublishedSet(client, id) {
  const set = await one(client, "SELECT status FROM state_standard_sets WHERE id = $1 FOR SHARE", [id]);
  if (!set) throw new HttpError(404, "state_standard_set_not_found");
  if (set.status !== "published") throw new HttpError(409, "state_standard_set_not_published");
}

export function registerCourseCurriculumAlignmentRoutes(app) {
  const readLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const read = [requireSession, readLimiter];
  const write = [requireSession, requireCsrf, writeLimiter];

  const wrap = (handler, action, status = 200) => async (req, res, next) => {
    try {
      if (!req.actor.districtId) throw new HttpError(403, "forbidden");
      if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
      const body = action ? parseCurriculumInput(action, req.body) : undefined;
      const data = await withTenantTransaction(req.actor, async client => {
        const { allowed } = await one(client, "SELECT eduos_state_standards_access($1) AS allowed", [Boolean(action)]);
        if (!allowed) throw new HttpError(403, "forbidden");
        const result = await handler(client, req, body);
        if (!action) return result;
        await audit(client, req, action, "course_curriculum_alignment", result.id);
        return view(result);
      });
      res.status(status).json({ data });
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "live_alignment_exists" });
      if (error.code === "23514") return res.status(409).json({ error: "curriculum_alignment_conflict" });
      if (error.code === "23503") return res.status(404).json({ error: "alignment_target_not_found" });
      sendError(res, next, error);
    }
  };

  const coursePath = "/api/learning/courses/:id";
  const alignmentPath = "/api/learning/curriculum-alignments/:id";
  app.post(`${coursePath}/curriculum-alignments`, ...write, wrap(async (client, req, body) => {
    const { id } = req.params;
    await requireCourse(client, id);
    await requirePublishedSet(client, body.state_standard_set_id);
    return one(client, `INSERT INTO course_curriculum_alignments
      (district_id, course_id, state_standard_set_id, note, proposed_by)
      VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [req.actor.districtId, id, body.state_standard_set_id, body.note?.trim() ?? null, req.actor.userId]);
  }, "propose", 201));

  const transition = action => wrap(async (client, req, body) => {
    const { id } = req.params;
    const alignment = await one(client, `SELECT *, now() >= greatest(proposed_at, approved_at) AS time_valid
      FROM course_curriculum_alignments WHERE id = $1 FOR UPDATE`, [id]);
    if (!alignment) throw new HttpError(404, "alignment_not_found");
    if (action === "approve") {
      if (alignment.status !== "proposed") throw new HttpError(409, "alignment_not_proposed");
      if (alignment.proposed_by === req.actor.userId) throw new HttpError(403, "independent_approver_required");
      await requirePublishedSet(client, alignment.state_standard_set_id);
    } else if (alignment.status === "retired") {
      throw new HttpError(409, "alignment_already_retired");
    }
    if (!alignment.time_valid) throw new HttpError(409, "invalid_alignment_time");
    return action === "approve"
      ? one(client, `UPDATE course_curriculum_alignments SET status = 'approved', approved_by = $2
          WHERE id = $1 RETURNING *`, [id, req.actor.userId])
      : one(client, `UPDATE course_curriculum_alignments SET status = 'retired', retired_by = $2, retire_reason = $3
          WHERE id = $1 RETURNING *`, [id, req.actor.userId, body.retire_reason.trim()]);
  }, action);

  app.post(`${alignmentPath}/approve`, ...write, transition("approve"));
  app.post(`${alignmentPath}/retire`, ...write, transition("retire"));

  app.get(`${coursePath}/curriculum-alignments`, ...read, wrap(async (client, req) => {
    const { id } = req.params;
    await requireCourse(client, id);
    return (await rows(client, `SELECT * FROM course_curriculum_alignments
      WHERE district_id = $1 AND course_id = $2 ORDER BY proposed_at, id`, [req.actor.districtId, id])).map(view);
  }));

  app.get(`${coursePath}/curriculum-coverage`, ...read, wrap(async (client, req) => {
    const { id } = req.params;
    await requireCourse(client, id);
    const sets = await rows(client, `WITH eligible AS (
        SELECT a.id AS alignment_id, a.district_id, a.state_standard_set_id
        FROM course_curriculum_alignments a
        JOIN state_standard_sets s ON (s.district_id, s.id) = (a.district_id, a.state_standard_set_id)
        WHERE a.district_id = $1 AND a.course_id = $2 AND a.status = 'approved' AND s.status = 'published'
      ), tags AS (
        SELECT t.standard_id, l.id AS lesson_id, NULL::uuid AS assignment_id
        FROM lessons l JOIN lesson_standards t ON (t.district_id, t.lesson_id) = (l.district_id, l.id)
        WHERE l.district_id = $1 AND l.course_id = $2 AND l.status = 'published'
        UNION ALL
        SELECT t.standard_id, NULL::uuid, a.id
        FROM assignments a JOIN assignment_standards t ON (t.district_id, t.assignment_id) = (a.district_id, a.id)
        WHERE a.district_id = $1 AND a.course_id = $2 AND a.status IN ('published', 'closed')
      ), counts AS (
        SELECT e.alignment_id, s.id, s.code, s.grade_level, s.description,
          count(DISTINCT t.lesson_id)::int AS lesson_count,
          count(DISTINCT t.assignment_id)::int AS assignment_count
        FROM eligible e JOIN state_standards s ON (s.district_id, s.set_id) = (e.district_id, e.state_standard_set_id)
        LEFT JOIN standard_mappings m ON (m.district_id, m.state_standard_id) = (s.district_id, s.id) AND m.status = 'approved'
        LEFT JOIN tags t ON t.standard_id = m.learning_standard_id
        GROUP BY e.alignment_id, s.id
      ), coverage AS (
        SELECT *, lesson_count + assignment_count > 0 AS covered FROM counts
      )
      SELECT e.alignment_id, e.state_standard_set_id,
        coalesce(jsonb_agg(to_jsonb(c) - 'alignment_id' ORDER BY c.code) FILTER (WHERE c.id IS NOT NULL), '[]') AS standards,
        jsonb_build_object('standards', count(c.id), 'covered', count(*) FILTER (WHERE c.covered),
          'gaps', count(*) FILTER (WHERE NOT c.covered)) AS totals
      FROM eligible e LEFT JOIN coverage c USING (alignment_id)
      GROUP BY e.alignment_id, e.state_standard_set_id ORDER BY e.state_standard_set_id`,
    [req.actor.districtId, id]);
    return { course_id: id, sets };
  }));
}
