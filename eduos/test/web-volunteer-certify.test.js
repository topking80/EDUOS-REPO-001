// OPS-11 backlog 2.11 (a), db/425: the coordinator certifies a volunteer only
// after seeing photo ID showing an adult, and only that yes is sent. A
// certification from before the check reads "Needs ID check" and is not
// offered for a new assignment. The API enforces both
// (test/integration/volunteer-role.test.js); this checks the web card.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const source = app.slice(app.indexOf("// OPS-11 volunteers (db/259)"), app.indexOf("// OPS-11 the volunteer's own view"));

function load() {
  const posted = [], toasts = [];
  const h = (tag, attrs = {}, ...kids) => {
    const node = { tag, attrs, kids: kids.flat(Infinity).filter(k => k !== null && k !== undefined), value: "", checked: Boolean(attrs.checked) };
    node.replaceChildren = (...next) => { node.kids = next.flat(Infinity).filter(k => k !== null && k !== undefined); };
    return node;
  };
  const replies = {
    "/api/volunteers": { data: [
      { id: "c1", userId: "v1", name: "Pat Lee", expiresOn: "2027-06-30", expired: false, adultIdSeen: true },
      { id: "c2", userId: "v2", name: "Old Helper", expiresOn: "2027-06-30", expired: false, adultIdSeen: false }] },
    "/api/users?role=volunteer&limit=200": { data: [{ id: "v3", displayName: "Robin Diaz", status: "active" }] },
    "/api/activities/a1/volunteers": { data: [] }
  };
  const api = {
    get: async path => replies[path] ?? { data: [] },
    post: async (path, body) => { posted.push([path, body]); return { data: { id: "new" } }; }
  };
  const ctx = { api, h, toast: t => toasts.push(t), go: () => {}, ask: async () => true, localDay: n => `2027-01-0${n}`, fullDay: d => d,
    fmtDay: d => d, fmtTime: d => d, empty: text => h("p", {}, text), chip: (status, text) => h("span", { class: `chip ${status}` }, text),
    actList: v => Array.isArray(v) ? v : [], safe: async (p, fallback) => { try { return await p; } catch { return fallback; } } };
  runInNewContext(`${source}\nthis.volunteersCard = volunteersCard; this.volunteerPanel = volunteerPanel;`, ctx);
  return { ctx, posted, toasts, h };
}
const all = node => node && typeof node === "object" ? [node, ...(node.kids || []).flatMap(all)] : [];
const text = node => all(node).flatMap(n => n.kids.filter(k => typeof k === "string")).join(" | ");

it("OPS-11: certifying needs the photo ID box ticked and sends only adultIdSeen: true", async () => {
  assert.ok(source.includes("async function volunteersCard"), "the card is where this test looks");
  const { ctx, posted, toasts } = load();
  const card = await ctx.volunteersCard();
  const nodes = all(card);
  const box = nodes.find(n => n.tag === "input" && n.attrs.type === "checkbox");
  assert.ok(box, "a checkbox");
  assert.equal(box.attrs.required, true, "the form refuses without it");
  assert.equal(box.checked, false, "never pre-ticked");
  const label = nodes.find(n => n.tag === "label" && n.attrs.for === box.attrs.id);
  assert.ok(label && label.kids.includes(box), "the label wraps and names the box");
  assert.match(text(label), /I saw photo ID showing this volunteer is an adult/);
  const form = nodes.find(n => n.tag === "form");
  const who = nodes.find(n => n.attrs.id === "volunteer-who"), until = nodes.find(n => n.attrs.id === "volunteer-until");
  who.value = "v3"; until.value = "2027-05-01";
  await form.attrs.onsubmit({ preventDefault() {} });
  assert.deepEqual(posted, [], "nothing is sent unticked");
  assert.match(toasts.at(-1), /photo ID/);
  box.checked = true;
  await form.attrs.onsubmit({ preventDefault() {} });
  assert.deepEqual(JSON.parse(JSON.stringify(posted)), [["/api/volunteers/certifications", { userId: "v3", expiresOn: "2027-05-01", adultIdSeen: true }]], "no birth date or ID details");
});

it("OPS-11: a certification from before the check says Needs ID check and is not offered for an activity", async () => {
  const { ctx } = load();
  const card = await ctx.volunteersCard();
  const rows = all(card).filter(n => n.tag === "li");
  assert.match(text(rows.find(r => text(r).includes("Pat Lee"))), /Certified(?! before)/);
  const old = text(rows.find(r => text(r).includes("Old Helper")));
  assert.match(old, /Needs ID check/);
  assert.doesNotMatch(text(rows.find(r => text(r).includes("Pat Lee"))), /Needs ID check/);
  const box = { replaceChildren(...kids) { this.kids = kids; }, kids: [] };
  await ctx.volunteerPanel({ id: "a1", title: "Homework club" }, box);
  const options = box.kids.flatMap(all).filter(n => n.tag === "option").map(n => n.attrs.value);
  assert.deepEqual([...options], ["v1"], "only the checked volunteer can be added");
});
