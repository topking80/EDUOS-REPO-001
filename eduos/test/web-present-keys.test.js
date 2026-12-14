import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";

// Audit 12 December 2026, WEBA-24: Space in the presenter moved to the next step even on a
// focused button, so a keyboard user couldn't press Exit or a timer button with Space.
const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const body = app.slice(app.indexOf("state.presentKeys = e => {"), app.indexOf('document.addEventListener("keydown", state.presentKeys);'));

class Element { constructor(match) { this.match = match; } closest(sel) { return this.match.some(m => sel.split(", ").includes(m)) ? this : null; } }
const handler = runInThisContext(`(function (state, move, exit, Element) { return ${body.slice(body.indexOf("e => {")).trim().replace(/;$/, "")}; })`);

function press(key, target) {
  const calls = []; let prevented = false;
  const h = handler({ tab: "present" }, n => calls.push(n), () => calls.push("exit"), Element);
  h({ key, target, preventDefault: () => { prevented = true; } });
  return { calls, prevented };
}

test("Space on a focused button or link is left to the browser", () => {
  for (const tag of ["button", "a[href]", "summary"]) assert.deepEqual(press(" ", new Element([tag])), { calls: [], prevented: false });
});

test("keys typed in a field stay in the field, but Escape still exits", () => {
  for (const key of [" ", "ArrowRight", "ArrowLeft", "PageDown"]) assert.deepEqual(press(key, new Element(["input"])), { calls: [], prevented: false });
  assert.deepEqual(press("Escape", new Element(["input"])).calls, ["exit"]);
});

test("elsewhere Space and the arrows still move between steps", () => {
  assert.deepEqual(press(" ", new Element([])), { calls: [1], prevented: true });
  assert.deepEqual(press("ArrowLeft", new Element([])), { calls: [-1], prevented: true });
  assert.deepEqual(press("ArrowRight", new Element(["button"])), { calls: [1], prevented: true });
});
