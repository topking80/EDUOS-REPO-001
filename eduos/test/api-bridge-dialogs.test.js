import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// AGENTS.md: the web app never uses prompt, confirm or alert. The legacy main-site workspace uses its in-page ask() dialog.
const bridge = readFileSync(new URL("../public/api-bridge.js", import.meta.url), "utf8");

test("api-bridge.js uses no browser prompt, confirm or alert", () => {
  assert.doesNotMatch(bridge, /(^|[^.\w])(prompt|confirm|alert)\(/m);
  assert.doesNotMatch(bridge, /window\.(prompt|confirm|alert)\b/);
});

test("ask() is a labelled modal dialog that resolves null on Cancel or Escape", () => {
  assert.match(bridge, /function ask\(\{title,text="",fields=\[\],confirm="OK",cancel="Cancel",danger=false\}\)/);
  assert.match(bridge, /dlg\.setAttribute\("aria-labelledby"/);
  assert.match(bridge, /lab\.htmlFor=inp\.id/);
  assert.match(bridge, /dlg\.showModal\(\)/);
  assert.match(bridge, /no\.addEventListener\("click",\(\)=>done\(null\)\)/);
  assert.match(bridge, /dlg\.addEventListener\("cancel",e=>\{e\.preventDefault\(\);done\(null\);\}\)/);
});

test("every former native dialog now cancels its action on Cancel", () => {
  for (const guard of [
    /title:"Resolve this exception".*?if\(!r\)return true;/,
    /title:"Revoke this permission grant\?".*?if\(!r\)return;/,
    /title:"Add a staff case note".*?if\(!r\)return;/,
    /title:"Record first attendance for someone else\?".*?minlength:3,maxlength:300.*?if\(!r\)return true;/,
    /!\(await ask\(\{title:"Disable this account\?"/,
    /!\(await ask\(\{title:"Disable this webhook\?"/,
    /title:"Permanently delete this student's education record\?"[\s\S]*?minlength:20,maxlength:1000[\s\S]*?if\(!f\)return true;/,
  ]) assert.match(bridge, guard);
});

test("one-time invitation and signing secret inputs have visible labels", () => {
  for (const id of ["api-invite-url", "api-webhook-secret"]) {
    assert.match(bridge, new RegExp(`<label for="${id}"><strong>[^<]+</strong></label><input readonly[^>]*id="${id}"`));
  }
});
