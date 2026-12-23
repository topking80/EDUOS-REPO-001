// HD-03: the Help requests view. The API owns who sees what; this checks the screen's
// gating by role and status, and that it sends exactly what the API accepts.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const source = app.slice(app.indexOf("const SUPPORT_CATEGORY"), app.indexOf("// HD-01:"));

const render = async ({ role = "teacher", supportId = null, status = "new" } = {}) => {
  const asked = [], sent = [];
  const h = (tag, attrs = {}, ...kids) => ({ tag, attrs, kids: kids.flat(Infinity), value: "" });
  const request = { id: "r1", reference: "HD-1", category: "technical", impact: "blocked", subject: "Projector", status,
    createdAt: "2026-12-23T12:00:00Z", description: "Blank", replies: [] };
  const api = { get: async path => { asked.push(path); return { data: supportId ? request : [request] }; },
    post: async (path, body) => { sent.push([path, JSON.parse(JSON.stringify(body))]); return { data: request }; } };
  const VIEWS = { me: () => "account" };
  runInNewContext(source, { VIEWS, state: { me: { role }, supportId }, api, h, chip: (tone, label) => h("chip", {}, label), empty: text => h("p", {}, text),
    back: () => h("button"), ask: async () => true, toast: () => {}, openView: () => {}, tabsFor: () => [], fmtDay: String, fmtTime: String, encodeURIComponent });
  const view = await VIEWS.support();
  const all = [];
  const walk = node => { if (node && typeof node === "object") { all.push(node); (node.kids || []).forEach(walk); } };
  if (Array.isArray(view)) view.forEach(walk);
  const labels = all.filter(n => n.tag === "button").flatMap(n => n.kids.filter(k => typeof k === "string"));
  return { view, all, asked, sent, labels };
};

it("HD-03: roles without a help desk get another screen and nothing is asked", async () => {
  for (const role of ["pupil", "volunteer", "chief_of_staff", "athletic_trainer"]) {
    const r = await render({ role });
    assert.equal(r.view, "account", role);
    assert.deepEqual(r.asked, [], role);
  }
});

it("HD-03: reply, reopen and close follow the request's status", async () => {
  const open = await render({ supportId: "r1", status: "in_progress" });
  assert.ok(open.labels.includes("Send reply") && open.labels.includes("Close request"));
  assert.ok(!open.labels.some(l => l.includes("reopen")));
  assert.ok((await render({ supportId: "r1", status: "resolved" })).labels.some(l => l.includes("reopen")));
  const closed = await render({ supportId: "r1", status: "closed" });
  assert.deepEqual(closed.labels, ["All my requests"]);
});

it("HD-03: a new request sends the four fields the API accepts, trimmed", async () => {
  const r = await render();
  assert.deepEqual(r.asked, ["/api/support/requests"]);
  const field = id => r.all.find(n => n.attrs.id === `support-${id}`);
  Object.assign(field("category"), { value: "technical" });
  field("impact").value = "blocked"; field("subject").value = " Projector "; field("description").value = " Blank ";
  await r.all.find(n => n.tag === "form").attrs.onsubmit({ preventDefault() {} });
  assert.deepEqual(r.sent, [["/api/support/requests", { category: "technical", impact: "blocked", subject: "Projector", description: "Blank" }]]);
});
