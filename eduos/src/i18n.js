// I18N-01 slice 1: the language engine. One JSON catalogue per language in src/locales/, English as the
// base and the fallback. A language has a status: `complete` (a named speaker reviewed it), `partial`
// (reviewed in part) or `draft` (nobody reviewed it). A draft is never offered, and text for safety or
// emergency messages comes only from a `complete` language; anything else falls back to English, so a
// missing or unreviewed string is never blank and never unreviewed safety wording.
// Nothing here calls an outside service.
import fs from "node:fs";

export const BASE_LANGUAGE = "en";
export const STATUSES = ["complete", "partial", "draft"];
const TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** Canonical BCP-47 form (language lower, script Title, region UPPER) or null when malformed. */
export function normalizeTag(value) {
  if (typeof value !== "string" || value.length > 35) return null;
  const v = value.trim().replace(/_/g, "-");
  if (!TAG.test(v.toLowerCase())) return null;
  return v.split("-").map((p, i) => i === 0 ? p.toLowerCase() : p.length === 4 ? p[0].toUpperCase() + p.slice(1).toLowerCase() : p.length <= 3 && /^[a-z]+$/i.test(p) ? p.toUpperCase() : p).join("-");
}

/** es-MX -> ["es-MX", "es", "en"]. */
export function fallbackChain(tag) {
  const out = [];
  const parts = tag.split("-");
  for (let n = parts.length; n >= 1; n--) out.push(parts.slice(0, n).join("-"));
  if (!out.includes(BASE_LANGUAGE)) out.push(BASE_LANGUAGE);
  return out;
}

/** Read every catalogue in a folder. A bad file throws, so a broken catalogue fails at start, not on a request. */
export function loadLocales(dir) {
  const reg = new Map();
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".json"))) {
    const j = JSON.parse(fs.readFileSync(new URL(f, dir instanceof URL ? dir : new URL(`file://${dir}/`)), "utf8"));
    const tag = normalizeTag(j?.meta?.tag);
    if (!tag || `${tag}.json` !== f || !STATUSES.includes(j.meta.status) || !j.meta.name || !j.meta.nativeName || !["ltr", "rtl"].includes(j.meta.dir)
      || typeof j.messages !== "object" || !Object.values(j.messages).every(v => typeof v === "string")) throw new Error(`invalid locale file ${f}`);
    reg.set(tag, { ...j.meta, tag, messages: j.messages });
  }
  if (!reg.has(BASE_LANGUAGE) || reg.get(BASE_LANGUAGE).status !== "complete") throw new Error("the English catalogue is required and must be complete");
  return reg;
}

export const LOCALES = loadLocales(new URL("./locales/", import.meta.url));

const ok = (status, purpose) => purpose === "safety" ? status === "complete" : status === "complete" || status === "partial";

/** The language to use for a person: their choice or its base language, if reviewed enough for this purpose; else English. */
export function resolveLanguage(preferred, { purpose = "ui", registry = LOCALES } = {}) {
  const tag = normalizeTag(preferred);
  if (!tag) return BASE_LANGUAGE;
  for (const c of fallbackChain(tag)) { const l = registry.get(c); if (l && ok(l.status, purpose)) return c; }
  return BASE_LANGUAGE;
}

/** Look up a message. Falls back to English per key, then to the key itself; never returns an empty string. */
export function t(key, preferred, vars = {}, { purpose = "ui", registry = LOCALES } = {}) {
  const lang = registry.get(resolveLanguage(preferred, { purpose, registry }));
  const raw = lang.messages[key] ?? registry.get(BASE_LANGUAGE).messages[key] ?? key;
  return raw.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

/** What a person may choose: reviewed languages only. */
export function offeredLanguages(registry = LOCALES) {
  return [...registry.values()].filter(l => ok(l.status, "ui")).map(l => ({ tag: l.tag, name: l.name, nativeName: l.nativeName, status: l.status, dir: l.dir, safetyText: l.status === "complete" }));
}
