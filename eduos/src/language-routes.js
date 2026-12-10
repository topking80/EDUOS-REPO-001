// I18N-01 slice 1: list the languages a person may choose and read or set their own. A person changes only
// their own row (row policy, db/292). See src/i18n.js for how a language is chosen and when English is used.
import rateLimit from "express-rate-limit";
import { requireSession, requireCsrf } from "./auth.js";
import { withTenantTransaction } from "./db.js";
import { audit, one, sendError } from "./role-app-util.js";
import { LOCALES, BASE_LANGUAGE, normalizeTag, offeredLanguages, resolveLanguage } from "./i18n.js";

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
}
