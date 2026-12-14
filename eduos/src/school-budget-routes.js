// FIN-02: per-school fiscal-year budgets. The database owns the lifecycle,
// separation of duties and the approved-budget line lock; these routes add the
// session, CSRF, role and input checks and a small read model.
import rateLimit from "express-rate-limit";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, HttpError, keysOnly, one, rows, validId } from "./role-app-util.js";
import { csv } from "./sports-sharing.js";

const FINANCE_ROLES = new Set(["superintendent", "principal", "vice_principal"]);
const actorRole = req => req.actor?.membershipRole || req.actor?.role;
const needFinance = req => { if (!FINANCE_ROLES.has(actorRole(req))) throw new HttpError(403, "school_budget_role_required"); };
const needApprover = req => {
  if (actorRole(req) !== "superintendent" || req.actor?.schoolId) throw new HttpError(403, "school_budget_approver_required");
};
// OPS-15: the district rollup is district-wide only. A superintendent scoped
// to one school reads that school's budgets, not the district's money.
const needDistrictReport = req => {
  if (actorRole(req) !== "superintendent" || req.actor?.schoolId) throw new HttpError(403, "district_budget_report_role_required");
};
const validFiscalYear = value => {
  if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}$/.test(value)) return false;
  return Number(value.slice(5)) === (Number(value.slice(0, 4)) + 1) % 100;
};
const validCategory = value => typeof value === "string"
  && /^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/.test(value.trim()) && value.trim().length <= 80;
const validDescription = value => typeof value === "string" && value.trim().length >= 1 && value.trim().length <= 500;
const validAmount = value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000_000;
const omitNull = value => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null));

const budgetView = b => omitNull({
  id: b.id, schoolId: b.school_id, fiscalYear: b.fiscal_year, status: b.status,
  preparedBy: b.prepared_by, preparedAt: b.prepared_at,
  submittedBy: b.submitted_by, submittedAt: b.submitted_at,
  decidedBy: b.decided_by, decidedAt: b.decided_at, decisionReason: b.decision_reason,
  totalCents: b.total_cents == null ? null : Number(b.total_cents),
  lineCount: b.line_count == null ? null : Number(b.line_count)
});
const lineView = l => ({
  id: l.id, lineNo: l.line_no, category: l.category, description: l.description,
  amountCents: Number(l.amount_cents), createdBy: l.created_by, createdAt: l.created_at
});
const BUDGET_SELECT = `SELECT b.*, coalesce(sum(l.amount_cents), 0) AS total_cents, count(l.id) AS line_count
  FROM school_budgets b LEFT JOIN school_budget_lines l ON l.budget_id = b.id AND l.district_id = b.district_id`;

// OPS-15 slice 1: money and school-level totals for one fiscal year, read only.
// Only APPROVED budgets count as budgeted; a commitment or an invoice counts
// while its own FIN-13 action is neither rejected nor cancelled, the same rule
// eduos_purchase_budget_committed and eduos_purchase_order_invoiced use.
// Forced RLS already limits every row to the caller's district and to the roles
// that may read it, so there is no migration and no SECURITY DEFINER function.
const DISTRICT_REPORT_SELECT = `SELECT s.id AS school_id, s.name AS school_name,
    coalesce((SELECT sum(l.amount_cents) FROM school_budgets b
      JOIN school_budget_lines l ON l.district_id = b.district_id AND l.budget_id = b.id
      WHERE b.district_id = s.district_id AND b.school_id = s.id
        AND b.fiscal_year = $1 AND b.status = 'approved'), 0) AS budgeted_cents,
    coalesce((SELECT sum(p.amount_cents) FROM purchase_request_budget_lines l
      JOIN school_budget_lines bl ON bl.district_id = l.district_id AND bl.id = l.budget_line_id
      JOIN school_budgets b ON b.district_id = bl.district_id AND b.id = bl.budget_id
      JOIN purchase_requests p ON p.district_id = l.district_id AND p.id = l.request_id
      JOIN financial_control_actions a ON a.district_id = p.district_id AND a.id = p.financial_control_id
      WHERE l.district_id = s.district_id AND b.school_id = s.id
        AND b.fiscal_year = $1 AND b.status = 'approved'
        AND a.status NOT IN ('rejected', 'cancelled')), 0) AS committed_cents,
    coalesce((SELECT sum(iv.amount_cents) FROM purchase_request_budget_lines l
      JOIN school_budget_lines bl ON bl.district_id = l.district_id AND bl.id = l.budget_line_id
      JOIN school_budgets b ON b.district_id = bl.district_id AND b.id = bl.budget_id
      JOIN purchase_requests p ON p.district_id = l.district_id AND p.id = l.request_id
      JOIN purchase_orders o ON o.district_id = p.district_id AND o.request_id = p.id
      JOIN purchase_order_invoices iv ON iv.district_id = o.district_id AND iv.purchase_order_id = o.id
      JOIN financial_control_actions a ON a.district_id = iv.district_id AND a.id = iv.financial_control_id
      WHERE l.district_id = s.district_id AND b.school_id = s.id
        AND b.fiscal_year = $1 AND b.status = 'approved'
        AND a.status NOT IN ('rejected', 'cancelled')), 0) AS invoiced_cents,
    coalesce(st.draft_count, 0) AS draft_count, coalesce(st.submitted_count, 0) AS submitted_count,
    coalesce(st.approved_count, 0) AS approved_count, coalesce(st.returned_count, 0) AS returned_count
  FROM schools s
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE b.status = 'draft') AS draft_count,
           count(*) FILTER (WHERE b.status = 'submitted') AS submitted_count,
           count(*) FILTER (WHERE b.status = 'approved') AS approved_count,
           count(*) FILTER (WHERE b.status = 'returned') AS returned_count
      FROM school_budgets b
     WHERE b.district_id = s.district_id AND b.school_id = s.id AND b.fiscal_year = $1
  ) st ON true
  WHERE s.district_id = $2
  ORDER BY s.name, s.id`;

