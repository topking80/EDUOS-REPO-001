import { rateLimit } from "express-rate-limit";
import { validText } from "./association-membership-routes.js";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const windows = ["fall", "winter", "spring"];
const validSchoolYear = value => {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,3})-[1-9]\d{0,3}$/.test(value)) return false;
  const [start, end] = value.split("-").map(Number);
  return end === start + 1;
};
const gradeRank = value => {
  if (value === "pre_k") return -1;
  if (value === "K" || value === "k") return 0;
  return typeof value === "string" && /^\d{1,2}$/.test(value) && Number(value) <= 12 ? Number(value) : NaN;
};
const validDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && value >= "0001-01-01" && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const fitsText = (value, max) => validText(value, max * 2) && [...value.trim()].length <= max;
const view = row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));

function parseInput(action, body = {}) {
  let valid;
  switch (action) {
    case "reading_program_create":
      valid = keysOnly(body, ["name", "screener_name", "grade_min", "grade_max"])
        && fitsText(body.name, 200) && fitsText(body.screener_name, 200)
        && gradeRank(body.grade_min) <= gradeRank(body.grade_max);
      break;
    case "reading_program_replace_bands":
      valid = keysOnly(body, ["bands"]) && Array.isArray(body.bands) && body.bands.every(band =>
        keysOnly(band, ["label", "min_score", "max_score"]) && fitsText(band.label, 100)
        && Number.isFinite(band.min_score) && Number.isFinite(band.max_score) && band.min_score < band.max_score);
      break;
    case "reading_result_record":
      valid = keysOnly(body, ["student_id", "score", "screening_window", "administered_on", "school_year"])
        && validId(body.student_id) && Number.isFinite(body.score) && windows.includes(body.screening_window)
        && validDate(body.administered_on)
        && (body.school_year === undefined || validSchoolYear(body.school_year));
      break;
    case "reading_result_void":
      valid = keysOnly(body, ["reason"]) && fitsText(body.reason, 500);
      break;
    default:
      valid = keysOnly(body, []);
  }
  if (!valid) throw new HttpError(400, "invalid_reading_input");
  return body;
}

async function getStudent(client, id) {
  const student = await one(client, `SELECT id, district_id, school_id FROM students
    WHERE id = $1 AND records_deleted_at IS NULL AND eduos_intervention_manager(school_id)`, [id]);
  if (!student) throw new HttpError(404, "student_not_found");
  return student;
}

async function getProgram(client, id) {
  const program = await one(client, "SELECT * FROM reading_proficiency_programs WHERE id = $1", [id]);
  if (!program) throw new HttpError(404, "reading_program_not_found");
  return program;
}

async function programDetail(client, id) {
  const program = await one(client, `SELECT p.*, ARRAY(
      SELECT to_jsonb(b) || jsonb_build_object('min_score', b.min_score::text, 'max_score', b.max_score::text)
      FROM reading_proficiency_bands b WHERE b.program_id = p.id ORDER BY b.sort_order
    ) AS bands FROM reading_proficiency_programs p WHERE p.id = $1`, [id]);
  if (!program) throw new HttpError(404, "reading_program_not_found");
  return program;
}

async function lockProgram(client, id, status) {
  const program = await one(client, `WITH locked AS MATERIALIZED (
      SELECT status, created_at, published_at FROM reading_proficiency_programs WHERE id = $1 FOR NO KEY UPDATE
    ) SELECT status, clock_timestamp() >= greatest(created_at, published_at) AS time_valid FROM locked`, [id]);
  if (!program) throw new HttpError(404, "reading_program_not_found");
  if (program.status !== status || !program.time_valid) throw new HttpError(409, "reading_program_conflict");
}

async function listResults(client, req) {
  await getProgram(client, req.params.id);
  const { school_id, school_year, window } = req.query;
  if (school_id && !await one(client, `SELECT id FROM schools WHERE id = $1 AND district_id = $2
      AND eduos_intervention_manager(id)`, [school_id, req.actor.districtId])) {
    throw new HttpError(404, "school_not_found");
  }
  return rows(client, `SELECT * FROM reading_screening_results WHERE program_id = $1
    AND ($2::uuid IS NULL OR school_id = $2) AND ($3::text IS NULL OR school_year = $3)
    AND ($4::text IS NULL OR screening_window = $4) ORDER BY administered_on DESC, id`,
  [req.params.id, school_id ?? null, school_year ?? null, window ?? null]);
}

