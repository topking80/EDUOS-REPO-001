import { rateLimit } from "express-rate-limit";
import { validDate } from "./association-membership-routes.js";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

export const milestonesByCode = {
  graduation_plan_meeting: { category: "academic", label: "Completed a graduation plan meeting" },
  dual_enrollment_course_completed: { category: "academic", label: "Completed a dual enrollment course" },
  advanced_course_completed: { category: "academic", label: "Completed an AP, IB or other advanced course" },
  college_application_submitted: { category: "application", label: "Submitted a college application" },
  college_visit_completed: { category: "application", label: "Completed a college visit" },
  fafsa_completed: { category: "financial_aid", label: "Completed the FAFSA" },
  scholarship_application_submitted: { category: "financial_aid", label: "Submitted a scholarship application" },
  college_entrance_exam_taken: { category: "testing", label: "Took a college entrance exam (ACT or SAT)" },
  career_fair_attended: { category: "career_exploration", label: "Attended a career fair" },
  job_shadow_completed: { category: "career_exploration", label: "Completed a job shadow" },
};
const voidReasons = ["duplicate", "incorrect_record"];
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
function view(row) {
  const data = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
  return row.code === undefined ? data : { ...data, ...milestonesByCode[row.code] };
}

function parseInput(action, body = {}) {
  let valid;
  switch (action) {
    case "readiness_milestone_create":
      valid = keysOnly(body, ["code", "grade_min", "grade_max"])
        && typeof body.code === "string" && Object.hasOwn(milestonesByCode, body.code)
        && gradeRank(body.grade_min) <= gradeRank(body.grade_max);
      break;
    case "readiness_record_create":
      valid = keysOnly(body, ["student_id", "completed_on"])
        && validId(body.student_id) && validDate(body.completed_on);
      break;
    case "readiness_record_void":
      valid = keysOnly(body, ["reason"]) && voidReasons.includes(body.reason);
      break;
    default:
      valid = keysOnly(body, []);
  }
  if (!valid) throw new HttpError(400, "invalid_readiness_input");
  return body;
}

async function getStudent(client, id) {
  const student = await one(client, `SELECT id, district_id, school_id FROM students
    WHERE id = $1 AND records_deleted_at IS NULL AND eduos_intervention_manager(school_id)`, [id]);
  if (!student) throw new HttpError(404, "student_not_found");
  return student;
}

async function getMilestone(client, id) {
  const milestone = await one(client, "SELECT * FROM readiness_milestones WHERE id = $1", [id]);
  if (!milestone) throw new HttpError(404, "readiness_milestone_not_found");
  return milestone;
}

async function lockMilestone(client, id, status) {
  const milestone = await one(client, `WITH locked AS MATERIALIZED (
      SELECT status, created_at, published_at FROM readiness_milestones WHERE id = $1 FOR NO KEY UPDATE
    ) SELECT status, clock_timestamp() >= greatest(created_at, published_at) AS time_valid FROM locked`, [id]);
  if (!milestone) throw new HttpError(404, "readiness_milestone_not_found");
  if (milestone.status !== status || !milestone.time_valid) throw new HttpError(409, "readiness_conflict");
}

async function listRecords(client, req) {
  await getMilestone(client, req.params.id);
  const { school_id, school_year } = req.query;
  if (school_id && !await one(client, `SELECT id FROM schools WHERE id = $1 AND district_id = $2
      AND eduos_intervention_manager(id)`, [school_id, req.actor.districtId])) {
    throw new HttpError(404, "school_not_found");
  }
  return rows(client, `SELECT * FROM student_readiness_records WHERE milestone_id = $1
    AND ($2::uuid IS NULL OR school_id = $2) AND ($3::text IS NULL OR school_year = $3)
    ORDER BY completed_on DESC, id`,
  [req.params.id, school_id ?? null, school_year ?? null]);
}