// FIN-05 slice 2: open accounts-payable invoices age from received_at to asOf.
// An invoice is open while its FIN-13 vendor_payment action is submitted or
// approved; executed, reconciled, rejected and cancelled actions are not open.
// Buckets are current 0-30 days, 31-60, 61-90, and over 90. Forced RLS already
// limits every row to the caller's district and finance role (and to their own
// school for a principal or vice principal), so this read needs no migration.
const validAsOf = value => typeof value === "string" && /^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
const agingBucket = ageDays => ageDays <= 30 ? "current" : ageDays <= 60 ? "days31To60"
  : ageDays <= 90 ? "days61To90" : "over90";
const emptyAging = () => ({ currentCents: 0, days31To60Cents: 0, days61To90Cents: 0, over90Cents: 0,
  totalCents: 0, invoiceCount: 0 });
// db/322 and db/294 allow any [A-Z]{3} currency that travels with the request,
// so cents of different currencies never add up: every aggregate is a map of
// currency to its own aging totals.
const addAging = (totals, bucket, amountCents, currency) => {
  const target = totals[currency] || (totals[currency] = emptyAging());
  target[`${bucket}Cents`] += amountCents;
  target.totalCents += amountCents;
  target.invoiceCount += 1;
};
const totalsText = totals => Object.entries(totals)
  .map(([currency, t]) => `${currency}:${t.totalCents}`).join("+") || "none";
// shortcut: the JSON invoice list stops at 200 rows, the bound the other
// finance list routes use; totals, vendors, schools and the CSV export still
// cover every open invoice. Upgrade to paging when a screen must walk past 200
// rows (owner keeps screens and paging).
const INVOICE_LIST_LIMIT = 200;
// The received date is the district's own day, from the same zone lookup
// eduos_district_today uses (db/213_district_place.sql): the district's place
// row, UTC until the district sets one. An invoice whose district-local day is
// after asOf is not in the report, so a historical asOf shows no negative age.
const AGING_SELECT = `SELECT i.id AS invoice_id, i.invoice_number, i.amount_cents, i.currency,
    i.received_at, o.id AS purchase_order_id, o.order_number, o.vendor_id, v.name AS vendor_name,
    p.school_id, s.name AS school_name, a.status AS payment_status,
    ($1::date - (i.received_at AT TIME ZONE z.time_zone)::date) AS age_days
  FROM purchase_order_invoices i
  JOIN financial_control_actions a ON a.district_id = i.district_id AND a.id = i.financial_control_id
  JOIN purchase_orders o ON o.district_id = i.district_id AND o.id = i.purchase_order_id
  JOIN purchase_requests p ON p.district_id = o.district_id AND p.id = o.request_id
  LEFT JOIN procurement_vendors v ON v.district_id = o.district_id AND v.id = o.vendor_id
  LEFT JOIN schools s ON s.district_id = p.district_id AND s.id = p.school_id
  CROSS JOIN (SELECT coalesce((SELECT dp.time_zone FROM district_place dp
      WHERE dp.district_id = eduos_ctx_district()), 'UTC') AS time_zone) z
  WHERE a.status IN ('submitted', 'approved')
    AND (i.received_at AT TIME ZONE z.time_zone)::date <= $1::date
  ORDER BY i.received_at, i.id`;

