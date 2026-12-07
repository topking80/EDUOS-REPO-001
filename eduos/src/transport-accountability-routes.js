// TRN-09 slice 1: during a live safety incident, how many riders are accounted for on
// each of the school's runs that are in progress today. Counts only: no rider names, no
// stops or times, no bus position (named riders with a bus position would be location
// tracking of minors). It reshapes what a school leader already reads through
// /api/transport/today; it widens nothing.
import rateLimit from "express-rate-limit";
import { requireSession } from "./auth.js";
import { requirePermission } from "./policy.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";
import { routeDetails } from "./transport-routes.js";

export function registerTransportAccountabilityRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: config.safetyRateLimit, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `trn-accountability:${req.actor?.userId}` });
  app.get("/api/safety/incidents/:incidentId/transport-accountability", requireSession, limiter, requirePermission("safety", "lead"), async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.incidentId)) return res.status(400).json({ error: "invalid_incident" });
    try {
      const data = await withTenantTransaction(a, async client => {
        // Live (active or in reunification). Row security shows a principal or vice principal only their school's incidents; the superintendent sees any.
        const inc = await one(client, "SELECT id,school_id FROM safety_incidents WHERE id=$1 AND district_id=$2 AND status IN ('active','reunification')", [req.params.incidentId, a.districtId]);
        if (!inc) throw new HttpError(404, "incident_not_found");
        const routes = await rows(client, `SELECT r.id,r.name,r.bus_label,r.direction,r.school_id,sc.name AS school_name FROM transport_routes r
            JOIN schools sc ON sc.id=r.school_id WHERE r.status='active' AND r.school_id=$1 ORDER BY r.direction,r.name`, [inc.school_id]);
        const runs = (await routeDetails(client, routes, { withRiders: true })).filter(r => r.run?.status === "in_progress")
          .map(r => ({ routeId: r.id, routeName: r.name, busLabel: r.bus_label, direction: r.direction, counts: r.counts }));
        await audit(client, req, "read", "transport_accountability", inc.id, `runs=${runs.length}`);
        return { incidentId: inc.id, schoolId: inc.school_id, runs };
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
