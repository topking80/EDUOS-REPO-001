// OPS-11 slice 2b: fees and waivers for programs and field trips (owner
// decision, 6 December: each district and school decides whether an activity
// charges a fee and how it is waived). The fee is set by the school's principal
// or vice principal or the superintendent; a waiver is for one child, up to the
// fee, with a coded reason. Records only: no money is collected here. db/258
// holds the same rules.
//
//   GET  /api/programs/:id/fee                 the fee (anyone at the school); 404 until one is set
//   PUT  /api/programs/:id/fee                 {amountCents}  (leads; 0 = no fee)
//   GET  /api/programs/:id/waivers             leads: all; a parent: their own children's. Each with the fee and what is owed
//   POST /api/programs/:id/waivers             {studentId, waivedCents, reason: financial_need | district_policy | other}  (leads)
//   POST /api/programs/waivers/:id/end         (leads)
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, HttpError, sendError } from "./role-app-util.js";

const REASONS = ["financial_need", "district_policy", "other"];
const lead = a => a.role === "superintendent" || (a.role === "principal" && Boolean(a.schoolId));
const cents = v => Number.isInteger(v) && v >= 0 && v <= 500000;

// The program or trip, if the caller's school (or district) has it.
const find = async (c, a, id) => {
  const act = await one(c, `SELECT a.id, a.school_id FROM school_activities a WHERE a.id=$1 AND a.district_id=$2
    AND a.kind IN ('program','field_trip') AND ($3::uuid IS NULL OR a.school_id=$3)`,
  [id, a.districtId, ["superintendent", "it_admin"].includes(a.role) ? null : a.schoolId]);
  if (!act) throw new HttpError(404, "activity_not_found");
  return act;
};

export function registerProgramFeeRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `programfees:${req.actor?.userId}` });

  app.get("/api/programs/:id/fee", requireSession, async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_activity_id" });
    try {
      const data = await withTenantTransaction(req.actor, async c => {
        const act = await find(c, req.actor, req.params.id);
        const fee = await one(c, "SELECT amount_cents FROM school_program_fees WHERE activity_id=$1", [act.id]);
        if (!fee) throw new HttpError(404, "fee_not_set");
        return { amountCents: fee.amount_cents };
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.put("/api/programs/:id/fee", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id) || Object.keys(req.body || {}).length !== 1 || !cents(req.body?.amountCents)) return res.status(400).json({ error: "invalid_fee" });
    if (!lead(a)) return res.status(403).json({ error: "fee_forbidden" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const act = await find(c, a, req.params.id);
        // UPDATE, then INSERT: an upsert would also need the row to be visible first.
        const done = await c.query("UPDATE school_program_fees SET amount_cents=$2 WHERE activity_id=$1", [act.id, req.body.amountCents]);
        if (!done.rowCount) await c.query("INSERT INTO school_program_fees(activity_id,district_id,school_id,amount_cents,updated_by) VALUES($1,$2,$3,$4,$5)",
          [act.id, a.districtId, act.school_id, req.body.amountCents, a.userId]);
        await audit(c, req, "set", "school_program_fees", act.id, `cents=${req.body.amountCents}`);
        return { amountCents: req.body.amountCents };
      });
      res.json({ data });
    } catch (e) {
      if (e?.code === "23514") return res.status(409).json({ error: "fee_refused" });
      sendError(res, next, e);
    }
  });

  app.get("/api/programs/:id/waivers", requireSession, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_activity_id" });
    if (!lead(a) && a.role !== "parent") return res.status(403).json({ error: "waivers_forbidden" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const act = await find(c, a, req.params.id);
        // The policy limits a parent to their own children's rows.
        const list = await rows(c, `SELECT w.id, w.student_id, s.display_name AS name, w.waived_cents, w.reason, f.amount_cents
          FROM program_fee_waivers w JOIN students s ON s.id=w.student_id JOIN school_program_fees f ON f.activity_id=w.activity_id
          WHERE w.activity_id=$1 AND w.ended_at IS NULL ORDER BY s.display_name LIMIT 1000`, [act.id]);
        await audit(c, req, "read", "program_fee_waivers", act.id, `count=${list.length}`);
        return list.map(w => ({ id: w.id, studentId: w.student_id, name: w.name, waivedCents: w.waived_cents, reason: w.reason,
          feeCents: w.amount_cents, owedCents: Math.max(w.amount_cents - w.waived_cents, 0) }));
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/programs/:id/waivers", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!validId(req.params.id) || Object.keys(b).length !== 3 || !validId(b.studentId) || !cents(b.waivedCents) || b.waivedCents < 1 || !REASONS.includes(b.reason)) return res.status(400).json({ error: "invalid_waiver" });
    if (!lead(a)) return res.status(403).json({ error: "waiver_forbidden" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const act = await find(c, a, req.params.id);
        const w = await one(c, `INSERT INTO program_fee_waivers(district_id,school_id,activity_id,student_id,waived_cents,reason,granted_by)
          VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [a.districtId, act.school_id, act.id, b.studentId, b.waivedCents, b.reason, a.userId]);
        await audit(c, req, "grant", "program_fee_waivers", w.id, `activity=${act.id}`);
        return { id: w.id };
      });
      res.status(201).json({ data });
    } catch (e) {
      // db/258: no fee set, more than the fee, or the child has no request or place.
      if (e?.code === "23514" || e?.code === "23503") return res.status(409).json({ error: "waiver_refused" });
      if (e?.code === "23505") return res.status(409).json({ error: "waiver_exists" });
      sendError(res, next, e);
    }
  });

  app.post("/api/programs/waivers/:id/end", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id) || Object.keys(req.body || {}).length) return res.status(400).json({ error: "invalid_waiver" });
    if (!lead(a)) return res.status(403).json({ error: "waiver_forbidden" });
    try {
      const done = await withTenantTransaction(a, async c => {
        // Another school's waiver is not visible to the caller, so it ends nothing.
        const w = await one(c, "UPDATE program_fee_waivers SET ended_at=now() WHERE id=$1 AND ended_at IS NULL RETURNING id", [req.params.id]);
        if (w) await audit(c, req, "end", "program_fee_waivers", w.id, "ended");
        return w;
      });
      if (!done) return res.status(404).json({ error: "waiver_not_found" });
      res.json({ data: { id: done.id } });
    } catch (e) { sendError(res, next, e); }
  });
}
