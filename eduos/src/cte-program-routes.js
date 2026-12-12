import { rateLimit } from "express-rate-limit";
import { validText } from "./association-membership-routes.js";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const statuses = ["draft", "published", "retired"];
const clusters = [
  "advanced_manufacturing", "agriculture", "arts_entertainment_design", "construction",
  "digital_technology", "education", "energy_natural_resources", "financial_services",
  "healthcare_human_services", "hospitality_events_tourism", "management_entrepreneurship",
  "marketing_sales", "public_service_safety", "supply_chain_transportation"
];
const courseRoles = ["introductory", "concentrator", "capstone"];
const fitsText = (value, max, min = 1) =>
  validText(value, max * 2, min) && [...value.trim()].length <= max;
const view = row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));

export function parseCteInput(action, body = {}) {
  let valid;
  switch (action) {
    case "create":
      valid = keysOnly(body, ["title", "career_cluster", "cip_code", "description"])
        && fitsText(body.title, 200) && clusters.includes(body.career_cluster)
        && (body.cip_code === undefined || (typeof body.cip_code === "string" && body.cip_code.length === 7
          && /^\d{2}\.\d{4}$/.test(body.cip_code)))
        && (body.description === undefined || fitsText(body.description, 2000, 0));
      break;
    case "add_course":
      valid = keysOnly(body, ["course_id", "sequence_position", "course_role"])
        && validId(body.course_id) && Number.isInteger(body.sequence_position)
        && body.sequence_position >= 1 && body.sequence_position <= 8
        && courseRoles.includes(body.course_role);
      break;
    case "retire":
      valid = keysOnly(body, ["retire_reason"]) && fitsText(body.retire_reason, 500);
      break;
    default:
      valid = keysOnly(body, []);
  }
  if (!valid) throw new HttpError(400, "invalid_cte_program_input");
  return body;
}

export function registerCteProgramRoutes(app) {
  const readLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const read = [requireSession, readLimiter];
  const write = [requireSession, requireCsrf, writeLimiter];

  const wrap = (handler, action, status = 200) => async (req, res, next) => {
    try {
      if (!req.actor.districtId) throw new HttpError(403, "forbidden");
      if (Object.values(req.params).some(id => !validId(id))) throw new HttpError(400, "invalid_id");
      if (Object.keys(req.query).length && (handler !== list
        || Object.keys(req.query).length !== 1 || !statuses.includes(req.query.status))) {
        throw new HttpError(400, "invalid_cte_program_query");
      }
      const body = action ? parseCteInput(action, req.body) : undefined;
      const data = await withTenantTransaction(req.actor, async client => {
        const { allowed } = await one(client, "SELECT eduos_state_standards_access($1) AS allowed", [Boolean(action)]);
        if (!allowed) throw new HttpError(403, "forbidden");
        const result = await handler(client, req, body);
        if (!action) return result;
        await audit(client, req, action, "cte_program", result.program_id ?? result.id, result.course_id ?? null);
        return view(result);
      });
      res.status(status).json({ data });
    } catch (error) {
      if (error.code === "23505") return res.status(409).json({ error: "cte_program_duplicate" });
      if (["23514", "40001", "40P01"].includes(error.code)) {
        return res.status(409).json({ error: "cte_program_conflict" });
      }
      if (error.code === "23503") return res.status(404).json({ error: "cte_program_target_not_found" });
      sendError(res, next, error);
    }
  };

  const path = "/api/learning/cte-programs";
  const list = async (client, req) => (await rows(client, `SELECT * FROM cte_programs
    WHERE district_id = $1 AND ($2::text IS NULL OR status = $2) ORDER BY lower(title), id`,
  [req.actor.districtId, req.query.status ?? null])).map(view);

  app.get(path, ...read, wrap(list));
  app.get(`${path}/:id`, ...read, wrap(async (client, req) => {
    const program = await one(client, `SELECT p.*, ARRAY(
      SELECT to_jsonb(c) FROM cte_program_courses c
      WHERE (c.district_id, c.program_id) = (p.district_id, p.id)
      ORDER BY c.sequence_position
    ) AS courses FROM cte_programs p WHERE id = $1`, [req.params.id]);
    if (!program) throw new HttpError(404, "cte_program_not_found");
    return view(program);
  }));

  app.post(path, ...write, wrap((client, req, body) => one(client, `INSERT INTO cte_programs
    (district_id, title, career_cluster, cip_code, description, created_by)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
  [req.actor.districtId, body.title.trim(), body.career_cluster, body.cip_code ?? null,
    body.description?.trim() ?? null, req.actor.userId]), "create", 201));

  async function lockProgram(client, id) {
    const program = await one(client, `WITH locked AS MATERIALIZED (
        SELECT status, created_at, published_at FROM cte_programs WHERE id = $1 FOR NO KEY UPDATE
      )
      SELECT status, clock_timestamp() >= greatest(created_at, published_at) AS time_valid FROM locked`, [id]);
    if (!program) throw new HttpError(404, "cte_program_not_found");
    return program;
  }

  async function requireDraft(client, id) {
    if ((await lockProgram(client, id)).status !== "draft") throw new HttpError(409, "cte_program_not_draft");
  }

  app.post(`${path}/:id/courses`, ...write, wrap(async (client, req, body) => {
    const { id } = req.params;
    await requireDraft(client, id);
    const course = await one(client, `SELECT id FROM courses WHERE district_id = $1 AND id = $2
      AND eduos_can_manage_course(id)`, [req.actor.districtId, body.course_id]);
    if (!course) throw new HttpError(404, "course_not_found");
    return one(client, `INSERT INTO cte_program_courses
      (program_id, district_id, course_id, sequence_position, course_role, added_by)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [id, req.actor.districtId, course.id, body.sequence_position, body.course_role, req.actor.userId]);
  }, "add_course", 201));

  app.delete(`${path}/:id/courses/:courseId`, ...write, wrap(async (client, req) => {
    const { id, courseId } = req.params;
    await requireDraft(client, id);
    const removed = await one(client, `DELETE FROM cte_program_courses WHERE program_id = $1 AND course_id = $2
      RETURNING program_id, course_id`, [id, courseId]);
    if (!removed) throw new HttpError(404, "cte_program_course_not_found");
    return removed;
  }, "remove_course"));

  app.post(`${path}/:id/publish`, ...write, wrap(async (client, req) => {
    const { id } = req.params;
    const program = await lockProgram(client, id);
    if (program.status !== "draft") throw new HttpError(409, "cte_program_not_draft");
    if (!program.time_valid) throw new HttpError(409, "invalid_cte_program_time");
    const eligible = await one(client, `SELECT 1 FROM cte_program_courses WHERE program_id = $1
      HAVING count(*) >= 2 AND bool_or(course_role IN ('concentrator', 'capstone'))`, [id]);
    if (!eligible) throw new HttpError(409, "cte_program_incomplete_sequence");
    return one(client, `UPDATE cte_programs SET status = 'published', published_by = $2
      WHERE id = $1 RETURNING *`, [id, req.actor.userId]);
  }, "publish"));

  app.post(`${path}/:id/retire`, ...write, wrap(async (client, req, body) => {
    const { id } = req.params;
    const program = await lockProgram(client, id);
    if (program.status === "retired") throw new HttpError(409, "cte_program_already_retired");
    if (!program.time_valid) throw new HttpError(409, "invalid_cte_program_time");
    return one(client, `UPDATE cte_programs SET status = 'retired', retired_by = $2, retire_reason = $3
      WHERE id = $1 RETURNING *`, [id, req.actor.userId, body.retire_reason.trim()]);
  }, "retire"));
}
