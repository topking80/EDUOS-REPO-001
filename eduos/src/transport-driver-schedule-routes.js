// TRN-02 (0.5): weekly driver outlines. The school's principal proposes which
// driver covers a route on a weekday, the superintendent approves or declines,
// and either withdraws. An outline is a plan only: it never changes the
// route's driver, so the run is always driven by the route's assigned driver.
// db/239 enforces the same rules on direct SQL.
// TRN-01 slice 2 (db/277): a coverage audit. The superintendent can't approve an
// outline while its route has riders and no eligible driver, or a stop with
// riders and no time; GET .../coverage lists every gap for a school and weekday.
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";

const READERS = ["superintendent", "principal", "driver"];
const NEXT = { proposed: ["approved", "declined", "withdrawn"], approved: ["withdrawn"] };
const weekdayOk = v => Number.isInteger(v) && v >= 1 && v <= 7;

function refused(res, next, e) {
  // db/239: a unique outline (23505) or the guard (23514) after the checks below raced.
  if (e?.code === "23505") return res.status(409).json({ error: "driver_schedule_conflict" });
  if (e?.code === "23514") return res.status(409).json({ error: "driver_schedule_refused" });
  sendError(res, next, e);
}

// Another route the driver is already outlined for in the same part of that day.
const clash = (c, s, statuses) => one(c, `SELECT id FROM transport_driver_schedules WHERE district_id=$1 AND driver_user_id=$2
  AND weekday=$3 AND direction=$4 AND route_id<>$5 AND status=ANY($6::text[]) LIMIT 1`,
  [s.district_id, s.driver_user_id, s.weekday, s.direction, s.route_id, statuses]);

const coverageGaps = async (c, schoolId, weekday, routeId = null) => (await rows(c, `SELECT g.route_id,r.name,r.bus_label,r.direction,g.stop_id,t.name AS stop_name,g.gap,g.riders
    FROM eduos_transport_coverage_gaps($1,$2::smallint) g JOIN transport_routes r ON r.id=g.route_id LEFT JOIN transport_stops t ON t.id=g.stop_id AND t.active
    WHERE ($3::uuid IS NULL OR (g.route_id=$3 AND g.gap<>'no_outline')) ORDER BY r.direction,r.name,g.gap,t.seq`, [schoolId, weekday, routeId]))
  .map(g => ({ routeId: g.route_id, routeName: g.name, busLabel: g.bus_label, direction: g.direction,
    ...(g.stop_id ? { stopId: g.stop_id, stopName: g.stop_name } : {}), gap: g.gap, riders: g.riders }));

