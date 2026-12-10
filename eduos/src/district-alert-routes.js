// SAFE-06 slice 1: district-owned alerts. The superintendent, or a safety lead the superintendent names,
// sends one of a fixed list of messages to chosen schools (or all) and clears it. It sits beside a
// school's own incident and never changes it. See db/282 and docs/SAFE-06-DISTRICT-COMMUNICATION-REQUIREMENTS.md.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { requirePermission } from "./policy.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, validId, sendError } from "./role-app-util.js";
import { audienceFor } from "./safety-model.js";
import { DISTRICT_ALERT_CODES, DISTRICT_ALERT_LABEL, districtAlertMessage, districtAlertTitle } from "./district-alert-model.js";
import { languageOf } from "./language-routes.js";

const FORBIDDEN = new Set(["42501"]);

export function registerDistrictAlertRoutes(app) {
  // Runs after requireSession so each person has their own bucket.
  const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `districtalert:${req.actor?.userId}` });
  const fail = (res, next, e) => {
    if (FORBIDDEN.has(e?.code)) return res.status(403).json({ error: "not_authorized_for_district_alerts" });
    if (e?.code === "22023") return res.status(400).json({ error: e.message === "not_eligible" ? "not_eligible" : "invalid_schools" });
    return sendError(res, next, e);
  };

  app.get("/api/district-alerts", requireSession, limiter, requirePermission("safety", "read"), async (req, res, next) => {
    const a = req.actor;
    try {
      const data = await withTenantTransaction(a, async c => {
        const canSend = (await one(c, "SELECT eduos_district_alert_sender() AS ok")).ok === true;
        const list = await rows(c, "SELECT * FROM eduos_district_alerts_for_me()");
        const audience = audienceFor(a.role);
        const language = await languageOf(c, a);
        const alerts = list.map(x => ({
          id: x.id, code: x.message_code, title: districtAlertTitle(x.message_code, language), isDrill: x.is_drill, startedAt: x.started_at,
          message: districtAlertMessage(x.message_code, audience, language),
          ...(canSend ? { allSchools: x.all_schools, schoolIds: x.school_ids } : {})
        }));
        const out = { alerts, canSend };
        if (canSend) {
          out.messages = DISTRICT_ALERT_CODES.map(code => ({ code, title: DISTRICT_ALERT_LABEL[code] }));
          out.schools = await rows(c, "SELECT id, name FROM schools WHERE district_id=$1 ORDER BY name", [a.districtId]);
        }
        return out;
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { fail(res, next, e); }
  });

  app.post("/api/district-alerts", requireSession, limiter, requireCsrf, requirePermission("safety", "read"), async (req, res, next) => {
    const { code, isDrill, schoolIds = null } = req.body || {};
    if (!DISTRICT_ALERT_CODES.includes(code) || typeof isDrill !== "boolean" || (schoolIds !== null && (!Array.isArray(schoolIds) || schoolIds.length > 500 || !schoolIds.every(validId))))
      return res.status(400).json({ error: "invalid_district_alert", messages: DISTRICT_ALERT_CODES });
    try {
      const out = await withTenantTransaction(req.actor, async c => {
        const id = (await one(c, "SELECT eduos_district_alert_start($1,$2,$3::uuid[]) AS id", [code, isDrill, schoolIds])).id;
        if (id) await audit(c, req, "start", "district_safety_alert", id, `${code}${isDrill ? " drill" : ""}`);
        return id;
      });
      if (!out) return res.status(409).json({ error: "alert_already_active" });
      res.status(201).json({ data: { id: out } });
    } catch (e) { fail(res, next, e); }
  });

  app.post("/api/district-alerts/:id/clear", requireSession, limiter, requireCsrf, requirePermission("safety", "read"), async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_id" });
    try {
      const done = await withTenantTransaction(req.actor, async c => {
        const ok = (await one(c, "SELECT eduos_district_alert_clear($1) AS ok", [req.params.id])).ok === true;
        if (ok) await audit(c, req, "clear", "district_safety_alert", req.params.id, null);
        return ok;
      });
      if (!done) return res.status(404).json({ error: "alert_not_found" });
      res.json({ data: { id: req.params.id, status: "cleared" } });
    } catch (e) { fail(res, next, e); }
  });

  // The superintendent names the district's safety leads.
  app.get("/api/district-alerts/leads", requireSession, limiter, requirePermission("safety", "lead"), async (req, res, next) => {
    try {
      const data = await withTenantTransaction(req.actor, async c => {
        const leads = (await rows(c, "SELECT * FROM eduos_district_safety_leads()")).map(x => ({ userId: x.user_id, name: x.name, namedAt: x.named_at }));
        const eligible = req.actor.role === "superintendent" ? await rows(c, `SELECT DISTINCT u.id, u.display_name AS name, m.role FROM memberships m JOIN users u ON u.id=m.user_id
            WHERE m.district_id=$1 AND m.status='active' AND m.role IN ('principal','vice_principal') ORDER BY name LIMIT 500`, [req.actor.districtId]) : [];
        return { leads, eligible };
      });
      res.json({ data });
    } catch (e) { fail(res, next, e); }
  });

  app.put("/api/district-alerts/leads/:userId", requireSession, limiter, requireCsrf, requirePermission("safety", "lead"), async (req, res, next) => {
    if (!validId(req.params.userId) || typeof req.body?.on !== "boolean") return res.status(400).json({ error: "invalid_lead" });
    try {
      await withTenantTransaction(req.actor, async c => {
        await one(c, "SELECT eduos_district_safety_lead_set($1,$2) AS id", [req.params.userId, req.body.on]);
        await audit(c, req, req.body.on ? "name" : "remove", "district_safety_lead", req.params.userId, null);
      });
      res.json({ data: { userId: req.params.userId, on: req.body.on } });
    } catch (e) { fail(res, next, e); }
  });
}
