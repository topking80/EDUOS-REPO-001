// TRN-05 slice 1: transportation incident reports (db/268).
//
// The driver of a route, or the school's principal or the superintendent, reports an
// operational incident (collision, breakdown, delay, road hazard, other): no student is
// named and no location is kept, only a rider count. The principal or superintendent
// follows it up with a note and then closes it. A driver reads only the reports they filed.
// Student behaviour and injuries are not recorded here; the free text is screened by
// db/248's note check so it can't name a student or carry health, IEP or discipline details.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, rows, one, validId, HttpError, sendError, roleIn } from "./role-app-util.js";

const KINDS = ["collision", "breakdown", "delay", "road_hazard", "other"];
const STATUSES = ["open", "followed_up", "closed"];
const NOTE_HINTS = {
  student_name: "Remove the student's name.",
  health: "Remove the health details.",
  iep: "Remove the IEP or 504 details.",
  discipline: "Remove the discipline details."
};
const keysOnly = (body, keys) => body && typeof body === "object" && !Array.isArray(body)
  && Object.getPrototypeOf(body) === Object.prototype && Object.keys(body).every(k => keys.includes(k));
const text = v => typeof v === "string" && v.trim().length >= 1 && v.trim().length <= 1000 ? v.trim() : null;

const shape = r => ({
  id: r.id, schoolId: r.school_id, routeId: r.route_id,
  ...(r.run_id ? { runId: r.run_id } : {}),
  kind: r.kind, summary: r.summary,
  ...(r.riders_on_board !== null ? { ridersOnBoard: r.riders_on_board } : {}),
  occurredAt: r.occurred_at, reportedBy: r.reported_by, reportedAt: r.reported_at, status: r.status,
  ...(r.follow_up_note ? { followUpNote: r.follow_up_note, followUpAt: r.follow_up_at } : {}),
  ...(r.closed_at ? { closedAt: r.closed_at } : {})
});

async function noteIssue(client, schoolId, note) {
  const issue = (await one(client, "SELECT eduos_coverage_note_issue($1, $2) AS issue", [schoolId, note]))?.issue;
  if (issue) throw new HttpError(400, "note_not_allowed", { kind: issue, message: NOTE_HINTS[issue] });
}

export function registerTransportIncidentRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: config.safetyRateLimit, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `trn-incidents:${req.actor?.userId}` });
  const BASE = "/api/transport/incident-reports";

  app.post(BASE, requireSession, limiter, requireCsrf, roleIn("driver", "principal", "superintendent"), async (req, res, next) => {
    const a = req.actor, b = req.body;
    const summary = text(b?.summary), at = typeof b?.occurredAt === "string" ? new Date(b.occurredAt) : null;
    if (!keysOnly(b, ["routeId", "runId", "kind", "summary", "ridersOnBoard", "occurredAt"]) || !validId(b.routeId)
      || (b.runId !== undefined && !validId(b.runId)) || !KINDS.includes(b.kind) || !summary
      || (b.ridersOnBoard !== undefined && !(Number.isInteger(b.ridersOnBoard) && b.ridersOnBoard >= 0 && b.ridersOnBoard <= 200))
      || !at || Number.isNaN(at.getTime())) return res.status(400).json({ error: "invalid_report" });
    try {
      const data = await withTenantTransaction(a, async client => {
        // Row security shows a driver only their own route; a manager sees their school's.
        const route = await one(client, "SELECT school_id FROM transport_routes WHERE id=$1 AND district_id=$2", [b.routeId, a.districtId]);
        if (!route) throw new HttpError(404, "route_not_found");
        await noteIssue(client, route.school_id, summary);
        const r = await one(client, `INSERT INTO transport_incident_reports(district_id,route_id,run_id,kind,summary,riders_on_board,occurred_at)
          VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [a.districtId, b.routeId, b.runId ?? null, b.kind, summary, b.ridersOnBoard ?? null, at.toISOString()]);
        await audit(client, req, "create", "transport_incident_report", r.id, `kind=${b.kind}`);
        return shape(r);
      });
      res.status(201).json({ data });
    } catch (e) { e?.code === "23514" ? res.status(400).json({ error: "report_refused" }) : sendError(res, next, e); }
  });

  app.get(BASE, requireSession, limiter, roleIn("driver", "principal", "superintendent"), async (req, res, next) => {
    const a = req.actor, status = req.query.status;
    if (status !== undefined && !STATUSES.includes(status)) return res.status(400).json({ error: "invalid_status" });
    try {
      const data = await withTenantTransaction(a, async client => {
        // shortcut: newest 200 only, no paging; add a `before` cursor when a district nears it.
        const list = await rows(client, `SELECT * FROM transport_incident_reports WHERE district_id=$1 AND ($2::text IS NULL OR status=$2)
          ORDER BY reported_at DESC LIMIT 200`, [a.districtId, status ?? null]);
        await audit(client, req, "read", "transport_incident_report", null, `rows=${list.length}`);
        return list.map(shape);
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  const step = (action, to) => async (req, res, next) => {
    const a = req.actor, note = action === "follow-up" ? text(req.body?.note) : null;
    if (!validId(req.params.id) || !keysOnly(req.body ?? {}, action === "follow-up" ? ["note"] : []) || (action === "follow-up" && !note)) return res.status(400).json({ error: "invalid_step" });
    try {
      const data = await withTenantTransaction(a, async client => {
        const cur = await one(client, "SELECT school_id,status FROM transport_incident_reports WHERE id=$1 AND district_id=$2", [req.params.id, a.districtId]);
        if (!cur) throw new HttpError(404, "report_not_found");
        if (cur.status !== (to === "closed" ? "followed_up" : "open")) throw new HttpError(409, "wrong_status");
        if (note) await noteIssue(client, cur.school_id, note);
        const r = await one(client, "UPDATE transport_incident_reports SET status=$3, follow_up_note=COALESCE($4, follow_up_note) WHERE id=$1 AND district_id=$2 RETURNING *", [req.params.id, a.districtId, to, note]);
        await audit(client, req, action, "transport_incident_report", r.id);
        return shape(r);
      });
      res.json({ data });
    } catch (e) { e?.code === "23514" ? res.status(400).json({ error: "step_refused" }) : sendError(res, next, e); }
  };
  app.post(`${BASE}/:id/follow-up`, requireSession, limiter, requireCsrf, roleIn("principal", "superintendent"), step("follow-up", "followed_up"));
  app.post(`${BASE}/:id/close`, requireSession, limiter, requireCsrf, roleIn("principal", "superintendent"), step("close", "closed"));
}
