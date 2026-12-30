// APP-13: a stock movement with no confirmed answer must not invite a second entry.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const from = app.indexOf("  const stockForm = () => {");
const source = app.slice(from, app.indexOf("  const addForm = () => {", from));

class ApiError extends Error { constructor(status) { super("x"); this.status = status; } }

// The form is built with stub elements: every select and input starts with the value set here.
function stock(post) {
  const made = [], said = [], posts = [], keys = [], kept = new Map();
  let refreshed = 0;
  const values = { Part: "pt1", "What happened": "received", "How many": "5" };
  const h = (tag, props = {}, ...children) => {
    const el = { tag, ...props, children, value: values[props["aria-label"]] || "", disabled: false, addEventListener: () => {}, setAttribute: () => {} };
    made.push(el);
    return el;
  };
  const context = { ApiError, h, parts: [{ id: "pt1", name: "Filter", unit: "each", on_hand: 3 }], order: { value: "" }, orders: { control: () => null },
    toast: t => said.push(t), refresh: () => { refreshed++; }, partError: (e, fallback) => fallback,
    unanswered: kept, keyFor: entry => kept.get(entry) || kept.set(entry, `key-${keys.length}-${kept.size}`).get(entry),
    api: { post: async (url, body, headers) => { posts.push(url); keys.push(headers["idempotency-key"]); return post(); } } };
  runInNewContext(`${source}\nthis.form = stockForm();`, context);
  const submit = () => context.form.onsubmit({ preventDefault: () => {} });
  const amount = made.find(e => e["aria-label"] === "How many");
  return { submit, said, posts, keys, kept, amount, save: made.find(e => e.tag === "button"), refreshed: () => refreshed };
}

it("APP-13: no answer or a server error reloads the parts and keeps Save off", async () => {
  for (const failure of [new TypeError("fetch failed"), new ApiError(500), new ApiError(504)]) {
    const s = stock(() => { throw failure; });
    await s.submit();
    await s.submit();
    assert.match(s.said.at(-1), /couldn't confirm whether that stock change was saved/);
    assert.equal(s.refreshed(), 1);
    assert.equal(s.save.disabled, true);
    assert.equal(s.posts.length, 1);
  }
});

it("APP-13: a refusal can be corrected and saved again", async () => {
  const s = stock(() => { throw new ApiError(409); });
  await s.submit();
  assert.equal(s.said.at(-1), "Couldn't save that.");
  assert.equal(s.save.disabled, false);
  assert.equal(s.refreshed(), 0);
});

it("APP-13: a second press while saving sends nothing", async () => {
  let answer;
  const s = stock(() => new Promise(r => { answer = r; }));
  const first = s.submit();
  await s.submit();
  answer({ data: { on_hand: 8 } });
  await first;
  assert.equal(s.posts.length, 1);
  assert.equal(s.refreshed(), 1);
});

it("APP-13: the same entry sent again keeps its key, and a saved one is reported as already saved", async () => {
  let lost = true;
  const s = stock(() => { if (lost) throw new TypeError("fetch failed"); return { data: { duplicate: true, on_hand: 8 } }; });
  await s.submit();
  assert.match(s.said.at(-1), /enter it again only if it isn't there/);
  lost = false;
  s.save.disabled = false; // the reload builds a new form
  await s.submit();
  assert.equal(s.keys[1], s.keys[0]);
  assert.match(s.said.at(-1), /already saved, so nothing was added.*8 each of Filter/);
  assert.equal(s.kept.size, 0);
});

it("APP-13: a different entry gets its own key", async () => {
  const s = stock(() => { throw new TypeError("fetch failed"); });
  await s.submit();
  s.save.disabled = false;
  s.amount.value = "6";
  await s.submit();
  assert.notEqual(s.keys[1], s.keys[0]);
});
