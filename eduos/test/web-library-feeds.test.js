// APP-09: failed loan, hold and overdue feeds must not read as empty lists.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const pick = start => { const from = app.indexOf(start); return app.slice(from, app.indexOf("\n}\n", from) + 3); };
const source = pick("function libraryFeedError(") + pick("async function libraryHoldCards(");

async function cards(failing) {
  let retried = 0;
  const h = (tag, attrs = {}, ...kids) => ({ tag, attrs, kids: kids.flat(Infinity).filter(Boolean) });
  const context = {
    h, state: { me: {} }, navigator: { onLine: true }, empty: text => h("p", {}, text), chip: () => null, fmtDay: () => "", NOTICE_NAME: {},
    safe: async p => { try { return await p; } catch { return null; } },
    api: { get: async () => { if (failing) throw new Error("boom"); return { data: [] }; } },
    refresh: () => retried++
  };
  runInNewContext(`${source}\nthis.load = () => libraryHoldCards(false, [], refresh);`, context);
  const all = node => node && typeof node === "object" ? [node, ...node.kids.flatMap(all)] : [];
  const nodes = (await context.load()).flatMap(all);
  const text = nodes.flatMap(n => n.kids.filter(k => typeof k === "string"));
  return { text, buttons: nodes.filter(n => n.tag === "button"), retried: () => retried };
}

it("APP-09: failed hold and overdue feeds say so and offer Retry", async () => {
  const { text, buttons, retried } = await cards(true);
  assert.ok(!text.includes("No one is waiting for a book."));
  assert.ok(!text.includes("No overdue books."));
  assert.ok(text.includes("Retry holds") && text.includes("Retry overdue books"));
  buttons[0].attrs.onclick();
  assert.equal(retried(), 1);
});

it("APP-09: feeds that loaded empty still say empty", async () => {
  const { text, buttons } = await cards(false);
  assert.ok(text.includes("No one is waiting for a book."));
  assert.ok(text.includes("No overdue books."));
  assert.equal(buttons.length, 0);
});
