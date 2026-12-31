// PARENT-08: a read-only tuition statement must not disappear on a failed read.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
function fn(name) {
  const start = app.indexOf("function " + name + "(");
  assert.ok(start >= 0, name);
  const asyncStart = app.slice(start - 6, start) === "async " ? start - 6 : start;
  return app.slice(asyncStart, app.indexOf("\n}\n", start) + 3);
}
const currentSource = app.slice(app.indexOf("const safe ="), app.indexOf("\n", app.indexOf("const safe =")));
const accounts = [
  { name: "Example family account A", balanceCents: 3000, invoices: [{ number: "INV-FIXTURE", title: "Tuition", status: "issued",
    totalCents: 5000, balanceCents: 3000, lines: [{ kind: "tuition", description: "Lesson fee", learner: "Example learner", amountCents: 5000 }],
    payments: [{ receiptNumber: "RCT-FIXTURE", receivedOn: "2026-01-01", amountCents: 2500 }],
    refunds: [{ status: "approved", amountCents: 500 }, { status: "pending", amountCents: 100 }] }] },
  { name: "Example family account B", balanceCents: 0, invoices: [] }
];
function harness() {
  const gets = [], focus = [];
  let shown, signIns = 0, live = true;
  const h = (tag, attrs = {}, ...kids) => {
    const node = { tag, attrs, kids: kids.flat(Infinity).filter(k => k !== null && k !== false && k !== undefined), isConnected: true, disabled: false };
    node.replaceWith = next => { node.isConnected = false; shown = next; };
    node.focus = () => focus.push(node);
    return node;
  };
  const all = n => n && typeof n === "object" ? [n, ...n.kids.flatMap(all)] : [];
  const ctx = {
    h, money: n => "$" + (n / 100).toFixed(2), PS_LINE: { tuition: "Tuition" },
    navigator: { onLine: true }, renderSignIn: () => signIns++,
    api: { get: async path => { gets.push(path); return ctx.answer(); } }, answer: () => ({ data: [] })
  };
  runInNewContext(currentSource + "\n" + (app.includes("function psGuardianBillingCard(") ? fn("psGuardianBillingCard") + "\n" : "")
    + fn("psBilling") + "\nthis.billing = psBilling;", ctx);
  return { ctx, gets, focus, get shown() { return shown; }, get signIns() { return signIns; },
    move: () => { live = false; }, detach: () => { shown.isConnected = false; },
    open: async (role = "guardian") => { shown = await ctx.billing(role, [], () => assert.fail("unexpected write"), () => live); },
    text: () => { const words = n => typeof n === "string" ? [n] : n && typeof n === "object" ? n.kids.flatMap(words) : []; return words(shown).join(" | "); },
    retry: () => all(shown).find(n => n.tag === "button"),
    alert: () => all(shown).some(n => n.attrs.role === "alert") };
}
const reject = status => () => { throw Object.assign(new Error("synthetic response"), { status }); };

it("PARENT-08: valid statements preserve multiple accounts, balances, receipts and approved refunds", async () => {
  const b = harness(); b.ctx.answer = () => ({ data: accounts }); await b.open();
  assert.match(b.text(), /Example family account A.*\$30\.00.*INV-FIXTURE.*RCT-FIXTURE.*Refunded \$5\.00.*Example family account B/);
  assert.doesNotMatch(b.text(), /Refunded \$1\.00/);
  assert.equal(b.retry(), undefined);
  assert.deepEqual(b.gets, ["/api/private-school/billing/mine"]);
});

it("PARENT-08: empty, forbidden, server failure, malformed and offline are distinct", async () => {
  const b = harness(); await b.open();
  assert.match(b.text(), /No billing account is set up/); assert.equal(b.retry(), undefined);
  for (const answer of [reject(403), reject(500), () => ({ data: null }), () => ({ data: {} }), () => ({ data: [{}] }), () => ({ data: [{ invoices: [{}] }] }), reject(undefined)]) {
    b.ctx.answer = answer; await b.open();
    assert.ok(b.alert()); assert.match(b.text(), /Billing couldn't be loaded/); assert.doesNotMatch(b.text(), /No billing account/);
    assert.ok(b.retry());
  }
  b.ctx.navigator.onLine = false; await b.open(); assert.match(b.text(), /You're offline/);
});

it("PARENT-08: Retry reads only the statement, prevents duplicate fetches and returns focus", async () => {
  const b = harness(); b.ctx.answer = reject(500); await b.open();
  b.ctx.answer = reject(503); await b.retry().attrs.onclick(); assert.ok(b.alert());
  let resolve; b.ctx.answer = () => new Promise(r => { resolve = r; });
  const retry = b.retry(), first = retry.attrs.onclick(); await retry.attrs.onclick(); assert.equal(retry.disabled, true);
  resolve({ data: accounts }); await first;
  assert.match(b.text(), /Example family account A/); assert.equal(b.retry(), undefined); assert.equal(b.focus.at(-1), b.shown);
  assert.deepEqual(b.gets, Array(3).fill("/api/private-school/billing/mine"));
});

it("PARENT-08: expired session on initial read is thrown, Retry signs out only in its current view", async () => {
  const b = harness(); b.ctx.answer = reject(401); await assert.rejects(b.open(), { status: 401 });
  b.ctx.answer = reject(500); await b.open(); b.ctx.answer = reject(401); await b.retry().attrs.onclick();
  assert.equal(b.signIns, 1);
});

it("PARENT-08: stale or detached Retry cannot restore a statement or redirect a new session", async () => {
  for (const [end, answer] of [["move", { data: accounts }], ["detach", { data: accounts }], ["move", 401], ["detach", 401]]) {
    const b = harness(); b.ctx.answer = reject(500); await b.open();
    let resolve, rejectPending; b.ctx.answer = () => new Promise((r, j) => { resolve = r; rejectPending = j; });
    const original = b.shown, pending = b.retry().attrs.onclick(); b[end]();
    if (answer === 401) rejectPending(Object.assign(new Error("signed out"), { status: 401 })); else resolve(answer);
    await pending; assert.equal(b.shown, original); assert.equal(b.signIns, 0); assert.equal(b.focus.length, 0);
  }
  const b = harness(); b.ctx.answer = reject(500); await b.open(); b.move(); await b.retry().attrs.onclick();
  assert.equal(b.gets.length, 1);
});

it("PARENT-08: other private-school roles do not gain personal billing reads", async () => {
  const b = harness(); await b.open("teacher"); assert.equal(b.shown, null); assert.deepEqual(b.gets, []);
});

it("PARENT-08: the private-school renderer handles a rejected guardian session only in its originating scope", async () => {
  const from = Math.max(app.indexOf("  let billing = null;"), app.indexOf("  const billing = active ? await psBilling(")), to = app.indexOf("  const xfers =", from);
  assert.ok(from >= 0 && to > from);
  const block = app.slice(from, to);
  for (const live of [true, false]) {
    let signIns = 0;
    const ctx = { r: "guardian", active: true, members: null, post: () => assert.fail("write"),
      billingCurrent: () => live, renderSignIn: () => signIns++, psBilling: async () => { throw Object.assign(new Error("expired"), { status: 401 }); } };
    runInNewContext("this.run = async () => {\n" + block + "\nreturn 'continued'; };", ctx);
    assert.equal(await ctx.run(), undefined); assert.equal(signIns, live ? 1 : 0);
  }
});