export function registerReadingProficiencyRoutes(app) {
  const readLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });

  const wrap = (handler, { result = false, action, status = 200 } = {}) => async (req, res, next) => {
    try {
      if (!req.actor.districtId) throw new HttpError(403, "forbidden");
      if (Object.values(req.params).some(id => !validId(id))) throw new HttpError(400, "invalid_id");
      const filters = handler === listResults ? ["school_id", "school_year", "window"] : [];
      const { school_id, school_year, window } = req.query;
      if (Object.keys(req.query).some(key => !filters.includes(key))
        || (school_id !== undefined && !validId(school_id))
        || (school_year !== undefined && !validSchoolYear(school_year))
        || (window !== undefined && !windows.includes(window))) {
        throw new HttpError(400, "invalid_reading_query");
      }
      const body = action ? parseInput(action, req.body) : undefined;
      const data = await withTenantTransaction(req.actor, async client => {
        const { allowed } = result
          ? await one(client, "SELECT eduos_intervention_manager($1) AS allowed", [req.actor.schoolId ?? null])
          : await one(client, "SELECT eduos_state_standards_access($1) AS allowed", [Boolean(action)]);
        if (!allowed) throw new HttpError(403, "forbidden");
        const value = await handler(client, req, body);
        if (value === null) throw new HttpError(404, "reading_target_not_found");
        if (action) await audit(client, req, action, result ? "reading_screening_result" : "reading_proficiency_program", value.id);
        return Array.isArray(value) ? value.map(view) : view(value);
      });
      res.status(status).json({ data });
    } catch (error) {
      if (["23505", "23514", "40001", "40P01"].includes(error.code)) {
        return res.status(409).json({ error: "reading_proficiency_conflict" });
      }
      if (error.code === "23503") return res.status(404).json({ error: "reading_target_not_found" });
      sendError(res, next, error);
    }
  };

  const path = "/api/learning/reading-programs";
  const results = `${path}/:id/results`;
  app.get(path, requireSession, readLimiter, wrap(client => rows(client, "SELECT * FROM reading_proficiency_programs ORDER BY lower(name), id")));
  app.post(path, requireSession, requireCsrf, writeLimiter, wrap((client, req, body) => one(client, `INSERT INTO reading_proficiency_programs
    (district_id, name, screener_name, grade_min, grade_max, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
  [req.actor.districtId, body.name.trim(), body.screener_name.trim(), body.grade_min, body.grade_max, req.actor.userId]),
  { action: "reading_program_create", status: 201 }));
  app.get(`${path}/:id`, requireSession, readLimiter, wrap((client, req) => programDetail(client, req.params.id)));

  app.put(`${path}/:id/bands`, requireSession, requireCsrf, writeLimiter, wrap(async (client, req, body) => {
    const { id } = req.params;
    const { cleared } = await one(client, "SELECT eduos_clear_draft_reading_bands($1) AS cleared", [id]);
    if (!cleared) throw new HttpError(404, "reading_program_not_found");
    await client.query(`INSERT INTO reading_proficiency_bands (district_id, program_id, label, min_score, max_score, sort_order)
      SELECT $1, $2, b->>'label', (b->>'min_score')::numeric, (b->>'max_score')::numeric, position
      FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS bands(b, position)`,
    [req.actor.districtId, id, JSON.stringify(body.bands.map(band => ({ ...band, label: band.label.trim() })))]);
    return programDetail(client, id);
  }, { action: "reading_program_replace_bands" }));

  app.post(`${path}/:id/publish`, requireSession, requireCsrf, writeLimiter, wrap(async (client, req) => {
    const { id } = req.params;
    await lockProgram(client, id, "draft");
    if (!await one(client, "SELECT 1 FROM reading_proficiency_bands WHERE program_id = $1 LIMIT 1", [id])) {
      throw new HttpError(409, "reading_program_requires_bands");
    }
    return one(client, `UPDATE reading_proficiency_programs SET status = 'published', published_by = $2
      WHERE id = $1 RETURNING *`, [id, req.actor.userId]);
  }, { action: "reading_program_publish" }));

  app.post(`${path}/:id/retire`, requireSession, requireCsrf, writeLimiter, wrap(async (client, req) => {
    const { id } = req.params;
    await lockProgram(client, id, "published");
    return one(client, `UPDATE reading_proficiency_programs SET status = 'retired', retired_by = $2
      WHERE id = $1 RETURNING *`, [id, req.actor.userId]);
  }, { action: "reading_program_retire" }));

  app.get(results, requireSession, readLimiter, wrap(listResults, { result: true }));
  app.get("/api/learning/students/:studentId/reading-results", requireSession, readLimiter, wrap(async (client, req) => {
    const student = await getStudent(client, req.params.studentId);
    return rows(client, `SELECT * FROM reading_screening_results WHERE student_id = $1 ORDER BY administered_on DESC, id`, [student.id]);
  }, { result: true }));

  app.post(results, requireSession, requireCsrf, writeLimiter, wrap(async (client, req, body) => {
    const student = await getStudent(client, body.student_id);
    const program = await getProgram(client, req.params.id);
    const { valid } = await one(client, `SELECT $1::date <= eduos_school_today($3)
      AND ($2::text IS NULL OR $2 = eduos_school_year($1)) AS valid`, [body.administered_on, body.school_year ?? null, student.school_id]);
    if (!valid) throw new HttpError(400, "invalid_reading_date_or_school_year");
    if (program.status !== "published") throw new HttpError(409, "reading_program_not_published");
    return one(client, `INSERT INTO reading_screening_results
      (district_id, school_id, student_id, program_id, score, screening_window, administered_on, school_year, recorded_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [student.district_id, student.school_id, student.id, program.id, body.score, body.screening_window,
      body.administered_on, body.school_year ?? null, req.actor.userId]);
  }, { result: true, action: "reading_result_record", status: 201 }));

  app.post("/api/learning/reading-results/:id/void", requireSession, requireCsrf, writeLimiter, wrap(async (client, req, body) => {
    const { id } = req.params;
    const existing = await one(client, `WITH locked AS MATERIALIZED (
        SELECT voided_at, recorded_at FROM reading_screening_results WHERE id = $1 FOR NO KEY UPDATE
      ) SELECT voided_at, clock_timestamp() >= recorded_at AS time_valid FROM locked`, [id]);
    if (!existing) throw new HttpError(404, "reading_result_not_found");
    if (existing.voided_at || !existing.time_valid) throw new HttpError(409, "reading_result_conflict");
    return one(client, `UPDATE reading_screening_results SET voided_by = $2, void_reason = $3
      WHERE id = $1 RETURNING *`, [id, req.actor.userId, body.reason.trim()]);
  }, { result: true, action: "reading_result_void" }));
}
