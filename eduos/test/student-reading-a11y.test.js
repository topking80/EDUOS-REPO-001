// Student app, Phase E accessibility (db/187): reading spacing and Read aloud.
// The browser smoke test (test/browser/app-smoke.test.js) renders the pupil
// screens with both turned on and checks every screen's title; these checks
// pin the parts a refactor could quietly drop.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync("public/app/app.js", "utf8");
const css = readFileSync("public/app/app.css", "utf8");

test("reading spacing uses the WCAG 1.4.12 text-spacing values", () => {
  assert.match(app, /if \(p\?\.readingSpacing\) d\.spacing = "more"; else delete d\.spacing;/);
  const rule = css.match(/html\[data-spacing="more"\] body \{([^}]*)\}/)?.[1] || "";
  for (const v of ["line-height: 1.5", "letter-spacing: 0.12em", "word-spacing: 0.16em"]) assert.ok(rule.includes(v), v);
  assert.match(css, /html\[data-spacing="more"\] #main p, html\[data-spacing="more"\] #main li \{ margin-block-end: 2em; \}/);
});

test("Read aloud appears on lessons, instructions, Christie and news, only when turned on, with an on-device voice", () => {
  assert.match(app, /const readAloud = \(text, label\) => readAloudOn\(\) && /);
  for (const where of ["`lesson ${l.title}`", "`instructions for ${a.title}`", "\"what Christie said\"", "`announcement ${a.title}`"])
    assert.ok(app.includes(`readAloud(`) && app.includes(where), where);
  assert.match(app, /\(a\.readAloud \|\| readAloudOn\(\)\) && live \? sayBtn\(/, "the quiz button also follows the setting");
  assert.match(app, /const voices = ss\.getVoices\(\)\.filter\(v => v\.localService\);/, "never an online voice");
});

test("every screen gets its own title and a named main region", () => {
  assert.match(app, /document\.title = heading \? `\$\{heading\} · EduOS` : "EduOS";/);
  assert.match(app, /if \(heading\) main\.setAttribute\("aria-label", heading\); else main\.removeAttribute\("aria-label"\);/);
});
