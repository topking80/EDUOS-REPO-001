// OPS-11 slice 1: before- and after-school programs (owner decisions, 6
// December). A program is a school activity of kind 'program' with set days,
// times and a capacity. A parent asks to enroll their own child; the school's
// principal or vice principal (or the superintendent) approves or declines;
// the lead or the family withdraws. A full program refuses approval. db/246
// holds the same rules.
//
//   GET   /api/programs?schoolId=                        programs with schedule and counts
//   POST  /api/programs                                  {title, description?, gradeMin?, gradeMax?, days, startsAt, endsAt, capacity, publish?, schoolId?}
//   PATCH /api/programs/:id/schedule                     {days?, startsAt?, endsAt?, capacity?}
//   GET   /api/programs/:id/enrollments                  leads and the program's staff: all; a family: their own children
//   POST  /api/programs/:id/enrollments                  {studentId}  (a parent)
//   POST  /api/programs/enrollments/:id/decision         {decision: approve | decline}
//   POST  /api/programs/enrollments/:id/withdraw
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, cleanText, HttpError, sendError } from "./role-app-util.js";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const lead = a => a.role === "superintendent" || (a.role === "principal" && Boolean(a.schoolId));
const time = v => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const grade = v => v === undefined || v === null || (Number.isInteger(v) && v >= 0 && v <= 12);
const daysMask = v => Array.isArray(v) && v.length >= 1 && v.length <= 7 && new Set(v).size === v.length && v.every(d => DAYS.includes(d))
  ? v.reduce((m, d) => m | (1 << DAYS.indexOf(d)), 0) : null;
const dayList = mask => DAYS.filter((_, i) => mask & (1 << i));
const capacity = v => Number.isInteger(v) && v >= 1 && v <= 1000;
const PROGRAM = `a.id,a.school_id,a.title,a.description,a.grade_min,a.grade_max,a.status,p.days,
  to_char(p.starts_at,'HH24:MI') AS starts_at,to_char(p.ends_at,'HH24:MI') AS ends_at,p.capacity,
  (SELECT count(*)::int FROM program_enrollments e WHERE e.activity_id=a.id AND e.status='active') AS enrolled`;
const present = r => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null));
const program = r => present({ ...r, days: dayList(r.days), description: r.description || null });

function refused(res, next, e) {
  if (e?.code === "23505") return res.status(409).json({ error: "enrollment_exists" });
  // db/246's guards, after the checks below raced.
  if (e?.code === "23514") return res.status(409).json({ error: "enrollment_refused" });
  sendError(res, next, e);
}

// The program, if the caller's school (or district) has it.
const findProgram = (c, a, id) => one(c, `SELECT ${PROGRAM} FROM school_activities a JOIN school_program_schedules p ON p.activity_id=a.id
  WHERE a.id=$1 AND a.district_id=$2 AND a.kind='program' AND ($3::uuid IS NULL OR a.school_id=$3)`,
  [id, a.districtId, ["superintendent", "it_admin"].includes(a.role) ? null : a.schoolId]);
const isStaff = async (c, a, id) => ["teacher", "coach"].includes(a.role)
  && Boolean(await one(c, "SELECT eduos_is_activity_staff($1) AS ok", [id]).then(r => r?.ok));

