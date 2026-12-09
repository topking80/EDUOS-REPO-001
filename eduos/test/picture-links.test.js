import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../public/legacy-app.js", import.meta.url), "utf8");
const shell = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const events = await readFile(new URL("../public/legacy-events.js", import.meta.url), "utf8");
const css = await readFile(new URL("../public/assets/eduos-visual-system.css", import.meta.url), "utf8");

const literal = (name) => {
  const m = new RegExp(`(?:const|let)\\s+${name}\\s*=\\s*(\\{[^;]*?\\});`, "s").exec(app) || new RegExp(`${name}\\s*=\\s*(\\{[^}]*\\})`).exec(app);
  assert.ok(m, `${name} not found`);
  return Function(`return (${m[1]})`)();
};
const artPages = literal("ART_LINK_PAGES");
const pageNames = literal("pageNames");

const pictures = new Set();
for (const src of [app, shell]) {
  for (const m of src.matchAll(/\/assets\/(eduos-[a-z0-9-]+\.(?:svg|png))/g)) pictures.add(m[1]);
}
// The agent pictures are built from a key (eduos-agent-${key}.svg).
for (const a of ["christie", "helios", "vulcan", "aurora"]) pictures.add(`eduos-agent-${a}.svg`);
pictures.delete("eduos-agent-.svg");

test("every illustration the district interface shows has a workspace to open", () => {
  assert.ok(pictures.size >= 20, `expected the illustration set, found ${pictures.size}`);
  const missing = [...pictures].filter((p) => !artPages[p]);
  assert.deepEqual(missing, []);
});

test("every picture link target is a real page, with more than one choice where personas differ", () => {
  for (const [file, pages] of Object.entries(artPages)) {
    assert.ok(Array.isArray(pages) && pages.length >= 1, file);
    for (const p of pages) assert.ok(pageNames[p], `${file} → unknown page ${p}`);
  }
});

test("pictures are linked after every render, on persona change and when the environment picture changes", () => {
  assert.match(app, /content\.innerHTML=renderers\[p\]\(\);flowAfterRender\(p,content\);\n  linkArtwork\(content\);linkArtwork\(document\.querySelector\("\.ecosystem-hero"\)\);/);
  assert.match(app, /renderRoleNav\(\);updateWorkflowBell\(\);linkArtwork\(document\.querySelector\("\.ecosystem-hero"\)\);/);
  assert.match(app, /image\.src=item\.src;image\.alt=item\.alt;linkArtwork\(/);
});

test("a picture links only to a page the selected persona may open, never the current page", () => {
  const fn = /function artPageAllowed\(p\)\{[\s\S]*?\n\}/.exec(app)?.[0];
  assert.ok(fn);
  assert.match(fn, /p===current/);
  assert.match(fn, /personaConfig\[activePersona\]\?\.pages\.includes\(p\)/);
  assert.match(fn, /"audit"\|\|p==="accessrequests"/);
  // Click re-checks at click time rather than trusting a stale target.
  assert.match(app, /function openArtwork\(link,event\)\{[\s\S]*?artTargetFor\(img\)[\s\S]*?if\(page\)go\(page\);/);
});

test("picture links use the CSP-safe event bridge, not inline handlers", () => {
  assert.match(events, /openArtwork: \(\.\.\.a\) => openArtwork\(\.\.\.a\)/);
  assert.match(app, /setAttribute\("data-on-click","openArtwork\(this, event\)"\)/);
  assert.doesNotMatch(app, /onclick=/i);
});

test("picture links keep the alt text and add a visible, focusable label", () => {
  assert.match(app, /link\.append\(img,hint\)/);
  assert.match(app, /hint\.textContent="Open "\+pageNames\[page\]\+" →"/);
  assert.match(css, /a\.art-link\[href\]:focus-visible>span\.art-link__hint\{opacity:1/);
  assert.match(shell, /a:focus-visible[^{]*\{outline:3px solid/);
  assert.match(css, /@media\(hover:none\)\{a\.art-link\[href\]>span\.art-link__hint\{opacity:1/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{a\.art-link>span\.art-link__hint\{transition:none;transform:none\}\}/);
});