async function agingAsOf(client, req, value) {
  if (value !== undefined) {
    if (!validAsOf(value)) throw new HttpError(400, "invalid_accounts_payable_aging_query");
    return value;
  }
  return (await one(client, "SELECT to_char(eduos_district_today($1), 'YYYY-MM-DD') AS today",
    [req.actor.districtId])).today;
}

async function agingReport(client, asOf) {
  const totals = {}, vendors = new Map(), schools = new Map();
  const invoices = (await rows(client, AGING_SELECT, [asOf])).map(r => {
    const amountCents = Number(r.amount_cents), ageDays = Number(r.age_days);
    const bucket = agingBucket(ageDays);
    addAging(totals, bucket, amountCents, r.currency);
    const vendor = vendors.get(r.vendor_id)
      || { vendorId: r.vendor_id, ...(r.vendor_name ? { vendorName: r.vendor_name } : {}), totals: {} };
    addAging(vendor.totals, bucket, amountCents, r.currency); vendors.set(r.vendor_id, vendor);
    const schoolKey = r.school_id || "district", school = schools.get(schoolKey)
      || { schoolId: r.school_id, ...(r.school_name ? { schoolName: r.school_name } : {}), totals: {} };
    addAging(school.totals, bucket, amountCents, r.currency); schools.set(schoolKey, school);
    return { invoiceId: r.invoice_id, invoiceNumber: r.invoice_number,
      purchaseOrderId: r.purchase_order_id, purchaseOrderNumber: r.order_number,
      vendorId: r.vendor_id, ...(r.vendor_name ? { vendorName: r.vendor_name } : {}),
      schoolId: r.school_id, ...(r.school_name ? { schoolName: r.school_name } : {}),
      amountCents, currency: r.currency, receivedAt: r.received_at, ageDays, bucket,
      paymentStatus: r.payment_status };
  });
  return { asOf, totals,
    vendors: [...vendors.values()].sort((a, b) => (a.vendorName || "").localeCompare(b.vendorName || "", "en")
      || a.vendorId.localeCompare(b.vendorId, "en")),
    schools: [...schools.values()].sort((a, b) => (a.schoolName || "").localeCompare(b.schoolName || "", "en")
      || String(a.schoolId || "").localeCompare(String(b.schoolId || ""), "en")),
    invoices };
}

async function budgetDetail(client, id) {
  const b = await one(client, `${BUDGET_SELECT}
    WHERE b.id = $1 AND b.district_id = eduos_ctx_district() GROUP BY b.id`, [id]);
  if (!b) throw new HttpError(404, "school_budget_not_found");
  const lines = await rows(client, `SELECT * FROM school_budget_lines
    WHERE district_id = eduos_ctx_district() AND budget_id = $1 ORDER BY line_no`, [id]);
  return { ...budgetView(b), lines: lines.map(lineView) };
}

function lineInput(body, withLineNo) {
  const keys = withLineNo ? ["lineNo", "category", "description", "amountCents"] : ["category", "description", "amountCents"];
  if (!keysOnly(body, keys) || !validCategory(body.category) || !validDescription(body.description)
    || !validAmount(body.amountCents) || (withLineNo && (!Number.isSafeInteger(body.lineNo) || body.lineNo < 1 || body.lineNo > 9999))) {
    throw new HttpError(400, "invalid_school_budget_line");
  }
  return body;
}

