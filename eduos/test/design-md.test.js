// DESIGN.md (repository root) is the design source of truth for people and
// agents. It quotes the app's colour tokens, the contrast thresholds, the
// display-preference hooks and the brand fonts; these checks fail when the
// code changes and the file doesn't, so it can't quietly go stale.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const read = p => readFileSync(new URL(p, import.meta.url), "utf8");
const design = read("../../DESIGN.md");

test("every colour token in the app's :root is in DESIGN.md with its value", () => {
  // The tokens are generated from design-tokens/eduos-tokens.json into eduos-tokens.css.
  const root = /:root\s*\{([^}]*)\}/.exec(read("../public/app/eduos-tokens.css"))[1];
  const tokens = [...root.matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map(m => [m[1], m[2].toLowerCase()]);
  assert.ok(tokens.length >= 12, "found the tokens");
  for (const [name, value] of tokens) assert.match(design, new RegExp(`\`${name}\` \\| \`${value}\``, "i"), `${name} ${value}`);
});

test("contrast thresholds, preference hooks, brand fonts and target size match the code", () => {
  const contrast = read("../public/eduos-contrast.js");
  assert.match(contrast, /AA_TEXT = 4\.5, AA_LARGE_TEXT = 3, AA_NON_TEXT = 3/);
  for (const t of ["**4.5:1**", "**3:1**"]) assert.ok(design.includes(t), t);
  const css = read("../public/app/app.css") + read("../public/app/eduos-tokens.css");
  for (const hook of ['data-contrast="more"', 'data-motion="reduce"', 'data-spacing="more"', 'data-appearance="light"']) {
    assert.ok(css.includes(`html[${hook}]`), `app.css has ${hook}`);
    assert.ok(design.includes(hook), `DESIGN.md has ${hook}`);
  }
  assert.match(css, /html\[data-text="large"\] body \{ zoom: 1\.15; \}/);
  assert.match(css, /html\[data-text="larger"\] body \{ zoom: 1\.3; \}/);
  assert.ok(design.includes("zoom 1.15 or 1.3"));
  const brand = read("../public/eduos-brand-model.js");
  for (const f of ["system", "rounded", "serif", "slab", "readable"]) assert.match(brand, new RegExp(`\\b${f}: '`));
  assert.ok(design.includes("system, rounded, serif,\n  slab, or \"extra readable\" Verdana"));
  assert.match(css, /\.btn \{[^}]*min-height: 44px/);
  assert.ok(design.includes("at least 44 × 44px"));
});

test("AGENTS.md sends UI changes to DESIGN.md", () => {
  assert.ok(read("../../AGENTS.md").includes("[`DESIGN.md`](DESIGN.md)"));
});

test("the web app sets no text below the 11px floor that DESIGN.md states", () => {
  assert.match(design, /Text size floor: 11px/);
  // The size in font-size or in the font shorthand (its first length), in the stylesheets and in app.js's inline styles.
  // shortcut: em and % depend on the parent's size, so they aren't checked; the browser test would have to measure them.
  const sizes = text => [...text.matchAll(/\bfont(?:-size)?:\s*[^;}"'`]*?(?<![\w.-])([0-9]*\.?[0-9]+)(px|rem)/g)].map(m => (m[2] === "rem" ? Number(m[1]) * 16 : Number(m[1])));
  assert.deepEqual(sizes(".a{font-size:.6rem} .b{font: 600 10px/1 var(--font)} style: \"font-size:1.2rem\""), [9.6, 10, 19.2]);
  for (const f of ["../public/app/app.css", "../public/app/eduos-tokens.css", "../public/app/app.js"])
    assert.deepEqual(sizes(read(f)).filter(px => px < 11), [], `${f} has text below 11px`);
});

// `font: 600 1rem/1.2 inherit` is invalid CSS: the browser drops the whole line, and buttons and inputs fall back to its own small text.
test("no stylesheet mixes inherit into a font shorthand", () => {
  const dir = new URL("../public/", import.meta.url);
  const files = readdirSync(dir, { recursive: true }).filter(f => f.endsWith(".css"));
  assert.ok(files.includes("association/association.css"), "found the stylesheets");
  const bad = files.flatMap(f => [...read(`../public/${f}`).matchAll(/[{;\s]font:\s*[^;}]*\S\s+inherit\b[^;}]*/g)].map(m => `${f}: ${m[0].slice(1).trim()}`));
  assert.deepEqual(bad, []);
});
