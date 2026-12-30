// APP-02: permission slips that fail to load must not read as "none to sign".
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const from = app.indexOf("function familySlipsCard(");
const source = app.slice(from, app.indexOf("\n}\n", from) + 3);

it("APP-02: a failed load offers Retry, which reads only the slips again", async () => {
  const gets = [], went = [];
  let answer = () => { throw Object.assign(new Error("boom"), { status: 500 }); };
  let shown;
  const h = (tag, attrs = {}, ...kids) => {
    const node = { tag, attrs, kids: kids.flat(Infinity).filter(Boolean) };
    node.replaceWith = next => { shown = next; };
    node.focus = () => {};
    return node;
  };
  const all = node => node && typeof node === "object" ? [node, ...node.kids.flatMap(all)] : [];
  const text = () => all(shown).flatMap(n => n.kids.filter(k => typeof k === "string")).join(" | ");
  const retry = () => all(shown).find(n => n.tag === "button");
  let moved = false;
  const context = {
    h, navigator: { onLine: true }, actList: v => v || [], workScope: () => () => !moved,
    safe: async p => { try { return await p; } catch (e) { if (e.status === 401) throw e; return null; } },
    go: view => went.push(view),
    api: { get: async url => { gets.push(url); return answer(); } }
  };
  runInNewContext(`${source}\nthis.card = familySlipsCard;`, context);

  shown = context.card(null, true);
  assert.match(text(), /couldn't be loaded/);
  assert.doesNotMatch(text(), /No permission slips right now/);
  await retry().attrs.onclick();
  assert.match(text(), /couldn't be loaded/, "a second failure still says so");

  answer = () => ({ data: [] });
  await retry().attrs.onclick();
  assert.match(text(), /No permission slips right now/);
  assert.equal(retry(), undefined);
  assert.deepEqual(gets, ["/api/my/permission-slips", "/api/my/permission-slips"]);

  shown = context.card(null, true);
  answer = () => { throw Object.assign(new Error("signed out"), { status: 401 }); };
  await retry().attrs.onclick();
  assert.deepEqual(went, ["activities"], "an expired sign-in reloads the view");

  // The person left this view while Retry was waiting: neither answer may touch the new one.
  for (const late of [() => { moved = true; throw Object.assign(new Error("signed out"), { status: 401 }); }, () => { moved = true; return { data: [] }; }]) {
    moved = false;
    const card = context.card(null, true);
    shown = card;
    answer = late;
    await retry().attrs.onclick();
    assert.equal(shown, card);
    assert.deepEqual(went, ["activities"]);
  }
});
