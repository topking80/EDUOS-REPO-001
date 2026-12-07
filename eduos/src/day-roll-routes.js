// OPS-11 slice 3a: the day's roll for a program or a field trip (owner
// decisions, 6 December). The activity's staff, or the school's principal or
// vice principal (or the superintendent), mark each child present, late,
// excused or absent for the session happening today at the school. A program
// child needs an active enrollment on a scheduled weekday; a trip child needs a
// granted permission on the approved trip's date. db/255 holds the same rules.
//
//   GET /api/activities/:id/roll    today's children for this activity, with any mark so far
//   PUT /api/activities/:id/roll    {marks: [{studentId, status}]}  (up to 200; a mark can be corrected the same day)
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";

const STATUSES = ["present", "late", "excused", "absent"];
const lead = a => a.role === "superintendent" || (a.role === "principal" && Boolean(a.schoolId));
const district = a => ["superintendent", "it_admin"].includes(a.role);

// The activity if it is a program or trip the caller may roll; the school's own "today".
export async function rollable(c, a, id) {
  const act = await one(c, `SELECT a.id, a.school_id, a.kind FROM school_activities a WHERE a.id=$1 AND a.district_id=$2
    AND a.kind IN ('program','field_trip') AND ($3::uuid IS NULL OR a.school_id=$3)`, [id, a.districtId, district(a) ? null : a.schoolId]);
  if (!act) throw new HttpError(404, "activity_not_found");
  const staff = a.role === "teacher" && (await one(c, "SELECT eduos_is_activity_staff($1) AS ok", [act.id]))?.ok;
  if (!lead(a) && !staff) throw new HttpError(403, "roll_forbidden");
  act.today = (await one(c, "SELECT to_char(eduos_school_today($1),'YYYY-MM-DD') AS d", [act.school_id])).d;
  return act;
}

export function registerDayRollRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `dayroll:${req.actor?.userId}` });

  app.get("/api/activities/:id/roll", requireSession, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_activity_id" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const act = await rollable(c, a, req.params.id);
        const on = act.kind === "program"
          ? `JOIN program_enrollments e ON e.activity_id=$1 AND e.student_id=s.id AND e.status='active'
             JOIN school_program_schedules p ON p.activity_id=$1 AND (p.days & (1 << (extract(isodow FROM $2::date)::int - 1))) <> 0`
          : `JOIN trip_permissions e ON e.activity_id=$1 AND e.student_id=s.id AND e.status='granted'
             JOIN field_trips t ON t.activity_id=$1 AND t.status='approved' AND t.trip_date=$2::date`;
        const learners = await rows(c, `SELECT s.id AS student_id, s.display_name AS name, r.status FROM students s ${on}
          LEFT JOIN activity_day_roll r ON r.activity_id=$1 AND r.roll_date=$2::date AND r.student_id=s.id
          WHERE s.district_id=$3 AND s.records_deleted_at IS NULL ORDER BY s.display_name LIMIT 1000`, [act.id, act.today, a.districtId]);
        await audit(c, req, "read", "activity_day_roll", act.id, `count=${learners.length}`);
        return { date: act.today, kind: act.kind, learners: learners.map(l => ({ studentId: l.student_id, name: l.name, ...(l.status && { status: l.status }) })) };
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.put("/api/activities/:id/roll", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, marks = req.body?.marks;
    if (!validId(req.params.id) || Object.keys(req.body || {}).length !== 1 || !Array.isArray(marks) || marks.length < 1 || marks.length > 200
      || !marks.every(m => m && typeof m === "object" && Object.keys(m).length === 2 && validId(m.studentId) && STATUSES.includes(m.status))
      || new Set(marks.map(m => m.studentId)).size !== marks.length) return res.status(400).json({ error: "invalid_roll" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const act = await rollable(c, a, req.params.id);
        for (const m of marks) {
          // UPDATE, then INSERT: an upsert would also need the row to be visible first (db/255).
          const done = await c.query("UPDATE activity_day_roll SET status=$4 WHERE activity_id=$1 AND roll_date=$2::date AND student_id=$3", [act.id, act.today, m.studentId, m.status]);
          if (!done.rowCount) await c.query(`INSERT INTO activity_day_roll(district_id,school_id,activity_id,roll_date,student_id,status,marked_by)
            VALUES($1,$2,$3,$4::date,$5,$6,$7)`, [a.districtId, act.school_id, act.id, act.today, m.studentId, m.status, a.userId]);
        }
        await audit(c, req, "mark", "activity_day_roll", act.id, `date=${act.today};count=${marks.length}`);
        return { date: act.today, marked: marks.length };
      });
      res.json({ data });
    } catch (e) {
      // db/255's guards: not today, not on the activity today, or a bad reference.
      if (e?.code === "23514" || e?.code === "23503") return res.status(409).json({ error: "child_not_on_activity_today" });
      sendError(res, next, e);
    }
  });
}
