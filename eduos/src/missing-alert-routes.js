// OPS-11 slice 3b: reading the missing-child alerts and the parent's reply
// (db/257; the job that opens and sends them is src/missing-child.js).
//
//   GET  /api/activities/:id/missing-alerts   today's alerts for this activity (the activity's staff and the school's leads)
//   GET  /api/activity-alerts                 a parent's own children's alerts today
//   POST /api/activity-alerts/:id/reply       {status: with_me | on_the_way | unknown_whereabouts}  (a parent, for their own child)
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, sendError } from "./role-app-util.js";
import { rollable } from "./day-roll-routes.js";

const REPLIES = ["with_me", "on_the_way", "unknown_whereabouts"];

export function registerMissingAlertRoutes(app) {
  // Per account, after requireSession (test/limiter-order.test.js).
  const limit = rateLimit({ windowMs: 60000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `missingalert:${req.actor?.userId}` });

  app.get("/api/activities/:id/missing-alerts", requireSession, async (req, res, next) => {
    const a = req.actor;
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_activity_id" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const act = await rollable(c, a, req.params.id);
        const list = await rows(c, `SELECT m.id, m.student_id, s.display_name AS name, m.notified_at, m.parent_status, m.parent_replied_at, m.escalated_at
          FROM activity_missing_alerts m JOIN students s ON s.id=m.student_id
          WHERE m.activity_id=$1 AND m.alert_date=$2::date ORDER BY s.display_name LIMIT 1000`, [act.id, act.today]);
        await audit(c, req, "read", "activity_missing_alerts", act.id, `count=${list.length}`);
        return { date: act.today, alerts: list.map(m => ({ id: m.id, studentId: m.student_id, name: m.name,
          ...(m.notified_at && { notifiedAt: m.notified_at }), ...(m.parent_status && { parentStatus: m.parent_status, parentRepliedAt: m.parent_replied_at }),
          ...(m.escalated_at && { escalatedAt: m.escalated_at }) })) };
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/activity-alerts", requireSession, async (req, res, next) => {
    const a = req.actor;
    if (a.role !== "parent") return res.status(403).json({ error: "parents_only" });
    try {
      const data = await withTenantTransaction(a, async c => {
        const list = await rows(c, `SELECT m.id, s.display_name AS name, x.title, m.parent_status FROM activity_missing_alerts m
          JOIN students s ON s.id=m.student_id JOIN school_activities x ON x.id=m.activity_id
          WHERE m.notified_at IS NOT NULL AND m.alert_date=eduos_school_today(m.school_id) ORDER BY m.opened_at LIMIT 100`);
        return list.map(m => ({ id: m.id, studentName: m.name, activityTitle: m.title, ...(m.parent_status && { parentStatus: m.parent_status }) }));
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/activity-alerts/:id/reply", requireSession, limit, requireCsrf, async (req, res, next) => {
    const a = req.actor;
    if (a.role !== "parent") return res.status(403).json({ error: "parents_only" });
    if (!validId(req.params.id) || Object.keys(req.body || {}).length !== 1 || !REPLIES.includes(req.body?.status)) return res.status(400).json({ error: "invalid_reply" });
    try {
      const data = await withTenantTransaction(a, async c => {
        // The policy lets only the child's own parent see or change the row.
        const done = await one(c, "UPDATE activity_missing_alerts SET parent_status=$2 WHERE id=$1 AND notified_at IS NOT NULL RETURNING id", [req.params.id, req.body.status]);
        if (!done) return null;
        await audit(c, req, "reply", "activity_missing_alerts", done.id, `status=${req.body.status}`);
        return { id: done.id, status: req.body.status };
      });
      if (!data) return res.status(404).json({ error: "alert_not_found" });
      res.json({ data });
    } catch (e) {
      if (e?.code === "23514") return res.status(409).json({ error: "alert_not_today" });
      sendError(res, next, e);
    }
  });
}
