import { rateLimit } from "express-rate-limit";
import { validDate } from "./association-membership-routes.js";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const credentialsByCode = {
  osha_10_general_industry: { category: "safety", label: "OSHA 10-Hour General Industry" },
  osha_10_construction: { category: "safety", label: "OSHA 10-Hour Construction" },
  cpr_first_aid_aed: { category: "safety", label: "CPR, First Aid and AED" },
  certified_nursing_assistant: { category: "health_science", label: "Certified Nursing Assistant" },
  pharmacy_technician: { category: "health_science", label: "Certified Pharmacy Technician" },
  emergency_medical_responder: { category: "health_science", label: "Emergency Medical Responder" },
  comptia_a_plus: { category: "information_technology", label: "CompTIA A+" },
  comptia_it_fundamentals: { category: "information_technology", label: "CompTIA IT Fundamentals+" },
  cisco_ccst: { category: "information_technology", label: "Cisco Certified Support Technician" },
  microsoft_office_specialist: { category: "business", label: "Microsoft Office Specialist" },
  nccer_core: { category: "construction_trades", label: "NCCER Core Curriculum" },
  aws_welding_certification: { category: "manufacturing", label: "AWS Certified Welder" },
  nims_machining_level_1: { category: "manufacturing", label: "NIMS Machining Level I" },
  ase_entry_level: { category: "transportation", label: "ASE Entry-Level Certification" },
  servsafe_food_handler: { category: "hospitality", label: "ServSafe Food Handler" },
  servsafe_manager: { category: "hospitality", label: "ServSafe Food Protection Manager" },
  adobe_certified_professional: { category: "arts_media", label: "Adobe Certified Professional" },
};
const verificationCodes = ["certificate_viewed", "issuer_portal_verified", "issuer_report_received"];
const voidReasons = ["duplicate", "incorrect_record", "entered_in_error", "wrong_student", "wrong_credential", "duplicate_record", "issuer_revoked"];
const validSchoolYear = value => {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,3})-[1-9]\d{0,3}$/.test(value)) return false;
  const [start, end] = value.split("-").map(Number);
  return end === start + 1;
};
function view(row) {
  const data = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
  return row.credential_code === undefined ? data : { ...data, ...credentialsByCode[row.credential_code] };
}

function parseInput(action, body = {}) {
  let valid;
  switch (action) {
    case "workforce_credential_create":
      valid = keysOnly(body, ["credential_code"])
        && typeof body.credential_code === "string" && Object.hasOwn(credentialsByCode, body.credential_code);
      break;
    case "student_credential_attainment_create":
      valid = keysOnly(body, ["student_id", "earned_on", "expires_on", "verification_code"])
        && validId(body.student_id) && validDate(body.earned_on)
        && (!Object.hasOwn(body, "expires_on") || (validDate(body.expires_on) && body.expires_on > body.earned_on))
        && verificationCodes.includes(body.verification_code);
      break;
    case "student_credential_attainment_void":
      valid = keysOnly(body, ["reason_code"]) && voidReasons.includes(body.reason_code);
      break;
    default:
      valid = keysOnly(body, []);
  }
  if (!valid) throw new HttpError(400, "invalid_workforce_credential_input");
  return body;
}

async function getStudent(client, id) {
  const student = await one(client, `SELECT id, district_id, school_id FROM students
    WHERE id = $1 AND records_deleted_at IS NULL AND eduos_intervention_manager(school_id)`, [id]);
  if (!student) throw new HttpError(404, "student_not_found");
  return student;
}

async function getCredential(client, id) {
  const credential = await one(client, "SELECT * FROM workforce_credentials WHERE id = $1", [id]);
  if (!credential) throw new HttpError(404, "workforce_credential_not_found");
  return credential;
}

async function lockCredential(client, id, status) {
  const credential = await one(client, `WITH locked AS MATERIALIZED (
      SELECT status, created_at, published_at FROM workforce_credentials WHERE id = $1 FOR NO KEY UPDATE
    ) SELECT status, clock_timestamp() >= greatest(created_at, published_at) AS time_valid FROM locked`, [id]);
  if (!credential) throw new HttpError(404, "workforce_credential_not_found");
  if (credential.status !== status || !credential.time_valid) throw new HttpError(409, "workforce_credential_conflict");
}

