// OPS-07a: immutable purchasing requests linked to the FIN-13 control lifecycle.
// Decisions, execution and reconciliation stay on /api/finance/controls.
import { randomUUID } from "node:crypto";
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError, keysOnly, trimmedText as text } from "./role-app-util.js";

const FINANCE_ROLES = new Set(["superintendent", "principal", "vice_principal"]);
const actorRole = req => req.actor?.membershipRole || req.actor?.role;
const shape = r => ({
  id: r.id, schoolId: r.school_id, requestedBy: r.requested_by,
  title: r.title, ...(r.vendor_name ? { vendorName: r.vendor_name } : {}),
  justification: r.justification, amountCents: Number(r.amount_cents),
  currency: r.currency, financialControlId: r.financial_control_id,
  ...(r.linked_vendor_id ? { vendorId: r.linked_vendor_id } : {}),
  // FIN-04: the linked budget line. Its number, category and amount come only
  // when the caller may also read the school budget (FIN-02 RLS).
  ...(r.budget_line_id ? { budgetLine: { id: r.budget_line_id,
    ...(r.budget_line_no == null ? {} : { lineNo: r.budget_line_no, category: r.budget_line_category,
      amountCents: Number(r.budget_line_amount) }) } } : {}),
  controlStatus: r.control_status, createdAt: r.created_at
});
const invoiceShape = r => ({
  id: r.id, purchaseOrderId: r.purchase_order_id, invoiceNumber: r.invoice_number,
  amountCents: Number(r.amount_cents), currency: r.currency, receivedBy: r.received_by,
  receivedAt: r.received_at, financialControlId: r.financial_control_id,
  controlStatus: r.control_status ?? "submitted",
  // FIN-13 payment actors, so the screens hide controls the database would refuse.
  ...(r.approved_by ? { approvedBy: r.approved_by } : {}),
  ...(r.executed_by ? { executedBy: r.executed_by } : {})
});

// FIN-05: allocates the value received on an order to its live invoices, oldest first.
export async function matchInvoices(c, purchaseOrderId) {
  const total = await one(c, `SELECT coalesce(sum(amount_cents),0) AS received
    FROM purchase_order_receipts WHERE purchase_order_id=$1`, [purchaseOrderId]);
  const receivedCents = Number(total.received);
  const invoices = (await rows(c, `SELECT i.*, a.status AS control_status, a.approved_by, a.executed_by
    FROM purchase_order_invoices i JOIN financial_control_actions a
      ON a.district_id=i.district_id AND a.id=i.financial_control_id
    WHERE i.purchase_order_id=$1 ORDER BY i.received_at, i.id`, [purchaseOrderId])).map(invoiceShape);
  let invoicedCents = 0;
  for (const invoice of invoices) {
    if (["rejected", "cancelled"].includes(invoice.controlStatus)) {
      invoice.matchStatus = "not_counted";
      continue;
    }
    const available = receivedCents - invoicedCents;
    invoice.matchStatus = available >= invoice.amountCents ? "matched"
      : available > 0 ? "partly_received" : "not_received";
    invoicedCents += invoice.amountCents;
  }
  return { receivedCents, invoicedCents, invoices };
}

