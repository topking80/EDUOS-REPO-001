// APP-02: "Who looked" must not say nobody looked unless that is known. A failed load says so, and a
// guardian whose child holds their own record rights reads only their own visits (db/118).
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const source = [/^const safe = .*$/m, /^const accessLog = .*$/m, /^function accessLogCard\([\s\S]*?\n}$/m, /^async function studentSharingCard\([\s\S]*?\n}$/m]
  .map(re => app.match(re)?.[0] ?? "").join("\n");

// Just enough of an element to read its words and press its buttons.
const h = (tag, attrs, ...kids) => {
  const el = { tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false), focused: false,
    focus() { el.focused = true; }, replaceWith(next) { el.next = next; } };
  return el;
};
const words = node => typeof node === "object" ? node.kids.map(words).join(" ") : String(node);
const find = (node, tag) => typeof node !== "object" ? null : node.tag === tag ? node : node.kids.map(k => find(k, tag)).find(Boolean) || null;

// Runs `call` against the app's own code, with each URL answered by `answers`.
const run = (call, answers = {}, role = "parent") => runInNewContext(`${source}\n${call}`, {
  h, empty: t => h("p", {}, t), ACCESS_TEXT: {}, CLASS_TEXT: {}, Date, state: { me: { role }, tab: "history" },
  api: { get: async url => { const a = answers[url]; if (!a || a instanceof Error) throw a || new Error(url); return a; } },
});
const LOG = "/api/students/k1/history-access-log", SHARING = "/api/history/sharing";
const failed = () => Object.assign(new Error("down"), { status: 500 });
const shared = own => ({ data: { holdsOwnRights: own ? [{ studentId: "k1" }] : [], grants: [], guardians: [] } });
const shown = async (answers, role) => (await run(`studentSharingCard("k1")`, answers, role)).filter(Boolean).map(words).join(" ");
const NOBODY = /No one has opened this history yet\./;

it("says nobody looked only when the reader can see everyone's visits", () => {
  assert.match(words(run(`accessLogCard("k1", [])`)), NOBODY);
  assert.doesNotMatch(words(run(`accessLogCard("k1", [], true)`)), NOBODY);
  assert.match(words(run(`accessLogCard("k1", [], true)`)), /You see only your own visits now\./);
});

it("says the list couldn't load instead of claiming nobody looked", () => {
  const card = run(`accessLogCard("k1", undefined)`);
  assert.match(words(card), /Couldn't load who looked\./);
  assert.doesNotMatch(words(card), NOBODY);
  assert.equal(words(find(card, "button")), "Try again");
});

it("Try again reads the list again and moves focus to the result", async () => {
  const card = run(`accessLogCard("k1", undefined)`, { [LOG]: { data: [{ who: "Taylor Teacher", access: "teacher", at: "2026-12-01T12:00:00Z" }] } });
  const button = find(card, "button");
  await button.attrs.onclick({ target: button });
  assert.match(words(card.next), /Taylor Teacher/);
  assert.equal(card.next.focused, true);
});

it("Try again does not stick when the session has ended", async () => {
  const card = run(`accessLogCard("k1", undefined)`, { [LOG]: Object.assign(new Error("signed out"), { status: 401 }) });
  const button = find(card, "button");
  await button.attrs.onclick({ target: button });
  assert.match(words(card.next), /Couldn't load who looked\./);
});

it("a guardian or student whose list fails is not told nobody looked", async () => {
  for (const role of ["parent", "pupil"]) {
    const text = await shown({ [LOG]: failed(), [SHARING]: shared(false) }, role);
    assert.match(text, /Couldn't load who looked\./, role);
    assert.doesNotMatch(text, NOBODY, role);
  }
});

it("a guardian whose sharing check fails gets no claim about other people's visits", async () => {
  const text = await shown({ [LOG]: { data: [] }, [SHARING]: failed() });
  assert.match(text, /No visits to show\./);
  assert.doesNotMatch(text, NOBODY);
  assert.doesNotMatch(text, /your own visits/);
});

it("an empty list that loaded keeps today's words", async () => {
  assert.match(await shown({ [LOG]: { data: [] }, [SHARING]: shared(false) }), NOBODY);
  assert.match(await shown({ [LOG]: { data: [] }, [SHARING]: shared(true) }), /You see only your own visits now\./);
  assert.match(await shown({ [LOG]: { data: [] }, [SHARING]: shared(false) }, "pupil"), NOBODY);
});

it("every caller reads the list through accessLog, which keeps a failure apart from an empty list", () => {
  assert.equal(app.match(/history-access-log/g).length, 1);
  assert.doesNotMatch(app, /accessLogCard\([^)]*\|\| \[\]/);
});
