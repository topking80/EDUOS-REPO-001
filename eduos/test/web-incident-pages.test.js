// TRN-05: the bus incident panel reads every page of reports, and says so when a later page fails.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const cut = (start, end) => { const from = app.indexOf(start), to = app.indexOf(end, from); assert.ok(from >= 0 && to > from, start); return app.slice(from, to); };
const source = cut("async function allPages(", "const ELIG_LABEL") + cut("const INCIDENT_KIND", "// A crew member's own tab");
const BASE = "/api/transport/incident-reports";
const report = (id, status) => ({ id, status, routeId: "rt1", kind: "delay", summary: `Report ${id}`, occurredAt: "2026-12-29T12:00:00Z" });

const render = async (pages, routes = null) => {
  const asked = [], all = []; let refreshed = 0;
  const h = (tag, attrs = {}, ...kids) => ({ tag, attrs, kids: kids.flat(Infinity), value: "" });
  const api = { get: async path => {
    asked.push(path);
    if (path === "/api/transport/routes") return { data: [{ id: "rt1", bus_label: "Bus 5", name: "North" }] };
    if (!pages[path]) throw Object.assign(new Error("unavailable"), { status: 503 });
    return pages[path];
  } };
  const context = { api, h, actList: v => Array.isArray(v) ? v : [], safe: async (p, fallback = null) => { try { return await p; } catch { return fallback; } },
    chip: (tone, label) => h("chip", {}, label), empty: text => h("p", {}, text), ask: async () => null, toast: () => {}, fmtDay: String, fmtTime: String };
  runInNewContext(`${source}\nthis.panel = incidentPanel;`, context);
  const walk = node => { if (node && typeof node === "object") { all.push(node); node.kids.forEach(walk); } };
  walk(await context.panel(routes, () => { refreshed++; }));
  const text = all.flatMap(n => n.kids.filter(k => typeof k === "string"));
  return { asked: asked.filter(p => p.startsWith(BASE)), all, text, refreshed: () => refreshed };
};
const first = { data: [report("a", "open")], page: { nextOffset: 200 } };

it("TRN-05: a leader and a driver see reports past the first page", async () => {
  for (const routes of [null, [{ id: "rt1", bus_label: "Bus 5", name: "North" }]]) {
    const r = await render({ [BASE]: first, [`${BASE}?offset=200`]: { data: [report("b", "open")], page: { nextOffset: null } } }, routes);
    assert.deepEqual(r.asked, [BASE, `${BASE}?offset=200`]);
    assert.ok(r.text.includes("Report a") && r.text.includes("Report b"));
    assert.equal(r.all.filter(n => n.attrs["aria-label"]?.startsWith("Follow up:")).length, routes ? 0 : 2);
    assert.ok(!r.all.some(n => n.attrs.role === "alert"));
  }
});

it("TRN-05: a later page that fails keeps what arrived, says the rest didn't load and offers a retry", async () => {
  const r = await render({ [BASE]: first });
  assert.ok(r.text.includes("Report a"));
  assert.ok(r.all.some(n => n.attrs.role === "alert") && r.text.includes("Showing 1 reports. The rest didn't load."));
  r.all.find(n => n.tag === "button" && n.kids.includes("Retry reports")).attrs.onclick();
  assert.equal(r.refreshed(), 1);
});

it("TRN-05: a first page that fails is an error, never an empty list", async () => {
  const r = await render({});
  assert.ok(r.text.includes("Couldn't load the reports. Try again."));
  assert.ok(!r.text.includes("No bus incidents have been reported."));
});
