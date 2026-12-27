// FIN-13b: reusable district financial-control transitions.
// Domain modules (including OPS-07) submit/decide/execute/reconcile through
// these endpoints; the database remains the authority for actor separation.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { one, rows, validId, keysOnly, HttpError } from "./role-app-util.js";
import { matchInvoices } from "./purchase-request-routes.js";

const FINANCE_ROLES = new Set(["superintendent", "principal", "vice_principal"]);
const actorRole = req => req.actor?.membershipRole || req.actor?.role;
const needFinance = req => { if (!FINANCE_ROLES.has(actorRole(req))) throw new HttpError(403, "financial_control_role_required"); };
const plainObject = v => v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const out = a => ({
  id: a.id, schoolId: a.school_id, actionType: a.action_type, resourceType: a.resource_type, resourceId: a.resource_id,
  amountCents: a.amount_cents == null ? null : Number(a.amount_cents), currency: a.currency, terms: a.terms, status: a.status,
  initiatedBy: a.initiated_by, initiatedAt: a.initiated_at, approvedBy: a.approved_by, decidedAt: a.decided_at,
  decisionReason: a.decision_reason, executedBy: a.executed_by, executedAt: a.executed_at,
  externalReference: a.external_reference, reconciledBy: a.reconciled_by, reconciledAt: a.reconciled_at,
  reconciliationNote: a.reconciliation_note
});

export function registerFinancialControlRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `financial-control:${req.actor?.userId}` });
  const run = (status, fn) => async (req, res, next) => {
    try {
      needFinance(req);
      const data = await withTenantTransaction(req.actor, client => fn(client, req));
      res.setHeader("Cache-Control", "no-store");
      res.status(status).json({ data });
    } catch (e) {
      if (e instanceof HttpError) return res.status(e.status).json({ error: e.code, ...e.extra });
      if (e?.code === "42501") return res.status(403).json({ error: "financial_control_forbidden" });
      if (e?.code === "22023") return res.status(400).json({ error: "invalid_financial_control_request" });
      if (e?.code === "23505" || e?.code === "23514") return res.status(409).json({ error: "financial_control_conflict" });
      return next(e);
    }
  };
  const base = "/api/finance/controls";

  app.get(base, requireSession, run(200, async c => {
    const actions = await rows(c, "SELECT * FROM financial_control_actions ORDER BY initiated_at DESC LIMIT 100");
    return actions.map(out);
  }));
  app.get(`${base}/:id`, requireSession, run(200, async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_id");
    const a = await one(c, "SELECT * FROM financial_control_actions WHERE id=$1", [req.params.id]);
    if (!a) throw new HttpError(404, "financial_action_not_found");
    const events = await rows(c, "SELECT event_type,actor_user_id,event_data,occurred_at FROM financial_control_events WHERE action_id=$1 ORDER BY occurred_at,id", [a.id]);
    return { ...out(a), events: events.map(e => ({ type: e.event_type, actorUserId: e.actor_user_id, data: e.event_data, occurredAt: e.occurred_at })) };
  }));
  app.post(base, requireSession, limiter, requireCsrf, run(201, async (c, req) => {
    const b = req.body || {};
    if (!keysOnly(b, ["schoolId","actionType","resourceType","resourceId","amountCents","currency","terms","idempotencyKey"])
      || (b.schoolId != null && !validId(b.schoolId)) || b.actionType !== "purchasing"
      || typeof b.resourceType !== "string" || !/^[a-z][a-z0-9_]{1,63}$/.test(b.resourceType) || !validId(b.resourceId)
      || (b.amountCents != null && (!Number.isSafeInteger(b.amountCents) || b.amountCents < 0 || b.amountCents > 1_000_000_000_000))
      || (b.currency != null && !/^[A-Z]{3}$/.test(b.currency))
      || !plainObject(b.terms) || Buffer.byteLength(JSON.stringify(b.terms)) > 16_384
      || typeof b.idempotencyKey !== "string" || b.idempotencyKey.length < 16 || b.idempotencyKey.length > 128) {
      throw new HttpError(400, "invalid_financial_action");
    }
    const created = await one(c, "SELECT eduos_financial_control_submit($1,$2,$3,$4,$5,$6,$7::jsonb,$8) AS id",
      [b.schoolId || null,b.actionType,b.resourceType,b.resourceId,b.amountCents ?? null,b.currency || "USD",JSON.stringify(b.terms),b.idempotencyKey]);
    const a = await one(c, "SELECT * FROM financial_control_actions WHERE id=$1", [created.id]);
    return out(a);
  }));
  app.post(`${base}/:id/decision`, requireSession, limiter, requireCsrf, run(200, async (c, req) => {
    const b = req.body || {};
    if (!validId(req.params.id) || !keysOnly(b, ["approve","reason"]) || typeof b.approve !== "boolean"
      || (b.reason != null && (typeof b.reason !== "string" || b.reason.length > 500))) throw new HttpError(400, "invalid_decision");
    const decided = await one(c, "SELECT * FROM eduos_financial_control_decide($1,$2,$3)", [req.params.id,b.approve,b.reason || null]);
    // FIN-05: no payment is approved before its goods are recorded. Throwing rolls the decision back, and
    // checking after it keeps the database's own refusals (own action, wrong school) first.
    const invoice = b.approve && await one(c, "SELECT id,purchase_order_id FROM purchase_order_invoices WHERE financial_control_id=$1", [decided.id]);
    if (invoice && (await matchInvoices(c, invoice.purchase_order_id)).invoices.find(i => i.id === invoice.id).matchStatus !== "matched") {
      throw new HttpError(409, "invoice_goods_not_received");
    }
    return out(decided);
  }));
  app.post(`${base}/:id/execution`, requireSession, limiter, requireCsrf, run(200, async (c, req) => {
    const b = req.body || {};
    if (!validId(req.params.id) || !keysOnly(b, ["externalReference","evidence"])
      || typeof b.externalReference !== "string" || b.externalReference.length < 1 || b.externalReference.length > 160
      || !plainObject(b.evidence || {} ) || Buffer.byteLength(JSON.stringify(b.evidence || {})) > 16_384) throw new HttpError(400, "invalid_execution");
    return out(await one(c, "SELECT * FROM eduos_financial_control_execute($1,$2,$3::jsonb)", [req.params.id,b.externalReference,JSON.stringify(b.evidence || {})]));
  }));
  app.post(`${base}/:id/reconciliation`, requireSession, limiter, requireCsrf, run(200, async (c, req) => {
    const b = req.body || {};
    if (!validId(req.params.id) || !keysOnly(b, ["evidence","note"]) || !plainObject(b.evidence)
      || Buffer.byteLength(JSON.stringify(b.evidence)) > 16_384 || (b.note != null && (typeof b.note !== "string" || b.note.length > 500))) {
      throw new HttpError(400, "invalid_reconciliation");
    }
    return out(await one(c, "SELECT * FROM eduos_financial_control_reconcile($1,$2::jsonb,$3)", [req.params.id,JSON.stringify(b.evidence),b.note || null]));
  }));
  app.post(`${base}/:id/cancel`, requireSession, limiter, requireCsrf, run(200, async (c, req) => {
    const b = req.body || {};
    if (!validId(req.params.id) || !keysOnly(b, ["reason"]) || typeof b.reason !== "string" || b.reason.trim().length < 3 || b.reason.length > 500) {
      throw new HttpError(400, "invalid_cancellation");
    }
    return out(await one(c, "SELECT * FROM eduos_financial_control_cancel($1,$2)", [req.params.id,b.reason]));
  }));
}
