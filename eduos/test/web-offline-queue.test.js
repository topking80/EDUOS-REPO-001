import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";

// Runs the web app's own api and offline queue against a pretend browser session that another tab can replace.
const app = fs.readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const slice = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));
const PATH = "/api/safety/incidents/11111111-1111-4111-8111-111111111111/rollcall";
const teacher = { userId: "a", districtId: "d1", schoolId: "s1", role: "teacher", membershipRole: "teacher", tenantKind: "district" };
const reply = (status, body = {}) => ({ status, ok: status < 300, json: async () => body, text: async () => JSON.stringify(body) });

async function tab({ marks = 1 } = {}) {
  const browser = { me: { ...teacher }, token: "t1", posts: [], recorded: [], down: null, refuse: null, onPost: null };
  const fetch = async (path, { method, headers }) => {
    if (path === browser.down) throw new TypeError("network");
    if (path === "/api/csrf") return reply(200, { csrfToken: browser.token });
    if (path === "/api/me") return browser.me.tenantKind === "viewer" ? reply(403, { error: "district_context_required" }) : reply(200, browser.me);
    assert.equal(method, "POST");
    browser.onPost?.();
    browser.posts.push({ token: headers["x-csrf-token"], id: headers["idempotency-key"] });
    if (browser.me.tenantKind !== "district") return reply(403, { error: "district_context_required" });
    if (headers["x-csrf-token"] !== browser.token) return reply(403, { error: "csrf_validation_failed" });
    if (browser.refuse) return reply(403, { error: browser.refuse });
    browser.recorded.push({ by: browser.me.userId, id: headers["idempotency-key"] });
    return reply(201);
  };
  const state = { me: { ...teacher } }, toasts = [], bar = {}, stores = { meta: new Map(), queue: new Map() };
  const { OQ, api } = runInNewContext(`${slice("class ApiError", "// A change that failed")}
    ${slice("const OQ = {", "window.addEventListener(\"online\"")} ({ OQ, api })`, {
    state, fetch, crypto: webcrypto, TextEncoder, TextDecoder, navigator: { onLine: true },
    toast: m => toasts.push(m), document: { getElementById: () => bar }
  });
  // The storage alone is pretend: IndexedDB isn't in Node. Encryption, the owner check and flush() are the app's.
  OQ.tx = async (name, _mode, fn) => fn({
    get: k => stores[name].get(k), getAll: () => [...stores[name].values()], delete: k => { stores[name].delete(k); },
    put: (v, k) => { stores[name].set(k ?? v.id, v); }
  });
  let cleared = 0;
  OQ.clear = async () => { cleared++; stores.queue.clear(); stores.meta.clear(); OQ.key = null; };
  for (let i = 0; i < marks; i++) await OQ.enqueue(PATH, { mark: i }, { "idempotency-key": `key-${i}-0123456789`, "x-eduos-queued-at": new Date().toISOString() });
  return { browser, state, OQ, api, toasts, bar, queue: stores.queue, cleared: () => cleared };
}

it("a token made stale by a new session of the same person is refreshed and the change is sent", async () => {
  const t = await tab();
  t.api.csrf = "stale";
  await t.OQ.flush();
  assert.deepEqual(t.browser.recorded, [{ by: "a", id: "key-0-0123456789" }]);
  assert.equal(t.queue.size, 0);
});

it("a token refused mid-send is retried once with the same key", async () => {
  const t = await tab();
  t.browser.onPost = () => { t.browser.onPost = null; t.browser.token = "t2"; };
  await t.OQ.flush();
  assert.deepEqual(t.browser.posts, [{ token: "t1", id: "key-0-0123456789" }, { token: "t2", id: "key-0-0123456789" }]);
  assert.equal(t.browser.recorded.length, 1);
  assert.equal(t.queue.size, 0);
});

it("a token refused twice stops the queue and keeps every change", async () => {
  const t = await tab({ marks: 2 });
  let n = 1;
  t.browser.onPost = () => { t.browser.token = `t${++n}`; };
  await t.OQ.flush();
  assert.equal(t.browser.posts.length, 2);
  assert.equal(t.queue.size, 2);
});

