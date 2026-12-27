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
const participantStatuses = ["active", "completed", "withdrawn"];
const validStartDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && value >= "0001-01-01" && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const participantView = row => {
  const data = view(row);
  if (data.courses_completed !== undefined) data.is_concentrator = data.courses_completed >= 2;
  return data;
};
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
    case "start_participation":
      valid = keysOnly(body, ["student_id", "started_on"])
        && validId(body.student_id) && validStartDate(body.started_on);
      break;
    case "complete_participation":
    case "withdraw_participation":
      valid = keysOnly(body, ["reason"]) && (fitsText(body.reason, 500)
        || (action === "complete_participation" && body.reason === undefined));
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

  const programParticipants = `${path}/:id/participants`;
  const studentParticipation = "/api/learning/students/:studentId/cte-participation";
  const participant = (handler, action, status = 200) => async (req, res, next) => {
    try {
      if (!req.actor.districtId || !["principal", "counselor", "superintendent"].includes(req.actor.role)) {
        throw new HttpError(403, "forbidden");
      }
      if (Object.values(req.params).some(id => !validId(id))) throw new HttpError(400, "invalid_id");
      const filters = handler === listParticipants ? ["school_id", "status"] : [];
      if (Object.keys(req.query).some(key => !filters.includes(key))
        || (req.query.school_id !== undefined && !validId(req.query.school_id))
        || (req.query.status !== undefined && !participantStatuses.includes(req.query.status))) {
        throw new HttpError(400, "invalid_cte_participant_query");
      }
      const body = action ? parseCteInput(action, req.body) : undefined;
      const data = await withTenantTransaction(req.actor, async client => {
        const { allowed } = await one(client, "SELECT eduos_intervention_manager($1) AS allowed",
          [req.actor.schoolId ?? null]);
        if (!allowed) throw new HttpError(403, "forbidden");
        const result = await handler(client, req, body);
        if (!action) return result.map(participantView);
        await audit(client, req, action, "cte_program_participant", result.id);
        return participantView(result);
      });
      res.status(status).json({ data });
    } catch (error) {
      if (["23505", "23514", "40001", "40P01"].includes(error.code)) {
        return res.status(409).json({ error: "cte_participation_conflict" });
      }
      if (error.code === "23503") return res.status(404).json({ error: "cte_participation_target_not_found" });
      sendError(res, next, error);
    }
  };

  async function getProgram(client, id) {
    const program = await one(client, "SELECT status FROM cte_programs WHERE id = $1", [id]);
    if (!program) throw new HttpError(404, "cte_program_not_found");
    return program;
  }

  async function getStudent(client, id) {
    const student = await one(client, `SELECT id, district_id, school_id FROM students
      WHERE id = $1 AND records_deleted_at IS NULL AND eduos_intervention_manager(school_id)`, [id]);
    if (!student) throw new HttpError(404, "student_not_found");
    return student;
  }

  const participationRead = `SELECT p.*, eduos_cte_courses_completed(p.id) AS courses_completed
    FROM cte_program_participants p`;
  async function listParticipants(client, req) {
    await getProgram(client, req.params.id);
    if (req.query.school_id) {
      const school = await one(client, "SELECT id FROM schools WHERE id = $1 AND district_id = $2 AND eduos_intervention_manager(id)",
        [req.query.school_id, req.actor.districtId]);
      if (!school) throw new HttpError(404, "school_not_found");
    }
    return rows(client, `${participationRead}
      WHERE program_id = $1 AND ($2::uuid IS NULL OR school_id = $2)
        AND ($3::text IS NULL OR status = $3) ORDER BY started_at DESC, id`,
    [req.params.id, req.query.school_id ?? null, req.query.status ?? null]);
  }

  app.get(programParticipants, ...read, participant(listParticipants));
  app.get(studentParticipation, ...read, participant(async (client, req) => {
    const student = await getStudent(client, req.params.studentId);
    return rows(client, `${participationRead} WHERE student_id = $1 ORDER BY started_at DESC, id`, [student.id]);
  }));

  app.post(programParticipants, ...write, participant(async (client, req, body) => {
    const student = await getStudent(client, body.student_id);
    const program = await getProgram(client, req.params.id);
    const { valid } = await one(client, "SELECT $1::date <= eduos_school_today($2) AS valid", [body.started_on, student.school_id]);
    if (!valid) throw new HttpError(400, "invalid_cte_participation_date");
    if (program.status !== "published") throw new HttpError(409, "cte_program_not_published");
    return one(client, `INSERT INTO cte_program_participants AS p
      (district_id, school_id, student_id, program_id, started_on, started_by)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING p.*`,
    [student.district_id, student.school_id, student.id, req.params.id, body.started_on, req.actor.userId]);
  }, "start_participation", 201));

  for (const [action, outcome] of [["complete", "completed"], ["withdraw", "withdrawn"]]) {
    app.post(`/api/learning/cte-participants/:id/${action}`, ...write, participant(async (client, req, body) => {
      const updated = await one(client, `UPDATE cte_program_participants AS p
        SET status = $2, ended_by = $3, end_reason = $4
        WHERE id = $1 AND status = 'active' RETURNING p.*`,
      [req.params.id, outcome, req.actor.userId, body.reason?.trim() ?? null]);
      if (updated) return updated;
      const existing = await one(client, "SELECT id FROM cte_program_participants WHERE id = $1", [req.params.id]);
      if (!existing) throw new HttpError(404, "cte_participation_not_found");
      throw new HttpError(409, "cte_participation_already_ended");
    }, `${action}_participation`));
  }
}
