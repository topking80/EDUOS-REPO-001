// OPS-08 slice 1: school supply requests (db/270).
//
// A member of a school's staff asks for an item and a quantity. The school's principal or
// vice principal, or the superintendent, approves or declines it (a decline needs a note)
// and later marks an approved request fulfilled. The requester can cancel while it waits.
// Nobody decides their own request. The requester reads their own requests, a principal
// their school's, the superintendent the district's. No cost or purchasing link yet.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, rows, one, validId, HttpError, sendError, roleIn } from "./role-app-util.js";

const REQUESTERS = ["teacher", "counselor", "nurse", "librarian", "coach", "maintenance", "lunch_staff", "school_secretary", "principal"];
const APPROVERS = ["principal", "superintendent"];
const STATUSES = ["requested", "approved", "declined", "cancelled", "fulfilled"];
const text = (v, max) => typeof v === "string" && v.trim().length >= 1 && v.trim().length <= max ? v.trim() : null;
const keysOnly = (body, keys) => body && typeof body === "object" && !Array.isArray(body)
  && Object.getPrototypeOf(body) === Object.prototype && Object.keys(body).every(k => keys.includes(k));

const shape = r => ({
  id: r.id, schoolId: r.school_id, requestedBy: r.requested_by, item: r.item, quantity: r.quantity,
  ...(r.reason ? { reason: r.reason } : {}),
  status: r.status, requestedAt: r.requested_at,
  ...(r.decision_note ? { decisionNote: r.decision_note } : {}),
  ...(r.decided_at ? { decidedAt: r.decided_at } : {}),
  ...(r.fulfilled_at ? { fulfilledAt: r.fulfilled_at } : {})
});

export function registerSchoolSupplyRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: config.safetyRateLimit, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `school-supplies:${req.actor?.userId}` });
  const BASE = "/api/school-supplies";

  app.post(BASE, requireSession, limiter, requireCsrf, roleIn(...REQUESTERS), async (req, res, next) => {
    const a = req.actor, b = req.body, item = text(b?.item, 200), reason = b?.reason === undefined ? null : text(b.reason, 500);
    if (!keysOnly(b, ["item", "quantity", "reason"]) || !item || !Number.isInteger(b.quantity) || b.quantity < 1 || b.quantity > 10000 || (b.reason !== undefined && !reason))
      return res.status(400).json({ error: "invalid_request" });
    try {
      const data = await withTenantTransaction(a, async client => {
        const r = await one(client, "INSERT INTO school_supply_requests(district_id,item,quantity,reason) VALUES($1,$2,$3,$4) RETURNING *", [a.districtId, item, b.quantity, reason]);
        await audit(client, req, "create", "school_supply_request", r.id, `quantity=${r.quantity}`);
        return shape(r);
      });
      res.status(201).json({ data });
    } catch (e) { e?.code === "23514" ? res.status(400).json({ error: "request_refused", message: "A request can't name a student." }) : sendError(res, next, e); }
  });

  app.get(BASE, requireSession, limiter, roleIn(...REQUESTERS, "superintendent"), async (req, res, next) => {
    const a = req.actor, status = req.query.status;
    if (status !== undefined && !STATUSES.includes(status)) return res.status(400).json({ error: "invalid_status" });
    try {
      const data = await withTenantTransaction(a, async client => {
        // Row security shows a requester their own and a leader their school's (the district's, for the superintendent).
        // shortcut: newest 200 only, no paging; add a `before` cursor when a district nears it.
        const list = await rows(client, `SELECT * FROM school_supply_requests WHERE district_id=$1 AND ($2::text IS NULL OR status=$2) ORDER BY requested_at DESC LIMIT 200`, [a.districtId, status ?? null]);
        await audit(client, req, "read", "school_supply_request", null, `rows=${list.length}`);
        return list.map(shape);
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  // action: decide (body: decision, note), cancel, fulfill.
  const step = action => async (req, res, next) => {
    const a = req.actor, b = req.body ?? {};
    const decision = action === "decide" ? b.decision : null, note = b.note === undefined ? null : text(b.note, 500);
    const allowed = action === "decide" ? ["decision", "note"] : [];
    if (!validId(req.params.id) || !keysOnly(b, allowed) || (action === "decide" && (!["approved", "declined"].includes(decision) || (b.note !== undefined && !note) || (decision === "declined" && !note))))
      return res.status(400).json({ error: "invalid_step" });
    const to = action === "decide" ? decision : action === "cancel" ? "cancelled" : "fulfilled";
    try {
      const data = await withTenantTransaction(a, async client => {
        const cur = await one(client, "SELECT status,requested_by FROM school_supply_requests WHERE id=$1 AND district_id=$2", [req.params.id, a.districtId]);
        if (!cur) throw new HttpError(404, "request_not_found");
        if (cur.status !== (action === "fulfill" ? "approved" : "requested")) throw new HttpError(409, "wrong_status");
        if (action === "cancel" ? cur.requested_by !== a.userId : !APPROVERS.includes(a.role)) throw new HttpError(403, "not_allowed");
        if (action === "decide" && cur.requested_by === a.userId) throw new HttpError(403, "own_request");
        const r = await one(client, "UPDATE school_supply_requests SET status=$3, decision_note=COALESCE($4, decision_note) WHERE id=$1 AND district_id=$2 RETURNING *", [req.params.id, a.districtId, to, note]);
        await audit(client, req, action, "school_supply_request", r.id);
        return shape(r);
      });
      res.json({ data });
    } catch (e) { e?.code === "23514" ? res.status(400).json({ error: "step_refused" }) : sendError(res, next, e); }
  };
  app.post(`${BASE}/:id/decide`, requireSession, limiter, requireCsrf, roleIn(...APPROVERS), step("decide"));
  app.post(`${BASE}/:id/fulfill`, requireSession, limiter, requireCsrf, roleIn(...APPROVERS), step("fulfill"));
  app.post(`${BASE}/:id/cancel`, requireSession, limiter, requireCsrf, roleIn(...REQUESTERS), step("cancel"));
}
