import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Audit 12 December 2026, WEBA-31: copying or publishing a co-written draft used the
// saved draft and silently left out edits that weren't saved yet.
const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const view = app.slice(app.indexOf("const unsaved = () =>"), app.indexOf('h("details", { class: "card" }, h("summary", {}, `History'));

test("copy and publish stop while the draft has unsaved edits", () => {
  assert.match(view, /const unsaved = \(\) => ed\.dirty && \(toast\([^)]*\), true\);/);
  assert.match(view, /if \(unsaved\(\)\) return; try \{ const r = \(await api\.post\(`\/api\/drafts\/\$\{d\.id\}\/copy`/);
  assert.match(view, /onclick: \(\) => unsaved\(\) \|\| copyMaterial\(/);
  assert.match(view, /if \(unsaved\(\)\) return;\s*const post = confirmNotStudents => api\.post\(`\/api\/drafts\/\$\{d\.id\}\/publish`/);
  // Every call that copies or publishes is behind the guard.
  assert.equal((view.match(/\/api\/drafts\/\$\{d\.id\}\/(copy|publish)/g) || []).length, 3);
});
