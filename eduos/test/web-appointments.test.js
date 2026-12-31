// APP-02: the appointment screen for a guardian, a teacher and a school lead.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const source = app.slice(app.indexOf("const APPT_ERRORS ="), app.indexOf("// ---------------- teacher ----------------"));

class ApiError extends Error { constructor(status, body) { super("x"); this.status = status; this.body = body; } }
// 2027-01-05 15:00 in New York.
const slot = { startsAt: "2027-01-05T20:00:00Z", endsAt: "2027-01-05T20:15:00Z", place: "Room 12", timezone: "America/New_York", school: "Maple", teacher: "Ms Reed" };
const booked = { ...slot, timeId: "t1", bookingId: "b1", status: "booked", studentId: "c1", student: "Alice", guardian: "Pat" };

async function view(role, { rows = [], open = [], post = async () => {}, yes = true, down = false } = {}) {
  const said = [], nodes = [], posts = [], went = [];
  const text = node => typeof node === "string" ? [node] : Array.isArray(node) ? node.flatMap(text) : node ? (node.kids || []).flatMap(text) : [];
  const h = (tag, attrs, ...kids) => {
    const node = { tag, ...attrs, value: "", disabled: false, kids: kids.flat(Infinity).filter(Boolean) };
    node.replaceChildren = (...next) => { node.kids = next; };
    nodes.push(node);
    return node;
  };
  const context = { VIEWS: {}, h, ApiError, Date: class extends Date { constructor(...a) { super(...(a.length ? a : ["2027-01-01T12:00:00Z"])); } },
    state: { me: { role } }, forChild: list => list, localDay: () => "2027-01-01", icon: () => null,
    back: () => null, empty: t => h("p", {}, t), ask: async () => yes, toast: t => said.push(t), go: v => went.push(v),
    safe: async p => { try { return await p; } catch { return null; } },
    api: {
      get: async url => {
        if (url === "/api/home") return { data: { children: [{ id: "c1", display_name: "Alice" }] } };
        if (down) throw new Error("down");
        return { data: url.startsWith("/api/appointments/open") ? open : rows };
      },
      post: async (path, body) => { posts.push([path, { ...body }]); return post(); },
    } };
  runInNewContext(source, context);
  const page = await context.VIEWS.appointments();
  // Only what is on screen now: a reload replaces the lists.
  const live = node => node && typeof node === "object" ? [node, ...(Array.isArray(node) ? node : node.kids || []).flatMap(live)] : [];
  const buttons = () => live(page).filter(n => n.tag === "button");
  const press = label => { const b = buttons().find(n => n.kids.includes(label)); return b.onclick({ currentTarget: b }); };
  return { said, posts, press, buttons: () => buttons().map(b => b.kids.join("")), shown: () => text(page).join(" | "),
    submit: () => live(page).find(n => n.tag === "form").onsubmit({ preventDefault() {} }), form: () => live(page).find(n => n.tag === "form") };
}

it("APP-02: a guardian sees the school's time and books an open time for that child", async () => {
  const v = await view("parent", { open: [{ ...slot, timeId: "t1" }] });
  assert.match(v.shown(), /3:00 PM to 3:15 PM EST/);
  assert.match(v.shown(), /You have no appointments\./);
  await v.press("Book");
  assert.deepEqual(v.posts, [["/api/appointments", { timeId: "t1", studentId: "c1" }]]);
  assert.deepEqual(v.said, ["Booked."]);
});

it("APP-02: a refused booking says why, and a lost reply asks them to check first", async () => {
  const taken = await view("parent", { open: [{ ...slot, timeId: "t1" }], post: async () => { throw new ApiError(409, { error: "time_taken" }); } });
  await taken.press("Book");
  assert.deepEqual(taken.said, ["Someone else just booked that time."]);
  const lost = await view("parent", { open: [{ ...slot, timeId: "t1" }], post: async () => { throw new TypeError("fetch failed"); } });
  await lost.press("Book");
  assert.deepEqual(lost.said, ["We couldn't confirm that. Check the list before trying again."]);
});

it("APP-02: cancelling asks first", async () => {
  const kept = await view("parent", { rows: [booked], yes: false });
  await kept.press("Cancel booking");
  assert.deepEqual(kept.posts, []);
  const gone = await view("parent", { rows: [booked] });
  await gone.press("Cancel booking");
  assert.deepEqual(gone.posts, [["/api/appointments/b1/cancel", {}]]);
});

it("APP-02: a teacher offers, cancels and withdraws; a school lead only cancels", async () => {
  const teacher = await view("teacher", { rows: [booked, { ...slot, timeId: "t2", bookingId: null, status: "open" }] });
  assert.deepEqual(teacher.buttons().filter(b => b !== "Offer this time"), ["Cancel booking", "Withdraw time", "Withdraw time"]);
  await teacher.submit();
  assert.equal(teacher.posts[0][0], "/api/appointments/times");
  await teacher.press("Withdraw time");
  assert.equal(teacher.posts[1][0], "/api/appointments/times/t1/withdraw");
  const lead = await view("vice_principal", { rows: [booked] });
  assert.equal(lead.form(), undefined);
  assert.deepEqual(lead.buttons(), ["Cancel booking"]);
});

it("APP-02: a time that has started can't be changed, and a failed load doesn't look empty", async () => {
  const past = await view("teacher", { rows: [{ ...booked, startsAt: "2026-12-31T20:00:00Z" }] });
  assert.deepEqual(past.buttons(), ["Offer this time"]);
  const down = await view("parent", { down: true });
  assert.match(down.shown(), /Appointments couldn't be loaded\./);
  assert.doesNotMatch(down.shown(), /You have no appointments/);
});
