// APP-13: an inspection or schedule with no confirmed answer must not invite a second one.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const view = app.slice(app.indexOf("async function facilityPlanningPanels()"), app.indexOf("const PART_ERRORS = "));
const from = view.indexOf("  const addOnce = async ");
const source = view.slice(from, view.indexOf("\n  };\n", from) + 5);

class ApiError extends Error { constructor(status) { super("x"); this.status = status; } }

async function run(failure) {
  const said = [], button = { disabled: false };
  let calls = 0, refreshed = 0;
  const context = { ApiError, toast: t => said.push(t), refresh: () => { refreshed++; } };
  runInNewContext(`${source}\nthis.addOnce = addOnce;`, context);
  const press = () => context.addOnce(button, async () => { calls++; if (failure) throw failure; }, "Saved.", "Refused.");
  await Promise.all([press(), press()]);
  return { said, button, calls, refreshed };
}

it("APP-13: no answer or a server error is unconfirmed, sent once, and shows the list", async () => {
  for (const failure of [new TypeError("fetch failed"), new ApiError(500), new ApiError(504)]) {
    const r = await run(failure);
    assert.match(r.said.at(-1), /couldn't confirm that was saved/);
    assert.deepEqual([r.calls, r.refreshed, r.button.disabled], [1, 1, true]);
  }
});

it("APP-13: a refusal keeps the form; a success reports once", async () => {
  const refused = await run(new ApiError(400));
  assert.deepEqual([refused.said.join(), refused.refreshed, refused.button.disabled], ["Refused.", 0, false]);
  const saved = await run();
  assert.deepEqual([saved.said.join(), saved.calls, saved.refreshed], ["Saved.", 1, 1]);
});

it("APP-13: both forms that add a record use it", () => {
  assert.match(view, /addOnce\(record, \(\) => api\.post\("\/api\/facilities\/inspections"/);
  assert.match(view, /addOnce\(add, \(\) => api\.post\("\/api\/school-operations\/schedules"/);
});
