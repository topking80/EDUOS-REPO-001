// OPS-09 slice 1: meal service at the line (db/228).
//
//   POST /api/meal-service/meals              lunch staff: { service, studentId | localStudentNumber }
//   POST /api/meal-service/meals/:id/void     lunch staff, the school day only: { reason }
//   GET  /api/meal-service/meals?service=&date=&schoolId=
//   GET  /api/meal-service/counts?date=&schoolId=
//
// Lunch staff record at their own school, on the school's day; a learner gets
// at most one reimbursable meal per service per school day (API and database).
// Readers: lunch staff and principals at their school; superintendent and IT
// admin across the district (schoolId, or a date for district-wide counts).
// No prices, accounts or eligibility here. Audit rows carry ids only.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";

const SERVICES = ["breakfast", "lunch", "snack", "supper"];
const VOID_REASONS = ["duplicate", "wrong_learner", "not_taken", "other"];
const SCHOOL_READERS = ["lunch_staff", "principal"];
const DISTRICT_READERS = ["superintendent", "it_admin"];
const isRecord = v => v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const onlyKeys = (v, keys) => isRecord(v) && Object.keys(v).every(k => keys.includes(k));
const validDate = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const validNumber = v => typeof v === "string" && v.trim().length > 0 && v.length <= 64;

const mealResult = r => ({
  id: r.id, schoolId: r.school_id, studentId: r.student_id, service: r.meal_service,
  serviceDate: r.service_date, status: r.status, servedBy: r.served_by, servedAt: r.served_at,
  ...(r.display_name ? { displayName: r.display_name } : {}),
  ...(r.voided_at ? { voidedBy: r.voided_by, voidedAt: r.voided_at, voidReason: r.void_reason } : {})
});

const wrap = fn => async (req, res, next) => {
  try {
    const data = await withTenantTransaction(req.actor, c => fn(c, req));
    res.setHeader("Cache-Control", "no-store");
    res.status(req.method === "POST" && !req.params.id ? 201 : 200).json({ data }); // a void creates nothing
  } catch (e) {
    if (e?.code === "23505") return res.status(409).json({ error: "already_served" });
    if (e?.code === "23514") {
      const code = /school day/i.test(e.message) ? "not_school_day" : /learner/i.test(e.message) ? "learner_not_found"
        : /transition/i.test(e.message) ? "already_voided" : "invalid_state";
      return res.status(code === "learner_not_found" ? 404 : 409).json({ error: code });
    }
    if (e?.code === "42501") return res.status(403).json({ error: "forbidden" });
    if (e?.code?.startsWith("22")) return res.status(400).json({ error: "invalid_input" });
    sendError(res, next, e);
  }
};

// The school a read is about: a school role's own school; a district role names one (or none, for counts).
function readScope(req, { schoolOptional = false } = {}) {
  const a = req.actor, q = req.query.schoolId;
  if (q !== undefined && !validId(q)) throw new HttpError(400, "invalid_school_id");
  if (SCHOOL_READERS.includes(a.role)) {
    if (!a.schoolId || (q !== undefined && q !== a.schoolId)) throw new HttpError(403, "forbidden");
    return a.schoolId;
  }
  if (!DISTRICT_READERS.includes(a.role)) throw new HttpError(403, "forbidden");
  if (q === undefined && !schoolOptional) throw new HttpError(400, "school_id_required");
  return q ?? null;
}
const readDate = req => {
  const d = req.query.date;
  if (d !== undefined && !validDate(d)) throw new HttpError(400, "invalid_date");
  return d ?? null;
};