export function registerTransportDriverScheduleRoutes(app) {
  // Every route with riders and every stop with riders at a school, for an ISO
  // weekday (default: today at the school). Counts only; no rider is named.
  app.get("/api/transport/driver-schedules/coverage", requireSession, async (req, res, next) => {
    const a = req.actor, { schoolId, weekday } = req.query;
    if (!["superintendent", "principal"].includes(a.role)) return res.status(403).json({ error: "coverage_forbidden" });
    const school = a.role === "principal" ? a.schoolId : schoolId;
    if (!validId(school) || (a.role === "principal" && schoolId !== undefined && schoolId !== school) || (weekday !== undefined && !/^[1-7]$/.test(weekday)))
      return res.status(400).json({ error: "invalid_coverage_query" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const s = await one(c, "SELECT id,extract(isodow FROM eduos_school_today(id))::int AS today FROM schools WHERE id=$1 AND district_id=$2", [school, a.districtId]);
        if (!s) throw new HttpError(404, "school_not_found");
        const day = weekday === undefined ? s.today : Number(weekday);
        const gaps = await coverageGaps(c, s.id, day);
        await audit(c, req, "read", "transport_coverage", s.id, `weekday=${day};gaps=${gaps.length}`);
        return { schoolId: s.id, weekday: day, covered: gaps.length === 0, gaps };
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/transport/driver-schedules", requireSession, async (req, res, next) => {
    const a = req.actor, { routeId, status } = req.query;
    if (!READERS.includes(a.role)) return res.status(403).json({ error: "driver_schedule_forbidden" });
    if ((routeId !== undefined && !validId(routeId)) || (status !== undefined && !["proposed", "approved", "declined", "withdrawn"].includes(status)))
      return res.status(400).json({ error: "invalid_driver_schedule_query" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const list = await rows(c, `SELECT s.id,s.school_id,s.route_id,r.name AS route_name,r.bus_label,s.weekday,s.direction,s.driver_user_id,
            s.status,s.proposed_by,s.proposed_at,s.decided_by,s.decided_at
          FROM transport_driver_schedules s JOIN transport_routes r ON r.id=s.route_id
          WHERE s.district_id=$1 AND ($2::text='superintendent' OR ($2='principal' AND s.school_id=$3) OR ($2='driver' AND s.driver_user_id=$4))
            AND ($5::uuid IS NULL OR s.route_id=$5) AND ($6::text IS NULL OR s.status=$6)
          ORDER BY s.weekday, s.direction, r.name, s.proposed_at LIMIT 1000`,
          [a.districtId, a.role, a.schoolId ?? null, a.userId, routeId ?? null, status ?? null]);
        await audit(c, req, "read", "transport_driver_schedules", null, `rows=${list.length}`);
        return list;
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/transport/driver-schedules", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (a.role !== "principal") return res.status(403).json({ error: "school_proposes_schedules" });
    if (!validId(b.routeId) || !validId(b.driverUserId) || !weekdayOk(b.weekday)) return res.status(400).json({ error: "invalid_driver_schedule" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const route = await one(c, "SELECT id,school_id,direction FROM transport_routes WHERE id=$1 AND district_id=$2 AND school_id=$3 AND status='active'",
          [b.routeId, a.districtId, a.schoolId]);
        if (!route) throw new HttpError(404, "route_not_found");
        const driver = b.driverUserId.toLowerCase();
        const ok = await one(c, "SELECT eduos_transport_driver_eligible($1,$2,$3) AS ok", [a.districtId, route.school_id, driver]);
        if (!ok?.ok) throw new HttpError(400, "driver_not_in_school");
        if (await one(c, "SELECT id FROM transport_driver_schedules WHERE route_id=$1 AND weekday=$2 AND status='proposed'", [route.id, b.weekday]))
          throw new HttpError(409, "driver_schedule_pending");
        if (await clash(c, { district_id: a.districtId, driver_user_id: driver, weekday: b.weekday, direction: route.direction, route_id: route.id }, ["proposed", "approved"]))
          throw new HttpError(409, "driver_schedule_conflict");
        const s = await one(c, `INSERT INTO transport_driver_schedules(district_id,school_id,route_id,weekday,direction,driver_user_id,proposed_by)
          VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [a.districtId, route.school_id, route.id, b.weekday, route.direction, driver, a.userId]);
        await audit(c, req, "propose", "transport_driver_schedule", s.id, `route=${route.id};weekday=${s.weekday};driver=${driver}`);
        return s;
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  app.post("/api/transport/driver-schedules/:id/decision", requireSession, requireCsrf, async (req, res, next) => {
    const a = req.actor, decision = req.body?.decision;
    if (!validId(req.params.id) || !["approved", "declined", "withdrawn"].includes(decision)) return res.status(400).json({ error: "invalid_driver_schedule_decision" });
    if (decision === "withdrawn" ? !["superintendent", "principal"].includes(a.role) : a.role !== "superintendent")
      return res.status(403).json({ error: "district_approves_schedules" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const s = await one(c, "SELECT * FROM transport_driver_schedules WHERE id=$1 AND district_id=$2 FOR UPDATE", [req.params.id, a.districtId]);
        if (!s || (a.role === "principal" && s.school_id !== a.schoolId)) throw new HttpError(404, "driver_schedule_not_found");
        if (!(NEXT[s.status] || []).includes(decision)) throw new HttpError(409, "invalid_driver_schedule_transition");
        if (decision === "approved") {
          if (await clash(c, s, ["approved"])) throw new HttpError(409, "driver_schedule_conflict");
          const ok = await one(c, "SELECT eduos_transport_driver_eligible($1,$2,$3) AS ok", [s.district_id, s.school_id, s.driver_user_id]);
          if (!ok?.ok) throw new HttpError(409, "driver_not_in_school");
          // The missing outline is the one being approved; any other gap on this route refuses it.
          const gaps = await coverageGaps(c, s.school_id, s.weekday, s.route_id);
          if (gaps.length) throw new HttpError(409, "coverage_gaps", { gaps });
          // The approved outline for this route and weekday is replaced.
          const old = await rows(c, `UPDATE transport_driver_schedules SET status='withdrawn',decided_by=$3
            WHERE route_id=$1 AND weekday=$2 AND status='approved' RETURNING id`, [s.route_id, s.weekday, a.userId]);
          for (const o of old) await audit(c, req, "withdraw", "transport_driver_schedule", o.id, `replaced_by=${s.id}`);
        }
        const out = await one(c, "UPDATE transport_driver_schedules SET status=$2,decided_by=$3 WHERE id=$1 RETURNING *", [s.id, decision, a.userId]);
        await audit(c, req, decision === "withdrawn" ? "withdraw" : decision === "approved" ? "approve" : "decline", "transport_driver_schedule", s.id, `status=${decision}`);
        return out;
      });
      res.json({ data });
    } catch (e) { refused(res, next, e); }
  });
}
