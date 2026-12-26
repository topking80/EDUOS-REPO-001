import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";

// Audit 12 December 2026, WEBB-19: a message shown while a modal dialog was open went to #toast,
// which the dialog makes inert and covers, so "Choose at least one day" was neither seen nor heard.
const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const src = app.slice(app.indexOf("function toast(msg) {"), app.indexOf("const fmtTime ="));
const make = document => runInThisContext(`(function (document, h, setTimeout, clearTimeout) {${src}; return toast; })`)(
  document, (tag, attrs, text) => ({ tag, attrs, text, remove() { this.removed = true; } }), () => 0, () => {});

test("with a dialog open, the message goes inside it, before its buttons, as an alert", () => {
  const added = [], btns = { btns: true };
  let old = { remove() { old.removed = true; } };
  const form = { insertBefore: (node, ref) => added.push({ node, ref }), querySelector: sel => (assert.equal(sel, ":scope > .btns"), btns) };
  const dlg = { querySelector: sel => sel === ".dialog-msg" ? old : sel === "form" ? form : null };
  const toast = make({ querySelectorAll: sel => (assert.equal(sel, "dialog[open]"), [dlg]), getElementById: () => assert.fail("no page toast") });
  toast("Choose at least one day.");
  assert.equal(old.removed, true, "an earlier message is replaced");
  assert.equal(added.length, 1);
  assert.equal(added[0].ref, btns);
  assert.equal(added[0].node.text, "Choose at least one day.");
  assert.equal(added[0].node.attrs.role, "alert");
});

test("with no dialog open, the page toast shows as before", () => {
  const t = { textContent: "", classList: { add(c) { t.shown = c; }, remove() {} } };
  const toast = make({ querySelectorAll: () => [], getElementById: id => (assert.equal(id, "toast"), t) });
  toast("Saved.");
  assert.equal(t.textContent, "Saved.");
  assert.equal(t.shown, "show");
});
