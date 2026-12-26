// SAFE-06 slice 1: district-owned alerts. The superintendent, or a safety lead the superintendent names,
// sends one of a fixed list of messages to chosen schools (or all) and clears it. It sits beside a
// school's own incident and never changes it. See db/282 and docs/SAFE-06-DISTRICT-COMMUNICATION-REQUIREMENTS.md.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { requirePermission } from "./policy.js";
import { withTenantTransaction } from "./db.js";
import { audit, rows, one, HttpError, validId, sendError, keysOnly } from "./role-app-util.js";
import { audienceFor } from "./safety-model.js";
import { DISTRICT_ALERT_CODES, DISTRICT_ALERT_LABEL, districtAlertMessage, districtAlertTitle, validDistrictAlertExpiry } from "./district-alert-model.js";
import { languageOf } from "./language-routes.js";
import { enqueueNotifications } from "./notify.js";
import { isCalendarDate } from "./csv.js";

const FORBIDDEN = new Set(["42501"]);

export function registerDistrictAlertRoutes(app) {
  // Runs after requireSession so each person has their own bucket.
  const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `districtalert:${req.actor?.userId}` });
  const fail = (res, next, e) => {
    if (FORBIDDEN.has(e?.code)) return res.status(403).json({ error: "not_authorized_for_district_alerts" });
    if (e?.code === "22023" || e?.code === "23514") return res.status(400).json({ error: e.message === "not_eligible" ? "not_eligible" : "invalid_district_communication" });
    if (e?.code === "23505") return res.status(409).json({ error: "district_communication_conflict" });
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
        if (a.role === "principal") {
          out.schoolMessages = (await rows(c, "SELECT * FROM eduos_school_message_catalog() WHERE school_id=$1", [a.schoolId])).map(x => ({ id: x.id, code: x.code, label: x.label, active: x.active }));
          out.fixedMessages = DISTRICT_ALERT_CODES.map(code => ({ code, title: DISTRICT_ALERT_LABEL[code] }));
          out.peerSchools = await rows(c, "SELECT id, name FROM schools WHERE district_id=$1 AND id<>$2 ORDER BY name", [a.districtId, a.schoolId]);
        }
        return out;
      });
      res.setHeader("Cache-Control", "no-store");
      res.json({ data });
    } catch (e) { fail(res, next, e); }
  });

  app.post("/api/district-alerts", requireSession, limiter, requireCsrf, requirePermission("safety", "read"), async (req, res, next) => {
    const { code, isDrill, schoolIds = null, expiresAt } = req.body || {};
    if (!keysOnly(req.body, ["code", "isDrill", "schoolIds", "expiresAt"]) || !DISTRICT_ALERT_CODES.includes(code) || typeof isDrill !== "boolean" || (schoolIds !== null && (!Array.isArray(schoolIds) || schoolIds.length > 500 || !schoolIds.every(validId)))
      || !validDistrictAlertExpiry(code, expiresAt))
      return res.status(400).json({ error: "invalid_district_alert", messages: DISTRICT_ALERT_CODES });
    try {
      const out = await withTenantTransaction(req.actor, async c => {
        const id = (await one(c, "SELECT eduos_district_alert_start($1,$2,$3::uuid[],$4::timestamptz) AS id", [code, isDrill, schoolIds, expiresAt ?? null])).id;
        if (id) {
          await audit(c, req, "start", "district_safety_alert", id, null);
          // Generic words only: no hazard name, no school, no child. The details stay in EduOS.
          const who = await rows(c, "SELECT school_id, user_id FROM eduos_district_alert_recipients($1)", [id]);
          const bySchool = new Map();
          for (const r of who) bySchool.set(r.school_id, [...(bySchool.get(r.school_id) || []), r.user_id]);
          for (const [schoolId, recipients] of bySchool)
            await enqueueNotifications(c, { districtId: req.actor.districtId, schoolId, recipients, kind: "safety", title: "Please check EduOS",
              body: "Open EduOS for an important update.", refType: "district_safety_alert", refId: id });
        }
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

  // School additions notify district safety leaders through the existing in-app inbox.
  app.post("/api/school-safety-messages", requireSession, limiter, requireCsrf, requirePermission("safety", "read"), async (req, res, next) => {
    const { code, label } = req.body || {};
    if (!keysOnly(req.body, ["code", "label"]) || typeof code !== "string" || DISTRICT_ALERT_CODES.includes(code) || !/^[a-z][a-z0-9_]{1,47}$/.test(code) || typeof label !== "string" || label.trim().length < 2 || label.trim().length > 60 || /\b(student|pupil|child|room|classroom|street|address)\b/i.test(label)) return res.status(400).json({ error: "invalid_school_message" });
    try {
      const id = await withTenantTransaction(req.actor, async c => {
        const result = (await one(c, "SELECT eduos_school_message_add($1,$2) AS id", [code, label.trim()])).id;
        const recipients = await rows(c, "SELECT * FROM eduos_school_message_recipients()");
        await enqueueNotifications(c, { districtId: req.actor.districtId, schoolId: req.actor.schoolId, recipients: recipients.map(x => x.user_id), kind: "safety", title: "School message added", body: "A school added a message to its administrative notice catalogue.", refType: "district_safety_message", refId: result });
        await audit(c, req, "add", "school_safety_message", result, null);
        return result;
      });
      res.status(201).json({ data: { id } });
    } catch (e) { fail(res, next, e); }
  });

  app.post("/api/school-safety-messages/:id/retire", requireSession, limiter, requireCsrf, requirePermission("safety", "read"), async (req, res, next) => {
    if (!keysOnly(req.body ?? {}, [])) return res.status(400).json({ error: "invalid_body" });
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_id" });
    try {
      const done = await withTenantTransaction(req.actor, async c => {
        const ok = (await one(c, "SELECT eduos_school_message_retire($1) AS ok", [req.params.id])).ok;
        if (ok) await audit(c, req, "retire", "school_safety_message", req.params.id, null);
        return ok;
      });
      if (!done) return res.status(404).json({ error: "school_message_not_found" });
      res.json({ data: { id: req.params.id, retired: true } });
    } catch (e) { fail(res, next, e); }
  });

  app.post("/api/school-safety-notices", requireSession, limiter, requireCsrf, requirePermission("safety", "read"), async (req, res, next) => {
    const { code, schoolIds } = req.body || {};
    if (!keysOnly(req.body, ["code", "schoolIds"]) || typeof code !== "string" || !/^[a-z][a-z0-9_]{1,47}$/.test(code) || !Array.isArray(schoolIds) || !schoolIds.length || schoolIds.length > 500 || !schoolIds.every(validId) || new Set(schoolIds).size !== schoolIds.length) return res.status(400).json({ error: "invalid_school_notice" });
    try {
      const id = await withTenantTransaction(req.actor, async c => {
        const id = (await one(c, "SELECT eduos_school_notice_send($1,$2::uuid[]) AS id", [code, schoolIds])).id;
        await audit(c, req, "send", "school_safety_notice", id, `recipients=${schoolIds.length}`);
        return id;
      });
      res.status(201).json({ data: { id } });
    } catch (e) { fail(res, next, e); }
  });

  app.get("/api/school-safety-notices", requireSession, limiter, requirePermission("safety", "read"), async (req, res, next) => {
    try {
      const data = await withTenantTransaction(req.actor, async c => ({
        notices: (await rows(c, "SELECT DISTINCT id, created_at FROM eduos_school_notices_for_me() ORDER BY created_at")).map(x => ({ id: x.id, createdAt: x.created_at, message: "Your school received an administrative notice." })),
        // Only the sending school's principal or vice principal gets rows (db/404).
        sent: (await rows(c, "SELECT * FROM eduos_school_notices_sent()")).map(x => ({ id: x.id, code: x.code, createdAt: x.created_at, schools: x.schools }))
      }));
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { fail(res, next, e); }
  });

  app.post("/api/school-safety-notices/:id/clear", requireSession, limiter, requireCsrf, requirePermission("safety", "read"), async (req, res, next) => {
    if (!keysOnly(req.body ?? {}, [])) return res.status(400).json({ error: "invalid_body" });
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_id" });
    try {
      const done = await withTenantTransaction(req.actor, async c => {
        const ok = (await one(c, "SELECT eduos_school_notice_clear($1) AS ok", [req.params.id])).ok;
        if (ok) await audit(c, req, "clear", "school_safety_notice", req.params.id, null);
        return ok;
      });
      if (!done) return res.status(404).json({ error: "school_notice_not_found" });
      res.json({ data: { id: req.params.id, cleared: true } });
    } catch (e) { fail(res, next, e); }
  });

  app.get("/api/district-calendar-notice-settings", requireSession, limiter, requirePermission("safety", "read"), async (req, res, next) => {
    try {
      const settings = await withTenantTransaction(req.actor, async c => rows(c, "SELECT * FROM eduos_district_notice_settings_get()"));
      res.json({ data: { settings: settings.length ? settings.map(x => ({ kind: x.kind, groups: x.groups })) : [{ kind: "snow_day", groups: ["families", "students", "staff"] }, { kind: "in_service", groups: ["staff"] }] } });
    } catch (e) { fail(res, next, e); }
  });

  app.put("/api/district-calendar-notice-settings", requireSession, limiter, requireCsrf, requirePermission("safety", "read"), async (req, res, next) => {
    const { kind, groups } = req.body || {};
    if (!keysOnly(req.body, ["kind", "groups"]) || !["snow_day", "in_service"].includes(kind) || !Array.isArray(groups) || !groups.length || groups.some(x => !["families", "students", "staff"].includes(x)) || new Set(groups).size !== groups.length) return res.status(400).json({ error: "invalid_notice_settings" });
    try {
      await withTenantTransaction(req.actor, async c => { await one(c, "SELECT eduos_district_notice_settings_set($1,$2::text[]) AS ok", [kind, groups]); await audit(c, req, "update", "district_notice_settings", req.actor.districtId, `groups=${groups.length}`); });
      res.json({ data: { kind, groups } });
    } catch (e) { fail(res, next, e); }
  });

  app.post("/api/district-calendar-notices", requireSession, limiter, requireCsrf, requirePermission("safety", "read"), async (req, res, next) => {
    const { kind, startDate, endDate = startDate, schoolIds = null } = req.body || {};
    const dateOk = x => typeof x === "string" && /^\d{4}-\d\d-\d\d$/.test(x) && Number.isFinite(Date.parse(`${x}T00:00:00Z`)) && new Date(`${x}T00:00:00Z`).toISOString().slice(0, 10) === x;
    if (!keysOnly(req.body, ["kind", "startDate", "endDate", "schoolIds"]) || !["snow_day", "in_service"].includes(kind) || !dateOk(startDate) || !dateOk(endDate) || endDate < startDate || (schoolIds !== null && (!Array.isArray(schoolIds) || schoolIds.length > 500 || !schoolIds.every(validId) || new Set(schoolIds).size !== schoolIds.length))) return res.status(400).json({ error: "invalid_calendar_notice" });
    try {
      const id = await withTenantTransaction(req.actor, async c => {
        const id = (await one(c, "SELECT eduos_district_calendar_notice_create($1,$2::date,$3::date,$4::uuid[]) AS id", [kind, startDate, endDate, schoolIds])).id;
        await audit(c, req, "create", "district_calendar_notice", id, `schools=${schoolIds?.length || 0}`);
        // Generic words only: the date and kind stay in EduOS. The audience groups were set by the superintendent.
        const who = await rows(c, "SELECT school_id, user_id FROM eduos_district_calendar_notice_recipients($1)", [id]);
        const bySchool = new Map();
        for (const r of who) bySchool.set(r.school_id, [...(bySchool.get(r.school_id) || []), r.user_id]);
        for (const [schoolId, recipients] of bySchool)
          await enqueueNotifications(c, { districtId: req.actor.districtId, schoolId, recipients: [...new Set(recipients)], kind: "message", title: "Please check EduOS",
            body: "Open EduOS to see a calendar update.", refType: "district_calendar_notice", refId: id });
        return id;
      });
      res.status(201).json({ data: { id } });
    } catch (e) { fail(res, next, e); }
  });

  app.get("/api/district-calendar-notices", requireSession, limiter, requirePermission("safety", "read"), async (req, res, next) => {
    if ([req.query.from, req.query.to].some(d => d !== undefined && (typeof d !== "string" || !isCalendarDate(d)))) {
      return res.status(400).json({ error: "invalid_date_range" });
    }
    try {
      const data = await withTenantTransaction(req.actor, async c => {
        const from = req.query.from || (await one(c, "SELECT to_char(eduos_district_today($1), 'YYYY-MM-DD') AS today", [req.actor.districtId])).today;
        const to = req.query.to || from;
        if (to < from) throw new HttpError(400, "invalid_date_range");
        const districtSender = (await one(c, "SELECT eduos_safe06_district_sender() AS ok")).ok;
        const list = await rows(c, "SELECT * FROM eduos_district_calendar_notices_for_me($1::date,$2::date)", [from, to]);
        return { notices: list.map(x => ({ id: x.id, kind: x.kind, startDate: x.start_date, endDate: x.end_date, colour: x.kind === "snow_day" ? "#1E88E5" : "#6B4EFF", ...(districtSender ? { groups: x.groups, schoolIds: x.school_ids, cancelled: x.cancelled } : {}) })) };
      });
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) { fail(res, next, e); }
  });

  app.post("/api/district-calendar-notices/:id/cancel", requireSession, limiter, requireCsrf, requirePermission("safety", "read"), async (req, res, next) => {
    if (!keysOnly(req.body ?? {}, [])) return res.status(400).json({ error: "invalid_body" });
    if (!validId(req.params.id)) return res.status(400).json({ error: "invalid_id" });
    try {
      const done = await withTenantTransaction(req.actor, async c => {
        const ok = (await one(c, "SELECT eduos_district_calendar_notice_cancel($1) AS ok", [req.params.id])).ok;
        if (ok) await audit(c, req, "cancel", "district_calendar_notice", req.params.id, null);
        return ok;
      });
      if (!done) return res.status(404).json({ error: "calendar_notice_not_found" });
      res.json({ data: { id: req.params.id, cancelled: true } });
    } catch (e) { fail(res, next, e); }
  });
}