export function registerReadinessRoutes(app) {
  const readLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });

  const wrap = (handler, { record = false, action, status = 200 } = {}) => async (req, res, next) => {
    try {
      if (!req.actor.districtId) throw new HttpError(403, "forbidden");
      if (Object.values(req.params).some(id => !validId(id))) throw new HttpError(400, "invalid_id");
      const filters = handler === listRecords ? ["school_id", "school_year"] : [];
      const { school_id, school_year } = req.query;
      if (Object.keys(req.query).some(key => !filters.includes(key))
        || (school_id !== undefined && !validId(school_id))
        || (school_year !== undefined && !validSchoolYear(school_year))) {
        throw new HttpError(400, "invalid_readiness_query");
      }
      const body = parseInput(action, req.body);
      const data = await withTenantTransaction(req.actor, async client => {
        const { allowed } = record
          ? await one(client, "SELECT eduos_intervention_manager($1) AS allowed", [req.actor.schoolId ?? null])
          : await one(client, "SELECT eduos_state_standards_access($1) AS allowed", [Boolean(action)]);
        if (!allowed) throw new HttpError(403, "forbidden");
        const value = await handler(client, req, body);
        if (value === null) throw new HttpError(404, "readiness_target_not_found");
        if (action) await audit(client, req, action, record ? "student_readiness_record" : "readiness_milestone", value.id);
        return Array.isArray(value) ? value.map(view) : view(value);
      });
      res.status(status).json({ data });
    } catch (error) {
      if (["23505", "23514", "40001", "40P01"].includes(error.code)) {
        return res.status(409).json({ error: "readiness_conflict" });
      }
      if (error.code === "23503") return res.status(404).json({ error: "readiness_target_not_found" });
      sendError(res, next, error);
    }
  };

  const path = "/api/learning/readiness-milestones";
  const records = `${path}/:id/records`;
  app.get(path, requireSession, readLimiter, wrap(client => rows(client, "SELECT * FROM readiness_milestones ORDER BY code, id")));
  app.post(path, requireSession, requireCsrf, writeLimiter, wrap((client, req, body) => one(client, `INSERT INTO readiness_milestones
    (district_id, code, grade_min, grade_max, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
  [req.actor.districtId, body.code, body.grade_min, body.grade_max, req.actor.userId]),
  { action: "readiness_milestone_create", status: 201 }));
  app.get(`${path}/:id`, requireSession, readLimiter, wrap((client, req) => getMilestone(client, req.params.id)));

  app.post(`${path}/:id/publish`, requireSession, requireCsrf, writeLimiter, wrap(async (client, req) => {
    const { id } = req.params;
    await lockMilestone(client, id, "draft");
    return one(client, `UPDATE readiness_milestones SET status = 'published', published_by = $2
      WHERE id = $1 RETURNING *`, [id, req.actor.userId]);
  }, { action: "readiness_milestone_publish" }));

  app.post(`${path}/:id/retire`, requireSession, requireCsrf, writeLimiter, wrap(async (client, req) => {
    const { id } = req.params;
    await lockMilestone(client, id, "published");
    return one(client, `UPDATE readiness_milestones SET status = 'retired', retired_by = $2
      WHERE id = $1 RETURNING *`, [id, req.actor.userId]);
  }, { action: "readiness_milestone_retire" }));

  app.get(records, requireSession, readLimiter, wrap(listRecords, { record: true }));
  app.get("/api/learning/students/:studentId/readiness-records", requireSession, readLimiter, wrap(async (client, req) => {
    const student = await getStudent(client, req.params.studentId);
    return rows(client, `SELECT * FROM student_readiness_records WHERE student_id = $1 ORDER BY completed_on DESC, id`, [student.id]);
  }, { record: true }));

  // A linked parent reads their own child's live completed milestones (db/411); no one else, no recorder, no void history.
  app.get("/api/family/children/:studentId/readiness", requireSession, readLimiter, async (req, res, next) => {
    try {
      if (!validId(req.params.studentId) || Object.keys(req.query).length) throw new HttpError(400, "invalid_readiness_query");
      const data = await withTenantTransaction(req.actor, async client => {
        const { ok } = await one(client, "SELECT (eduos_ctx_role() = 'parent' AND eduos_is_linked_student($1) AND NOT eduos_student_holds_rights($1)) AS ok", [req.params.studentId]);
        if (!ok) throw new HttpError(404, "student_not_found");
        return (await rows(client, "SELECT * FROM eduos_readiness_family_records($1)", [req.params.studentId])).map(view);
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (error) { sendError(res, next, error); }
  });

  app.post(records, requireSession, requireCsrf, writeLimiter, wrap(async (client, req, body) => {
    const student = await getStudent(client, body.student_id);
    const milestone = await getMilestone(client, req.params.id);
    const { valid } = await one(client, "SELECT $1::date <= eduos_school_today($2) AS valid", [body.completed_on, student.school_id]);
    if (!valid) throw new HttpError(400, "invalid_readiness_date");
    if (milestone.status !== "published") throw new HttpError(409, "readiness_milestone_not_published");
    return one(client, `INSERT INTO student_readiness_records
      (district_id, school_id, student_id, milestone_id, completed_on, recorded_by)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [student.district_id, student.school_id, student.id, milestone.id, body.completed_on, req.actor.userId]);
  }, { record: true, action: "readiness_record_create", status: 201 }));

  app.post("/api/learning/readiness-records/:id/void", requireSession, requireCsrf, writeLimiter, wrap(async (client, req, body) => {
    const { id } = req.params;
    const existing = await one(client, `WITH locked AS MATERIALIZED (
        SELECT voided_at, recorded_at FROM student_readiness_records WHERE id = $1 FOR NO KEY UPDATE
      ) SELECT voided_at, clock_timestamp() >= recorded_at AS time_valid FROM locked`, [id]);
    if (!existing) throw new HttpError(404, "readiness_record_not_found");
    if (existing.voided_at || !existing.time_valid) throw new HttpError(409, "readiness_conflict");
    return one(client, `UPDATE student_readiness_records SET voided_by = $2, void_reason = $3
      WHERE id = $1 RETURNING *`, [id, req.actor.userId, body.reason]);
  }, { record: true, action: "readiness_record_void" }));
}
