// I18N-01 slice 1: list the languages a person may choose and read or set their own. A person changes only
// their own row (row policy, db/293). See src/i18n.js for how a language is chosen and when English is used.
// The translation setup (db/435, docs/I18N-01-TRANSLATION-SETUP-REQUIREMENTS.md) is here too: a school leader
// sets it for one linked person and child, and that person can see it and turn it off. Nothing is translated yet.
//   GET  /api/students/:studentId/translation
//   PUT  /api/students/:studentId/translation/:userId {enabled, language?, version}
//   GET  /api/me/translation
//   POST /api/me/translation/:studentId/off
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, one, rows, validId, keysOnly, roleIn, HttpError, sendError } from "./role-app-util.js";
import { LOCALES, BASE_LANGUAGE, normalizeTag, offeredLanguages, resolveLanguage } from "./i18n.js";

// The languages a leader may choose for translated content. Not the app's own catalogues (src/i18n.js).
export const TRANSLATION_LANGUAGES = ["es", "zh-Hans", "tl", "vi"];
const TRANSLATION_STATUS = { student_not_found: 404, link_not_found: 404, setting_changed: 409 };

/** The language a signed-in person has chosen, or English. Used by routes that send text to a person. */
export async function languageOf(client, actor) {
  const r = await one(client, "SELECT language FROM user_language_preferences WHERE user_id=$1 AND district_id=$2", [actor.userId, actor.districtId]);
  return r?.language ?? BASE_LANGUAGE;
}

export function registerLanguageRoutes(app, registry = LOCALES) {
  // Runs after requireSession so each person has their own bucket.
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `language:${req.actor?.userId}` });

  app.get("/api/languages", requireSession, limiter, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ data: { base: BASE_LANGUAGE, languages: offeredLanguages(registry) } });
  });

  app.get("/api/me/language", requireSession, limiter, async (req, res, next) => {
    try {
      const chosen = await withTenantTransaction(req.actor, c => languageOf(c, req.actor));
      res.setHeader("Cache-Control", "no-store");
      res.json({ data: { language: chosen, using: resolveLanguage(chosen, { registry }), safetyUses: resolveLanguage(chosen, { purpose: "safety", registry }) } });
    } catch (e) { sendError(res, next, e); }
  });

  app.put("/api/me/language", requireSession, limiter, requireCsrf, async (req, res, next) => {
    const tag = normalizeTag(req.body?.language);
    const offered = new Set(offeredLanguages(registry).map(l => l.tag));
    if (!tag || !offered.has(tag)) return res.status(400).json({ error: "language_not_offered", offered: [...offered] });
    try {
      await withTenantTransaction(req.actor, async c => {
        const upd = await c.query("UPDATE user_language_preferences SET language=$3, updated_at=clock_timestamp() WHERE user_id=$1 AND district_id=$2", [req.actor.userId, req.actor.districtId, tag]);
        if (!upd.rowCount) await c.query("INSERT INTO user_language_preferences(user_id,district_id,language) VALUES ($1,$2,$3)", [req.actor.userId, req.actor.districtId, tag]);
        await audit(c, req, "set", "language_preference", req.actor.userId, tag);
      });
      res.json({ data: { language: tag } });
    } catch (e) { sendError(res, next, e); }
  });

  const translation = fn => async (req, res, next) => {
    try {
      if (req.actor.tenantKind && req.actor.tenantKind !== "district") throw new HttpError(403, "district_context_required");
      for (const id of [req.params.studentId, req.params.userId]) if (id !== undefined && !validId(id)) throw new HttpError(400, "invalid_id");
      const data = await withTenantTransaction(req.actor, c => fn(c, req));
      res.setHeader("Cache-Control", "no-store"); res.json({ data });
    } catch (e) {
      if (e.code === "TS001") return sendError(res, next, new HttpError(TRANSLATION_STATUS[e.message] || 409, e.message));
      sendError(res, next, e);
    }
  };
  const leads = roleIn("principal", "superintendent"), self = roleIn("parent", "pupil");

  app.get("/api/students/:studentId/translation", requireSession, leads, limiter, translation(async (c, req) => ({
    languages: TRANSLATION_LANGUAGES,
    people: (await rows(c, "SELECT * FROM eduos_translation_for_student($1)", [req.params.studentId])).map(r => ({
      userId: r.user_id, name: r.name, relationship: r.relationship, enabled: r.enabled, language: r.language,
      version: r.version, turnedOffByThem: r.by_them })) })));

  app.put("/api/students/:studentId/translation/:userId", requireSession, requireCsrf, leads, limiter, translation(async (c, req) => {
    const b = req.body;
    if (!keysOnly(b, ["enabled", "language", "version"]) || typeof b.enabled !== "boolean" || !Number.isInteger(b.version) || b.version < 0)
      throw new HttpError(400, "invalid_translation_setting");
    const language = b.language ?? null;
    if ((b.enabled && language === null) || (language !== null && !TRANSLATION_LANGUAGES.includes(language)))
      throw new HttpError(400, "unsupported_language");
    const { r } = await one(c, "SELECT eduos_translation_set($1, $2, $3, $4, $5) AS r",
      [req.params.studentId, req.params.userId, b.enabled, language, b.version]);
    const { changed, ...setting } = r;
    if (changed) await audit(c, req, "set", "translation_setting", req.params.studentId,
      `user=${req.params.userId};${setting.enabled ? "on" : "off"};${setting.language}`);
    return setting;
  }));

  app.get("/api/me/translation", requireSession, self, limiter, translation(async c =>
    (await rows(c, "SELECT * FROM eduos_translation_mine()")).map(r => ({
      studentId: r.student_id, student: r.student_name, enabled: r.enabled, language: r.language }))));

  app.post("/api/me/translation/:studentId/off", requireSession, requireCsrf, self, limiter, translation(async (c, req) => {
    const { changed } = await one(c, "SELECT eduos_translation_off($1) AS changed", [req.params.studentId]);
    if (changed) await audit(c, req, "set", "translation_setting", req.params.studentId, `user=${req.actor.userId};off`);
    return { studentId: req.params.studentId, enabled: false };
  }));
}
