// APP-01: the pupil's Home must not call practice "not assigned" when the
// learning path simply failed to load.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const from = app.indexOf("VIEWS.home = async () => {");
const source = app.slice(from, app.indexOf("\n};\n", from) + 4);

async function home(path, onLine = true) {
  const went = [], none = () => null;
  const h = (tag, attrs = {}, ...kids) => ({ tag, attrs, kids: kids.flat(Infinity).filter(Boolean) });
  const context = {
    VIEWS: {}, h, state: { me: { role: "guardian" } }, document: { body: { classList: { toggle: none } } }, navigator: { onLine },
    api: { get: async url => { if (url === "/api/christie/path") return path(); throw Object.assign(new Error("off"), { status: 500 }); } },
    safe: async p => { try { return await p; } catch { return null; } },
    go: view => went.push(view),
    scanCard: none, remoteLessonsCard: none, heroIcon: none, ring: none, icon: none, busCard: none, announcementsCard: none
  };
  runInNewContext(source, context);
  const all = node => node && typeof node === "object" ? [node, ...(node.kids || []).flatMap(all)] : [];
  const nodes = (await context.VIEWS.home()).flatMap(all);
  const text = nodes.flatMap(n => n.kids.filter(k => typeof k === "string"));
  const retry = nodes.find(n => n.kids.includes("Retry practice"));
  return { text, retry, went };
}

it("APP-01: a failed learning path says so and offers Retry", async () => {
  const { text, retry, went } = await home(async () => { throw Object.assign(new Error("boom"), { status: 500 }); });
  assert.ok(text.includes("Practice didn't load"));
  assert.ok(!text.includes("No practice assigned yet"));
  assert.ok(!text.some(t => /skills mastered/.test(t)));
  retry.attrs.onclick();
  assert.deepEqual(went, ["home"]);
});

it("APP-01: an unlinked sign-in is sent to the school office, with no Retry", async () => {
  const { text, retry } = await home(async () => { throw Object.assign(new Error("no"), { status: 403, body: { error: "no_linked_learner" } }); });
  assert.ok(text.includes("Practice isn't set up yet"));
  assert.ok(text.some(t => /school office/.test(t)));
  assert.equal(retry, undefined);
});

it("APP-01: offline says offline", async () => {
  const { text } = await home(async () => { throw new TypeError("fetch failed"); }, false);
  assert.ok(text.includes("You're offline. EduOS needs a connection to show school data."));
});

it("APP-01: a path with no skills still says none is assigned", async () => {
  const { text, retry } = await home(async () => ({ data: { skills: [] } }));
  assert.ok(text.includes("No practice assigned yet"));
  assert.equal(retry, undefined);
});
