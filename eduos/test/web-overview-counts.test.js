// APP-04: a dashboard feed that fails must not read as a healthy zero.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const from = app.indexOf("VIEWS.overview = async () => {");
const source = app.slice(from, app.indexOf("\n};\n", from) + 4);

async function overview(failing, hosted = false) {
  const went = [], none = () => null;
  const h = (tag, attrs = {}, ...kids) => ({ tag, attrs, kids: kids.flat(Infinity).filter(Boolean) });
  const feeds = { "/api/transport/today": { routes: [] }, "/api/christie/review": [], "/api/comms/reports": [], "/api/learning/approvals": { lessons: [], sources: [], skills: [] } };
  const context = {
    VIEWS: {}, h, state: { me: { role: hosted ? "principal" : "superintendent" } }, go: view => went.push(view),
    api: { get: async url => {
      if (url === "/api/home") return { data: {} };
      if (hosted && url === "/api/node/hosting") return { data: { hosted: true, expiresAt: "2027-01-01T00:00:00Z" } };
      if (hosted && url === "/api/transport/today") return { data: { routes: [] } };
      if (failing || !(url in feeds)) throw Object.assign(new Error("boom"), { status: 500 });
      return { data: feeds[url] };
    } },
    safe: async p => { try { return await p; } catch { return null; } },
    chip: (kind, text) => h("span", { kind }, text), stat: none, heroIcon: none, icon: none, announcementsCard: none, fmtTime: none, announceForm: none, bellScheduleCard: none, schoolCalendarCard: none
  };
  runInNewContext(source, context);
  const all = node => node && typeof node === "object" ? [node, ...(node.kids || []).flatMap(all)] : [];
  const nodes = (await context.VIEWS.overview()).flatMap(all);
  const text = nodes.flatMap(n => n.kids.filter(k => typeof k === "string"));
  return { text, retry: nodes.find(n => n.kids.includes("Retry counts")), went };
}

it("APP-04: failed counts say Unavailable and offer Retry", async () => {
  const { text, retry, went } = await overview(true);
  assert.equal(text.filter(t => t === "Unavailable").length, 3);
  assert.ok(text.includes("Bus status unavailable."));
  assert.ok(!text.includes("0"));
  retry.attrs.onclick();
  assert.deepEqual(went, ["overview"]);
});

it("APP-04: a partner node covering the school shows no false alarm", async () => {
  const { retry } = await overview(true, true);
  assert.equal(retry, undefined);
});

it("APP-04: counts that loaded as zero still read zero", async () => {
  const { text, retry } = await overview(false);
  assert.equal(text.filter(t => t === "0").length, 3);
  assert.ok(!text.includes("Unavailable"));
  assert.ok(text.some(t => t.startsWith("0 bus runs today")));
  assert.equal(retry, undefined);
});