export function registerMealServiceRoutes(app) {
  // After requireSession: the key is the account.
  const limit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `meal-service:${req.actor?.userId}` });
  const lunchStaff = req => { if (req.actor?.role !== "lunch_staff" || !req.actor.schoolId) throw new HttpError(403, "forbidden"); };

  app.post("/api/meal-service/meals", requireSession, limit, requireCsrf, wrap(async (c, req) => {
    lunchStaff(req);
    const b = req.body;
    const byId = isRecord(b) && Object.hasOwn(b, "studentId"), byNumber = isRecord(b) && Object.hasOwn(b, "localStudentNumber");
    if (!onlyKeys(b, ["service", "studentId", "localStudentNumber"]) || !SERVICES.includes(b.service) || byId === byNumber
      || (byId && !validId(b.studentId)) || (byNumber && !validNumber(b.localStudentNumber)))
      throw new HttpError(400, "invalid_meal", { hint: "service (breakfast, lunch, snack, supper) and one of studentId or localStudentNumber" });
    const school = req.actor.schoolId;
    // RLS shows lunch staff only learners at their own school (db/183); deleted records don't count.
    const student = await one(c, `SELECT id, display_name FROM students
        WHERE district_id=$1 AND school_id=$2 AND records_deleted_at IS NULL AND ${byId ? "id=$3" : "local_student_number=$3"}`,
      [req.actor.districtId, school, byId ? b.studentId : b.localStudentNumber.trim()]);
    if (!student) throw new HttpError(404, "learner_not_found");
    const served = await one(c, `SELECT 1 FROM meal_service_records WHERE district_id=$1 AND student_id=$2 AND meal_service=$3
        AND service_date=eduos_school_today($4) AND status='served'`, [req.actor.districtId, student.id, b.service, school]);
    if (served) throw new HttpError(409, "already_served");
    const row = await one(c, `INSERT INTO meal_service_records(district_id, school_id, student_id, service_date, meal_service, served_by)
        VALUES($1, $2, $3, eduos_school_today($2), $4, $5) RETURNING *`, [req.actor.districtId, school, student.id, b.service, req.actor.userId]);
    await audit(c, req, "serve", "meal_service_records", row.id, null);
    return mealResult({ ...row, display_name: student.display_name });
  }));

  app.post("/api/meal-service/meals/:id/void", requireSession, limit, requireCsrf, wrap(async (c, req) => {
    lunchStaff(req);
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_meal_id");
    if (!onlyKeys(req.body, ["reason"]) || !VOID_REASONS.includes(req.body.reason))
      throw new HttpError(400, "invalid_void", { hint: "reason: duplicate, wrong_learner, not_taken or other" });
    const cur = await one(c, `SELECT status, service_date = eduos_school_today(school_id) AS today FROM meal_service_records
        WHERE id=$1 AND school_id=$2`, [req.params.id, req.actor.schoolId]);
    if (!cur) throw new HttpError(404, "meal_not_found");
    if (cur.status !== "served") throw new HttpError(409, "already_voided");
    if (!cur.today) throw new HttpError(409, "not_school_day");
    const row = await one(c, `UPDATE meal_service_records SET status='voided', voided_by=$2, void_reason=$3
        WHERE id=$1 AND status='served' RETURNING *`, [req.params.id, req.actor.userId, req.body.reason]);
    if (!row) throw new HttpError(409, "already_voided");
    await audit(c, req, "void", "meal_service_records", row.id, null);
    return mealResult(row);
  }));

  app.get("/api/meal-service/meals", requireSession, limit, wrap(async (c, req) => {
    const school = readScope(req), date = readDate(req), service = req.query.service;
    if (service !== undefined && !SERVICES.includes(service)) throw new HttpError(400, "invalid_service");
    const list = await rows(c, `SELECT * FROM meal_service_records
        WHERE district_id=$1 AND school_id=$2 AND service_date=coalesce($3::date, eduos_school_today($2))
          AND ($4::text IS NULL OR meal_service=$4) ORDER BY served_at, id LIMIT 5000`, // shortcut: one school-day page, add paging past 5,000 rows
      [req.actor.districtId, school, date, service ?? null]);
    return list.map(mealResult);
  }));

  app.get("/api/meal-service/counts", requireSession, limit, wrap(async (c, req) => {
    const school = readScope(req, { schoolOptional: true }), date = readDate(req);
    if (!school && !date) throw new HttpError(400, "date_required"); // schools' days differ district-wide
    const list = await rows(c, `SELECT school_id, meal_service, count(*) FILTER (WHERE status='served')::int AS served,
          count(*) FILTER (WHERE status='voided')::int AS voided
        FROM meal_service_records
        WHERE district_id=$1 AND ($2::uuid IS NULL OR school_id=$2)
          AND service_date=coalesce($3::date, eduos_school_today($2))
        GROUP BY school_id, meal_service ORDER BY school_id, meal_service`, [req.actor.districtId, school, date]);
    return list.map(r => ({ schoolId: r.school_id, service: r.meal_service, served: r.served, voided: r.voided }));
  }));
}