export function registerSchoolBudgetRoutes(app) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `school-budget:${req.actor?.userId}` });
  const handleError = (res, next, e) => {
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.code, ...e.extra });
    if (e?.code === "42501") return res.status(403).json({ error: "school_budget_forbidden" });
    if (e?.code === "22023") return res.status(400).json({ error: "invalid_school_budget_request" });
    if (e?.code === "23503") return res.status(404).json({ error: "school_budget_not_found" });
    if (e?.code === "23505" || e?.code === "23514") return res.status(409).json({ error: "school_budget_conflict" });
    return next(e);
  };
  const run = (status, fn, gate = needFinance) => async (req, res, next) => {
    try {
      gate(req);
      if (Object.values(req.params).some(id => !validId(id))) throw new HttpError(400, "invalid_id");
      const data = await withTenantTransaction(req.actor, client => fn(client, req, res));
      res.setHeader("Cache-Control", "no-store");
      if (status != null) res.status(status);
      res.json({ data });
    } catch (e) { return handleError(res, next, e); }
  };
  const runCsv = (fn, gate = needFinance) => async (req, res, next) => {
    try {
      gate(req);
      if (Object.values(req.params).some(id => !validId(id))) throw new HttpError(400, "invalid_id");
      const out = await withTenantTransaction(req.actor, client => fn(client, req));
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="ap-aging-${out.asOf}.csv"`);
      res.send(out.body);
    } catch (e) { return handleError(res, next, e); }
  };
  const base = "/api/finance/school-budgets";

  app.get(base, requireSession, limiter, run(200, async (client, req) => {
    const { schoolId, fiscalYear } = req.query;
    if ((schoolId !== undefined && !validId(schoolId)) || (fiscalYear !== undefined && !validFiscalYear(fiscalYear))) {
      throw new HttpError(400, "invalid_school_budget_query");
    }
    const budgets = await rows(client, `${BUDGET_SELECT}
      WHERE b.district_id = eduos_ctx_district()
        AND ($1::uuid IS NULL OR b.school_id = $1) AND ($2::text IS NULL OR b.fiscal_year = $2)
      GROUP BY b.id ORDER BY b.fiscal_year DESC, b.school_id LIMIT 200`,
    [schoolId ?? null, fiscalYear ?? null]);
    return budgets.map(budgetView);
  }));

  app.get(`${base}/:id`, requireSession, limiter, run(200, async (client, req) => budgetDetail(client, req.params.id)));

  // FIN-04: committed and remaining cents on any visible budget line, for the
  // same readers who can see the budget. Rejected and cancelled purchases free
  // their amount; FIN-13 stays the approval lifecycle.
  app.get(`${base}/:id/lines/:lineId/availability`, requireSession, limiter, run(200, async (client, req) => {
    const l = await one(client, `SELECT id, amount_cents FROM school_budget_lines
      WHERE district_id = eduos_ctx_district() AND budget_id = $1 AND id = $2`, [req.params.id, req.params.lineId]);
    if (!l) throw new HttpError(404, "school_budget_line_not_found");
    const committed = await one(client, "SELECT eduos_purchase_budget_committed($1) AS committed", [l.id]);
    const committedCents = Number(committed.committed);
    return { budgetLineId: l.id, amountCents: Number(l.amount_cents),
      committedCents, remainingCents: Number(l.amount_cents) - committedCents };
  }));

  // OPS-15 slice 1: the district-wide financial rollup. Read only, money and
  // school totals, no learner rows and no per-person counts.
  app.get("/api/finance/district-budget-report", requireSession, limiter, run(200, async (client, req) => {
    const { fiscalYear } = req.query;
    if (!validFiscalYear(fiscalYear)) throw new HttpError(400, "invalid_district_budget_report_query");
    const list = await rows(client, DISTRICT_REPORT_SELECT, [fiscalYear, req.actor.districtId]);
    const schools = list.map(r => {
      const budgetedCents = Number(r.budgeted_cents), committedCents = Number(r.committed_cents);
      return { schoolId: r.school_id, schoolName: r.school_name, budgetedCents, committedCents,
        invoicedCents: Number(r.invoiced_cents), remainingCents: budgetedCents - committedCents,
        budgetStatusCounts: { draft: Number(r.draft_count), submitted: Number(r.submitted_count),
          approved: Number(r.approved_count), returned: Number(r.returned_count) } };
    });
    const sum = key => schools.reduce((total, school) => total + school[key], 0);
    await audit(client, req, "read", "district_budget_report", null, `fiscal_year=${fiscalYear}`);
    return { fiscalYear, schools, districtTotal: {
      budgetedCents: sum("budgetedCents"), committedCents: sum("committedCents"),
      invoicedCents: sum("invoicedCents"),
      remainingCents: sum("budgetedCents") - sum("committedCents") } };
  }, needDistrictReport));

  // FIN-05 slice 2: the open-invoice aging report and its CSV download. Money
  // and vendor/school labels only; no learner or recorder data. The role gate
  // runs before the transaction, so a non-finance caller never reaches the data.
  app.get("/api/finance/accounts-payable/aging", requireSession, limiter, run(200, async (client, req) => {
    const asOf = await agingAsOf(client, req, req.query.asOf);
    const report = await agingReport(client, asOf);
    await audit(client, req, "read", "accounts_payable_aging", null,
      `as_of=${asOf};invoice_count=${report.invoices.length};totals=${totalsText(report.totals)}`);
    return { ...report, invoices: report.invoices.slice(0, INVOICE_LIST_LIMIT),
      invoicesTruncated: report.invoices.length > INVOICE_LIST_LIMIT };
  }));
  app.get("/api/finance/accounts-payable/aging.csv", requireSession, limiter, runCsv(async (client, req) => {
    const asOf = await agingAsOf(client, req, req.query.asOf);
    const report = await agingReport(client, asOf);
    await audit(client, req, "export", "accounts_payable_aging", null,
      `as_of=${asOf};invoice_count=${report.invoices.length};totals=${totalsText(report.totals)}`);
    const body = csv(["invoiceId", "invoiceNumber", "purchaseOrderNumber", "vendorName", "schoolName",
      "amountCents", "currency", "receivedAt", "ageDays", "bucket", "paymentStatus", "asOf"],
    report.invoices.map(i => [i.invoiceId, i.invoiceNumber, i.purchaseOrderNumber, i.vendorName ?? "",
      i.schoolName ?? "", i.amountCents, i.currency,
      i.receivedAt instanceof Date ? i.receivedAt.toISOString() : i.receivedAt,
      i.ageDays, i.bucket, i.paymentStatus, asOf]));
    return { asOf, body };
  }));

  app.post(base, requireSession, limiter, requireCsrf, run(null, async (client, req, res) => {
    const body = req.body || {};
    if (!keysOnly(body, ["schoolId", "fiscalYear"]) || !validId(body.schoolId) || !validFiscalYear(body.fiscalYear)) {
      throw new HttpError(400, "invalid_school_budget");
    }
    const r = await one(client, "SELECT (r.budget).*, r.created FROM eduos_school_budget_create($1, $2) r", [body.schoolId, body.fiscalYear]);
    if (r.created) await audit(client, req, "school_budget_create", "school_budget", r.id);
    res.status(r.created ? 201 : 200);
    return budgetDetail(client, r.id);
  }));

  app.post(`${base}/:id/lines`, requireSession, limiter, requireCsrf, run(201, async (client, req) => {
    const body = lineInput(req.body || {}, true);
    const l = await one(client, "SELECT * FROM eduos_school_budget_add_line($1, $2, $3, $4, $5)",
      [req.params.id, body.lineNo, body.category, body.description, body.amountCents]);
    await audit(client, req, "school_budget_line_add", "school_budget", req.params.id);
    return lineView(l);
  }));

  app.patch(`${base}/:id/lines/:lineId`, requireSession, limiter, requireCsrf, run(200, async (client, req) => {
    const body = lineInput(req.body || {}, false);
    const l = await one(client, "SELECT * FROM eduos_school_budget_update_line($1, $2, $3, $4, $5)",
      [req.params.id, req.params.lineId, body.category, body.description, body.amountCents]);
    await audit(client, req, "school_budget_line_update", "school_budget", req.params.id);
    return lineView(l);
  }));

  app.delete(`${base}/:id/lines/:lineId`, requireSession, limiter, requireCsrf, run(200, async (client, req) => {
    await one(client, "SELECT eduos_school_budget_delete_line($1, $2)", [req.params.id, req.params.lineId]);
    await audit(client, req, "school_budget_line_delete", "school_budget", req.params.id);
    return { id: req.params.lineId, deleted: true };
  }));

  app.post(`${base}/:id/submit`, requireSession, limiter, requireCsrf, run(200, async (client, req) => {
    if (!keysOnly(req.body || {}, [])) throw new HttpError(400, "invalid_school_budget_submit");
    const b = await one(client, "SELECT * FROM eduos_school_budget_submit($1)", [req.params.id]);
    await audit(client, req, "school_budget_submit", "school_budget", b.id);
    return budgetDetail(client, b.id);
  }));

  app.post(`${base}/:id/decision`, requireSession, limiter, requireCsrf, run(200, async (client, req) => {
    const body = req.body || {};
    if (!keysOnly(body, ["approve", "reason"]) || typeof body.approve !== "boolean"
      || (body.reason != null && (typeof body.reason !== "string" || body.reason.length > 500))) {
      throw new HttpError(400, "invalid_school_budget_decision");
    }
    const b = await one(client, "SELECT * FROM eduos_school_budget_decide($1, $2, $3)",
      [req.params.id, body.approve, body.reason ?? null]);
    await audit(client, req, body.approve ? "school_budget_approve" : "school_budget_return", "school_budget", b.id);
    return budgetDetail(client, b.id);
  }, needApprover));
}
