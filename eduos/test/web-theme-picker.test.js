import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";
import { buildCss, load } from "../scripts/build-tokens.mjs";

const app = fs.readFileSync("public/app/app.js", "utf8");
const branding = app.slice(app.indexOf("const hex ="), app.indexOf("const ROLE_TABS"));
const controls = app.slice(app.indexOf("function themePicker()"), app.indexOf("VIEWS.help = async () =>"));
const catalogue = load().themes.builtIn;
function fixture({ selected = "gold", allowed = ["gold", "midnight"], forced = null, mode = "dark", put } = {}) {
  const calls = [], notices = [], values = {}, dataset = {};
  const brand = { preferences: { selectedTheme: selected, theme: "high_contrast", textSize: "larger", reduceMotion: true, readingSpacing: true, readAloud: true },
    themePolicy: { allowed, forced }, branding: { primary: "#1f4e79", accent: "#f2b134", appAppearance: mode, font: "system" } };
  const state = { brand, me: { role: "pupil" } };
  const h = (tag, attrs = {}, ...children) => {
    const node = { tag, ...attrs, children: children.flat(Infinity).filter(Boolean) };
    if (tag === "select") node.value = node.children.find(o => o.selected)?.value;
    return node;
  };
  const api = { req: async (method, path, body) => {
    calls.push([method, path, JSON.parse(JSON.stringify(body))]);
    return put ? put(body) : { data: { ...brand.preferences, ...body } };
  } };
  const doc = { documentElement: { dataset, style: { setProperty(k, v) { values[k] = v; } } }, querySelector: () => null };
  const env = { h, state, api, toast: s => notices.push(s), document: doc, getComputedStyle: root => ({
    getPropertyValue: name => catalogue[root.dataset.theme]?.[root.dataset.appearance]?.[name.slice(2)] || ""
  }) };
  const functions = runInNewContext(branding + "\n" + controls + "\n({applyBranding, themePicker, displaySettings, contrast, hex})", env);
  functions.applyBranding(brand);
  const form = (screen) => screen?.children.find(n => n.tag === "form");
  const select = (screen) => form(screen)?.children.find(n => n.tag === "select");
  const btn = (screen) => form(screen)?.children.find(n => n.tag === "button");
  const submit = (screen) => form(screen).onsubmit({ preventDefault() {} });
  const picker = functions.themePicker();
  return { ...functions, state, brand, values, dataset, calls, notices, picker, form, select, btn, submit };
}
test("role app renders every server-resolved palette in both appearances before computing school contrast", () => {
  for (const mode of ["dark", "light"]) for (const id of Object.keys(catalogue)) {
    const f = fixture({ selected: id, allowed: Object.keys(catalogue), mode });
    assert.equal(f.dataset.theme, id);
    assert.equal(f.dataset.appearance, mode);
    assert.equal(f.values["--school"], "#1f4e79");
    for (const n of ["--accent", "--ink"]) for (const surface of ["bg", "surface", "surface-2"])
      assert.ok(f.contrast(f.hex(f.values[n]), f.hex(catalogue[id][mode][surface])) >= 4.5, id + mode + n + surface);
    assert.equal(f.dataset.contrast, "more");
    assert.equal(f.dataset.motion, "reduce");
    assert.equal(f.dataset.text, "larger");
  }
});
test("picker offers only allowed named palettes and respects forced mode, unknown and missing policy", async () => {
  const f = fixture({ allowed: ["gold", "midnight", "midnight", "invalid"] });
  assert.deepEqual(f.select(f.picker).children.map(o => o.value), ["gold", "midnight"]);
  assert.equal(f.select(f.picker).value, "gold");
  const locked = fixture({ selected:"midnight", forced: "midnight" });
  assert.equal(locked.select(locked.picker).disabled, true);
  assert.equal(locked.btn(locked.picker), undefined);
  await locked.submit(locked.picker);
  assert.deepEqual(locked.calls, []);
  assert.equal(fixture({ allowed: [] }).picker, null);
  assert.equal(fixture({ allowed: ["classic"] }).picker, null);
  assert.equal(fixture({ selected: "bogus" }).dataset.theme, "gold");
});
test("confirmed theme write changes only palette, never optimistically, and leaves accessibility preferences intact", async () => {
  let finish;
  const f = fixture({ put: () => new Promise(resolve => finish = resolve) });
  f.select(f.picker).value = "midnight";
  const save = f.submit(f.picker);
  assert.equal(f.dataset.theme, "gold");
  assert.equal(f.select(f.picker).disabled, true);
  await f.submit(f.picker);
  assert.equal(f.calls.length, 1);
  finish({data:{selectedTheme:"midnight"}});
  await save;
  assert.deepEqual(f.calls, [["PUT","/api/me/preferences",{selectedTheme:"midnight"}]]);
  assert.equal(f.dataset.theme, "midnight");
  assert.equal(f.dataset.contrast, "more");
  assert.equal(f.brand.preferences.readAloud, true);
  assert.equal(f.select(f.picker).disabled, false);
  assert.match(f.notices[0], /Theme saved/);
});
test("invalid selection, forced rejection, unconfirmed response and offline error never apply a palette", async () => {
  const invalid = fixture();
  invalid.select(invalid.picker).value = "classic";
  await invalid.submit(invalid.picker);
  assert.equal(invalid.calls.length, 0);
  for (const put of [async () => { throw {status:403}; }, async () => { throw new Error("offline"); }, async () => ({data:{selectedTheme:"gold"}})]) {
    const f = fixture({ put });
    f.select(f.picker).value = "midnight";
    await f.submit(f.picker);
    assert.equal(f.dataset.theme, "gold");
    assert.equal(f.select(f.picker).value, "gold");
    assert.match(f.notices[0], /Couldn't save/);
  }
});
test("old profile cannot submit, and a late save cannot recolour a newer profile", async () => {
  let resolve;
  const f = fixture({ put: () => new Promise(r => resolve = r) });
  f.select(f.picker).value = "midnight";
  const saved = f.submit(f.picker);
  f.state.me = { role:"teacher" };
  f.state.brand = { ...f.brand, preferences:{selectedTheme:"classic"} };
  f.applyBranding(f.state.brand);
  resolve({data:{selectedTheme:"midnight"}});
  await saved;
  assert.equal(f.dataset.theme, "classic");
  await f.submit(f.picker);
  assert.equal(f.calls.length, 1);
  assert.equal(f.notices.length, 0);
});
test("accessibility save on the same screen does not overwrite the confirmed palette", async () => {
  const f = fixture({selected:"midnight",put:async body => ({data:{selectedTheme:"gold",...body}})});
  const display = f.displaySettings();
  await f.submit(display);
  assert.equal(f.brand.preferences.selectedTheme,"midnight");
  assert.equal(f.dataset.theme,"midnight");
  assert.ok(!("selectedTheme" in f.calls[0][2]));
});
test("device high contrast has a light-specific rule after built-in light palettes", () => {
  const css = buildCss(load());
  assert.match(css, /@media \(prefers-contrast: more\) \{ html:not\(\[data-contrast\]\) \{[^}]+\} html:not\(\[data-contrast\]\)\[data-appearance="light"\] \{ --muted: #1f2b3d; --line: #5d6b80; \}/);
  assert.equal(css,fs.readFileSync("public/app/eduos-tokens.css","utf8"));
});
