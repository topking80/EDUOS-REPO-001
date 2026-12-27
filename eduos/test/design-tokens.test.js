// OSS-11 / UI-05: one design-token source for the web and the Flutter apps.
//  - the generated CSS and Dart files match design-tokens/eduos-tokens.json;
//  - no token value is hand-copied elsewhere (CSS custom properties are
//    defined only in eduos-tokens.css; Flutter colours only in eduos_tokens.dart);
//  - web and Flutter agree on each shared role, or the difference is
//    written down in knownDifferences (and a stale entry fails too).
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, buildCss, buildSiteCss, buildDart, resolve, validateThemes, CSS_OUT, SITE_OUT, DART_OUT } from "../scripts/build-tokens.mjs";

const tokens = load();
const walk = (dir, ext) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d =>
  d.isDirectory() ? walk(path.join(dir, d.name), ext) : d.name.endsWith(ext) ? [path.join(dir, d.name)] : []);

it("the generated files are up to date (run node scripts/build-tokens.mjs)", () => {
  assert.equal(fs.readFileSync(CSS_OUT, "utf8"), buildCss(tokens));
  assert.equal(fs.readFileSync(SITE_OUT, "utf8"), buildSiteCss(tokens));
  assert.equal(fs.readFileSync(DART_OUT, "utf8"), buildDart(tokens));
});

it("the web's token properties are defined only in eduos-tokens.css, which loads first", () => {
  const names = [...Object.keys(tokens.brand).map(k => `eduos-${k}`), ...Object.keys(tokens.web.dark), ...Object.keys(tokens.web.size), "font"];
  for (const f of ["public/app/app.css", "public/app/eduos-visual-system.css"]) {
    const css = fs.readFileSync(f, "utf8");
    for (const n of names) assert.ok(!new RegExp(`(^|[;{\\s])--${n}\\s*:`, "m").test(css), `${f} defines --${n}; change design-tokens/eduos-tokens.json instead`);
  }
  const html = fs.readFileSync("public/app/index.html", "utf8");
  assert.ok(html.indexOf("/app/eduos-tokens.css") > 0 && html.indexOf("/app/eduos-tokens.css") < html.indexOf("/app/app.css"), "tokens load before app.css");
  assert.ok(fs.readFileSync("public/app/sw.js", "utf8").includes('"/app/eduos-tokens.css"'), "the service worker caches the tokens");
});

it("the landing page's --eduos-* tokens are defined only in its eduos-tokens.css, which loads first", () => {
  assert.ok(!/--eduos-[a-z0-9-]+\s*:/.test(fs.readFileSync("public/assets/eduos-visual-system.css", "utf8")), "change design-tokens/eduos-tokens.json instead");
  const html = fs.readFileSync("public/index.html", "utf8");
  assert.ok(html.indexOf("/assets/eduos-tokens.css") > 0 && html.indexOf("/assets/eduos-tokens.css") < html.indexOf("/assets/eduos-visual-system.css"));
});

it("Flutter colours come only from eduos_tokens.dart", () => {
  const literal = /Color\(0x[0-9A-Fa-f]{8}\)/;
  const found = walk("mobile/flutter/lib", ".dart").filter(f => !f.endsWith("eduos_tokens.dart") && literal.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(found, [], "use EduOsTokens instead of a Color(0x…) literal");
});

it("web and Flutter agree on each shared role, or the difference is written down", () => {
  const value = ref => resolve(tokens, `{${ref}}`).toLowerCase();
  const differ = Object.entries(tokens.parity).filter(([k]) => !k.startsWith("$")).filter(([, [web, app]]) => value(web) !== value(app)).map(([k]) => k);
  assert.deepEqual(differ.sort(), Object.keys(tokens.knownDifferences).sort(),
    "a new difference needs a knownDifferences entry; a settled one needs its entry removed");
});

it("token references resolve, and colours are 6-digit hex", () => {
  assert.equal(resolve(tokens, "{brand.blue}"), "#245b72");
  assert.throws(() => resolve(tokens, "{brand.nope}"), /unknown token/);
  assert.throws(() => resolve({ a: "{b}", b: "{a}" }, "{a}"), /loop/);
  for (const [k, v] of Object.entries({ ...tokens.brand, ...tokens.flutter.brand, ...tokens.flutter.status }))
    assert.match(resolve(tokens, v), /^#[0-9a-f]{6}$/, k);
});

it("the built-in theme catalogue has a shared Gold default and complete semantic palettes", () => {
  assert.equal(tokens.themes.default, "gold");
  assert.deepEqual(validateThemes(tokens), ["gold", "classic", "midnight", "slate"]);
  const css = buildCss(tokens);
  const dart = buildDart(tokens);
  for (const id of ["gold", "classic", "midnight", "slate"]) {
    assert.ok(css.includes(`html[data-theme="${id}"]`), `web palette missing: ${id}`);
    assert.ok(dart.includes(`static const ${id} = EduOsThemePalette(`), `Flutter palette missing: ${id}`);
  }
  assert.ok(dart.includes("static const defaultThemeId = 'gold';"));
});

it("theme validation rejects an unknown default and missing semantic roles", () => {
  const invalidDefault = structuredClone(tokens);
  invalidDefault.themes.default = "school-custom";
  assert.throws(() => validateThemes(invalidDefault), /default theme/);
  const missingRole = structuredClone(tokens);
  delete missingRole.themes.builtIn.gold.dark.school;
  assert.throws(() => validateThemes(missingRole), /missing dark semantic roles/);
});

it("Flutter exposes both appearance palettes and uses Gold for its default brand theme", () => {
  const dart = fs.readFileSync(DART_OUT, "utf8");
  for (const id of ["gold", "classic", "midnight", "slate"]) {
    assert.ok(dart.includes(`static const ${id}Light = EduOsThemePalette(`), `Flutter light palette missing: ${id}`);
  }
  assert.ok(dart.includes("static const builtInLight = <String, EduOsThemePalette>{"));
  const brandTheme = fs.readFileSync("mobile/flutter/lib/branding/eduos_brand_theme.dart", "utf8");
  assert.ok(brandTheme.includes("this.primary = EduOsTokens.themePrimary"));
  assert.ok(brandTheme.includes("this.surface = EduOsTokens.themeSurface"));
});

it("text in every built-in theme meets AA (4.5 to 1) on all three surfaces, and on its own buttons", () => {
  const lum = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const low = [];
  for (const [id, theme] of Object.entries(tokens.themes.builtIn)) for (const mode of ["dark", "light"]) {
    const c = role => resolve(tokens, theme[mode][role]);
    const pairs = ["text", "muted", "danger", "ok", "warn", "ink"].flatMap(role => ["bg", "surface", "surface-2"].map(on => [role, on]));
    for (const [role, on] of [...pairs, ["on-school", "school"], ["on-accent", "accent"]])
      if (contrast(c(role), c(on)) < 4.5) low.push(`${id} ${mode}: ${role} on ${on} is ${contrast(c(role), c(on)).toFixed(2)}`);
  }
  assert.deepEqual(low, []);
});
