import rateLimit from "express-rate-limit";
import { requireCsrf, requireSession } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, cleanText, HttpError, keysOnly, one, rows, sendError, validId } from "./role-app-util.js";

const role = req => req.actor.membershipRole || req.actor.role;
const year = v => typeof v === "string" && /^\d{4}-\d{2}$/.test(v)
  && (+v.slice(0, 4) + 1) % 100 === +v.slice(5);
const date = v => typeof v === "string" && /^(?!0000)\d{4}-\d\d-\d\d$/.test(v)
  && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const money = v => Number.isSafeInteger(v) && v > 0 && v <= 1e12;
const draft = b => keysOnly(b, ["schoolId", "grantCode", "title", "grantorName", "fiscalYear", "awardedCents",
  "currency", "startsOn", "endsOn", "reportingDueOn", "notes"])
  && (b.schoolId == null || validId(b.schoolId)) && cleanText(b.grantCode, 80) && cleanText(b.title, 200)
  && cleanText(b.grantorName, 200) && year(b.fiscalYear) && money(b.awardedCents)
  && (b.currency === undefined || (typeof b.currency === "string" && /^[A-Z]{3}$/.test(b.currency)))
  && date(b.startsOn) && date(b.endsOn) && b.endsOn >= b.startsOn
  && (b.reportingDueOn == null || date(b.reportingDueOn)) && (b.notes == null || cleanText(b.notes, 2000, 0));
const expenditure = b => keysOnly(b, ["amountCents", "purpose", "category", "financialActionId"])
  && money(b.amountCents) && cleanText(b.purpose, 500) && cleanText(b.category, 80)
  && (b.financialActionId == null || validId(b.financialActionId));
const empty = b => keysOnly(b ?? {}, []);

function award(g) {
  return {
    id: g.id, schoolId: g.school_id ?? undefined, grantCode: g.grant_code, title: g.title,
    grantorName: g.grantor_name, fiscalYear: g.fiscal_year, currency: g.currency, status: g.status,
    awardedCents: Number(g.awarded_cents), spentCents: Number(g.spent_cents),
    remainingCents: g.awarded_cents - g.spent_cents, startsOn: g.starts_on, endsOn: g.ends_on,
    reportingDueOn: g.reporting_due_on ?? undefined, notes: g.notes ?? undefined,
    createdBy: g.created_by, createdAt: g.created_at, updatedAt: g.updated_at,
    approvedBy: g.approved_by ?? undefined, approvedAt: g.approved_at ?? undefined,
    closedBy: g.closed_by ?? undefined, closedAt: g.closed_at ?? undefined
  };
}
const expense = e => ({
  id: e.id, grantId: e.grant_id, amountCents: Number(e.amount_cents), purpose: e.purpose,
  category: e.category, financialActionId: e.financial_action_id ?? undefined,
  recordedBy: e.recorded_by, createdAt: e.created_at
});

async function findGrant(c, id) {
  const g = await one(c, "SELECT * FROM grant_awards WHERE id=$1", [id]);
  if (!g) throw new HttpError(404, "grant_not_found");
  return g;
}