for (const [what, change] of Object.entries({
  "another person": { userId: "b" }, "another school": { schoolId: "s2" }, "another district": { districtId: "d2" },
  "another role": { role: "parent" }, "a homeschool family": { tenantKind: "homeschool_family" }, "a viewer account": { tenantKind: "viewer" }
})) it(`${what} signed in from another tab: nothing is posted, everything is kept and the person is told`, async () => {
  const t = await tab({ marks: 2 });
  Object.assign(t.browser.me, change); t.browser.token = "t2";
  t.OQ.key = null; // as after a reload: cryptoKey() would read the owner again
  await t.OQ.flush();
  assert.equal(t.browser.posts.length, 0);
  assert.equal(t.queue.size, 2);
  assert.equal(t.cleared(), 0);
  assert.match(t.bar.textContent, /account or profile signed in to this browser changed\. 2 saved changes haven't been sent/);
  // Back in the right account, they go out as that person.
  t.browser.me = { ...teacher };
  await t.OQ.flush();
  assert.deepEqual(t.browser.recorded.map(r => r.by), ["a", "a"]);
  assert.equal(t.queue.size, 0);
});

it("the queue of the person now signed in survives a flush from another person's old tab", async () => {
  const t = await tab();
  t.state.me = { ...teacher, userId: "old" }; t.OQ.key = null;
  await t.OQ.flush();
  assert.equal(t.cleared(), 0);
  assert.equal(t.queue.size, 1);
});

for (const [what, change] of [["person", { userId: "b" }], ["kind of account (district_context_required)", { tenantKind: "private_school" }]])
  it(`a change of ${what} between two sends keeps what is left`, async () => {
    const t = await tab({ marks: 2 });
    t.browser.onPost = () => { if (t.browser.posts.length === 1) { Object.assign(t.browser.me, change); t.browser.token = "t2"; } };
    await t.OQ.flush();
    assert.deepEqual(t.browser.recorded, [{ by: "a", id: "key-0-0123456789" }]);
    assert.deepEqual([...t.queue.keys()], ["key-1-0123456789"]);
    assert.match(t.bar.textContent, /changed\. 1 saved change hasn't been sent/);
  });

it("a profile switch in this tab during a send never records the change under the new profile", async () => {
  const t = await tab();
  t.browser.onPost = () => { t.browser.onPost = null; t.state.me = { ...teacher, role: "parent" }; t.browser.me = t.state.me; t.browser.token = t.api.csrf = "t2"; };
  await t.OQ.flush();
  assert.equal(t.browser.recorded.length, 0);
  assert.equal(t.queue.size, 1);
});

it("a genuine refusal for the same person and profile is dropped, and they are told", async () => {
  const t = await tab();
  t.browser.refuse = "forbidden";
  await t.OQ.flush();
  assert.equal(t.browser.posts.length, 1);
  assert.equal(t.queue.size, 0);
  assert.match(t.toasts.at(-1), /too old or refused/);
});

for (const path of ["/api/me", "/api/csrf"]) it(`${path} failing keeps everything and doesn't claim the account changed`, async () => {
  const t = await tab();
  t.browser.down = path;
  await t.OQ.flush();
  assert.equal(t.browser.posts.length, 0);
  assert.equal(t.queue.size, 1);
  assert.match(t.bar.textContent, /waiting to send/);
});

it("/api/me failing after a refusal keeps the change", async () => {
  const t = await tab();
  t.browser.refuse = "forbidden";
  t.browser.onPost = () => { t.browser.down = "/api/me"; };
  await t.OQ.flush();
  assert.equal(t.browser.posts.length, 1);
  assert.equal(t.queue.size, 1);
});

it("a change past 24 hours is still deleted when the account can't be checked", async () => {
  const t = await tab();
  for (const e of t.queue.values()) e.at -= 25 * 3600 * 1000;
  t.browser.down = "/api/me";
  await t.OQ.flush();
  assert.equal(t.queue.size, 0);
  assert.match(t.toasts.at(-1), /too old or refused/);
});