async function listAttainments(client, req) {
  await getCredential(client, req.params.id);
  const { school_id, school_year } = req.query;
  if (school_id && !await one(client, `SELECT id FROM schools WHERE id = $1 AND district_id = $2
      AND eduos_intervention_manager(id)`, [school_id, req.actor.districtId])) {
    throw new HttpError(404, "school_not_found");
  }
  return rows(client, `SELECT * FROM student_credential_attainments WHERE credential_id = $1
    AND ($2::uuid IS NULL OR school_id = $2) AND ($3::text IS NULL OR school_year = $3)
    ORDER BY earned_on DESC, id`,
  [req.params.id, school_id ?? null, school_year ?? null]);
}

export function registerWorkforceCredentialRoutes(app) {
  const readLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });
  const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.actor.userId });

  const wrap = (handler, { record = false, action, status = 200 } = {}) => async (req, res, next) => {
    try {
      if (!req.actor.districtId) throw new HttpError(403, "forbidden");
      if (Object.values(req.params).some(id => !validId(id))) throw new HttpError(400, "invalid_id");
      const filters = handler === listAttainments ? ["school_id", "school_year"] : [];
      const { school_id, school_year } = req.query;
      if (Object.keys(req.query).some(key => !filters.includes(key))
        || (school_id !== undefined && !validId(school_id))
        || (school_year !== undefined && !validSchoolYear(school_year))) {
        throw new HttpError(400, "invalid_workforce_credential_query");
      }
      const body = parseInput(action, req.body);
      const data = await withTenantTransaction(req.actor, async client => {
        const { allowed } = record
          ? await one(client, "SELECT eduos_intervention_manager($1) AS allowed", [req.actor.schoolId ?? null])
          : await one(client, "SELECT eduos_state_standards_access($1) AS allowed", [Boolean(action)]);
        if (!allowed) throw new HttpError(403, "forbidden");
        const value = await handler(client, req, body);
        if (value === null) throw new HttpError(404, "workforce_credential_target_not_found");
        if (action) await audit(client, req, action, record ? "student_credential_attainment" : "workforce_credential", value.id);
        return Array.isArray(value) ? value.map(view) : view(value);
      });
      res.status(status).json({ data });
    } catch (error) {
      if (["23505", "23514", "40001", "40P01"].includes(error.code)) {
        return res.status(409).json({ error: "workforce_credential_conflict" });
      }
      if (error.code === "23503") return res.status(404).json({ error: "workforce_credential_target_not_found" });
      sendError(res, next, error);
    }
  };

  const path = "/api/learning/workforce-credentials";
  const attainments = `${path}/:id/attainments`;
  app.get(path, requireSession, readLimiter, wrap(client => rows(client, "SELECT * FROM workforce_credentials ORDER BY credential_code, id")));
  app.post(path, requireSession, requireCsrf, writeLimiter, wrap((client, req, body) => one(client, `INSERT INTO workforce_credentials
    (district_id, credential_code, created_by) VALUES ($1,$2,$3) RETURNING *`,
  [req.actor.districtId, body.credential_code, req.actor.userId]),
  { action: "workforce_credential_create", status: 201 }));
  app.get(`${path}/:id`, requireSession, readLimiter, wrap((client, req) => getCredential(client, req.params.id)));

  app.post(`${path}/:id/publish`, requireSession, requireCsrf, writeLimiter, wrap(async (client, req) => {
    const { id } = req.params;
    await lockCredential(client, id, "draft");
    return one(client, `UPDATE workforce_credentials SET status = 'published', published_by = $2
      WHERE id = $1 RETURNING *`, [id, req.actor.userId]);
  }, { action: "workforce_credential_publish" }));

  app.post(`${path}/:id/retire`, requireSession, requireCsrf, writeLimiter, wrap(async (client, req) => {
    const { id } = req.params;
    await lockCredential(client, id, "published");
    return one(client, `UPDATE workforce_credentials SET status = 'retired', retired_by = $2
      WHERE id = $1 RETURNING *`, [id, req.actor.userId]);
  }, { action: "workforce_credential_retire" }));

  app.get(attainments, requireSession, readLimiter, wrap(listAttainments, { record: true }));
  app.get("/api/learning/students/:studentId/workforce-credentials", requireSession, readLimiter, wrap(async (client, req) => {
    const student = await getStudent(client, req.params.studentId);
    return rows(client, `SELECT * FROM student_credential_attainments WHERE student_id = $1 ORDER BY earned_on DESC, id`, [student.id]);
  }, { record: true }));

  // db/412: a linked parent (family route) or the learner (/api/my) reads live attainments; no recorder or verification detail.
  const ownRead = (role, studentOf) => async (req, res, next) => {
    try {
      if (Object.keys(req.query).length) throw new HttpError(400, "invalid_workforce_query");
      const data = await withTenantTransaction(req.actor, async client => {
        const studentId = await studentOf(client, req);
        const ok = validId(studentId) && (await one(client, "SELECT (eduos_ctx_role() = $2 AND eduos_is_linked_student($1) AND ($2 = 'pupil' OR NOT eduos_student_holds_rights($1))) AS ok", [studentId, role])).ok;
        if (!ok) throw new HttpError(404, "student_not_found");
        return (await rows(client, "SELECT * FROM eduos_workforce_family_records($1)", [studentId])).map(view);
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (error) { sendError(res, next, error); }
  };
  app.get("/api/family/children/:studentId/workforce-credentials", requireSession, readLimiter, ownRead("parent", async (client, req) => {
    if (!validId(req.params.studentId)) throw new HttpError(400, "invalid_workforce_query");
    return req.params.studentId;
  }));
  app.get("/api/my/workforce-credentials", requireSession, readLimiter, ownRead("pupil", async client =>
    (await one(client, "SELECT student_id FROM student_user_links WHERE user_id = eduos_ctx_user() AND relationship = 'pupil' AND status = 'active' ORDER BY student_id LIMIT 1"))?.student_id));

  app.post(attainments, requireSession, requireCsrf, writeLimiter, wrap(async (client, req, body) => {
    const student = await getStudent(client, body.student_id);
    const credential = await getCredential(client, req.params.id);
    const { valid } = await one(client, "SELECT $1::date <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date AS valid", [body.earned_on]);
    if (!valid) throw new HttpError(400, "invalid_workforce_credential_date");
    if (credential.status !== "published") throw new HttpError(409, "workforce_credential_not_published");
    return one(client, `INSERT INTO student_credential_attainments
      (district_id, school_id, student_id, credential_id, earned_on, expires_on, verification_code, recorded_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [student.district_id, student.school_id, student.id, credential.id, body.earned_on, body.expires_on ?? null, body.verification_code, req.actor.userId]);
  }, { record: true, action: "student_credential_attainment_create", status: 201 }));

  app.post("/api/learning/workforce-credential-attainments/:id/void", requireSession, requireCsrf, writeLimiter, wrap(async (client, req, body) => {
    const { id } = req.params;
    const existing = await one(client, `WITH locked AS MATERIALIZED (
        SELECT voided_at, recorded_at FROM student_credential_attainments WHERE id = $1 FOR NO KEY UPDATE
      ) SELECT voided_at, clock_timestamp() >= recorded_at AS time_valid FROM locked`, [id]);
    if (!existing) throw new HttpError(404, "student_credential_attainment_not_found");
    if (existing.voided_at || !existing.time_valid) throw new HttpError(409, "workforce_credential_conflict");
    return one(client, `UPDATE student_credential_attainments SET voided_by = $2, void_reason_code = $3
      WHERE id = $1 RETURNING *`, [id, req.actor.userId, body.reason_code]);
  }, { record: true, action: "student_credential_attainment_void" }));
}
