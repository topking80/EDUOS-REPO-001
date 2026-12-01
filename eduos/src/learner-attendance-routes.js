// Student app, Phase D: the learner's own attendance (docs/STUDENT-APP-EXPANSION-ROADMAP.md).
// A pupil sees only their own marks; a parent or guardian sees a child they
// are actively linked to (the same rule as every learner read, resolveLearner).
// Row security on attendance_events (db/178) enforces the same thing again
// through attendance_current (db/206), which exposes one mark per day.
// underneath. No class roster, other learners, notes, who marked it or who
// acknowledged it: dates, statuses and totals only.
//
//   GET /api/learning/attendance?days=30[&studentId=]   (days 7–180)
import { requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { resolveLearner } from "./learning-service.js";
import { audit, rows, one, HttpError, sendError } from "./role-app-util.js";

export const ATTENDANCE_STATUSES = Object.freeze(["present", "tardy", "absent", "excused"]);

export function registerLearnerAttendanceRoutes(app) {
  app.get("/api/learning/attendance", requireSession, async (req, res, next) => {
    try {
      if (req.actor?.tenantKind && req.actor.tenantKind !== "district") throw new HttpError(403, "district_context_required");
      if (!["pupil", "parent"].includes(req.actor.role)) throw new HttpError(403, "learners_and_families_only");
      const days = req.query.days === undefined ? 30 : Number(req.query.days);
      if (!Number.isInteger(days) || days < 7 || days > 180) throw new HttpError(400, "days_7_to_180");
      const data = await withTenantTransaction(req.actor, async c => {
        const learner = await resolveLearner(c, req.actor, req.query.studentId);
        const today = (await one(c, "SELECT to_char(eduos_school_today($1), 'YYYY-MM-DD') AS d", [learner.school_id])).d;
        const marks = await rows(c, `SELECT to_char(event_date, 'YYYY-MM-DD') AS date, status
            FROM attendance_current WHERE student_id=$1 AND event_date > eduos_school_today($2) - $3::int AND event_date <= eduos_school_today($2)
            ORDER BY event_date DESC`, [learner.id, learner.school_id, days]);
        // FERPA: an education-record read, audited like the family summary.
        await audit(c, req, "read", "student_attendance", learner.id, `days=${days}`);
        const counts = Object.fromEntries(ATTENDANCE_STATUSES.map(s => [s, 0]));
        let other = 0;
        for (const m of marks) if (m.status in counts) counts[m.status]++; else other++;
        return {
          studentId: learner.id, name: learner.display_name, today, days,
          todayStatus: marks.find(m => m.date === today)?.status || null,
          counts: { ...counts, other, marked: marks.length },
          marks: marks.map(m => ({ date: m.date, status: ATTENDANCE_STATUSES.includes(m.status) ? m.status : "other" })),
        };
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
