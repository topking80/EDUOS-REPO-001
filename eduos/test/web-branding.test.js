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