export function registerGrantRoutes(app) {
  const base = "/api/finance/grants";
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `grants:${req.actor.userId}` });
  const run = (status, validate, fn) => async (req, res, next) => {
    try {
      if (!["superintendent", "principal", "vice_principal"].includes(role(req))
        || (role(req) === "superintendent" && req.actor.schoolId)) throw new HttpError(403, "grant_forbidden");
      if ((req.params.id !== undefined && !validId(req.params.id)) || (validate && !validate(req.body))) {
        throw new HttpError(400, "invalid_grant_request");
      }
      const data = await withTenantTransaction(req.actor, c => fn(c, req));
      res.setHeader("Cache-Control", "no-store");
      res.status(status).json({ data });
    } catch (e) {
      if (["23505", "23514"].includes(e.code)) return res.status(409).json({ error: "grant_conflict" });
      if (e.code === "23503") return res.status(404).json({ error: "grant_reference_not_found" });
      return sendError(res, next, e);
    }
  };

  app.get(base, requireSession, limiter, run(200, null, async (c, req) => {
    const { school_id, fiscal_year, status } = req.query;
    if (!Object.keys(req.query).every(k => ["school_id", "fiscal_year", "status"].includes(k))
      || (school_id !== undefined && !validId(school_id)) || (fiscal_year !== undefined && !year(fiscal_year))
      || (status !== undefined && !["draft", "active", "closed"].includes(status))) {
      throw new HttpError(400, "invalid_grant_query");
    }
    return (await rows(c, `SELECT * FROM grant_awards WHERE district_id=eduos_ctx_district()
      AND ($1::uuid IS NULL OR school_id=$1) AND ($2::text IS NULL OR fiscal_year=$2)
      AND ($3::text IS NULL OR status=$3) ORDER BY created_at DESC,id`, [school_id, fiscal_year, status])).map(award);
  }));

  app.get(`${base}/:id`, requireSession, limiter, run(200, null, async (c, req) => {
    const g = await one(c, `SELECT g.*, ARRAY(SELECT row_to_json(e) FROM grant_expenditures e
      WHERE e.district_id=g.district_id AND e.grant_id=g.id ORDER BY e.created_at,e.id) AS expenditures
      FROM grant_awards g WHERE g.id=$1`, [req.params.id]);
    if (!g) throw new HttpError(404, "grant_not_found");
    return { ...award(g), expenditures: g.expenditures.map(expense) };
  }));

  app.post(base, requireSession, limiter, requireCsrf, run(201, draft, async (c, req) => {
    const b = req.body;
    if (role(req) !== "superintendent" && (role(req) !== "principal" || !b.schoolId || b.schoolId !== req.actor.schoolId)) {
      throw new HttpError(403, "grant_forbidden");
    }
    const g = await one(c, `INSERT INTO grant_awards(school_id,grant_code,title,grantor_name,fiscal_year,
      awarded_cents,currency,starts_on,ends_on,reporting_due_on,notes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [b.schoolId, b.grantCode.trim(), b.title.trim(), b.grantorName.trim(), b.fiscalYear, b.awardedCents,
      b.currency ?? "USD", b.startsOn, b.endsOn, b.reportingDueOn, b.notes?.trim()]);
    await audit(c, req, "grant_create", "grant_award", g.id);
    return award(g);
  }));

  const decide = status => run(200, empty, async (c, req) => {
    if (role(req) !== "superintendent") throw new HttpError(403, "grant_forbidden");
    const g = await findGrant(c, req.params.id);
    if (status === "active" && g.created_by === req.actor.userId) throw new HttpError(403, "grant_self_approval");
    const updated = await one(c, "UPDATE grant_awards SET status=$2 WHERE id=$1 RETURNING *", [g.id, status]);
    if (!updated) throw new HttpError(403, "grant_forbidden");
    await audit(c, req, status === "active" ? "grant_activate" : "grant_close", "grant_award", g.id);
    return award(updated);
  });
  app.post(`${base}/:id/activate`, requireSession, limiter, requireCsrf, decide("active"));
  app.post(`${base}/:id/close`, requireSession, limiter, requireCsrf, decide("closed"));

  app.post(`${base}/:id/expenditures`, requireSession, limiter, requireCsrf, run(201, expenditure, async (c, req) => {
    const g = await findGrant(c, req.params.id);
    const b = req.body;
    if (g.status !== "active" || b.amountCents > g.awarded_cents - g.spent_cents) throw new HttpError(409, "grant_conflict");
    const e = await one(c, `INSERT INTO grant_expenditures(grant_id,amount_cents,purpose,category,financial_action_id)
      VALUES ($1,$2,$3,$4,$5) RETURNING *`, [g.id, b.amountCents, b.purpose.trim(), b.category.trim(), b.financialActionId]);
    await audit(c, req, "grant_expenditure_record", "grant_expenditure", e.id);
    return expense(e);
  }));
}
