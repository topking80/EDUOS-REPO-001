// APP-10: a plan copy with no confirmed answer must not invite a second copy.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const from = app.indexOf("const copyUnconfirmed = ");
const source = app.slice(from, app.indexOf("VIEWS.coachplan = async"));

class ApiError extends Error { constructor(status) { super("x"); this.status = status; } }

async function copy(failure) {
  const said = [], went = [], button = { disabled: false }, posts = [];
  const context = { ApiError, toast: t => said.push(t), go: v => went.push(v), openView: v => went.push(v),
    api: { post: async url => { posts.push(url); if (failure) throw failure; return { data: { id: "p2" } }; } } };
  runInNewContext(`${source}\nthis.copy = copyCoachingPlan;`, context);
  await context.copy("m1", button);
  return { said, went, button, posts };
}

it("APP-10: no answer or a server error shows the plans and leaves the button off", async () => {
  for (const failure of [new TypeError("fetch failed"), new ApiError(500), new ApiError(504)]) {
    const r = await copy(failure);
    assert.match(r.said.at(-1), /couldn't confirm the copy/);
    assert.deepEqual(r.went, ["teams"]);
    assert.equal(r.button.disabled, true);
    assert.equal(r.posts.length, 1);
  }
});

it("APP-10: a refusal can be tried again; a success opens the new plan", async () => {
  const refused = await copy(new ApiError(409));
  assert.equal(refused.said.at(-1), "Couldn't copy it.");
  assert.equal(refused.button.disabled, false);
  assert.deepEqual(refused.went, []);
  assert.deepEqual((await copy()).went, ["coachplan"]);
});

it("APP-10: every place that copies a plan hands over its button", () => {
  const calls = [...app.matchAll(/=> copyCoachingPlan\(([^)]*)\)/g)].map(m => m[1]);
  assert.equal(calls.length, 2);
  for (const args of calls) assert.match(args, /, e\.currentTarget$/);
});

// The co-written draft's button keeps its call inline, behind the unsaved-edits guard, so run that handler.
async function copyDraft(failure, dirty = false) {
  const at = app.indexOf("onclick: async e => { const button = e.currentTarget; button.disabled = !ed.dirty;");
  const handler = app.slice(at + "onclick: ".length, app.indexOf(' }, "Copy to my plans")', at));
  const said = [], went = [], button = { disabled: false };
  const context = { ApiError, d: { id: "d1" }, ed: { dirty }, unsaved: () => dirty, toast: t => said.push(t), go: v => went.push(v), openView: v => went.push(v),
    copyUnconfirmed: e => !(e instanceof ApiError) || e.status >= 500, COPY_UNCONFIRMED: "unconfirmed",
    api: { post: async () => { if (failure) throw failure; return { data: { id: "p2" } }; } } };
  runInNewContext(`this.click = ${handler};`, context);
  await context.click({ currentTarget: button });
  return { said, went, button };
}

it("APP-10: a co-written draft copy follows the same rule", async () => {
  const lost = await copyDraft(new ApiError(503));
  assert.deepEqual(lost.went, ["teams"]);
  assert.equal(lost.button.disabled, true);
  const incomplete = await copyDraft(Object.assign(new ApiError(422), { body: { error: "draft_incomplete" } }));
  assert.match(incomplete.said.at(-1), /title for every drill/);
  assert.equal(incomplete.button.disabled, false);
  assert.equal((await copyDraft(null, true)).button.disabled, false);
});

// The plans view the person is sent to: a principal has no teams list, and a failed load is not "no plans".
async function plansView(role, plans) {
  const view = app.slice(app.indexOf("VIEWS.teams = async"), app.indexOf("\n};", app.indexOf("VIEWS.teams = async")) + 3);
  const asked = [], text = [];
  const h = (tag, props, ...children) => { for (const c of children.flat()) if (typeof c === "string") text.push(c); return { tag }; };
  const context = { VIEWS: {}, h, state: { me: { role } }, COACH_KIND: {}, tabsFor: () => [], back: () => null, icon: () => null, empty: t => h("p", {}, t),
    safe: p => p.catch(() => null), supplyRequestsCard: async () => null, associationNoticesCard: async () => null,
    api: { get: async url => { asked.push(url);
      if (url === "/api/coach/teams") { if (role === "principal") throw new ApiError(403); return { data: { teams: [], elsewhere: [] } }; }
      if (!plans) throw new ApiError(500);
      return { data: plans }; } } };
  runInNewContext(view, context);
  await context.VIEWS.teams();
  return { asked, text };
}

it("APP-10: a principal can open their plans, without the teams list", async () => {
  const r = await plansView("principal", []);
  assert.deepEqual(r.asked, ["/api/coaching/plans"]);
  assert.ok(r.text.includes("My plans"));
  assert.ok(!r.text.some(t => t.startsWith("You aren't a coach")));
});

it("APP-10: plans that fail to load say so instead of looking empty", async () => {
  const r = await plansView("teacher", null);
  assert.ok(r.text.includes("Your plans didn't load."));
  assert.ok(r.text.includes("Retry plans"));
  assert.ok(!r.text.some(t => t.startsWith("Plans you write are yours")));
});
