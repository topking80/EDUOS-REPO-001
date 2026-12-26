import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { BrandModel } from "../src/brand-model.js";
import { ratio } from "../src/contrast.js";

const asset = path => readFileSync(new URL("../public/" + path, import.meta.url));
const app = asset("app/app.js").toString();
const branding = app.slice(app.indexOf("const hex ="), app.indexOf("const ROLE_TABS"));

function apply(options, tokens) {
  const values = {};
  const documentElement = { dataset: {}, style: { setProperty(name, value) { values[name] = value; } } };
  const context = { document: { documentElement, querySelector: () => null }, options };
  if (tokens) context.getComputedStyle = root => {
    assert.equal(root.dataset.appearance, options.appAppearance);
    return { getPropertyValue: name => tokens[name] || "" };
  };
  runInNewContext(branding + "\napplyBranding({ branding: options });", context);
  return values;
}

test("signed-out font faces ship valid WOFF2 signatures", () => {
  const faces = asset("api-bridge.js").toString().match(/@font-face\s*\{[^}]+\}/g);
  const urls = [...faces.join("\n").matchAll(/url\(\s*["']?\/(assets\/fonts\/[^/"'()\s]+\.woff2)/g)];
  assert.ok(urls.length >= 2);
  for (const [, path] of urls) assert.equal(asset(path).toString("ascii", 0, 4), "wOF2", path);
});

test("each brand font selects a distinct stack in the app", () => {
  const stacks = Object.keys(BrandModel.FONTS).map(font => apply({ font })["--font"]);
  assert.equal(new Set(stacks).size, stacks.length);
  for (const font of ["serif", "readable"]) assert.equal(apply({ font })["--font"], BrandModel.FONTS[font]);
});

test("keyboard focus uses the adjusted accent", () => {
  assert.match(asset("app/eduos-visual-system.css").toString(),
    /button:focus-visible,a:focus-visible,\[tabindex\]:not\(\[tabindex="-1"\]\):focus-visible\{outline:3px solid var\(--accent\);outline-offset:3px\}/);
});

test("links and accents meet AA whichever surface limits contrast", () => {
  for (const name of ["--bg", "--surface", "--surface-2"]) {
    for (const [appAppearance, value, background] of [
      ["light", " rgb(238, 231, 216) ", "#eee7d8"],
      ["dark", "#223448", "#223448"]
    ]) {
      const base = appAppearance === "light" ? "#ffffff" : "#000000";
      const tokens = { "--bg": base, "--surface": base, "--surface-2": base, [name]: value };
      const styles = apply({ appAppearance, accent: "#777777" }, tokens);
      for (const key of ["--ink", "--accent"]) assert.ok(ratio(styles[key], background) >= 4.5, name + key);
    }
  }
});

// UI-EDOS-THEMES-01: the app's theme comes from the district's policy, the saved choice and the generated tokens.
const tokenCss = asset("app/eduos-tokens.css").toString();
const THEME_TOKENS = Object.fromEntries([...tokenCss.matchAll(/(--eduos-theme-[a-z-]+): ("[^"]*");/g)].map(m => [m[1], ` ${m[2]}`]));
function themeFor(brand, tokens = THEME_TOKENS) {
  const documentElement = { dataset: {}, style: { setProperty() {} } };
  const seen = [];
  const context = { document: { documentElement, querySelector: () => null }, brand,
    getComputedStyle: () => ({ getPropertyValue: name => { if (name === "--bg") seen.push(documentElement.dataset.theme); return tokens[name] || ""; } }) };
  runInNewContext(branding + "\napplyBranding(brand);", context);
  return { theme: documentElement.dataset.theme, seen };
}
const withPolicy = (selectedTheme, allowed, forced = null) => ({ preferences: { theme: "school", selectedTheme }, themePolicy: { allowed, forced } });

test("the theme follows the district's policy and the saved choice", () => {
  assert.deepEqual(Object.keys(THEME_TOKENS).sort(), ["--eduos-theme-default", "--eduos-theme-ids", "--eduos-theme-label-classic",
    "--eduos-theme-label-gold", "--eduos-theme-label-midnight", "--eduos-theme-label-slate"]);
  assert.equal(themeFor(withPolicy("classic", ["gold", "classic", "midnight", "slate"])).theme, "classic");
  assert.equal(themeFor(withPolicy("classic", ["gold", "classic"], "gold")).theme, "gold", "a forced theme wins over the saved one");
  assert.equal(themeFor(withPolicy("slate", ["gold", "classic"])).theme, "gold", "a disallowed saved theme falls back to the default");
  assert.equal(themeFor(withPolicy("slate", ["classic", "midnight"])).theme, "classic", "or to the first allowed theme when Gold isn't allowed");
  // The surfaces the school's colours are checked against are read after the theme is set.
  assert.deepEqual(themeFor(withPolicy("midnight", ["gold", "midnight"])).seen, ["midnight"]);
});

test("unknown, stale or missing theme data fails safely to the default", () => {
  assert.equal(themeFor(null).theme, "gold", "signed out or no branding");
  assert.equal(themeFor({ preferences: { selectedTheme: "classic" } }).theme, "gold", "no policy: nothing saved is trusted");
  assert.equal(themeFor(withPolicy("neon", ["gold", "neon"])).theme, "gold");
  assert.equal(themeFor(withPolicy("classic", ["classic", "gold"], "neon")).theme, "classic", "an unknown forced theme is ignored");
  assert.equal(themeFor(withPolicy("classic", ["classic"], "slate")).theme, "classic", "a forced theme that isn't allowed is ignored, as on the server");
  assert.equal(themeFor(withPolicy('x"]{', ['x"]{'])).theme, "gold");
  assert.equal(themeFor(withPolicy("classic", ["classic"]), {}).theme, "gold", "without the generated tokens the page stays on Gold");
});

test("signing out puts the page back on the default theme", () => {
  assert.match(app, /function renderSignIn\(\) \{\n {2}state\.discardGuide\?\.\(\);\n {2}document\.documentElement\.dataset\.theme = defaultTheme\(\);/);
});