export function registerProgramRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `programs:${req.actor?.userId}` });
  app.get("/api/programs", requireSession, async (req, res, next) => {
    const a = req.actor, district = ["superintendent", "it_admin"].includes(a.role), schoolId = req.query.schoolId;
    if (schoolId !== undefined && (!district || !validId(schoolId))) return res.status(400).json({ error: "invalid_program_query" });
    if (!district && !a.schoolId) return res.status(403).json({ error: "programs_forbidden" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const list = await rows(c, `SELECT ${PROGRAM} FROM school_activities a JOIN school_program_schedules p ON p.activity_id=a.id
          WHERE a.district_id=$1 AND a.kind='program' AND ($2::uuid IS NULL OR a.school_id=$2) AND (a.status='published' OR $3)
          ORDER BY a.school_id, a.title LIMIT 500`, [a.districtId, district ? schoolId ?? null : a.schoolId, lead(a) || district]);
        return list.map(program);
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/programs", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!lead(a)) return res.status(403).json({ error: "program_lead_required" });
    const days = daysMask(b.days), schoolId = a.role === "superintendent" ? b.schoolId : a.schoolId;
    if (!cleanText(b.title, 160, 2) || (b.description !== undefined && !cleanText(b.description, 4000, 0)) || !grade(b.gradeMin) || !grade(b.gradeMax)
      || (Number.isInteger(b.gradeMin) && Number.isInteger(b.gradeMax) && b.gradeMin > b.gradeMax)
      || !days || !time(b.startsAt) || !time(b.endsAt) || b.endsAt <= b.startsAt || !capacity(b.capacity)
      || (b.publish !== undefined && typeof b.publish !== "boolean") || !validId(schoolId))
      return res.status(400).json({ error: "invalid_program" });
    try {
      const data = await withTenantTransaction(a, async c => {
        if (!(await one(c, "SELECT id FROM schools WHERE id=$1 AND district_id=$2", [schoolId, a.districtId]))) throw new HttpError(404, "school_not_found");
        const act = await one(c, `INSERT INTO school_activities(district_id,school_id,kind,title,description,grade_min,grade_max,status,created_by)
          VALUES($1,$2,'program',$3,$4,$5,$6,$7,$8) RETURNING id`, [a.districtId, schoolId, b.title.trim(), (b.description ?? "").trim(),
          b.gradeMin ?? null, b.gradeMax ?? null, b.publish ? "published" : "draft", a.userId]);
        await c.query(`INSERT INTO school_program_schedules(activity_id,district_id,school_id,days,starts_at,ends_at,capacity,updated_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [act.id, a.districtId, schoolId, days, b.startsAt, b.endsAt, b.capacity, a.userId]);
        await audit(c, req, "create", "school_program", act.id, `capacity=${b.capacity}`);
        return program(await findProgram(c, a, act.id));
      });
      res.status(201).json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.patch("/api/programs/:id/schedule", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {}, keys = Object.keys(b);
    if (!lead(a)) return res.status(403).json({ error: "program_lead_required" });
    const days = b.days === undefined ? undefined : daysMask(b.days);
    if (!validId(req.params.id) || keys.length === 0 || keys.some(k => !["days", "startsAt", "endsAt", "capacity"].includes(k)) || days === null
      || (b.startsAt !== undefined && !time(b.startsAt)) || (b.endsAt !== undefined && !time(b.endsAt)) || (b.capacity !== undefined && !capacity(b.capacity)))
      return res.status(400).json({ error: "invalid_program_schedule" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const cur = await findProgram(c, a, req.params.id);
        if (!cur) throw new HttpError(404, "program_not_found");
        const startsAt = b.startsAt ?? cur.starts_at, endsAt = b.endsAt ?? cur.ends_at;
        if (endsAt <= startsAt) throw new HttpError(400, "invalid_program_schedule");
        if (b.capacity !== undefined && b.capacity < cur.enrolled) throw new HttpError(409, "capacity_below_enrolled");
        await c.query(`UPDATE school_program_schedules SET days=$2,starts_at=$3,ends_at=$4,capacity=$5,updated_by=$6 WHERE activity_id=$1`,
          [cur.id, days ?? cur.days, startsAt, endsAt, b.capacity ?? cur.capacity, a.userId]);
        await audit(c, req, "update", "school_program_schedule", cur.id, keys.sort().join(","));
        return program(await findProgram(c, a, cur.id));
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/programs/:id/enrollments", requireSession, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_program_id" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const p = await findProgram(c, a, req.params.id);
        if (!p) throw new HttpError(404, "program_not_found");
        if (!lead(a) && a.role !== "parent" && !(await isStaff(c, a, p.id))) throw new HttpError(403, "program_enrollments_forbidden");
        // RLS narrows a family to their own children (db/246).
        const list = await rows(c, `SELECT e.id,e.student_id,s.display_name,s.grade_level,e.status,e.requested_at,e.decided_at
          FROM program_enrollments e JOIN students s ON s.id=e.student_id AND s.district_id=e.district_id
          WHERE e.activity_id=$1 AND e.district_id=$2 ORDER BY e.status, s.display_name LIMIT 1000`, [p.id, a.districtId]);
        await audit(c, req, "read", "program_enrollments", p.id, `count=${list.length}`);
        return list.map(present);
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/programs/:id/enrollments", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, studentId = req.body?.studentId;
    if (a.role !== "parent") return res.status(403).json({ error: "family_request_only" });
    if (!validId(req.params.id) || !validId(studentId) || Object.keys(req.body || {}).length !== 1) return res.status(400).json({ error: "invalid_enrollment" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const p = await findProgram(c, a, req.params.id);
        if (!p || p.status !== "published") throw new HttpError(404, "program_not_found");
        if (!(await one(c, "SELECT eduos_pickup_family($1) AS ok", [studentId]))?.ok) throw new HttpError(403, "family_link_required");
        const s = await one(c, "SELECT grade_level FROM students WHERE id=$1 AND district_id=$2 AND school_id=$3 AND records_deleted_at IS NULL",
          [studentId, a.districtId, p.school_id]);
        if (!s) throw new HttpError(404, "student_not_found_in_school");
        const g = Number.parseInt(s.grade_level, 10);
        if ((p.grade_min != null || p.grade_max != null) && (!Number.isInteger(g) || (p.grade_min != null && g < p.grade_min) || (p.grade_max != null && g > p.grade_max)))
          throw new HttpError(403, "grade_eligibility_not_met");
        const r = await one(c, `INSERT INTO program_enrollments(district_id,school_id,activity_id,student_id,requested_by)
          VALUES($1,$2,$3,$4,$5) RETURNING id,student_id,status,requested_at`, [a.districtId, p.school_id, p.id, studentId, a.userId]);
        await audit(c, req, "request", "program_enrollment", r.id, `program=${p.id}`);
        return r;
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  // Lock the enrollment the caller may change, then move it.
  const move = (req, res, next, status, allowed) => withTenantTransaction(req.actor, async c => {
    const a = req.actor;
    const e = await one(c, "SELECT id,activity_id,school_id,status FROM program_enrollments WHERE id=$1 AND district_id=$2 FOR UPDATE", [req.params.id, a.districtId]);
    if (!e || (a.role === "principal" && e.school_id !== a.schoolId)) throw new HttpError(404, "enrollment_not_found");
    if (!allowed.includes(e.status)) throw new HttpError(409, "enrollment_already_decided");
    if (status === "active") {
      const p = await findProgram(c, a, e.activity_id);
      if (p.enrolled >= p.capacity) throw new HttpError(409, "program_full");
    }
    const r = await one(c, "UPDATE program_enrollments SET status=$2,decided_by=$3 WHERE id=$1 RETURNING id,student_id,status,decided_at", [e.id, status, a.userId]);
    await audit(c, req, status === "withdrawn" ? "withdraw" : status === "active" ? "approve" : "decline", "program_enrollment", e.id, `program=${e.activity_id}`);
    return r;
  }).then(data => res.json({ data }), e => refused(res, next, e));

  app.post("/api/programs/enrollments/:id/decision", requireSession, limit, requireCsrf, (req, res, next) => {
    const decision = req.body?.decision;
    if (!lead(req.actor)) return res.status(403).json({ error: "program_lead_required" });
    if (!validId(req.params.id) || !["approve", "decline"].includes(decision) || Object.keys(req.body || {}).length !== 1) return res.status(400).json({ error: "invalid_decision" });
    return move(req, res, next, decision === "approve" ? "active" : "declined", ["requested"]);
  });

  app.post("/api/programs/enrollments/:id/withdraw", requireSession, limit, requireCsrf, (req, res, next) => {
    if (!lead(req.actor) && req.actor.role !== "parent") return res.status(403).json({ error: "program_enrollment_forbidden" });
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_enrollment" });
    return move(req, res, next, "withdrawn", ["requested", "active"]);
  });
}
