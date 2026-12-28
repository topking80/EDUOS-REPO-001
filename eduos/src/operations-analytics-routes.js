// OPS-16 slice 1: school operational analytics, counts only (no migration).
//
// For the facilities and meal-service queues: how many items are open, in progress and
// completed in the last 30 days, how many open ones are high or urgent, and the age in days
// of the oldest open one. Health-office and counseling queues are left out because a small
// count there can point at one child. A principal reads their own school; the superintendent
// reads each school of the district. No item text, no people, no individual profiling: it
// counts the work, not who filed or did it. Row security still limits the rows.
// Slice 2 adds supply requests (owner decision, 7 December: more sources, with a minimum-count
// rule). A school's supply counts appear only once it has at least its minimum number of requests,
// so a small school's list can't point at one person. The minimum is MIN_SUPPLY_REQUESTS (5)
// unless the school's principal set a higher one (slice 3, db/278, owner decision 8 December).
// Slice 4 adds library checkouts (owner decision, 27 December: "library checkouts per school per
// week, hidden below 5, as supply counts are"): how many loans began in each of the school's last
// eight weeks (Monday to Sunday, school time). A week under the minimum is left out entirely and no
// total is sent, so a hidden week can't be worked out. No borrower, title or item, only the count.
import rateLimit from "express-rate-limit";
import { requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, rows, sendError, roleIn } from "./role-app-util.js";

const DOMAINS = ["facilities", "meal_service"];
const MIN_SUPPLY_REQUESTS = 5;
// shortcut: a fixed minimum; the school's supply minimum (db/278) is for supply requests only and
// there is no library setting. Add one (a migration) if the owner wants schools to raise it.
const MIN_LIBRARY_CHECKOUTS_PER_WEEK = 5;
const LIBRARY_WEEKS = 8;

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
        // requested -> open, approved -> inProgress (awaiting fulfilment), fulfilled in 30 days -> completed.
        const supply = await rows(client, `
          SELECT r.school_id AS "schoolId", s.name AS "schoolName", 'supply_requests' AS domain,
                 count(*) FILTER (WHERE r.status = 'requested')::int AS open,
                 count(*) FILTER (WHERE r.status = 'approved')::int AS "inProgress",
                 count(*) FILTER (WHERE r.status = 'fulfilled' AND r.fulfilled_at >= now() - interval '30 days')::int AS "completedLast30Days",
                 (max(floor(extract(epoch FROM now() - r.requested_at) / 86400)) FILTER (WHERE r.status = 'requested'))::int AS "oldestOpenDays"
            FROM school_supply_requests r JOIN schools s ON s.id = r.school_id AND s.district_id = r.district_id
             LEFT JOIN school_supply_settings st ON st.school_id = r.school_id AND st.district_id = r.district_id
           WHERE r.district_id = $1 AND ($2::uuid IS NULL OR r.school_id = $2)
           GROUP BY r.school_id, s.name, st.min_supply_requests HAVING count(*) >= coalesce(st.min_supply_requests, $3)`, [a.districtId, a.role === "superintendent" ? null : a.schoolId, MIN_SUPPLY_REQUESTS]);
        list.push(...supply);
        // The zone is worked out once per school (MATERIALIZED), not once per loan.
        const weeks = await rows(client, `
          WITH z AS MATERIALIZED (
            SELECT s.id, s.district_id, s.name, eduos_zone_or_utc(s.timezone) AS tz FROM schools s
             WHERE s.district_id = $1 AND ($2::uuid IS NULL OR s.id = $2))
          SELECT z.id AS "schoolId", z.name AS "schoolName",
                 to_char(date_trunc('week', l.checked_out_at AT TIME ZONE z.tz), 'YYYY-MM-DD') AS "weekStart",
                 count(*)::int AS checkouts
            FROM library_loans l JOIN z ON z.id = l.school_id AND z.district_id = l.district_id
           WHERE l.district_id = $1
             AND l.checked_out_at AT TIME ZONE z.tz >= date_trunc('week', now() AT TIME ZONE z.tz) - make_interval(weeks => $4 - 1)
           GROUP BY z.id, z.name, 3 HAVING count(*) >= $3 ORDER BY 3 DESC`,
          [a.districtId, a.role === "superintendent" ? null : a.schoolId, MIN_LIBRARY_CHECKOUTS_PER_WEEK, LIBRARY_WEEKS]);
        const library = new Map();
        for (const w of weeks) {
          if (!library.has(w.schoolId)) library.set(w.schoolId, { schoolId: w.schoolId, schoolName: w.schoolName, domain: "library_checkouts", weeks: [] });
          library.get(w.schoolId).weeks.push({ weekStart: w.weekStart, checkouts: w.checkouts });
        }
        list.push(...library.values());
        list.sort((x, y) => x.schoolName.localeCompare(y.schoolName) || x.domain.localeCompare(y.domain));
        await audit(client, req, "read", "operations_analytics", null, `rows=${list.length}`);
        return list.map(r => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null)));
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
