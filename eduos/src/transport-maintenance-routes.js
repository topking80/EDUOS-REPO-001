// TRN-07: bus maintenance work orders (db/399).
//
//   GET  /api/transport/work-orders             open first, then the record
//   POST /api/transport/work-orders             { routeId, title, detail?, inspectionId? }
//   POST /api/transport/work-orders/:id/close   { status: done|cancelled, resolution }
//
// The school's principal (and vice principal) and the superintendent; RLS holds the same line.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { requirePermission } from "./policy.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, trimmedText, keysOnly, HttpError, sendError } from "./role-app-util.js";

const COLUMNS = `w.id,w.school_id,s.name AS school_name,w.bus_label,w.inspection_id,w.title,w.detail,w.status,w.resolution,w.opened_at,w.closed_at`;

export function registerTransportMaintenanceRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `work-orders:${req.actor?.userId}` });
  const write = [requireSession, limiter, requireCsrf, requirePermission("transport", "manage")];

  app.get("/api/transport/work-orders", requireSession, requirePermission("transport", "manage"), async (req, res, next) => {
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const list = await rows(client, `SELECT ${COLUMNS} FROM transport_work_orders w JOIN schools s ON s.id=w.school_id
          ORDER BY (w.status='open') DESC, coalesce(w.closed_at,w.opened_at) DESC, w.id LIMIT 200`);
        await audit(client, req, "read", "transport_work_orders", null, `count=${list.length}`);
        return list;
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/transport/work-orders", ...write, async (req, res, next) => {
    const b = req.body, title = trimmedText(b?.title, 160), detail = b?.detail == null || b.detail === "" ? null : trimmedText(b.detail, 2000);
    if (!keysOnly(b, ["routeId", "title", "detail", "inspectionId"]) || !validId(b.routeId) || !title || title.length < 2 ||
        (b.detail && !detail) || (b.inspectionId != null && !validId(b.inspectionId)))
      return res.status(400).json({ error: "invalid_work_order" });
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const route = await one(client, "SELECT school_id,bus_label FROM transport_routes WHERE id=$1", [b.routeId]);
        if (!route || (req.actor.role !== "superintendent" && route.school_id !== req.actor.schoolId)) throw new HttpError(404, "route_not_found");
        if (b.inspectionId && !await one(client, "SELECT 1 FROM transport_vehicle_inspections WHERE id=$1 AND school_id=$2 AND bus_label=$3", [b.inspectionId, route.school_id, route.bus_label]))
          throw new HttpError(404, "inspection_not_found");
        const saved = await one(client, `INSERT INTO transport_work_orders(district_id,school_id,bus_label,inspection_id,title,detail,opened_by)
          VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,status`, [req.actor.districtId, route.school_id, route.bus_label, b.inspectionId || null, title, detail, req.actor.userId]);
        await audit(client, req, "open", "transport_work_order", saved.id);
        return saved;
      });
      res.status(201).json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/transport/work-orders/:id/close", ...write, async (req, res, next) => {
    const b = req.body, resolution = trimmedText(b?.resolution, 2000);
    if (!validId(req.params.id) || !keysOnly(b, ["status", "resolution"]) || !["done", "cancelled"].includes(b.status) || !resolution || resolution.length < 2)
      return res.status(400).json({ error: "invalid_work_order_close" });
    try {
      const data = await withTenantTransaction(req.actor, async client => {
        const saved = await one(client, "UPDATE transport_work_orders SET status=$2,resolution=$3 WHERE id=$1 AND status='open' RETURNING id,status", [req.params.id, b.status, resolution]);
        if (!saved) {
          const seen = await one(client, "SELECT 1 FROM transport_work_orders WHERE id=$1", [req.params.id]);
          throw new HttpError(seen ? 409 : 404, seen ? "work_order_closed" : "work_order_not_found");
        }
        await audit(client, req, "close", "transport_work_order", saved.id, `status=${saved.status}`);
        return saved;
      });
      res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });
}
