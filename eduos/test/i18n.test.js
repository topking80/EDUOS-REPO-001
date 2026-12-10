// I18N-01 slice 1: the language engine. Tags, fallback, reviewed-only offering, and the safety gate.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { normalizeTag, fallbackChain, resolveLanguage, t, offeredLanguages, loadLocales, LOCALES, BASE_LANGUAGE } from "../src/i18n.js";
import { districtAlertMessage, DISTRICT_ALERT_CODES } from "../src/district-alert-model.js";

const lang = (tag, status, messages, extra = {}) => [tag, { tag, name: tag, nativeName: tag, status, dir: "ltr", messages, ...extra }];
const fake = (...langs) => new Map([lang("en", "complete", { hi: "Hello {name}", only_en: "English only" }), ...langs]);

test("tags are validated and put in canonical case", () => {
  assert.equal(normalizeTag("es"), "es");
  assert.equal(normalizeTag("ES-mx"), "es-MX");
  assert.equal(normalizeTag("zh_hans"), "zh-Hans");
  assert.equal(normalizeTag("pt-br"), "pt-BR");
  for (const bad of ["", "e", "english", "es--MX", "../x", "es;drop", 5, null, undefined, "x".repeat(40)]) assert.equal(normalizeTag(bad), null, String(bad));
});

test("a variant falls back to its base language, then to English", () => {
  assert.deepEqual(fallbackChain("es-MX"), ["es-MX", "es", "en"]);
  assert.deepEqual(fallbackChain("zh-Hans-CN"), ["zh-Hans-CN", "zh-Hans", "zh", "en"]);
  assert.deepEqual(fallbackChain("en"), ["en"]);
});

test("only reviewed languages are offered; a draft is never listed", () => {
  const reg = fake(lang("es", "complete", {}), lang("vi", "partial", {}), lang("tl", "draft", {}));
  assert.deepEqual(offeredLanguages(reg).map(l => l.tag).sort(), ["en", "es", "vi"]);
  assert.equal(offeredLanguages(reg).find(l => l.tag === "vi").safetyText, false);
  assert.equal(offeredLanguages(reg).find(l => l.tag === "es").safetyText, true);
});

test("resolveLanguage: variant to base, draft and unknown to English, safety needs complete", () => {
  const reg = fake(lang("es", "complete", {}), lang("vi", "partial", {}), lang("tl", "draft", {}));
  assert.equal(resolveLanguage("es-MX", { registry: reg }), "es");
  assert.equal(resolveLanguage("tl", { registry: reg }), "en", "draft");
  assert.equal(resolveLanguage("fr", { registry: reg }), "en", "unknown");
  assert.equal(resolveLanguage("../etc", { registry: reg }), "en", "malformed");
  assert.equal(resolveLanguage("vi", { registry: reg }), "vi", "partial is fine for screens");
  assert.equal(resolveLanguage("vi", { purpose: "safety", registry: reg }), "en", "partial is not fine for safety");
  assert.equal(resolveLanguage("es", { purpose: "safety", registry: reg }), "es");
});

test("a missing key falls back to English per key, never blank; variables are filled", () => {
  const reg = fake(lang("es", "complete", { hi: "Hola {name}" }));
  assert.equal(t("hi", "es", { name: "Ana" }, { registry: reg }), "Hola Ana");
  assert.equal(t("only_en", "es", {}, { registry: reg }), "English only");
  assert.equal(t("no.such.key", "es", {}, { registry: reg }), "no.such.key");
  assert.equal(t("hi", "en", {}, { registry: reg }), "Hello {name}", "an unfilled variable stays visible");
});

test("district alert text uses a reviewed language and English otherwise", () => {
  const msgs = lang => Object.fromEntries(DISTRICT_ALERT_CODES.flatMap(c => ["staff", "family", "student", "title"].map(a => [`districtAlert.${c}.${a}`, `${lang}:${c}:${a}`])));
  const reg = new Map([lang("en", "complete", msgs("en")), lang("es", "complete", msgs("es")), lang("vi", "partial", msgs("vi")), lang("tl", "draft", msgs("tl"))]);
  assert.equal(districtAlertMessage("weather", "family", "es", reg), "es:weather:family");
  assert.equal(districtAlertMessage("weather", "family", "vi", reg), "en:weather:family", "partial: English for safety");
  assert.equal(districtAlertMessage("weather", "family", "tl", reg), "en:weather:family", "draft: English for safety");
  assert.equal(districtAlertMessage("nope", "family", "es", reg), "");
});

test("every shipped catalogue is valid and has exactly the English keys and variables", () => {
  const en = LOCALES.get(BASE_LANGUAGE);
  assert.equal(en.status, "complete");
  const vars = s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join();
  for (const [tag, l] of LOCALES) {
    assert.deepEqual(Object.keys(l.messages).sort(), Object.keys(en.messages).sort(), `${tag} has the same keys as English`);
    for (const [k, v] of Object.entries(l.messages)) { assert.ok(v.trim().length > 0, `${tag}/${k} is not blank`); assert.equal(vars(v), vars(en.messages[k]), `${tag}/${k} keeps its variables`); }
    if (l.status === "complete" && tag !== BASE_LANGUAGE) assert.ok(Array.isArray(l.reviewers) && l.reviewers.length > 0, `${tag} is complete, so it names its reviewers`);
  }
});

test("a catalogue file with the wrong name, status or text type fails to load", () => {
  const dir = fs.mkdtempSync(new URL("file:///tmp/i18n-").pathname);
  const write = (f, o) => fs.writeFileSync(`${dir}/${f}`, JSON.stringify(o));
  const meta = { tag: "en", name: "English", nativeName: "English", status: "complete", dir: "ltr" };
  write("en.json", { meta, messages: { a: "x" } });
  assert.ok(loadLocales(dir).has("en"));
  write("es.json", { meta: { ...meta, tag: "fr" }, messages: {} });
  assert.throws(() => loadLocales(dir), /invalid locale file es.json/);
  write("es.json", { meta: { ...meta, tag: "es", status: "great" }, messages: {} });
  assert.throws(() => loadLocales(dir), /invalid locale file/);
  write("es.json", { meta: { ...meta, tag: "es" }, messages: { a: 5 } });
  assert.throws(() => loadLocales(dir), /invalid locale file/);
  fs.rmSync(`${dir}/es.json`); fs.rmSync(`${dir}/en.json`);
  write("es.json", { meta: { ...meta, tag: "es" }, messages: {} });
  assert.throws(() => loadLocales(dir), /English catalogue is required/);
  fs.rmSync(dir, { recursive: true });
});

test("shipped Spanish stays a draft until a reviewer is named, so it is not offered or used for safety", () => {
  const es = LOCALES.get("es");
  assert.equal(es.status, "draft");
  assert.equal(offeredLanguages().some(l => l.tag === "es"), false);
  assert.equal(resolveLanguage("es", { purpose: "safety" }), "en");
});

test("language routes: limiter after requireSession, writes need CSRF, no outside call", () => {
  const routes = fs.readFileSync(new URL("../src/language-routes.js", import.meta.url), "utf8");
  const engine = fs.readFileSync(new URL("../src/i18n.js", import.meta.url), "utf8");
  for (const m of routes.matchAll(/app\.(?:get|put|post)\([^\n]*\)/g)) {
    assert.ok(m[0].indexOf("requireSession") < m[0].indexOf("limiter"), m[0]);
    if (/app\.(put|post)/.test(m[0])) assert.match(m[0], /requireCsrf/, m[0]);
  }
  assert.doesNotMatch(engine + routes, /\bfetch\(|https?:\/\/|node:https?/);
});
