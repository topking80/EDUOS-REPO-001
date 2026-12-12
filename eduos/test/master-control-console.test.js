// FED-09: the Master Control console's service screen, run against a stub DOM
// and a stub API. It checks who sees the screen and that the two-person rule
// holds in the UI: an operator is never offered approval of their own allocation.
import { test } from "node:test";
import assert from "node:assert/strict";

class FakeNode {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.kids = []; this.on = {}; this.value = ""; this.parent = null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { this.on[t] = f; }
  adopt(kids) { return kids.map(k => { const n = k instanceof FakeNode ? k : Object.assign(new FakeNode("#text"), { text: String(k) }); n.parent = this; return n; }); }
  append(...k) { this.kids.push(...this.adopt(k)); }
  prepend(...k) { this.kids.unshift(...this.adopt(k)); }
  replaceChildren(...k) { this.kids = this.adopt(k); }
  replaceWith(n) { const i = this.parent.kids.indexOf(this); this.parent.kids.splice(i, 1, ...this.parent.adopt([n])); }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter(k => k !== this); }
  cloneNode() { const c = new FakeNode(this.tag); c.attrs = { ...this.attrs }; c.kids = this.kids.map(k => k.cloneNode()); c.text = this.text; return c; }
  get textContent() { return this.tag === "#text" ? this.text : this.kids.map(k => k.textContent).join(""); }
  all(pred, out = []) { if (pred(this)) out.push(this); for (const k of this.kids) k.all(pred, out); return out; }
}

const ME = "op-recorder";
async function renderConsole({ platformOperator, tag }) {
  const els = { main: new FakeNode("main"), who: new FakeNode("span") };
  const posts = [];
  globalThis.Node = FakeNode;
  globalThis.location = { search: "", reload() {} };
  globalThis.document = { getElementById: id => els[id], createElement: tag => new FakeNode(tag) };
  const routes = {
    "/me": { principalId: ME, name: "Recorder", csrfToken: "t", roles: [], delegationsGiven: [], delegationsReceived: [] },
    "/catalog": { roles: [], policies: [] },
    "/nodes": [{ id: "platform", kind: "platform", name: "Platform", status: "active" },
      { id: "d1", kind: "district", parent_id: "platform", name: "District One", status: "active" }],
    "/nodes/platform": { node: { id: "platform", kind: "platform", name: "Platform", effective_from: "2020-01-01" }, assignments: null },
    "/signing-keys": { keys: [], configured: null },
    "/operators/review": { days: 90, accounts: [] },
    "/cost-allocations": [
      { id: "ca-0000000000000001", service_key: "regional-support", period_start: "2020-01-01", period_end: "2020-01-31", total_cents: "5", basis: "equal", status: "draft", recorded_by: ME },
      { id: "ca-0000000000000002", service_key: "regional-support", period_start: "2020-02-01", period_end: "2020-02-29", total_cents: "12345", basis: "equal", status: "draft", recorded_by: "op-other" }],
    "/districts/d1/service-entitlements": [{ id: "ent-0000000000000001", service_key: "regional-support", effective_from: "2020-01-01" }],
  };
  globalThis.fetch = async (url, opts = {}) => {
    const path = url.replace(/^\/mc\/api/, "");
    if (opts.method && opts.method !== "GET") posts.push(path);
    const check = path.match(/^\/check\?capability=([^&]+)/);
    const data = check ? { allowed: platformOperator && decodeURIComponent(check[1]) === "platform.config.manage" } : routes[path.split("?")[0]] ?? [];
    return { ok: true, status: 200, json: async () => ({ data }) };
  };
  await import(`../src/master-control/console/mc.js?${tag}`);
  for (let i = 0; i < 100 && !els.main.all(n => n.tag === "nav").length; i++) await new Promise(r => setTimeout(r, 5));
  const card = els.main.all(n => n.attrs["aria-label"] === "Services and cost allocation")[0];
  assert.ok(els.main.all(n => n.tag === "nav").length, "the console rendered");
  return { card, posts };
}
const buttons = (node, label) => node.all(n => n.tag === "button" && n.textContent === label);
const rowOf = (card, id) => card.all(n => n.tag === "tr" && n.textContent.includes(id))[0];

test("FED-09 console: a platform operator manages services, entitlements and allocations, never approving their own", async () => {
  const { card, posts } = await renderConsole({ platformOperator: true, tag: "operator" });
  assert.ok(card, "the screen shows for a platform operator");
  for (const label of ["Add service", "Retire service", "Grant", "Record allocation", "Revoke"]) assert.equal(buttons(card, label).length, 1, label);
  assert.match(card.textContent, /District One/);
  const own = rowOf(card, "ca-0000000000000001"), other = rowOf(card, "ca-0000000000000002");
  assert.equal(buttons(own, "Approve").length, 0, "no approval of one's own allocation");
  assert.match(own.textContent, /Another operator approves this/);
  assert.match(other.textContent, /\$123\.45/);
  const [approve] = buttons(other, "Approve");
  assert.ok(approve, "another operator's draft can be approved");
  await approve.on.click();
  assert.deepEqual(posts, ["/cost-allocations/ca-0000000000000002/approve"]);
});

test("FED-09 console: an operator without platform.config.manage doesn't get the screen", async () => {
  const { card } = await renderConsole({ platformOperator: false, tag: "other" });
  assert.equal(card, undefined);
});
