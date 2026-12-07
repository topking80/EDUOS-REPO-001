// OPS-16 slice 1: school operational analytics, counts only (no migration).
//
// For the facilities and meal-service queues: how many items are open, in progress and
// completed in the last 30 days, how many open ones are high or urgent, and the age in days
// of the oldest open one. Health-office and counseling queues are left out because a small
// count there can point at one child. A principal reads their own school; the superintendent
// reads each school of the district. No item text, no people, no individual profiling: it
// counts the work, not who filed or did it. Row security still limits the rows.
import rateLimit from "express-rate-limit";
import { requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, rows, sendError, roleIn } from "./role-app-util.js";

const DOMAINS = ["facilities", "meal_service"];

export function registerOperationsAnalyticsRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: config.safetyRateLimit, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `ops-analytics:${req.actor?.userId}` });
  app.get("/api/operations-analytics", requireSession, limiter, roleIn("principal", "superintendent"), async (req, res, next) => {
    const a = req.actor;
    try {
      const data = await withTenantTransaction(a, async client => {
        const list = await rows(client, `
          SELECT w.school_id AS "schoolId", s.name AS "schoolName", w.domain,
                 count(*) FILTER (WHERE w.status = 'open')::int AS open,
                 count(*) FILTER (WHERE w.status = 'in_progress')::int AS "inProgress",
                 count(*) FILTER (WHERE w.status = 'completed' AND w.updated_at >= now() - interval '30 days')::int AS "completedLast30Days",
                 count(*) FILTER (WHERE w.status IN ('open', 'in_progress') AND w.priority IN ('high', 'urgent'))::int AS "highPriorityOpen",
                 (max(floor(extract(epoch FROM now() - w.created_at) / 86400)) FILTER (WHERE w.status IN ('open', 'in_progress')))::int AS "oldestOpenDays"
            FROM school_service_work w JOIN schools s ON s.id = w.school_id AND s.district_id = w.district_id
           WHERE w.district_id = $1 AND w.domain = ANY($2) AND ($3::uuid IS NULL OR w.school_id = $3)
           GROUP BY w.school_id, s.name, w.domain ORDER BY s.name, w.domain`, [a.districtId, DOMAINS, a.role === "superintendent" ? null : a.schoolId]);
        await audit(client, req, "read", "operations_analytics", null, `rows=${list.length}`);
        return list.map(r => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null)));
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
