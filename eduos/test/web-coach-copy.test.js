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
