// SAFE-06: a school notice whose send gets no clear answer. The server adds a
// notice on every call (db/296), so the web card must not call a lost answer a
// failure or send again by itself. Synthetic schools and faults only.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const slice = (from, to) => { const i = app.indexOf(from), j = app.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return app.slice(i, j); };
const source = slice("class ApiError", "const $main =") + slice("async function schoolNoticesCards", "VIEWS.safety = async");
const NOTICES = "/api/school-safety-notices";
const all = node => node && typeof node === "object" ? [node, ...node.kids.flatMap(all)] : [];
const text = node => all(node).flatMap(n => n.kids.filter(k => typeof k === "string")).join(" | ");
const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
const lost = () => { throw new TypeError("Failed to fetch"); };

// answer(sent) plays the server's reply to a send; `net.down` makes the sent-list read fail.
async function open(answer) {
  const toasts = [], posts = [], timers = [], sent = [], net = { down: false };
  const h = (tag, attrs = {}, ...kids) => {
    const clean = list => list.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false);
    const node = { tag, attrs, kids: clean(kids), value: attrs.value || "", checked: false, disabled: attrs.disabled === true, focused: 0, focus() { node.focused++; } };
    node.replaceChildren = (...next) => { node.kids = clean(next); };
    node.querySelector = sel => all(node).find(n => `#${n.attrs.id}` === sel) || null;
    if (tag === "select") node.value = node.kids[0]?.attrs.value;
    return node;
  };
  const fetch = async (path, { method, body }) => {
    if (path === "/api/csrf") return reply(200, { csrfToken: "c" });
    if (path === "/api/district-alerts") return reply(200, { data: { alerts: [], canSend: false, peerSchools: [{ id: "s2", name: "Oak" }], schoolMessages: [], fixedMessages: [{ code: "weather", title: "Severe weather" }] } });
    assert.equal(path, NOTICES);
    if (method === "GET") return net.down ? reply(503, { error: "unavailable" }) : reply(200, { data: { notices: [], sent } });
    posts.push(JSON.parse(body));
    return answer(sent, net);
  };
  const ctx = { fetch, crypto, h, state: { me: { userId: "u1", schoolId: "s1" } }, toast: t => toasts.push(t), fmtDay: d => d, fmtTime: d => d, empty: t => h("p", {}, t),
    setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: id => { timers[id - 1].cleared = true; } };
  runInNewContext(`${source}\nthis.schoolNoticesCards = schoolNoticesCards;`, ctx);
  const page = { ctx, toasts, posts, timers, net, box: await ctx.schoolNoticesCards() };
  page.redraw = async () => { page.box = await ctx.schoolNoticesCards(); };
  page.button = name => all(page.box).find(n => n.tag === "button" && text(n) === name);
  page.submit = () => {
    all(page.box).find(n => n.attrs.type === "checkbox").checked = true;
    return all(page.box).find(n => n.tag === "form").attrs.onsubmit({ preventDefault() {} });
  };
  return page;
}
const row = { id: "x1", code: "weather", createdAt: "2026-12-02T15:00:00Z", schools: 1 };
const CONTINUE = "I've checked. Let me send again", CHECK = "Check the sent list again";

for (const [name, end] of [["no answer", lost], ["a 503", () => reply(503, { error: "unavailable" })], ["an unreadable 200", () => ({ ok: true, status: 200, text: async () => "<html>" })]]) {
  it(`a notice the server kept, then ${name}, stays uncertain and is not sent again`, async () => {
    const p = await open(sent => { sent.push(row); return end(); });
    await p.submit();
    assert.match(p.toasts.at(-1), /^Delivery uncertain/);
    assert.ok(!p.toasts.includes("Couldn't send it.") && !p.toasts.includes("Notice sent."));
    const status = all(p.box).find(n => n.attrs.role === "status");
    assert.match(text(status), /hasn't confirmed your notice “Severe weather” to Oak/);
    assert.match(text(p.box), /1 school/, "the sent list was read again");
    assert.match(text(p.box), /may be yours or a colleague's/, "a matching row is not proof");
    assert.equal(p.box.querySelector("#sn-unsure").focused, 1, "focus goes to the status");

    // Neither a redraw of Safety nor a second submit sends or clears it.
    await p.redraw();
    assert.ok(p.button("Send notice").disabled);
    assert.match(text(p.box), /Delivery uncertain/);
    await p.submit();
    assert.equal(p.posts.length, 1);

    await p.button(CONTINUE).attrs.onclick();
    assert.doesNotMatch(text(p.box), /Delivery uncertain/);
    assert.ok(!p.button("Send notice").disabled);
    assert.equal(p.posts.length, 1, "choosing to continue sends nothing by itself");
  });
}

it("a lost answer with a failed readback says so and offers only another check", async () => {
  const p = await open((sent, net) => { net.down = true; return lost(); });
  await p.submit();
  assert.match(text(p.box), /Delivery uncertain/);
  assert.match(text(p.box), /sent list couldn't be read again/);
  assert.equal(p.button(CONTINUE), undefined);
  assert.equal(p.button("Send notice"), undefined);
  p.net.down = false;
  await p.button(CHECK).attrs.onclick();
  assert.match(text(p.box), /Delivery uncertain/, "a readable list doesn't settle it");
  assert.ok(p.button(CONTINUE) && p.button("Send notice").disabled);
  assert.equal(p.posts.length, 1);
});

it("a send still waiting after 20 seconds is shown as uncertain, and a late answer settles it", async () => {
  let answer;
  const p = await open(() => new Promise(resolve => { answer = resolve; }));
  const sending = p.submit();
  assert.ok(p.button("Send notice").disabled, "a double click can't send twice");
  while (!answer) await new Promise(setImmediate);
  assert.equal(p.timers[0].ms, 20000);
  await p.timers[0].fn();
  assert.match(text(p.box), /Delivery uncertain/);
  answer(reply(201, { data: { id: "x1" } }));
  await sending;
  assert.equal(p.toasts.at(-1), "Notice sent.");
  assert.doesNotMatch(text(p.box), /Delivery uncertain/);
});

it("an uncertain send belongs to the person and school that tried it", async () => {
  const p = await open(lost);
  await p.submit();
  p.ctx.state.me = { userId: "u1", schoolId: "s9" };
  await p.redraw();
  assert.doesNotMatch(text(p.box), /Delivery uncertain/);
  p.ctx.state.me = { userId: "u1", schoolId: "s1" };
  await p.redraw();
  assert.match(text(p.box), /Delivery uncertain/);
});

it("a 403 is a definite refusal and a 201 is sent", async () => {
  for (const [status, body, says] of [[403, { error: "forbidden" }, "Couldn't send it."], [201, { data: { id: "x1" } }, "Notice sent."]]) {
    const p = await open(() => reply(status, body));
    await p.submit();
    assert.deepEqual(p.toasts, [says]);
    assert.doesNotMatch(text(p.box), /Delivery uncertain/);
    assert.ok(!p.button("Send notice").disabled);
    assert.ok(p.timers[0].cleared);
    assert.equal(p.posts.length, 1);
  }
});
