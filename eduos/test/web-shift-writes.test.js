// APP-15: a shift change with no confirmed answer must say so and show the list, not report failure.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const start = app.indexOf("async function substituteCoverageView(date)");
const from = app.indexOf("  const write = async (control, call, done, refused, keep = false) => {", start);
const source = app.slice(from, app.indexOf("\n  };\n", from) + 5);

class ApiError extends Error { constructor(status) { super("x"); this.status = status; } }

async function run(failure, keep) {
  const said = [], control = { disabled: false };
  let calls = 0, refreshed = 0;
  const context = { ApiError, toast: t => said.push(t), refresh: () => { refreshed++; } };
  runInNewContext(`${source}\nthis.write = write;`, context);
  const call = async () => { calls++; if (failure) throw failure; };
  const press = () => context.write(control, call, "Saved.", () => "Refused.", keep);
  await Promise.all([press(), press()]);
  return { said, control, calls, refreshed };
}

it("APP-15: no answer or a server error is unconfirmed, sent once, and reloads even a form", async () => {
  for (const failure of [new TypeError("fetch failed"), new ApiError(500), new ApiError(504)]) {
    const r = await run(failure, true);
    assert.match(r.said.at(-1), /couldn't confirm that change/);
    assert.equal(r.calls, 1);
    assert.equal(r.refreshed, 1);
    assert.equal(r.control.disabled, true);
  }
});

it("APP-15: a refused form stays as typed; a refused shift action reloads; success reports once", async () => {
  const form = await run(new ApiError(400), true);
  assert.deepEqual([form.said.at(-1), form.control.disabled, form.refreshed], ["Refused.", false, 0]);
  assert.equal((await run(new ApiError(409))).refreshed, 1);
  const saved = await run();
  assert.deepEqual([saved.said.join(), saved.calls, saved.refreshed], ["Saved.", 1, 1]);
});

it("APP-15: every shift write goes through that rule", () => {
  const view = app.slice(start, app.indexOf("  const memberSelect = h(\"select\"", start));
  const writes = view.match(/api\.post\([`"]\/api\/substitute-coverage\/shifts/g);
  assert.equal(writes.length, 8);
  assert.equal(view.match(/\(\) => api\.post\([`"]\/api\/substitute-coverage\/shifts/g).length, writes.length);
});

it("APP-15: shift lists that failed to load say so instead of looking empty", () => {
  const list = app.slice(app.indexOf("  const shiftsLoaded = ", start), app.indexOf("  const day = staffField(\"Date\"", start));
  const text = [];
  const h = (tag, props, ...children) => { for (const c of children.flat()) if (typeof c === "string") text.push(c); return { tag }; };
  const context = { h, refresh: () => {}, empty: t => h("p", {}, t), allResponse: { data: [] }, openResponse: null, assignedResponse: { data: [] } };
  runInNewContext(`${list}\nthis.list = loadedShiftList;`, context);
  context.list([], "all");
  assert.ok(text.includes("Retry shifts"));
  assert.ok(!text.includes("No shifts to display."));
});

it("APP-15: a request that already arrived says so instead of claiming a new one", async () => {
  const said = [];
  const context = { ApiError, toast: t => said.push(t), refresh: () => {} };
  runInNewContext(`${source}\nthis.write = write;`, context);
  await context.write({ disabled: false }, async () => "Already received.", "Coverage requested.", () => "Refused.", true);
  await context.write({ disabled: false }, async () => ({ data: {} }), "Coverage requested.", () => "Refused.", true);
  assert.deepEqual(said, ["Already received.", "Coverage requested."]);
});

it("APP-15: a re-sent request keeps its key until it is answered or a shift is cancelled", async () => {
  const between = (a, b) => app.slice(app.indexOf(a), app.indexOf(b, app.indexOf(a)));
  const submit = between('() => api.post("/api/substitute-coverage/shifts", body', ', "Coverage requested."');
  const keys = [];
  let lost = true;
  const context = { crypto, api: { post: async (path, body, headers) => {
    keys.push(headers["idempotency-key"]);
    if (lost) throw new TypeError("fetch failed");
    return { data: {} };
  } } };
  runInNewContext(`${between("const unanswered =", "// A change that failed")}
${between("  const forgetShiftKeys =", "  const shiftActions =")}
this.send = body => { const entry = "shift " + JSON.stringify(body); return (${submit})(); };
this.cancelled = forgetShiftKeys;
this.stockKey = () => keyFor("stock");`, context);
  const body = { shiftDate: "2027-01-12" };
  await assert.rejects(context.send(body));
  lost = false;
  await context.send(body);
  assert.equal(keys[1], keys[0], "the re-send carries the same key");
  await context.send(body);
  assert.notEqual(keys[2], keys[1], "an answered request is finished with");
  lost = true;
  await assert.rejects(context.send(body));
  const stock = context.stockKey();
  context.cancelled();
  lost = false;
  await context.send(body);
  assert.notEqual(keys[4], keys[3], "after a cancel it is a new request");
  assert.equal(context.stockKey(), stock, "a cancel leaves other entries alone");
});
