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
import { audit, rows, one, validId, HttpError, sendError, roleIn, trimmedText as text, keysOnly } from "./role-app-util.js";

const REQUESTERS = ["teacher", "counselor", "nurse", "librarian", "coach", "maintenance", "lunch_staff", "school_secretary", "principal"];
const APPROVERS = ["principal", "superintendent"];
const STATUSES = ["requested", "approved", "declined", "cancelled", "fulfilled"];

const shape = r => ({
  id: r.id, schoolId: r.school_id, requestedBy: r.requested_by, item: r.item, quantity: r.quantity,
  ...(r.requester_name ? { requesterName: r.requester_name } : {}),
  ...(r.reason ? { reason: r.reason } : {}),
  status: r.status, requestedAt: r.requested_at,
  ...(r.decision_note ? { decisionNote: r.decision_note } : {}),
  ...(r.decided_at ? { decidedAt: r.decided_at } : {}),
  ...(r.fulfilled_at ? { fulfilledAt: r.fulfilled_at } : {})
});

export function registerSchoolSupplyRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: config.safetyRateLimit, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `school-supplies:${req.actor?.userId}` });
  const BASE = "/api/school-supplies";
  // Vice principals act with the principal route role, but cannot manage delegations.
  const principalOnly = (req, res, next) => req.actor?.membershipRole === "vice_principal"
    ? res.status(403).json({ error: "principal_only" }) : next();
  const delegationShape = r => ({
    id: r.id, vicePrincipalUserId: r.vice_principal_user_id, grantedAt: r.granted_at,
    ...(r.revoked_at ? { revokedAt: r.revoked_at } : {})
  });

  app.get(BASE + "/delegations", requireSession, limiter, roleIn("principal"), principalOnly, async (req, res, next) => {
    const a = req.actor;
    try {
      const data = await withTenantTransaction(a, async client => {
        const list = await rows(client, "SELECT * FROM school_supply_delegations WHERE district_id=$1 AND school_id=$2 ORDER BY granted_at DESC", [a.districtId, a.schoolId]);
        await audit(client, req, "read", "school_supply_delegation", null, `rows=${list.length}`);
        return list.map(delegationShape);
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post(BASE + "/delegations", requireSession, limiter, requireCsrf, roleIn("principal"), principalOnly, async (req, res, next) => {
    const a = req.actor, b = req.body ?? {};
    if (!keysOnly(b, ["vicePrincipalUserId"]) || !validId(b.vicePrincipalUserId)) return res.status(400).json({ error: "invalid_delegation" });
    try {
      const data = await withTenantTransaction(a, async client => {
        const r = await one(client, "INSERT INTO school_supply_delegations(district_id,school_id,vice_principal_user_id,granted_by) VALUES($1,$2,$3,$4) RETURNING *", [a.districtId, a.schoolId, b.vicePrincipalUserId, a.userId]);
        await audit(client, req, "grant", "school_supply_delegation", r.id);
        return delegationShape(r);
      });
      res.status(201).json({ data });
    } catch (e) {
      if (e?.code === "23505") return res.status(409).json({ error: "already_delegated" });
      if (e?.code === "23514" || e?.code === "23503") return res.status(400).json({ error: "invalid_delegation" });
      sendError(res, next, e);
    }
  });

  app.post(BASE + "/delegations/:id/revoke", requireSession, limiter, requireCsrf, roleIn("principal"), principalOnly, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_delegation" });
    try {
      const data = await withTenantTransaction(a, async client => {
        const r = await one(client, "UPDATE school_supply_delegations SET revoked_at=clock_timestamp(), revoked_by=$3 WHERE id=$1 AND district_id=$2 AND school_id=$4 AND revoked_at IS NULL RETURNING *", [req.params.id, a.districtId, a.userId, a.schoolId]);
        if (!r) throw new HttpError(404, "delegation_not_found");
        await audit(client, req, "revoke", "school_supply_delegation", r.id);
        return delegationShape(r);
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  // OPS-16 slice 3 (db/278): each school's minimum request count for supply analytics. The
  // principal sets it (5 to 50); a vice principal and the superintendent read it.
  const settingShape = r => ({ schoolId: r.school_id, minSupplyRequests: r.min_supply_requests, setAt: r.set_at });
  app.get(BASE + "/settings", requireSession, limiter, roleIn("principal", "superintendent"), async (req, res, next) => {
    const a = req.actor;
    try {
      const data = await withTenantTransaction(a, async client => {
        const list = await rows(client, "SELECT school_id, min_supply_requests, set_at FROM school_supply_settings WHERE district_id=$1 ORDER BY school_id", [a.districtId]);
        await audit(client, req, "read", "school_supply_settings", null, `rows=${list.length}`);
        return list.map(settingShape);
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.put(BASE + "/settings", requireSession, limiter, requireCsrf, roleIn("principal"), principalOnly, async (req, res, next) => {
    const a = req.actor, b = req.body;
    if (!keysOnly(b, ["minSupplyRequests"]) || !Number.isInteger(b.minSupplyRequests) || b.minSupplyRequests < 5 || b.minSupplyRequests > 50)
      return res.status(400).json({ error: "invalid_setting" });
    try {
      const data = await withTenantTransaction(a, async client => {
        // UPDATE, then INSERT: an upsert would need the row to be visible first.
        const r = await one(client, "UPDATE school_supply_settings SET min_supply_requests=$2 WHERE school_id=$1 AND district_id=$3 RETURNING *", [a.schoolId, b.minSupplyRequests, a.districtId])
          ?? await one(client, "INSERT INTO school_supply_settings(district_id,school_id,min_supply_requests) VALUES($1,$2,$3) RETURNING *", [a.districtId, a.schoolId, b.minSupplyRequests]);
        await audit(client, req, "set", "school_supply_settings", a.schoolId, `min=${r.min_supply_requests}`);
        return settingShape(r);
      });
      res.json({ data });
    } catch (e) { e?.code === "23514" ? res.status(400).json({ error: "setting_refused" }) : sendError(res, next, e); }
  });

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
        // The requester's name comes from users, so a leader sees who asked; it is null where row security hides that user.
        // shortcut: 200 only, no paging (waiting, then approved, then the rest, newest first); add a cursor when a district nears it.
        const list = await rows(client, `SELECT r.*, (SELECT display_name FROM users WHERE id=r.requested_by) AS requester_name
           FROM school_supply_requests r WHERE r.district_id=$1 AND ($2::text IS NULL OR r.status=$2)
           ORDER BY CASE r.status WHEN 'requested' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, r.requested_at DESC LIMIT 200`, [a.districtId, status ?? null]);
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
        const cur = await one(client, "SELECT status,requested_by,school_id FROM school_supply_requests WHERE id=$1 AND district_id=$2", [req.params.id, a.districtId]);
        if (!cur) throw new HttpError(404, "request_not_found");
        if (cur.status !== (action === "fulfill" ? "approved" : "requested")) throw new HttpError(409, "wrong_status");
        if (action === "cancel" ? cur.requested_by !== a.userId : (!APPROVERS.includes(a.role) || !(await one(client, "SELECT eduos_supply_approver($1) AS ok", [cur.school_id])).ok)) throw new HttpError(403, "not_allowed");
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

  // OPS-08 slice 3: a purchaser explicitly associates an already-approved supply
  // request with a separately-created FIN-13 purchasing request. No cost, vendor,
  // approval or purchase-order state is copied or inferred from the supply request.
  const purchasingLinkShape = r => ({
    id: r.id, supplyRequestId: r.supply_request_id, purchaseRequestId: r.purchase_request_id,
    linkedBy: r.linked_by, linkedAt: r.linked_at
  });
  app.post(`${BASE}/:id/purchasing-link`, requireSession, limiter, requireCsrf,
    roleIn("principal", "superintendent"), async (req, res, next) => {
      const a = req.actor, b = req.body ?? {};
      if (!validId(req.params.id) || !keysOnly(b, ["purchaseRequestId"]) || !validId(b.purchaseRequestId))
        return res.status(400).json({ error: "invalid_purchasing_link" });
      try {
        const data = await withTenantTransaction(a, async client => {
          // Resolve the requested purchasing record before evaluating the supply
          // state. This keeps a missing/cross-tenant purchase id a 404 even when
          // the source supply request is still awaiting approval.
          const purchase = await one(client, `SELECT p.id,p.school_id,p.requested_by,a.status AS control_status
            FROM purchase_requests p JOIN financial_control_actions a
              ON a.district_id=p.district_id AND a.id=p.financial_control_id
            WHERE p.district_id=$1 AND p.id=$2`, [a.districtId, b.purchaseRequestId]);
          if (!purchase) throw new HttpError(404, "purchase_request_not_found");
          const supply = await one(client,
            "SELECT id, school_id, status FROM school_supply_requests WHERE district_id=$1 AND id=$2",
            [a.districtId, req.params.id]);
          if (!supply) throw new HttpError(404, "supply_request_not_found");
          if (supply.status !== "approved") throw new HttpError(409, "supply_request_not_approved");
          if (purchase.school_id !== supply.school_id || purchase.requested_by !== a.userId)
            throw new HttpError(403, "purchasing_request_scope_mismatch");
          if (purchase.control_status !== "submitted")
            throw new HttpError(409, "purchasing_request_not_submitted");
          await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1 || ':supply-link:' || $2, 0))",
            [a.districtId, supply.id]);
          const prior = await one(client,
            "SELECT * FROM school_supply_purchase_links WHERE district_id=$1 AND supply_request_id=$2",
            [a.districtId, supply.id]);
          if (prior) {
            if (prior.purchase_request_id !== purchase.id || prior.linked_by !== a.userId)
              throw new HttpError(409, "supply_request_already_linked");
            return purchasingLinkShape(prior);
          }
          const linked = await one(client, `INSERT INTO school_supply_purchase_links
            (district_id,supply_request_id,purchase_request_id,linked_by)
            VALUES($1,$2,$3,$4) RETURNING *`,
            [a.districtId, supply.id, purchase.id, a.userId]);
          await audit(client, req, "link_purchasing_request", "school_supply_request", supply.id,
            `purchase_request_id=${purchase.id}`);
          return purchasingLinkShape(linked);
        });
        res.status(201).json({ data });
      } catch (e) {
        if (e instanceof HttpError) return res.status(e.status).json({ error: e.code });
        if (e?.code === "23505" || e?.code === "23514") return res.status(409).json({ error: "purchasing_link_conflict" });
        if (e?.code === "42501") return res.status(403).json({ error: "purchasing_link_forbidden" });
        sendError(res, next, e);
      }
    });
  app.get(`${BASE}/:id/purchasing-link`, requireSession, limiter,
    roleIn("principal", "superintendent"), async (req, res, next) => {
      const a = req.actor;
      if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_supply_request_id" });
      try {
        const data = await withTenantTransaction(a, async client => {
          const linked = await one(client,
            "SELECT * FROM school_supply_purchase_links WHERE district_id=$1 AND supply_request_id=$2",
            [a.districtId, req.params.id]);
          if (!linked) throw new HttpError(404, "purchasing_link_not_found");
          return purchasingLinkShape(linked);
        });
        res.json({ data });
      } catch (e) {
        if (e instanceof HttpError) return res.status(e.status).json({ error: e.code });
        sendError(res, next, e);
      }
    });

}
