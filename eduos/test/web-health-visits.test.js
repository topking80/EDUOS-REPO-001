// APP-07: a health read that fails must never look like an empty health office,
// and trying again must never replace notes the nurse typed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const slice = (from, to) => { const i = app.indexOf(from), j = app.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return app.slice(i, j); };

class El {
  constructor(tag, attrs, kids) {
    Object.assign(this, { tag, attrs, kids: [], isConnected: true });
    this.append(...kids);
    this.value = attrs.value ?? (tag === "textarea" ? this.text : "");
  }
  append(...kids) { this.kids.push(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false)); }
  replaceChildren(...kids) { this.kids = []; this.append(...kids); }
  get all() { return this.kids.flatMap(k => k instanceof El ? [k, ...k.all] : []); }
  get text() { return this.kids.map(k => k instanceof El ? k.text : String(k)).join(" "); }
  querySelector(tag) { return this.all.find(n => n.tag === tag) || null; }
  focus() { El.focused = this; }
  click() { return this.attrs.onclick({ currentTarget: this }); }
}

const VISIT = { id: "v1", student: "Alice A", reasonCategory: "illness", arrivedAt: "2026-12-30T15:00:00Z", leftAt: null };
const DETAIL = { ...VISIT, assessment: "Temp 38.9", careGiven: null, familyNote: null, updatedAt: "2026-12-30T15:00:00Z" };
const LEARNER = { id: "s1", name: "Alice A", grade: "3", studentNumber: "S1-A", openVisitId: null };
const OFFLINE = "offline";

async function open(answers) {
  const asked = [], reply = { yes: null };
  const at = { "/api/health/settings": { retentionSet: true, reasonCategories: ["illness"] }, "/api/health/visits": { visits: [VISIT] },
    "/api/health/visits/v1": DETAIL, "/api/health/students": [LEARNER], ...answers };
  const ctx = vm.createContext({ state: {}, crypto, encodeURIComponent, navigator: { onLine: true }, toast: () => {}, go: () => {}, fmtTime: String,
    h: (tag, attrs = {}, ...kids) => new El(tag, attrs, kids), chip: (_, label) => new El("span", {}, [label]), empty: t => new El("p", {}, [t]),
    ask: async o => { asked.push(o); return reply.yes; },
    fetch: async path => {
      const a = at[path.split("?")[0]];
      if (a === OFFLINE) throw new TypeError("Failed to fetch");
      return typeof a === "number" ? { ok: false, status: a, text: async () => JSON.stringify({ error: "x" }) } : { ok: true, status: 200, text: async () => JSON.stringify({ data: a }) };
    } });
  vm.runInContext(`${slice("class ApiError", "const safe = async")}\n${slice("const HO_OUTCOME", "const HO_PLAN_TYPES")}\n${slice("// A failed health read", "VIEWS.healthoffice =")}`, ctx);
  const [card] = await vm.runInContext("healthVisitsSection()", ctx);
  const press = label => { const b = card.all.find(n => n.tag === "button" && n.text === label); assert.ok(b, `no "${label}" button`); return b.click(); };
  const alert = () => card.all.filter(n => n.attrs.role === "alert").map(n => n.text).join("|");
  const find = text => { card.querySelector("input").value = text; return card.querySelector("form").attrs.onsubmit({ preventDefault() {} }); };
  const notes = () => card.all.find(n => n.attrs.id === "ho-a-v1");
  return { at, ctx, card, press, alert, find, notes, asked, reply };
}

for (const [status, says] of [[503, /Couldn't load/], [403, /don't have access/], [OFFLINE, /Couldn't load/]]) {
  test(`today's visits: ${status} is an error with a retry, not "no visits"`, async () => {
    const { at, card, press, alert } = await open({ "/api/health/visits": status });
    assert.match(alert(), says);
    assert.doesNotMatch(card.text, /No visits yet|Today \(/);
    await press("Try again");
    assert.match(alert(), says, "still failing");
    at["/api/health/visits"] = { visits: [VISIT] };
    await press("Try again");
    assert.equal(alert(), "");
    assert.match(card.text, /Today \(1\).*Open Alice A/);
    assert.equal(El.focused.text, "Today (1)", "the pressed button is gone, so focus moves to the list");
  });

  test(`opening a visit: ${status} says so, then opens on a retry`, async () => {
    const { at, press, alert, notes } = await open({ "/api/health/visits/v1": status });
    await press("Open Alice A");
    assert.match(alert(), says);
    assert.equal(notes(), undefined);
    at["/api/health/visits/v1"] = DETAIL;
    await press("Try again");
    assert.equal(alert(), "");
    assert.equal(notes().value, "Temp 38.9");
  });

  test(`learner search: ${status} is not "nobody matches"`, async () => {
    const { at, card, press, alert, find } = await open({ "/api/health/students": status });
    await find("Ali");
    assert.match(alert(), says);
    assert.doesNotMatch(card.text, /Nobody at your school/);
    at["/api/health/students"] = [LEARNER];
    await press("Try again");
    assert.equal(alert(), "");
    assert.match(card.text, /Check in Alice A/);
  });
}

test("an empty day and a search with no match still say so", async () => {
  const { card, alert, find } = await open({ "/api/health/visits": { visits: [] }, "/api/health/students": [] });
  await find("Zed");
  assert.equal(alert(), "");
  assert.match(card.text, /Today \(0\)/);
  assert.match(card.text, /No visits yet today\./);
  assert.match(card.text, /Nobody at your school matches\./);
});

test("an answer with no visits in it is a failure, and a device that is offline says so", async () => {
  const { ctx, press, alert } = await open({ "/api/health/visits": null });
  assert.match(alert(), /Couldn't load/);
  ctx.navigator.onLine = false;
  await press("Try again");
  assert.match(alert(), /You're offline/);
});

test("signed out goes to the sign-in screen", async () => {
  await assert.rejects(open({ "/api/health/visits": 401 }), { status: 401 });
});

test("typed notes survive a failed reopen and a retry unless the nurse agrees to replace them", async () => {
  const { at, press, alert, notes, asked, reply } = await open({});
  await press("Open Alice A");
  await press("Open Alice A");
  assert.equal(asked.length, 0, "nothing typed, nothing to ask");
  notes().value = "Typed, not saved";
  at["/api/health/visits/v1"] = 503;
  await press("Open Alice A");
  assert.match(alert(), /Couldn't load Alice A's visit/);
  assert.equal(notes().value, "Typed, not saved");
  at["/api/health/visits/v1"] = DETAIL;
  await press("Try again");
  assert.equal(asked.length, 1);
  assert.equal(alert(), "");
  assert.equal(notes().value, "Typed, not saved");
  reply.yes = true;
  await press("Open Alice A");
  assert.equal(notes().value, "Temp 38.9");
});
