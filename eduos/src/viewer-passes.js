// WATCH-01 slice 3 (db/350): a viewer buys a stream pass. The viewer's buyer
// row (eduos_viewer_buyer_user) pays through the district's own checkout in
// the event's district and school, with the role 'viewer', so the existing
// order, hold, refund and money-split rules apply and row security shows the
// viewer only their own orders, payments and receipts. A viewer buys one
// stream pass or season stream pass at a time; ticket codes, pass names and
// anything else about the school stay out of the answers.
import rateLimit from "express-rate-limit";
import { pool, withTenantTransaction } from "./db.js";
import { requireCsrf } from "./auth.js";
import { SANDBOX_OUTCOMES } from "./commerce/payments.js";
import { runAfterCommit } from "./commerce/phases.js";
import { confirmPayment, pendingCheckout, replayTicketCheckout, startTicketCheckout } from "./commerce/service.js";
import { HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

export const buyerActor = (v, userId, place) => ({ viewerId: v.viewerId, userId, districtId: place.district_id, schoolId: place.school_id,
  role: "viewer", membershipRole: "viewer", sessionId: null });
const viewerReq = (req, actor) => ({ actor, requestId: req.requestId, body: req.body });
const orderOut = o => ({ id: o.id, status: o.status, totalCents: o.total_cents, currency: o.currency, holdExpiresAt: o.hold_expires_at || null });

export async function buyerUser(viewerId) {
  const u = (await pool.query("SELECT eduos_viewer_buyer_user($1) AS id", [viewerId])).rows[0].id;
  if (!u) throw new HttpError(403, "viewer_account_disabled");
  return u;
}

async function buyPass(req) {
  const v = req.actor, b = req.body || {};
  if (!keysOnly(b, ["ticketTypeId", "idempotencyKey", "paymentMethod"]) || !validId(b.ticketTypeId)
      || typeof b.idempotencyKey !== "string" || b.idempotencyKey.length < 16 || b.idempotencyKey.length > 120) throw new HttpError(400, "invalid_pass_order");
  const place = (await pool.query("SELECT * FROM eduos_viewer_pass_place($1,$2)", [v.viewerId, b.ticketTypeId])).rows[0];
  if (!place) throw new HttpError(404, "pass_not_available");
  const actor = buyerActor(v, await buyerUser(v.viewerId), place), vreq = viewerReq(req, actor), key = b.idempotencyKey;
  return runAfterCommit(await withTenantTransaction(actor, async c => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))", [actor.districtId, actor.userId + ":" + key]);
    const prior = await one(c, "SELECT * FROM event_ticket_orders WHERE district_id=$1 AND buyer_user_id=$2 AND idempotency_key=$3", [actor.districtId, actor.userId, key]);
    if (prior) {
      if (prior.ticket_type_id !== b.ticketTypeId) throw new HttpError(409, "idempotency_key_reused");
      if (prior.status === "payment_pending") return replayTicketCheckout(c, vreq, prior);
      return { order: prior, payment: await pendingCheckout(c, prior.id), replayed: true };
    }
    const event = await one(c, "SELECT * FROM school_events WHERE id=$1 AND district_id=$2", [place.event_id, actor.districtId]);
    const type = await one(c, "SELECT * FROM event_ticket_types WHERE id=$1 AND district_id=$2 FOR UPDATE", [b.ticketTypeId, actor.districtId]);
    if (!event || !type) throw new HttpError(404, "pass_not_available");
    const out = await startTicketCheckout(c, vreq, { event, type, quantity: 1, key });
    const order = await one(c, "SELECT id FROM event_ticket_orders WHERE district_id=$1 AND buyer_user_id=$2 AND idempotency_key=$3", [actor.districtId, actor.userId, key]);
    await c.query("INSERT INTO viewer_pass_orders(order_id,viewer_id,district_id,school_id) VALUES($1,$2,$3,$4)", [order.id, v.viewerId, actor.districtId, actor.schoolId]);
    return out;
  }));
}

/** The district and school of one of this viewer's orders, from where the viewer bought it. */
async function placeOfOrder(viewerId, orderId) {
  const r = (await pool.query("SELECT * FROM eduos_viewer_pass_orders($1) WHERE order_id=$2", [viewerId, orderId])).rows[0];
  if (!r) throw new HttpError(404, "pass_order_not_found");
  return r;
}

