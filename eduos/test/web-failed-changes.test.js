import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// Buttons that await a change with no catch of their own (approve a pick-up adult, refuse a release,
// lift a restriction) used to fail with no message at all.
const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const slice = (from, to) => { const i = app.indexOf(from), j = app.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return app.slice(i, j); };

function load(respond) {
  const ctx = vm.createContext({ state: {}, crypto, fetch: async (path, o) => respond(path, o) });
  vm.runInContext(slice("class ApiError", "const safe = async"), ctx);
  return { api: vm.runInContext("api", ctx), textOf: vm.runInContext("writeFailedText", ctx) };
}
const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
const failure = async p => { try { await p; } catch (e) { return e; } assert.fail("it should have been refused"); };

test("a change the server refuses, or that never arrives, has words for the person", async () => {
  for (const [status, want] of [[401, /signed out/], [403, /can't do that/], [404, /Reload/], [409, /Reload/], [429, /Wait a minute/], [500, /didn't work/]]) {
    const { api, textOf } = load(path => path === "/api/csrf" ? reply(200, { csrfToken: "c" }) : reply(status, { error: "x" }));
    for (const send of ["post", "put", "patch", "del"]) assert.match(textOf(await failure(api[send]("/api/pickup/deny"))), want, `${send} ${status}`);
  }
  const { api, textOf } = load(() => { throw new TypeError("Failed to fetch"); });
  assert.match(textOf(await failure(api.post("/api/pickup/deny"))), /No connection/, "even the token request before it failed");
});

test("a failed read or a bug in the page says nothing here", async () => {
  const { api, textOf } = load(() => reply(500, { error: "x" }));
  assert.equal(textOf(await failure(api.get("/api/notifications?summary=1"))), null);
  assert.equal(textOf(new TypeError("undefined is not a function")), null);
  assert.equal(textOf(undefined), null);
});

test("the page listens for what no screen caught", () => {
  assert.match(app, /addEventListener\("unhandledrejection", e => \{ const text = writeFailedText\(e\.reason\); if \(text\) toast\(text\); \}\)/);
});
