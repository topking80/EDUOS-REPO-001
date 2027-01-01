// I18N-01: the translation screens for a school leader and for the person, and that a failed load never reads as off.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const source = app.slice(app.indexOf("const TRANSLATION_NAMES ="), app.indexOf("VIEWS.historyprivacy = async"));

function screen({ role = "principal", mine = null, put = async () => {}, yes = true } = {}) {
  const calls = [], said = [], nodes = [], went = [], asked = [];
  const h = (tag, attrs, ...kids) => {
    const node = { tag, ...attrs, value: "", kids: kids.flat(Infinity).filter(Boolean) };
    nodes.push(node);
    return node;
  };
  const context = { h, empty: t => h("p", {}, t), toast: t => said.push(t), go: v => went.push(v), ask: async q => { asked.push(q); return yes; }, state: { me: { role } },
    safe: async p => { try { return await p; } catch { return null; } },
    api: {
      get: async () => { if (!mine) throw new Error("down"); return { data: mine }; },
      put: async (path, body) => { calls.push([path, { ...body }]); return put(); },
      post: async path => { calls.push([path]); },
    } };
  runInNewContext(source, context);
  const text = node => typeof node === "string" ? [node] : Array.isArray(node) ? node.flatMap(text) : node ? (node.kids || []).flatMap(text) : [];
  return { context, calls, said, nodes, went, asked, shown: node => text(node).join(" | ") };
}

const student = { id: "c1", name: "Alice" };
const data = { languages: ["es", "zh-Hans", "tl", "vi"], people: [
  { userId: "u1", name: "Pat", relationship: "parent", enabled: true, language: "vi", version: 3, turnedOffByThem: false },
  { userId: "u2", name: "Sam", relationship: "pupil", enabled: false, language: "es", version: 2, turnedOffByThem: true }] };
const settle = () => new Promise(done => setImmediate(done));

it("I18N-01: a leader sees each linked person's setting and saves a language or off with its version", async () => {
  const v = screen(); let reloads = 0;
  const card = v.context.translationSetupCard(student, data, () => { reloads++; });
  assert.match(v.shown(card), /Translation isn't available yet\./);
  assert.match(v.shown(card), /student · turned off by them/);
  const [pat, sam] = v.nodes.filter(n => n.tag === "select");
  assert.deepEqual([pat.value, sam.value], ["vi", ""], "a stored language on a setting that is off still reads as Off");
  const forms = v.nodes.filter(n => n.tag === "form");
  pat.value = ""; forms[0].onsubmit({ preventDefault() {} });
  sam.value = "tl"; forms[1].onsubmit({ preventDefault() {} });
  await settle();
  assert.deepEqual(v.calls, [["/api/students/c1/translation/u1", { enabled: false, version: 3 }],
    ["/api/students/c1/translation/u2", { enabled: true, language: "tl", version: 2 }]]);
  assert.equal(reloads, 2);
});

it("I18N-01: a refused save says why and reloads, and a failed load offers nothing to change", async () => {
  const v = screen({ put: async () => { throw Object.assign(new Error("x"), { body: { error: "setting_changed" } }); } });
  v.context.translationSetupCard(student, data, () => {});
  v.nodes.find(n => n.tag === "form").onsubmit({ preventDefault() {} });
  await settle();
  assert.deepEqual(v.said, ["Someone else changed this. Check it and save again."]);
  const failed = screen().context.translationSetupCard(student, undefined, () => {});
  assert.match(screen().shown(failed), /Couldn't load the translation setup\./);
  assert.doesNotMatch(screen().shown(failed), /Off/);
});

it("I18N-01: a guardian sees their own setting and may turn it off after confirming, never on", async () => {
  const rows = [{ studentId: "c1", student: "Alice", enabled: true, language: "es" }, { studentId: "c2", student: "Ben", enabled: false, language: null }];
  const v = screen({ role: "parent", mine: rows });
  const card = await v.context.myTranslationCard();
  assert.match(v.shown(card), /Alice: +\| On, Spanish \| Turn off \| Ben: +\| Off$/);
  const buttons = v.nodes.filter(n => n.tag === "button");
  assert.equal(buttons.length, 1);
  await buttons[0].onclick();
  assert.equal(v.asked[0].text, "Only the school can turn it back on.");
  assert.deepEqual(v.calls, [["/api/me/translation/c1/off"]]);
  assert.deepEqual(v.went, ["me"]);
  const no = screen({ role: "parent", mine: rows, yes: false });
  await no.context.myTranslationCard();
  await no.nodes.find(n => n.tag === "button").onclick();
  assert.deepEqual(no.calls, []);
});

it("I18N-01: staff have no card of their own, and a person's failed load isn't shown as off", async () => {
  assert.equal(await screen({ role: "teacher", mine: [] }).context.myTranslationCard(), null);
  assert.equal(await screen({ role: "parent", mine: [] }).context.myTranslationCard(), null);
  const v = screen({ role: "pupil" });
  const shown = v.shown(await v.context.myTranslationCard());
  assert.match(shown, /Couldn't load your translation setup\./);
  assert.doesNotMatch(shown, /Off/);
});