async function confirmPass(req) {
  const v = req.actor, outcome = req.body?.testOutcome;
  if (!validId(req.params.id)) throw new HttpError(400, "invalid_order_id");
  if (!keysOnly(req.body || {}, ["testOutcome"]) || (outcome !== undefined && !SANDBOX_OUTCOMES.includes(outcome)))
    throw new HttpError(400, "invalid_test_outcome", { allowed: SANDBOX_OUTCOMES });
  const place = await placeOfOrder(v.viewerId, req.params.id);
  const actor = buyerActor(v, await buyerUser(v.viewerId), place);
  return runAfterCommit(await withTenantTransaction(actor, async c => {
    const p = await one(c, "SELECT id FROM commerce_payments WHERE ticket_order_id=$1 ORDER BY created_at DESC LIMIT 1", [req.params.id]);
    if (!p) throw new HttpError(404, "pass_order_not_found");
    return confirmPayment(c, viewerReq(req, actor), p.id, outcome);
  }));
}

async function myPasses(req) {
  const v = req.actor, mine = (await pool.query("SELECT * FROM eduos_viewer_pass_orders($1)", [v.viewerId])).rows;
  if (!mine.length) return [];
  const userId = await buyerUser(v.viewerId), places = new Map();
  for (const m of mine) places.set(`${m.district_id}:${m.school_id}`, m);
  const out = [];
  for (const place of places.values()) {
    const ids = mine.filter(m => m.district_id === place.district_id && m.school_id === place.school_id).map(m => m.order_id);
    out.push(...await withTenantTransaction(buyerActor(v, userId, place), c => rows(c, `
      SELECT o.id, o.status, o.refund_pending, o.total_cents, o.currency, o.created_at, o.paid_at, o.refunded_at, t.pass_kind,
             e.id AS event_id, e.title, e.starts_at, sc.name AS school_name, p.id AS payment_id, p.status AS payment_status
        FROM event_ticket_orders o
        JOIN event_ticket_types t ON t.id=o.ticket_type_id
        JOIN school_events e ON e.id=o.event_id
        JOIN schools sc ON sc.id=o.school_id
        LEFT JOIN LATERAL (SELECT id, status FROM commerce_payments x WHERE x.ticket_order_id=o.id ORDER BY x.created_at DESC LIMIT 1) p ON true
       WHERE o.id = ANY($1::uuid[]) AND o.buyer_user_id=$2`, [ids, userId])));
  }
  return out.sort((a, b) => b.created_at - a.created_at).map(o => ({ orderId: o.id, status: o.refund_pending ? "refund_pending" : o.status,
    passKind: o.pass_kind, eventId: o.event_id, title: o.title, school: o.school_name, startsAt: o.starts_at, totalCents: o.total_cents,
    currency: o.currency, paymentId: o.payment_id || null, paymentStatus: o.payment_status || null, paidAt: o.paid_at, refundedAt: o.refunded_at }));
}

// The checkout answer without ticket codes (a stream pass is never scanned at a door).
const checkoutOut = d => ({ order: d.order ? orderOut(d.order) : null, payment: d.payment || null, replayed: Boolean(d.replayed) });
const confirmOut = d => (d.status === "succeeded"
  ? { status: "succeeded", payment: d.payment, order: d.order, receipt: { number: d.receipt.number } }
  : { status: d.status, ...(d.declineCode ? { declineCode: d.declineCode } : {}), ...(d.reason ? { reason: d.reason } : {}),
    ...(d.payment ? { payment: d.payment } : {}) });

const answer = (fn, shape, status = 200) => async (req, res, next) => {
  try { const data = shape(await fn(req)); res.setHeader("Cache-Control", "no-store"); res.status(status).json({ data }); }
  catch (e) { sendError(res, next, e); }
};

export function registerViewerPassRoutes(app, { requireSession }) {
  // Per viewer, after the session is known (AGENTS.md: limiters keyed on the account run after requireSession).
  const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `viewer-passes:${req.actor.viewerId}` });
  app.get("/api/viewer/passes", requireSession, answer(myPasses, x => x));
  app.post("/api/viewer/passes", requireSession, requireCsrf, limiter, answer(buyPass, checkoutOut, 201));
  app.post("/api/viewer/passes/:id/confirm", requireSession, requireCsrf, limiter, answer(confirmPass, confirmOut));
}

