// OPS-03: onboarding and offboarding checklists for staff (db/262). The people
// who review a staff account (the district, or the principal for their school's
// staff; never for oneself) open a checklist, tick each fixed item once, and
// close it when every item is done. It records the steps; access is granted and
// removed elsewhere (db/241 access reviews), and two items must agree with it.
//
//   POST /api/employee-checklists                         {userId, kind: onboarding | offboarding}
//   GET  /api/employee-checklists?userId=&open=true       checklists with their items (leads, in scope)
//   POST /api/employee-checklists/:id/items/:key/done     (leads)
//   POST /api/employee-checklists/:id/close               (leads; every item done)
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, sendError } from "./role-app-util.js";

const lead = a => ["superintendent", "it_admin"].includes(a.role) || (a.role === "principal" && Boolean(a.schoolId));
const KEY = /^[a-z_]{3,40}$/;

export function registerEmployeeChecklistRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `checklists:${req.actor?.userId}` });
  const refused = (res, next, e) => {
    if (e?.code === "23514" || e?.code === "23503") return res.status(409).json({ error: "checklist_refused" });
    if (e?.code === "23505") return res.status(409).json({ error: "checklist_exists" });
    sendError(res, next, e);
  };

  app.post("/api/employee-checklists", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor, b = req.body || {};
    if (!lead(a)) return res.status(403).json({ error: "checklists_forbidden" });
    if (Object.keys(b).length !== 2 || !validId(b.userId) || !["onboarding", "offboarding"].includes(b.kind)) return res.status(400).json({ error: "invalid_checklist" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const made = await one(c, "INSERT INTO employee_checklists(district_id,user_id,kind,opened_by) VALUES($1,$2,$3,$4) RETURNING id", [a.districtId, b.userId, b.kind, a.userId]);
        const keys = (await one(c, "SELECT eduos_checklist_item_keys($1) AS k", [b.kind])).k;
        for (const k of keys) await c.query("INSERT INTO employee_checklist_items(district_id,checklist_id,item_key) VALUES($1,$2,$3)", [a.districtId, made.id, k]);
        await audit(c, req, "open", "employee_checklist", made.id, `kind=${b.kind};items=${keys.length}`);
        return { id: made.id, kind: b.kind, items: keys.map(key => ({ key, done: false })) };
      });
      res.status(201).json({ data });
    } catch (e) { refused(res, next, e); }
  });

  app.get("/api/employee-checklists", requireSession, async (req, res, next) => {
    const a = req.actor, { userId, open } = req.query;
    if (!lead(a)) return res.status(403).json({ error: "checklists_forbidden" });
    if ((userId !== undefined && !validId(userId)) || (open !== undefined && open !== "true") || Object.keys(req.query).some(k => !["userId", "open"].includes(k))) return res.status(400).json({ error: "invalid_checklist_query" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const lists = await rows(c, `SELECT id, user_id, kind, opened_at, closed_at FROM employee_checklists
          WHERE district_id=$1 AND ($2::uuid IS NULL OR user_id=$2) AND ($3::boolean IS NOT TRUE OR closed_at IS NULL) ORDER BY opened_at DESC LIMIT 200`, [a.districtId, userId ?? null, open === "true"]);
        const items = lists.length ? await rows(c, "SELECT checklist_id, item_key, done_at FROM employee_checklist_items WHERE checklist_id = ANY($1) ORDER BY item_key", [lists.map(l => l.id)]) : [];
        await audit(c, req, "read", "employee_checklist", null, `count=${lists.length}`);
        return lists.map(l => ({ id: l.id, userId: l.user_id, kind: l.kind, openedAt: l.opened_at, ...(l.closed_at && { closedAt: l.closed_at }),
          items: items.filter(i => i.checklist_id === l.id).map(i => ({ key: i.item_key, done: Boolean(i.done_at) })) }));
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/employee-checklists/:id/items/:key/done", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor;
    if (!lead(a)) return res.status(403).json({ error: "checklists_forbidden" });
    if (!validId(req.params.id) || !KEY.test(req.params.key) || Object.keys(req.body || {}).length) return res.status(400).json({ error: "invalid_checklist_item" });
    try {
      const done = await withTenantTransaction(a, async c => {
        const r = await c.query("UPDATE employee_checklist_items SET done_at = clock_timestamp() WHERE checklist_id=$1 AND item_key=$2 AND done_at IS NULL RETURNING id", [req.params.id, req.params.key]);
        if (r.rowCount) await audit(c, req, "done", "employee_checklist", req.params.id, `item=${req.params.key}`);
        return r.rowCount;
      });
      if (!done) return res.status(404).json({ error: "checklist_item_not_found" });
      res.json({ data: { key: req.params.key, done: true } });
    } catch (e) { refused(res, next, e); }
  });

  app.post("/api/employee-checklists/:id/close", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor;
    if (!lead(a)) return res.status(403).json({ error: "checklists_forbidden" });
    if (!validId(req.params.id) || Object.keys(req.body || {}).length) return res.status(400).json({ error: "invalid_checklist" });
    try {
      const done = await withTenantTransaction(a, async c => {
        const r = await c.query("UPDATE employee_checklists SET closed_at = clock_timestamp() WHERE id=$1 AND closed_at IS NULL RETURNING id", [req.params.id]);
        if (r.rowCount) await audit(c, req, "close", "employee_checklist", req.params.id);
        return r.rowCount;
      });
      if (!done) return res.status(404).json({ error: "checklist_not_found" });
      res.json({ data: { id: req.params.id, closed: true } });
    } catch (e) { refused(res, next, e); }
  });
}
