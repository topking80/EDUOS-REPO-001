// OPS-09 slice 1: meal service at the line (db/228).
//
//   GET  /api/meal-service/learners?q=         lunch staff: own school only
//   POST /api/meal-service/meals              lunch staff: { service, studentId | localStudentNumber }
//   POST /api/meal-service/meals/:id/void     lunch staff, the school day only: { reason }
//   GET  /api/meal-service/meals?service=&date=&schoolId=
//   GET  /api/meal-service/counts?date=&schoolId=
//
// Lunch staff record at their own school, on the school's day; a learner gets
// at most one reimbursable meal per service per school day (API and database).
// Readers: lunch staff and principals at their school; superintendent and IT
// admin across the district (schoolId, or a date for district-wide counts).
// Register audit rows carry ids only.
//
// OPS-10 slice 1: a learner's confidential meal-price category (db/230).
//   GET /api/meal-service/eligibility/:studentId   district (superintendent, IT admin), or the learner's principal
//   PUT /api/meal-service/eligibility/:studentId   district only: { category: free | reduced | paid }
// No row means "paid". A change ends the current period on the school day and
// starts the new one; reads are audited; no audit row names the category.
//
// OPS-10 slice 2: meal prices per school, service and category (db/233).
//   GET /api/meal-service/prices?schoolId=        the school's lunch staff and leaders; the district names a school
//   PUT /api/meal-service/prices/:schoolId        district only: { service, category, priceCents }
// A free meal is always 0. A change ends the current price on the school's day
// and starts the new one; no row means no price is set.
//
// OPS-10 slice 3a: meal accounts, an append-only ledger per learner (db/234, db/385).
//   GET  /api/meal-service/account-learners?q=&schoolId=   school readers and district
//   GET  /api/meal-service/accounts/:studentId               the school's lunch staff and leaders, the district, the learner's family
//   POST /api/meal-service/accounts/:studentId/deposits      the school's lunch staff or the district: { amountCents, note? } 1-100000
//   POST /api/meal-service/accounts/:studentId/corrections   the district only: { amountCents, reason? } signed, not 0
// A served meal is charged by the database at the current price for the
// learner's category, and a void charges it back. The balance may go negative.
// When a served meal takes the balance below zero, the learner's parents and
// guardians get a neutral notice: no name, amount or category (db/235).
//
// OPS-10 slice 4: claim counts, served meals counted by category.
//   GET /api/meal-service/claim-counts?from=&to=&schoolId=   the district (all schools, or one); a principal, their school
// Counts only, per school and service, for a date range (default: this month
// to the school's today; at most 366 days). A meal counts under the learner's
// category in force on the meal's day (no period means paid). Never a learner
// name, id, or how a category was decided: that can reveal a family's income.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";
import { enqueueNotifications, registerNotificationKind } from "./notify.js";

registerNotificationKind("meal_account");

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
  ...(r.local_student_number ? { localStudentNumber: r.local_student_number } : {}),
  ...(r.display_name ? { displayName: r.display_name } : {}),
  ...(r.voided_at ? { voidedBy: r.voided_by, voidedAt: r.voided_at, voidReason: r.void_reason } : {})
});