export function registerPurchaseRequestRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `purchase-requests:${req.actor?.userId}` });
  const base = "/api/purchasing/requests";
  const run = (fn, status = 200) => async (req, res, next) => {
    try {
      if (!FINANCE_ROLES.has(actorRole(req))) throw new HttpError(403, "purchasing_role_required");
      const data = await withTenantTransaction(req.actor, client => fn(client, req));
      res.setHeader("Cache-Control", "no-store");
      res.status(status).json({ data });
    } catch (e) {
      if (e instanceof HttpError) return res.status(e.status).json({ error: e.code, ...e.extra });
      if (e?.code === "42501") return res.status(403).json({ error: "purchasing_forbidden" });
      if (e?.code === "22023") return res.status(400).json({ error: "invalid_purchasing_request" });
      if (e?.code === "23505" || e?.code === "23514") return res.status(409).json({ error: "purchasing_conflict" });
      sendError(res, next, e);
    }
  };

  app.get(base, requireSession, limiter, run(async c => {
    const list = await rows(c, `SELECT p.*, a.status AS control_status, l.vendor_id AS linked_vendor_id,
        bl.budget_line_id, sl.line_no AS budget_line_no, sl.category AS budget_line_category, sl.amount_cents AS budget_line_amount
      FROM purchase_requests p JOIN financial_control_actions a
        ON a.district_id=p.district_id AND a.id=p.financial_control_id
      LEFT JOIN purchase_request_vendor_links l ON l.district_id=p.district_id AND l.request_id=p.id
      LEFT JOIN purchase_request_budget_lines bl ON bl.district_id=p.district_id AND bl.request_id=p.id
      LEFT JOIN school_budget_lines sl ON sl.district_id=bl.district_id AND sl.id=bl.budget_line_id
      ORDER BY p.created_at DESC LIMIT 200`);
    return list.map(shape);
  }));
  app.get(`${base}/:id`, requireSession, limiter, run(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_purchase_request_id");
    const r = await one(c, `SELECT p.*, a.status AS control_status, l.vendor_id AS linked_vendor_id,
        bl.budget_line_id, sl.line_no AS budget_line_no, sl.category AS budget_line_category, sl.amount_cents AS budget_line_amount
      FROM purchase_requests p JOIN financial_control_actions a
        ON a.district_id=p.district_id AND a.id=p.financial_control_id
      LEFT JOIN purchase_request_vendor_links l ON l.district_id=p.district_id AND l.request_id=p.id
      LEFT JOIN purchase_request_budget_lines bl ON bl.district_id=p.district_id AND bl.request_id=p.id
      LEFT JOIN school_budget_lines sl ON sl.district_id=bl.district_id AND sl.id=bl.budget_line_id
      WHERE p.id=$1`, [req.params.id]);
    if (!r) throw new HttpError(404, "purchase_request_not_found");
    return shape(r);
  }));
  app.post(base, requireSession, limiter, requireCsrf, run(async (c, req) => {
    const b = req.body || {};
    const title = text(b.title, 160);
    const vendorId = b.vendorId === undefined ? null : b.vendorId;
    let vendorName = b.vendorName === undefined ? null : text(b.vendorName, 160);
    const justification = text(b.justification, 1000);
    const schoolId = b.schoolId === undefined ? (req.actor.schoolId ?? null) : b.schoolId;
    const amountCents = b.amountCents, currency = b.currency === undefined ? "USD" : b.currency;
    if (!keysOnly(b, ["schoolId", "title", "vendorId", "vendorName", "justification", "amountCents", "currency", "idempotencyKey"])
      || (schoolId !== null && !validId(schoolId)) || !title || !justification
      || (b.vendorName !== undefined && !vendorName)
      || (vendorId !== null && (!validId(vendorId) || b.vendorName !== undefined))
      || !Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > 1_000_000_000_000
      || typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)
      || typeof b.idempotencyKey !== "string" || b.idempotencyKey.length < 16 || b.idempotencyKey.length > 128) {
      throw new HttpError(400, "invalid_purchase_request");
    }
    // Serialize submissions sharing a district-scoped idempotency key. Without this
    // transaction lock, simultaneous retries can both miss the prior-row lookup;
    // FIN-13 then correctly rejects the second, newly generated resource ID.
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))",
      [req.actor.districtId, b.idempotencyKey]);
    const prior = await one(c, `SELECT p.*, a.status AS control_status, a.initiated_by,
        a.amount_cents AS control_amount, a.currency AS control_currency, a.school_id AS control_school,
        l.vendor_id AS linked_vendor_id
      FROM financial_control_actions a JOIN purchase_requests p
        ON p.district_id=a.district_id AND p.financial_control_id=a.id
      LEFT JOIN purchase_request_vendor_links l ON l.district_id=p.district_id AND l.request_id=p.id
      WHERE a.district_id=$1 AND a.idempotency_key=$2`, [req.actor.districtId, b.idempotencyKey]);
    if (prior) {
      if (prior.initiated_by !== req.actor.userId || prior.title !== title
        || (vendorId === null && prior.vendor_name !== vendorName)
        || prior.justification !== justification
        || Number(prior.control_amount) !== amountCents || prior.control_currency !== currency
        || prior.control_school !== schoolId || (prior.linked_vendor_id ?? null) !== vendorId) throw new HttpError(409, "idempotency_key_conflict");
      return shape(prior);
    }
    if (vendorId !== null) {
      const vendor = await one(c, "SELECT name FROM procurement_vendors WHERE id=$1 AND district_id=$2 AND status='active'",
        [vendorId, req.actor.districtId]);
      if (!vendor) throw new HttpError(400, "invalid_or_inactive_vendor");
      vendorName = vendor.name;
    }
    const terms = { title, vendorName, justification, ...(vendorId ? { vendorId } : {}) };
    const id = randomUUID();
    const control = await one(c, `SELECT eduos_financial_control_submit($1,'purchasing','purchase_request',$2,$3,$4,$5::jsonb,$6) AS id`,
      [schoolId, id, amountCents, currency, JSON.stringify(terms), b.idempotencyKey]);
    const r = await one(c, `INSERT INTO purchase_requests
      (id,district_id,school_id,requested_by,title,vendor_name,justification,amount_cents,currency,financial_control_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *, 'submitted'::text AS control_status`,
      [id, req.actor.districtId, schoolId, req.actor.userId, title, vendorName, justification, amountCents, currency, control.id]);
    if (vendorId !== null) {
      await one(c, "INSERT INTO purchase_request_vendor_links(district_id,request_id,vendor_id) VALUES($1,$2,$3) RETURNING request_id",
        [req.actor.districtId, r.id, vendorId]);
      r.linked_vendor_id = vendorId;
    }
    await audit(c, req, "create", "purchase_request", r.id, `amount_cents=${amountCents};currency=${currency}`);
    return shape(r);
  }, 201));

  app.get(`${base}/:id/quote`, requireSession, limiter, run(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_purchase_request_id");
    const quote = await one(c, `SELECT q.* FROM purchase_quotes q
      JOIN purchase_requests p ON p.district_id=q.district_id AND p.id=q.request_id
      WHERE q.request_id=$1`, [req.params.id]);
    if (!quote) throw new HttpError(404, "purchase_quote_not_found");
    const items = await rows(c, `SELECT position,description,quantity,unit_price_cents,line_total_cents
      FROM purchase_quote_line_items WHERE district_id=$1 AND quote_id=$2 ORDER BY position`,
      [quote.district_id, quote.id]);
    return { id: quote.id, requestId: quote.request_id, vendorId: quote.vendor_id,
      currency: quote.currency, totalCents: Number(quote.total_cents), capturedAt: quote.captured_at,
      lineItems: items.map(item => ({ position: item.position, description: item.description,
        quantity: item.quantity, unitPriceCents: Number(item.unit_price_cents),
        lineTotalCents: Number(item.line_total_cents) })) };
  }));
  app.post(`${base}/:id/quote`, requireSession, limiter, requireCsrf, run(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_purchase_request_id");
    const b = req.body || {};
    if (!keysOnly(b, ["lineItems"]) || !Array.isArray(b.lineItems)
      || b.lineItems.length < 1 || b.lineItems.length > 100) {
      throw new HttpError(400, "invalid_purchase_quote");
    }
    const lineItems = b.lineItems.map((item, index) => {
      if (!item || typeof item !== "object" || Array.isArray(item)
        || !keysOnly(item, ["description", "quantity", "unitPriceCents"])) {
        throw new HttpError(400, "invalid_purchase_quote_line");
      }
      const description = text(item.description, 200);
      if (!description || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 1_000_000
        || !Number.isSafeInteger(item.unitPriceCents) || item.unitPriceCents < 1
        || item.unitPriceCents > 1_000_000_000_000
        || !Number.isSafeInteger(item.quantity * item.unitPriceCents)
        || item.quantity * item.unitPriceCents > 1_000_000_000_000) {
        throw new HttpError(400, "invalid_purchase_quote_line");
      }
      return { position: index + 1, description, quantity: item.quantity,
        unitPriceCents: item.unitPriceCents, lineTotalCents: item.quantity * item.unitPriceCents };
    });
    const totalCents = lineItems.reduce((sum, item) => sum + item.lineTotalCents, 0);
    if (!Number.isSafeInteger(totalCents) || totalCents < 1 || totalCents > 1_000_000_000_000) {
      throw new HttpError(400, "invalid_purchase_quote_total");
    }
    const request = await one(c, `SELECT p.id,p.amount_cents,p.currency,p.financial_control_id,
        a.status AS control_status,l.vendor_id
      FROM purchase_requests p
      JOIN financial_control_actions a ON a.district_id=p.district_id AND a.id=p.financial_control_id
      LEFT JOIN purchase_request_vendor_links l ON l.district_id=p.district_id AND l.request_id=p.id
      WHERE p.id=$1`, [req.params.id]);
    if (!request) throw new HttpError(404, "purchase_request_not_found");
    if (!request.vendor_id) throw new HttpError(409, "purchase_request_vendor_required");
    if (request.control_status !== "submitted") throw new HttpError(409, "purchase_quote_window_closed");
    if (Number(request.amount_cents) !== totalCents) throw new HttpError(409, "purchase_quote_total_mismatch");
    const quote = await one(c, `INSERT INTO purchase_quotes
      (district_id,request_id,vendor_id,currency,total_cents,captured_by)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING id,request_id,vendor_id,currency,total_cents,captured_at`,
      [req.actor.districtId, request.id, request.vendor_id, request.currency, totalCents, req.actor.userId]);
    for (const item of lineItems) {
      await c.query(`INSERT INTO purchase_quote_line_items
        (district_id,quote_id,position,description,quantity,unit_price_cents)
        VALUES($1,$2,$3,$4,$5,$6)`,
        [req.actor.districtId, quote.id, item.position, item.description, item.quantity, item.unitPriceCents]);
    }
    await audit(c, req, "capture_quote", "purchase_quote", quote.id,
      `request_id=${request.id};line_count=${lineItems.length};total_cents=${totalCents}`);
    return { id: quote.id, requestId: quote.request_id, vendorId: quote.vendor_id,
      currency: quote.currency, totalCents: Number(quote.total_cents), capturedAt: quote.captured_at,
      lineItems };
  }, 201));

  app.get(`${base}/:id/purchase-order`, requireSession, limiter, run(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_purchase_request_id");
    const order = await one(c, `SELECT o.* FROM purchase_orders o
      JOIN purchase_requests p ON p.district_id=o.district_id AND p.id=o.request_id
      WHERE o.request_id=$1`, [req.params.id]);
    if (!order) throw new HttpError(404, "purchase_order_not_found");
    const items = await rows(c, `SELECT position,description,quantity,unit_price_cents,line_total_cents
      FROM purchase_quote_line_items WHERE district_id=$1 AND quote_id=$2 ORDER BY position`,
      [order.district_id, order.quote_id]);
    return { id: order.id, orderNumber: order.order_number, requestId: order.request_id,
      quoteId: order.quote_id, vendorId: order.vendor_id, financialControlId: order.financial_control_id,
      currency: order.currency, totalCents: Number(order.total_cents), issuedBy: order.issued_by,
      issuedAt: order.issued_at, lineItems: items.map(item => ({ position: item.position,
        description: item.description, quantity: item.quantity,
        unitPriceCents: Number(item.unit_price_cents), lineTotalCents: Number(item.line_total_cents) })) };
  }));

  app.post(`${base}/:id/purchase-order`, requireSession, limiter, requireCsrf, run(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_purchase_request_id");
    const b = req.body || {};
    if (!keysOnly(b, ["idempotencyKey"]) || typeof b.idempotencyKey !== "string"
      || b.idempotencyKey.length < 16 || b.idempotencyKey.length > 128) {
      throw new HttpError(400, "invalid_purchase_order");
    }
    const source = await one(c, `SELECT p.id,p.school_id,p.financial_control_id,p.amount_cents,p.currency,
        q.id AS quote_id,q.vendor_id,q.total_cents AS quote_total,q.currency AS quote_currency,
        a.status AS control_status,a.initiated_by,a.approved_by,
        EXISTS (SELECT 1 FROM purchase_request_budget_lines l
          WHERE l.district_id=p.district_id AND l.request_id=p.id) AS has_budget_line
      FROM purchase_requests p
      JOIN financial_control_actions a ON a.district_id=p.district_id AND a.id=p.financial_control_id
      JOIN purchase_quotes q ON q.district_id=p.district_id AND q.request_id=p.id
      WHERE p.id=$1`, [req.params.id]);
    if (!source) throw new HttpError(404, "purchase_request_or_quote_not_found");
    const prior = await one(c, "SELECT * FROM purchase_orders WHERE district_id=$1 AND request_id=$2",
      [req.actor.districtId, source.id]);
    if (prior) {
      if (prior.idempotency_key !== b.idempotencyKey || prior.issued_by !== req.actor.userId) {
        throw new HttpError(409, "purchase_order_already_issued");
      }
      return { id: prior.id, orderNumber: prior.order_number, requestId: prior.request_id,
        quoteId: prior.quote_id, vendorId: prior.vendor_id, financialControlId: prior.financial_control_id,
        currency: prior.currency, totalCents: Number(prior.total_cents), issuedBy: prior.issued_by,
        issuedAt: prior.issued_at };
    }
    if (source.control_status !== "approved") throw new HttpError(409, "purchase_order_requires_approval");
    // FIN-04 slice 2: a school-level request must carry its approved budget line
    // before the money is committed to a vendor. A district-level request has no
    // school budget to link, so it stays exempt; db/323 enforces the same rule.
    if (source.school_id !== null && !source.has_budget_line) {
      throw new HttpError(409, "purchase_order_requires_budget_line");
    }
    const created = await one(c, `INSERT INTO purchase_orders
      (district_id,request_id,quote_id,financial_control_id,vendor_id,currency,total_cents,idempotency_key,issued_by,order_number)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending')
      ON CONFLICT (district_id,request_id) DO NOTHING
      RETURNING id,order_number,request_id,quote_id,vendor_id,financial_control_id,currency,total_cents,issued_by,issued_at`,
      [req.actor.districtId, source.id, source.quote_id, source.financial_control_id,
        source.vendor_id, source.quote_currency, source.quote_total, b.idempotencyKey, req.actor.userId]);
    if (!created) {
      const raced = await one(c, "SELECT * FROM purchase_orders WHERE district_id=$1 AND request_id=$2",
        [req.actor.districtId, source.id]);
      if (!raced || raced.idempotency_key !== b.idempotencyKey || raced.issued_by !== req.actor.userId) {
        throw new HttpError(409, "purchase_order_already_issued");
      }
      return { id: raced.id, orderNumber: raced.order_number, requestId: raced.request_id,
        quoteId: raced.quote_id, vendorId: raced.vendor_id, financialControlId: raced.financial_control_id,
        currency: raced.currency, totalCents: Number(raced.total_cents), issuedBy: raced.issued_by,
        issuedAt: raced.issued_at };
    }
    await audit(c, req, "issue_purchase_order", "purchase_order", created.id,
      `request_id=${source.id};quote_id=${source.quote_id};total_cents=${source.quote_total}`);
    return { id: created.id, orderNumber: created.order_number, requestId: created.request_id,
      quoteId: created.quote_id, vendorId: created.vendor_id, financialControlId: created.financial_control_id,
      currency: created.currency, totalCents: Number(created.total_cents), issuedBy: created.issued_by,
      issuedAt: created.issued_at };
  }, 201));

  const issuedOrder = async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_purchase_request_id");
    const order = await one(c, `SELECT o.id,o.order_number,o.currency,o.total_cents
      FROM purchase_orders o JOIN purchase_requests p ON p.district_id=o.district_id AND p.id=o.request_id
      WHERE o.request_id=$1`, [req.params.id]);
    if (!order) throw new HttpError(404, "purchase_order_not_found");
    return order;
  };
  const receiptShape = r => ({
    id: r.id, purchaseOrderId: r.purchase_order_id, position: r.position,
    quantity: r.quantity, amountCents: Number(r.amount_cents), recordedBy: r.recorded_by,
    recordedAt: r.recorded_at, reversalOf: r.reversal_of, reason: r.reason
  });
  app.get(`${base}/:id/receipts`, requireSession, limiter, run(async (c, req) => {
    const order = await issuedOrder(c, req);
    const receipts = (await rows(c, `SELECT * FROM purchase_order_receipts
      WHERE purchase_order_id=$1 ORDER BY recorded_at, id`, [order.id])).map(receiptShape);
    return { purchaseOrderId: order.id, currency: order.currency, totalCents: Number(order.total_cents),
      receivedCents: receipts.reduce((sum, r) => sum + r.amountCents, 0), receipts };
  }));

  const recordReceipt = run(async (c, req) => {
    const b = req.body || {};
    const { id, receiptId } = req.params;
    const reversal = receiptId !== undefined;
    const reason = reversal ? text(b.reason, 500) : null;
    if (!validId(id) || !keysOnly(b, ["quantity", "idempotencyKey", ...(reversal ? ["reason"] : ["position"])])
      || !Number.isInteger(b.quantity) || b.quantity < 1 || b.quantity > 1000000
      || typeof b.idempotencyKey !== "string" || b.idempotencyKey.length < 16 || b.idempotencyKey.length > 128
      || (reversal ? !validId(receiptId) || !reason || reason.length < 3
        : !Number.isInteger(b.position) || b.position < 1 || b.position > 100)) {
      throw new HttpError(400, "invalid_purchase_order_receipt");
    }
    const r = await one(c, "SELECT (receipt).*, replay FROM eduos_purchase_order_receipt_record($1,$2,$3,$4,$5,$6)",
      [id, b.position, b.quantity, b.idempotencyKey, receiptId, reason]);
    if (!r.replay) {
      await audit(c, req, reversal ? "reverse_purchase_order_receipt" : "record_purchase_order_receipt",
        "purchase_order_receipt", r.id, `request_id=${id};position=${r.position};quantity=${r.quantity};amount_cents=${r.amount_cents}`);
    }
    return receiptShape(r);
  }, 201);
  app.post(`${base}/:id/receipts`, requireSession, limiter, requireCsrf, recordReceipt);
  app.post(`${base}/:id/receipts/:receiptId/reversal`, requireSession, limiter, requireCsrf, recordReceipt);

  app.get(`${base}/:id/invoices`, requireSession, limiter, run(async (c, req) => {
    const order = await issuedOrder(c, req);
    const { receivedCents, invoicedCents, invoices } = await matchInvoices(c, order.id);
    return { purchaseOrderId: order.id, orderNumber: order.order_number, currency: order.currency,
      totalCents: Number(order.total_cents), invoicedCents, receivedCents,
      remainingCents: Number(order.total_cents) - invoicedCents, invoices };
  }));

  app.post(`${base}/:id/invoices`, requireSession, limiter, requireCsrf, run(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_purchase_request_id");
    const b = req.body || {};
    const invoiceNumber = text(b.invoiceNumber, 160);
    if (!keysOnly(b, ["invoiceNumber", "amountCents", "idempotencyKey"]) || !invoiceNumber
      || !Number.isSafeInteger(b.amountCents) || b.amountCents < 1 || b.amountCents > 1_000_000_000_000
      || typeof b.idempotencyKey !== "string" || b.idempotencyKey.length < 16 || b.idempotencyKey.length > 128) {
      throw new HttpError(400, "invalid_purchase_order_invoice");
    }
    const order = await one(c, `SELECT o.id FROM purchase_orders o
      JOIN purchase_requests p ON p.district_id=o.district_id AND p.id=o.request_id
      WHERE o.request_id=$1`, [req.params.id]);
    if (!order) throw new HttpError(409, "purchase_order_required");
    // Serialize retries sharing the district-scoped idempotency key, as the
    // purchase-request create route does, so a replay returns the same invoice.
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))",
      [req.actor.districtId, b.idempotencyKey]);
    const prior = await one(c, `SELECT i.*, a.status AS control_status, a.initiated_by AS action_initiated_by
      FROM financial_control_actions a JOIN purchase_order_invoices i
        ON i.district_id=a.district_id AND i.financial_control_id=a.id
      WHERE a.district_id=$1 AND a.idempotency_key=$2`, [req.actor.districtId, b.idempotencyKey]);
    if (prior) {
      if (prior.action_initiated_by !== req.actor.userId || prior.purchase_order_id !== order.id
        || prior.invoice_number !== invoiceNumber || Number(prior.amount_cents) !== b.amountCents) {
        throw new HttpError(409, "idempotency_key_conflict");
      }
      return invoiceShape(prior);
    }
    const invoice = await one(c, "SELECT * FROM eduos_purchase_order_invoice_record($1,$2,$3,$4)",
      [req.params.id, invoiceNumber, b.amountCents, b.idempotencyKey]);
    await audit(c, req, "record_purchase_order_invoice", "purchase_order_invoice", invoice.id,
      `request_id=${req.params.id};amount_cents=${b.amountCents};currency=${invoice.currency}`);
    return invoiceShape(invoice);
  }, 201));

  // FIN-04: the initiator encumbers one approved same-school budget line while
  // the FIN-13 action is submitted or, for a request approved before db/323,
  // approved with no purchase order yet. The database locks the line and checks
  // the remaining amount, so concurrent links cannot overspend. Slice 2 requires
  // this link before a school purchase order can be issued.
  app.post(`${base}/:id/budget-line`, requireSession, limiter, requireCsrf, run(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_purchase_request_id");
    const b = req.body || {};
    if (!keysOnly(b, ["budgetLineId"]) || !validId(b.budgetLineId)) {
      throw new HttpError(400, "invalid_purchase_budget_link");
    }
    const link = await one(c, "SELECT * FROM eduos_purchase_budget_link($1,$2)",
      [req.params.id, b.budgetLineId]);
    await audit(c, req, "link_budget_line", "purchase_request", link.request_id,
      `budget_line_id=${link.budget_line_id}`);
    return { requestId: link.request_id, budgetLineId: link.budget_line_id,
      linkedBy: link.linked_by, linkedAt: link.linked_at };
  }, 201));

}
