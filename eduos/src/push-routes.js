// Push notifications (db/214): the app registers the phone it's signed in on,
// and unregisters it when the person signs out. A push only ever says "You have
// a new EduOS notification"; the person reads it in the app.
//
//   GET    /api/push/devices                 { enabled, appIds, devices: [{installId, platform, active, ...}] } (never a token)
//   PUT    /api/push/devices/:installId      { platform: "ios"|"android", token, appId, environment? }
//   DELETE /api/push/devices/:installId      this install's pushes stop
//
// installId is a random id the app made and keeps private (16-128 characters).
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { config } from "./config.js";
import { audit, HttpError, sendError } from "./role-app-util.js";

const INSTALL = /^[A-Za-z0-9._:-]{16,128}$/;
const enabled = () => config.notifyPushAdapter === "native" || config.notifyPushAdapter === "relay";

export function registerPushRoutes(app) {
  // After requireSession: the key is the account.
  const limiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `push:${req.actor?.userId}` });
  const district = req => { if (!req.actor?.districtId) throw new HttpError(403, "district_session_required"); };
  const run = fn => async (req, res, next) => {
    try { district(req); const data = await withTenantTransaction(req.actor, c => fn(c, req)); res.setHeader("Cache-Control", "no-store"); res.json({ data }); }
    catch (e) {
      if (e.code === "42501") return sendError(res, next, new HttpError(403, "not_a_member"));
      if (e.code === "23514" || e.code === "22P02") return sendError(res, next, new HttpError(400, "invalid_push_device"));
      sendError(res, next, e);
    }
  };

  app.get("/api/push/devices", requireSession, run(async c => ({
    enabled: enabled(), appIds: config.pushAppIds,
    devices: (await c.query("SELECT * FROM eduos_push_my_devices()")).rows.map(d => ({ installId: d.install_id, platform: d.platform, active: d.active, inactiveReason: d.inactive_reason, updatedAt: d.updated_at }))
  })));

  app.put("/api/push/devices/:installId", requireSession, limiter, requireCsrf, run(async (c, req) => {
    const b = req.body || {}, install = req.params.installId;
    // Do not collect or retain device tokens while push delivery is disabled.
    // Retire any previous registration for this install across districts.
    if (!enabled()) {
      if (!INSTALL.test(install)) throw new HttpError(400, "invalid_install_id");
      const stopped = (await c.query("SELECT eduos_push_unregister($1) AS ok", [install])).rows[0].ok;
      if (stopped) await audit(c, req, "unregister", "push_device", null, "push_disabled");
      return { registered: false, enabled: false };
    }
    if (!INSTALL.test(install) || !["ios", "android"].includes(b.platform) || typeof b.token !== "string" || b.token.length < 16 || b.token.length > 4096 || /\s/.test(b.token)
      || typeof b.appId !== "string" || !config.pushAppIds.includes(b.appId) || (b.environment !== undefined && !["production", "development"].includes(b.environment)))
      throw new HttpError(400, "invalid_push_device", { hint: "platform ios|android, token, appId (one of the server's PUSH_APP_IDS), environment production|development" });
    const id = (await c.query("SELECT eduos_push_register($1,$2,$3,$4,$5) AS id", [install, b.appId, b.platform, b.environment ?? "production", b.token])).rows[0].id;
    await audit(c, req, "register", "push_device", id, `platform=${b.platform}`);
    return { registered: true, enabled: enabled() };
  }));

  app.delete("/api/push/devices/:installId", requireSession, limiter, requireCsrf, run(async (c, req) => {
    if (!INSTALL.test(req.params.installId)) throw new HttpError(400, "invalid_install_id");
    const stopped = (await c.query("SELECT eduos_push_unregister($1) AS ok", [req.params.installId])).rows[0].ok;
    if (stopped) await audit(c, req, "unregister", "push_device", null, null);
    return { unregistered: stopped };
  }));
}
