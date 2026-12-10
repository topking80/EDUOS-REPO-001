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
  controlStatus: r.control_status, createdAt: r.created_at
});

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
      if (e?.code === "23505" || e?.code === "23514") return res.status(409).json({ error: "purchasing_conflict" });
      sendError(res, next, e);
    }
  };

  app.get(base, requireSession, limiter, run(async c => {
    const list = await rows(c, `SELECT p.*, a.status AS control_status, l.vendor_id AS linked_vendor_id
      FROM purchase_requests p JOIN financial_control_actions a
        ON a.district_id=p.district_id AND a.id=p.financial_control_id
      LEFT JOIN purchase_request_vendor_links l ON l.district_id=p.district_id AND l.request_id=p.id
      ORDER BY p.created_at DESC LIMIT 200`);
    return list.map(shape);
  }));
  app.get(`${base}/:id`, requireSession, limiter, run(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_purchase_request_id");
    const r = await one(c, `SELECT p.*, a.status AS control_status, l.vendor_id AS linked_vendor_id
      FROM purchase_requests p JOIN financial_control_actions a
        ON a.district_id=p.district_id AND a.id=p.financial_control_id
      LEFT JOIN purchase_request_vendor_links l ON l.district_id=p.district_id AND l.request_id=p.id WHERE p.id=$1`, [req.params.id]);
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
    const q = await one(c, `SELECT q.*, p.amount_cents AS request_amount_cents, p.currency AS request_currency
      FROM purchase_request_quotes q JOIN purchase_requests p
        ON p.district_id=q.district_id AND p.id=q.request_id
      WHERE q.request_id=$1`, [req.params.id]);
    if (!q) throw new HttpError(404, "purchase_quote_not_found");
    const items = await rows(c, `SELECT line_number, description, quantity_milli, unit_price_cents, line_total_cents
      FROM purchase_request_quote_items WHERE quote_id=$1 ORDER BY line_number`, [q.id]);
    return { id:q.id, requestId:q.request_id, vendorId:q.vendor_id, quoteReference:q.quote_reference,
      quoteTotalCents:Number(q.quote_total_cents), currency:q.currency, createdAt:q.created_at,
      lineItems:items.map(x=>({lineNumber:x.line_number,description:x.description,
        quantityMilli:Number(x.quantity_milli),unitPriceCents:Number(x.unit_price_cents),
        lineTotalCents:Number(x.line_total_cents)})) };
  }));
  app.post(`${base}/:id/quote`, requireSession, limiter, requireCsrf, run(async (c, req) => {
    if (!validId(req.params.id)) throw new HttpError(400, "invalid_purchase_request_id");
    const b=req.body||{};
    const reference=b.quoteReference===undefined?null:text(b.quoteReference,120);
    if (!keysOnly(b,["quoteReference","lineItems"]) || (b.quoteReference!==undefined&&!reference)
      || !Array.isArray(b.lineItems) || b.lineItems.length<1 || b.lineItems.length>100) {
      throw new HttpError(400,"invalid_purchase_quote");
    }
    let total=0;
    const items=b.lineItems.map((x,i)=>{
      if (!x || typeof x!=="object" || Array.isArray(x) || !keysOnly(x,["description","quantityMilli","unitPriceCents","lineTotalCents"])) {
        throw new HttpError(400,"invalid_purchase_quote");
      }
      const description=text(x.description,240), q=x.quantityMilli, unit=x.unitPriceCents, line=x.lineTotalCents;
      if (!description || !Number.isSafeInteger(q) || q<1 || q>1_000_000_000
        || !Number.isSafeInteger(unit) || unit<1 || unit>1_000_000_000_000
        || !Number.isSafeInteger(line) || line<1 || line>1_000_000_000_000
        || BigInt(line)!==(BigInt(q)*BigInt(unit)+500n)/1000n) throw new HttpError(400,"invalid_purchase_quote");
      total+=line;
      if (!Number.isSafeInteger(total)) throw new HttpError(400,"invalid_purchase_quote");
      return {lineNumber:i+1,description,quantityMilli:q,unitPriceCents:unit,lineTotalCents:line};
    });
    const p=await one(c,`SELECT p.id,p.amount_cents,p.currency,p.vendor_name,l.vendor_id,a.status AS control_status
      FROM purchase_requests p JOIN financial_control_actions a
        ON a.district_id=p.district_id AND a.id=p.financial_control_id
      LEFT JOIN purchase_request_vendor_links l ON l.district_id=p.district_id AND l.request_id=p.id
      WHERE p.id=$1`,[req.params.id]);
    if(!p) throw new HttpError(404,"purchase_request_not_found");
    if(!p.vendor_id) throw new HttpError(409,"purchase_vendor_required");
    if(p.control_status!=="submitted") throw new HttpError(409,"purchase_quote_requires_submitted_request");
    if(total!==Number(p.amount_cents)) throw new HttpError(409,"purchase_quote_total_mismatch");
    const quoteId=randomUUID();
    await one(c,`INSERT INTO purchase_request_quotes(id,district_id,request_id,vendor_id,quote_reference,quote_total_cents,currency)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [quoteId,req.actor.districtId,p.id,p.vendor_id,reference,total,p.currency]);
    for(const item of items) await c.query(`INSERT INTO purchase_request_quote_items
      (quote_id,line_number,description,quantity_milli,unit_price_cents,line_total_cents)
      VALUES($1,$2,$3,$4,$5,$6)`,
      [quoteId,item.lineNumber,item.description,item.quantityMilli,item.unitPriceCents,item.lineTotalCents]);
    await audit(c,req,"create","purchase_request_quote",quoteId,`request_id=${p.id};line_count=${items.length};total_cents=${total}`);
    return {id:quoteId,requestId:p.id,vendorId:p.vendor_id,quoteReference:reference,
      quoteTotalCents:total,currency:p.currency,lineItems:items};
  },201));
}
