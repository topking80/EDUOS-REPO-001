// PHOTO-01 slice 1 (db/280, docs/PHOTO-01-PROFILE-PHOTOS-REQUIREMENTS.md): a student's profile photo.
//
//   GET  /api/student-photos/settings             whether the district has turned photos on
//   PUT  /api/student-photos/settings             superintendent: on/off
//   GET/PUT /api/student-photos/restrictions      superintendent (district) or principal (school): hide photos on the roll or the run
//   GET  /api/students/:id/profile-photo          the approved photo, and the pending one for those who may see it
//   POST /api/students/:id/profile-photo/decision a linked guardian approves or rejects the pending photo
//   (upload: POST /api/students/:id/profile-photo, in history-media-routes.js, through the same scan and re-encode;
//    show:   GET /api/history/photos/:assetId)
//
// A photo is shown to a person and never compared with anything: no route here reads image content.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, one, validId, HttpError, sendError } from "./role-app-util.js";
import { historyMedia } from "./history-media-routes.js";

const DECISION_ERRORS = { not_found: 404, no_pending_photo: 409, invalid_decision: 400 };

export function registerStudentPhotoRoutes(app, providers = historyMedia()) {
  const ready = Boolean(providers.storage && providers.scanner);
  // Keyed on the signed-in person, so it sits after requireSession (test/limiter-order.test.js).
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `sp:${req.actor?.userId}` });

  app.get("/api/student-photos/settings", requireSession, limiter, async (req, res, next) => {
    try {
      const row = await withTenantTransaction(req.actor, c => one(c, `SELECT enabled FROM district_student_photo_settings WHERE district_id=$1`, [req.actor.districtId]));
      res.setHeader("Cache-Control", "no-store");
      res.json({ data: { enabled: Boolean(row?.enabled), storageReady: ready, canEdit: req.actor.role === "superintendent" } });
    } catch (e) { sendError(res, next, e); }
  });

  app.put("/api/student-photos/settings", requireSession, limiter, requireCsrf, async (req, res, next) => {
    if (req.actor.role !== "superintendent") return res.status(403).json({ error: "superintendent_only" });
    if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "invalid_photo_settings" });
    if (req.body.enabled && !ready) return res.status(409).json({ error: "media_storage_not_configured" });
    try {
      await withTenantTransaction(req.actor, async c => {
        // UPDATE then INSERT: an upsert also applies the SELECT policy.
        const upd = await c.query(`UPDATE district_student_photo_settings SET enabled=$2, set_by=$3, set_at=clock_timestamp() WHERE district_id=$1`,
          [req.actor.districtId, req.body.enabled, req.actor.userId]);
        if (!upd.rowCount) await c.query(`INSERT INTO district_student_photo_settings(district_id, enabled, set_by) VALUES ($1,$2,$3)`, [req.actor.districtId, req.body.enabled, req.actor.userId]);
        await audit(c, req, "set", "student_photo_settings", req.actor.districtId, req.body.enabled ? "on" : "off");
      });
      res.json({ data: { enabled: req.body.enabled } });
    } catch (e) { sendError(res, next, e); }
  });

  // db/281: where photos show. The superintendent sets the district's rule, a principal their school's; the stricter wins.
  app.get("/api/student-photos/restrictions", requireSession, limiter, async (req, res, next) => {
    if (!["superintendent", "principal"].includes(req.actor.role)) return res.status(403).json({ error: "restrictions_not_allowed" });
    try {
      const out = await withTenantTransaction(req.actor, c => one(c, `SELECT eduos_student_photo_restrictions() AS out`));
      res.setHeader("Cache-Control", "no-store");
      res.json({ data: out.out });
    } catch (e) { sendError(res, next, e); }
  });

  app.put("/api/student-photos/restrictions", requireSession, limiter, requireCsrf, async (req, res, next) => {
    if (!["superintendent", "principal"].includes(req.actor.role)) return res.status(403).json({ error: "restrictions_not_allowed" });
    if (typeof req.body?.roll !== "boolean" || typeof req.body?.run !== "boolean") return res.status(400).json({ error: "invalid_restrictions" });
    try {
      const out = await withTenantTransaction(req.actor, async c => {
        const schoolId = req.actor.role === "principal" ? req.actor.schoolId : null;
        const r = (await one(c, `SELECT eduos_student_photo_restrict($1,$2,$3) AS out`, [schoolId, req.body.roll, req.body.run])).out;
        if (r.error) throw new HttpError(403, r.error);
        await audit(c, req, "set", "student_photo_restrictions", schoolId ?? req.actor.districtId, `roll=${req.body.roll} run=${req.body.run}`);
        return r;
      });
      res.json({ data: out });
    } catch (e) { sendError(res, next, e); }
  });

  app.get("/api/students/:id/profile-photo", requireSession, limiter, async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_student_id" });
    try {
      const out = await withTenantTransaction(req.actor, c => one(c, `SELECT eduos_student_photo_status($1) AS out`, [req.params.id]));
      res.setHeader("Cache-Control", "no-store");
      if (!out?.out) return res.status(404).json({ error: "not_found" });
      res.json({ data: out.out });
    } catch (e) { sendError(res, next, e); }
  });

  app.post("/api/students/:id/profile-photo/decision", requireSession, limiter, requireCsrf, async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_student_id" });
    const decision = req.body?.decision;
    if (decision !== "approve" && decision !== "reject") return res.status(400).json({ error: "invalid_decision" });
    try {
      const out = await withTenantTransaction(req.actor, async c => {
        const r = (await one(c, `SELECT eduos_student_photo_decide($1,$2) AS out`, [req.params.id, decision])).out;
        if (r.error) throw new HttpError(DECISION_ERRORS[r.error] || 400, r.error);
        await audit(c, req, decision, "student_profile_photo", r.assetId, `student=${req.params.id}`);
        return r;
      });
      res.json({ data: { status: out.status } });
    } catch (e) { sendError(res, next, e); }
  });
}
