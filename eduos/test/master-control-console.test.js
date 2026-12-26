// FED-09: the Master Control console's service screen, run against a stub DOM
// and a stub API. It checks who sees the screen and that the two-person rule
// holds in the UI: an operator is never offered approval of their own allocation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

class FakeNode {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.kids = []; this.on = {}; this.value = ""; this.parent = null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { this.on[t] = f; }
  adopt(kids) { return kids.map(k => { const n = k instanceof FakeNode ? k : Object.assign(new FakeNode("#text"), { text: String(k) }); n.parent = this; return n; }); }
  append(...k) { this.kids.push(...this.adopt(k)); }
  prepend(...k) { this.kids.unshift(...this.adopt(k)); }
  replaceChildren(...k) { this.kids = this.adopt(k); }
  replaceWith(n) { const i = this.parent.kids.indexOf(this); this.parent.kids.splice(i, 1, ...this.parent.adopt([n])); }
  focus() { FakeNode.focused = this; }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter(k => k !== this); }
  cloneNode() { const c = new FakeNode(this.tag); c.attrs = { ...this.attrs }; c.kids = this.kids.map(k => k.cloneNode()); c.text = this.text; return c; }
  get textContent() { return this.tag === "#text" ? this.text : this.kids.map(k => k.textContent).join(""); }
  all(pred, out = []) { if (pred(this)) out.push(this); for (const k of this.kids) k.all(pred, out); return out; }
}

const ME = "op-recorder";
async function renderConsole({ platformOperator, tag, more = {}, caps = ["platform.config.manage"] }) {
  const els = { main: new FakeNode("main"), who: new FakeNode("span") };
  const posts = [], bodies = [];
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
    ...more,
  };
  globalThis.fetch = async (url, opts = {}) => {
    const path = url.replace(/^\/mc\/api/, "");
    if (opts.method && opts.method !== "GET") { posts.push(path); bodies.push(opts.body && JSON.parse(opts.body)); }
    const check = path.match(/^\/check\?capability=([^&]+)/);
    const data = check ? { allowed: platformOperator && caps.includes(decodeURIComponent(check[1])) } : routes[path.split("?")[0]] ?? [];
    return { ok: true, status: 200, json: async () => ({ data }) };
  };
  await import(`../src/master-control/console/mc.js?${tag}`);
  for (let i = 0; i < 100 && !els.main.all(n => n.tag === "nav").length; i++) await new Promise(r => setTimeout(r, 5));
  const card = els.main.all(n => n.attrs["aria-label"] === "Services and cost allocation")[0];
  assert.ok(els.main.all(n => n.tag === "nav").length, "the console rendered");
  return { card, posts, bodies, main: els.main };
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

test("the console asks in the page, never in a browser pop-up", () => {
  const dir = new URL("../src/master-control/console/", import.meta.url);
  for (const f of readdirSync(dir).filter(f => f.endsWith(".js")))
    assert.doesNotMatch(readFileSync(new URL(f, dir), "utf8"), /(^|[^\w$])(prompt|confirm|alert)\(/m, f);
});

test("a reason is asked for beside its button: labelled, focused, sent once given, and dropped on Cancel", async () => {
  const { main, posts, bodies } = await renderConsole({ platformOperator: true, tag: "asks", caps: ["exchange.share", "policy.distribute"], more: {
    "/nodes/platform": { node: { id: "platform", kind: "platform", name: "Platform", effective_from: "2020-01-01" },
      assignments: [{ id: "ra-1", principal_id: "op-x", name: "Xan", role: "Platform operator", status: "active", effective_from: "2020-01-01" }] },
    "/policy-releases": [{ id: "rel-1", kind: "release", reason: "First", status: "piloting", issued: 1, targets: 2, accepted: 0, objected: 0 }],
    "/exchange-agreements": [{ id: "ex-1", status: "active", producerNodeId: "platform", recipientNodeId: "d1", datasetName: "Attendance", purpose: "report", minCellSize: 10, effectiveFrom: "2020-01-01", effectiveTo: "2030-01-01", deliveries: 0 }],
  } });
  const section = label => main.all(n => n.attrs["aria-label"] === label && n.tag === "section")[0];
  const open = (label, button) => { buttons(section(label), button)[0].on.click(); return section(label).all(n => n.tag === "form" && n.attrs["aria-label"] === button)[0]; };
  const inputs = form => form.all(n => ["input", "textarea"].includes(n.tag));
  // Sending redraws the page; wait until the form it replaced is gone.
  const submit = async form => { await form.on.submit({ preventDefault() {} });
    for (let i = 0; i < 100 && main.all(n => n === form).length; i++) await new Promise(r => setTimeout(r, 5)); };

  let form = open("Roles here", "Revoke");
  assert.match(form.textContent, /Reason for revoking Platform operator from Xan/);
  const [why] = inputs(form);
  assert.equal(why.parent.tag, "label"); assert.equal(FakeNode.focused, why);
  assert.deepEqual([why.attrs.required, why.attrs.minlength, why.attrs.maxlength], ["", 3, 300]);
  buttons(form, "Cancel")[0].on.click();
  assert.equal(section("Roles here").all(n => n.tag === "form").length, 0);
  assert.equal(FakeNode.focused, buttons(section("Roles here"), "Revoke")[0], "focus goes back to the button");
  assert.deepEqual(posts, [], "Cancel sends nothing");

  form = open("Roles here", "Revoke"); inputs(form)[0].value = " left the office "; await submit(form);
  // Replacing a key takes the key, over several lines if it has them, and a reason.
  form = open("Exchange agreements", "Replace key");
  assert.deepEqual(inputs(form).map(i => i.tag), ["textarea", "input"]);
  inputs(form)[0].value = "line one\nline two"; inputs(form)[1].value = "planned rotation"; await submit(form);
  // A note is what overrides waiting pilots, so none given doesn't force.
  form = open("Policy releases", "Promote"); assert.equal("required" in inputs(form)[0].attrs, false); await submit(form);
  form = open("Policy releases", "Promote"); inputs(form)[0].value = "board approved"; await submit(form);
  assert.deepEqual(posts, ["/assignments/ra-1/revoke", "/exchange-agreements/ex-1/rotate-key", "/policy-releases/rel-1/promote", "/policy-releases/rel-1/promote"]);
  assert.deepEqual(bodies, [{ reason: "left the office" }, { publicKey: "line one\nline two", reason: "planned rotation" }, { force: false }, { note: "board approved", force: true }]);
});