const wrap = (fn, conflict = "already_served") => async (req, res, next) => {
  try {
    const data = await withTenantTransaction(req.actor, c => fn(c, req));
    res.setHeader("Cache-Control", "no-store");
    res.status(req.method === "POST" && !req.params.id ? 201 : 200).json({ data }); // a void creates nothing
  } catch (e) {
    if (e?.code === "23505") return res.status(409).json({ error: conflict });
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

const CATEGORIES = ["free", "reduced", "paid"];
const ELIGIBILITY_MANAGERS = ["superintendent", "it_admin"];
const periodResult = r => ({ category: r.category, startsOn: r.starts_on, endedOn: r.ended_on, recordedBy: r.recorded_by, endedBy: r.ended_by });

// The learner whose category this actor may see: any learner in the district
// for the district, the principal's own school's learners. db/230 checks again.
async function eligibilityLearner(c, req) {
  const a = req.actor, manager = ELIGIBILITY_MANAGERS.includes(a.role);
  if (!manager && a.role !== "principal") throw new HttpError(403, "forbidden");
  if (!validId(req.params.studentId)) throw new HttpError(400, "invalid_student_id");
  const s = await one(c, `SELECT id FROM students WHERE id=$1 AND district_id=$2 AND records_deleted_at IS NULL AND ($3 OR school_id=$4)`,
    [req.params.studentId, a.districtId, manager, a.schoolId ?? null]);
  if (!s) throw new HttpError(404, "learner_not_found");
  return s.id;
}

const priceResult = r => ({ service: r.meal_service, category: r.category, priceCents: r.price_cents,
  startsOn: r.starts_on, endedOn: r.ended_on, setBy: r.set_by, endedBy: r.ended_by });
const validCents = v => Number.isInteger(v) && v >= 0 && v <= 10000;

const entryResult = r => ({ id: r.id, kind: r.kind, amountCents: r.amount_cents, mealRecordId: r.meal_record_id,
  recordedBy: r.recorded_by, recordedAt: r.recorded_at });
const ACCOUNT_READERS = ["lunch_staff", "principal", "superintendent", "it_admin", "parent", "pupil"];

// The learner whose account this actor may see; row security (db/234) decides
// which entries come back, so a learner the actor can't see reads as not found.
async function accountLearner(c, req, roles = ACCOUNT_READERS) {
  if (!roles.includes(req.actor.role)) throw new HttpError(403, "forbidden");
  if (!validId(req.params.studentId)) throw new HttpError(400, "invalid_student_id");
  const a = req.actor, family = ["parent", "pupil"].includes(a.role), district = ELIGIBILITY_MANAGERS.includes(a.role);
  const s = await one(c, `SELECT id, school_id FROM students WHERE id=$1 AND district_id=$2 AND records_deleted_at IS NULL
      AND ($3 OR school_id=$4) AND (NOT $5 OR eduos_is_linked_student(id))`,
    [req.params.studentId, a.districtId, district || family, a.schoolId ?? null, family]);
  if (!s) throw new HttpError(404, "learner_not_found");
  return s;
}
function validEntry(body, deposit) {
  const field = deposit ? "note" : "reason";
  if (!onlyKeys(body, ["amountCents", field])) return false;
  const text = body[field], cents = body.amountCents;
  if (text !== undefined && (typeof text !== "string" || !text.trim() || text.length > 200)) return false;
  return Number.isInteger(cents) && Math.abs(cents) <= 100000 && (deposit ? cents > 0 : cents !== 0);
}

export function registerMealServiceRoutes(app) {
  // After requireSession: the key is the account.
  const limit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `meal-service:${req.actor?.userId}` });
  const lunchStaff = req => { if (req.actor?.role !== "lunch_staff" || !req.actor.schoolId) throw new HttpError(403, "forbidden"); };

  const findLearners = async (c, req) => {
    const school = readScope(req);
    if (!validNumber(req.query.q)) throw new HttpError(400, "invalid_search");
    const q = req.query.q.trim();
    const learners = await rows(c, `SELECT id, display_name AS "displayName", local_student_number AS "localStudentNumber"
        FROM students WHERE district_id=$1 AND school_id=$2 AND records_deleted_at IS NULL
          AND (strpos(lower(display_name), lower($3)) > 0 OR starts_with(local_student_number, $3))
        ORDER BY (local_student_number=$3) DESC, display_name, id LIMIT 20`,
      [req.actor.districtId, school, q]);
    await audit(c, req, "read", "meal_service_learners", school, `count=${learners.length}`);
    return learners;
  };
  app.get("/api/meal-service/learners", requireSession, limit, wrap((c, req) => {
    lunchStaff(req);
    return findLearners(c, req);
  }));
  app.get("/api/meal-service/account-learners", requireSession, limit, wrap(findLearners));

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
    const tell = await rows(c, "SELECT eduos_meal_balance_notice AS user_id FROM eduos_meal_balance_notice($1)", [row.id]);
    if (tell.length) await enqueueNotifications(c, { districtId: req.actor.districtId, schoolId: school, recipients: tell.map(t => t.user_id),
      kind: "meal_account", title: "Meal account", body: "Please check your child's meal account in EduOS.", refType: "meal_account", refId: student.id });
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
    const list = await rows(c, `SELECT m.*, s.display_name, s.local_student_number FROM meal_service_records m
        LEFT JOIN students s ON $5 AND s.district_id=m.district_id AND s.school_id=m.school_id
          AND s.id=m.student_id AND s.records_deleted_at IS NULL
        WHERE m.district_id=$1 AND m.school_id=$2 AND service_date=coalesce($3::date, eduos_school_today($2))
          AND ($4::text IS NULL OR meal_service=$4) ORDER BY served_at, m.id LIMIT 5000`, // shortcut: one school-day page, add paging past 5,000 rows
      [req.actor.districtId, school, date, service ?? null, date === null && req.actor.role === "lunch_staff"]);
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

  app.get("/api/meal-service/claim-counts", requireSession, limit, wrap(async (c, req) => {
    // Lunch staff read the line's daily counts, never counts by category.
    if (req.actor.role === "lunch_staff") throw new HttpError(403, "forbidden");
    const school = readScope(req, { schoolOptional: true });
    for (const key of ["from", "to"]) {
      if (req.query[key] !== undefined && !validDate(req.query[key])) throw new HttpError(400, "invalid_date");
    }
    if (school && !await one(c, "SELECT 1 FROM schools WHERE id=$1 AND district_id=$2", [school, req.actor.districtId]))
      throw new HttpError(404, "school_not_found");
    // Without a school, "today" is UTC's: schools' days differ district-wide.
    const range = await one(c, `SELECT to_char(f, 'YYYY-MM-DD') AS "from", to_char(t, 'YYYY-MM-DD') AS "to", (t - f) AS span
        FROM (SELECT coalesce($2::date, date_trunc('month', coalesce($3::date, eduos_school_today($1)))::date) AS f,
                     coalesce($3::date, eduos_school_today($1)) AS t) r`, [school, req.query.from ?? null, req.query.to ?? null]);
    if (range.span < 0 || range.span > 365) throw new HttpError(400, "invalid_range", { hint: "from on or before to, at most 366 days" });
    const list = await rows(c, `SELECT m.school_id, sc.name AS school_name, m.meal_service,
          count(*) FILTER (WHERE e.category = 'free')::int AS free,
          count(*) FILTER (WHERE e.category = 'reduced')::int AS reduced,
          count(*) FILTER (WHERE e.category IS NULL OR e.category = 'paid')::int AS paid
        FROM meal_service_records m
        JOIN schools sc ON sc.id = m.school_id AND sc.district_id = m.district_id
        LEFT JOIN LATERAL (SELECT category FROM meal_eligibility p
          WHERE p.district_id = m.district_id AND p.student_id = m.student_id
            AND p.starts_on <= m.service_date AND (p.ended_on IS NULL OR p.ended_on > m.service_date)
          ORDER BY p.starts_on DESC, p.recorded_at DESC LIMIT 1) e ON true
        WHERE m.district_id = $1 AND m.status = 'served' AND ($2::uuid IS NULL OR m.school_id = $2)
          AND m.service_date BETWEEN $3::date AND $4::date
        GROUP BY m.school_id, sc.name, m.meal_service ORDER BY sc.name, m.school_id, m.meal_service`,
    [req.actor.districtId, school, range.from, range.to]);
    await audit(c, req, "read", "meal_claim_counts", school, `days=${range.span + 1};rows=${list.length}`);
    return { from: range.from, to: range.to, schoolId: school,
      counts: list.map(r => ({ schoolId: r.school_id, schoolName: r.school_name, service: r.meal_service,
        free: r.free, reduced: r.reduced, paid: r.paid, total: r.free + r.reduced + r.paid })) };
  }));

  app.get("/api/meal-service/eligibility/:studentId", requireSession, limit, wrap(async (c, req) => {
    const studentId = await eligibilityLearner(c, req);
    const periods = await rows(c, `SELECT * FROM meal_eligibility WHERE district_id=$1 AND student_id=$2
        ORDER BY starts_on DESC, recorded_at DESC`, [req.actor.districtId, studentId]);
    const cur = periods.find(p => p.ended_on === null);
    await audit(c, req, "read", "meal_eligibility", studentId, `periods=${periods.length}`);
    return { studentId, category: cur?.category ?? "paid", recorded: Boolean(cur), startsOn: cur?.starts_on ?? null, history: periods.map(periodResult) };
  }));

  app.put("/api/meal-service/eligibility/:studentId", requireSession, limit, requireCsrf, wrap(async (c, req) => {
    if (!ELIGIBILITY_MANAGERS.includes(req.actor.role)) throw new HttpError(403, "forbidden");
    if (!onlyKeys(req.body, ["category"]) || !CATEGORIES.includes(req.body.category))
      throw new HttpError(400, "invalid_eligibility", { hint: "category: free, reduced or paid" });
    const studentId = await eligibilityLearner(c, req), { category } = req.body;
    const cur = await one(c, `SELECT * FROM meal_eligibility WHERE district_id=$1 AND student_id=$2 AND ended_on IS NULL FOR UPDATE`,
      [req.actor.districtId, studentId]);
    if ((cur?.category ?? "paid") === category)
      return { studentId, category, recorded: Boolean(cur), startsOn: cur?.starts_on ?? null, changed: false };
    if (cur) await c.query("UPDATE meal_eligibility SET ended_by=$2 WHERE id=$1 AND ended_on IS NULL", [cur.id, req.actor.userId]);
    const row = await one(c, `INSERT INTO meal_eligibility(district_id, student_id, category, starts_on, recorded_by)
        SELECT $1, s.id, $3, eduos_school_today(s.school_id), $4 FROM students s WHERE s.id=$2 AND s.district_id=$1 RETURNING *`,
      [req.actor.districtId, studentId, category, req.actor.userId]);
    await audit(c, req, "set", "meal_eligibility", studentId, cur ? "ended=1" : "ended=0");
    return { studentId, category: row.category, recorded: true, startsOn: row.starts_on, changed: true };
  }, "eligibility_changed_concurrently"));

  app.get("/api/meal-service/prices", requireSession, limit, wrap(async (c, req) => {
    const school = readScope(req);
    if (!await one(c, "SELECT 1 FROM schools WHERE id=$1 AND district_id=$2", [school, req.actor.districtId]))
      throw new HttpError(404, "school_not_found");
    const list = await rows(c, `SELECT * FROM meal_prices WHERE district_id=$1 AND school_id=$2
        ORDER BY meal_service, category, starts_on DESC, set_at DESC`, [req.actor.districtId, school]);
    return { schoolId: school, current: list.filter(r => r.ended_on === null).map(priceResult), history: list.map(priceResult) };
  }));

  app.put("/api/meal-service/prices/:schoolId", requireSession, limit, requireCsrf, wrap(async (c, req) => {
    if (!ELIGIBILITY_MANAGERS.includes(req.actor.role)) throw new HttpError(403, "forbidden");
    if (!validId(req.params.schoolId)) throw new HttpError(400, "invalid_school_id");
    const b = req.body;
    if (!onlyKeys(b, ["service", "category", "priceCents"]) || !SERVICES.includes(b.service) || !CATEGORIES.includes(b.category)
        || !validCents(b.priceCents) || (b.category === "free" && b.priceCents !== 0))
      throw new HttpError(400, "invalid_price", { hint: "service, category, priceCents: a whole number of cents 0-10000; free is 0" });
    const school = await one(c, "SELECT id FROM schools WHERE id=$1 AND district_id=$2", [req.params.schoolId, req.actor.districtId]);
    if (!school) throw new HttpError(404, "school_not_found");
    const cur = await one(c, `SELECT * FROM meal_prices WHERE district_id=$1 AND school_id=$2 AND meal_service=$3 AND category=$4
        AND ended_on IS NULL FOR UPDATE`, [req.actor.districtId, school.id, b.service, b.category]);
    if (cur?.price_cents === b.priceCents) return { schoolId: school.id, ...priceResult(cur), changed: false };
    if (cur) await c.query("UPDATE meal_prices SET ended_by=$2 WHERE id=$1 AND ended_on IS NULL", [cur.id, req.actor.userId]);
    const row = await one(c, `INSERT INTO meal_prices(district_id, school_id, meal_service, category, price_cents, starts_on, set_by)
        VALUES($1, $2, $3, $4, $5, eduos_school_today($2), $6) RETURNING *`,
      [req.actor.districtId, school.id, b.service, b.category, b.priceCents, req.actor.userId]);
    await audit(c, req, "set", "meal_price", row.id, cur ? "ended=1" : "ended=0");
    return { schoolId: school.id, ...priceResult(row), changed: true };
  }, "price_changed_concurrently"));

  app.get("/api/meal-service/accounts/:studentId", requireSession, limit, wrap(async (c, req) => {
    const s = await accountLearner(c, req);
    const list = await rows(c, `SELECT id, kind, amount_cents, meal_record_id, recorded_by, recorded_at
        FROM meal_account_entries WHERE district_id=$1 AND student_id=$2
        ORDER BY recorded_at DESC, id DESC`, [req.actor.districtId, s.id]);
    await audit(c, req, "read", "meal_account", s.id, `entries=${list.length}`);
    // shortcut: the whole ledger in one response; page it once accounts run past a school year of entries.
    return { studentId: s.id, balanceCents: list.reduce((t, e) => t + e.amount_cents, 0), entries: list.map(entryResult) };
  }));

  for (const [path, kind, roles] of [["deposits", "deposit", ["lunch_staff", ...ELIGIBILITY_MANAGERS]], ["corrections", "correction", ELIGIBILITY_MANAGERS]]) {
    app.post(`/api/meal-service/accounts/:studentId/${path}`, requireSession, limit, requireCsrf, wrap(async (c, req) => {
      if (!roles.includes(req.actor.role)) throw new HttpError(403, "forbidden");
      if (!validEntry(req.body, kind === "deposit"))
        throw new HttpError(400, `invalid_${kind}`, { hint: kind === "deposit" ? "amountCents: whole cents 1-100000" : "amountCents: whole cents, not 0, at most 100000 either way" });
      const s = await accountLearner(c, req, roles);
      const row = await one(c, `INSERT INTO meal_account_entries(district_id, school_id, student_id, kind, amount_cents, recorded_by, note)
          VALUES($1, $2, $3, $4, $5, $6, $7)
          RETURNING id, kind, amount_cents, meal_record_id, recorded_by, recorded_at`,
        [req.actor.districtId, s.school_id, s.id, kind, req.body.amountCents, req.actor.userId, (req.body.note ?? req.body.reason)?.trim()]);
      await audit(c, req, kind, "meal_account", s.id, null);
      return entryResult(row);
    }));
  }
}
