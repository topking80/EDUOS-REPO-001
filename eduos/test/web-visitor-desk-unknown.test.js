// VISIT-01: a failed "do I work the visitor desk?" check is not a no. It grants nothing, says so and can be tried again.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const slice = (from, to) => { const i = app.indexOf(from), j = app.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return app.slice(i, j); };
const UNKNOWN = "Couldn't check whether you work the visitor desk. Try again.";
const NONE = { worksDesk: false, namesStaff: false, keepsList: false, decides: false, readsRoster: false, viewsIds: false };
const reply = (status, body) => ({ ok: status < 400, status, text: async () => typeof body === "string" ? body : JSON.stringify(body) });
const may = (...yes) => reply(200, { data: { ...NONE, ...Object.fromEntries(yes.map(k => [k, true])) } });
const offline = () => { throw new TypeError("Failed to fetch"); };
const ROSTER = "/api/safety/incidents/i1/visitors";

function open(role, answer) {
  const asked = [], page = { answer, signedOut: 0, tabsDrawn: 0, mainFocused: 0 };
  const document = { activeElement: null };
  const h = (tag, attrs = {}, ...kids) => {
    const node = { tag, attrs, kids: kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false), replaced: null,
      set textContent(t) { node.kids = [t]; }, contains: n => all(node).includes(n), replaceWith: (...next) => { node.replaced = next; }, replaceChildren: (...next) => { node.kids = next.filter(Boolean); } };
    return node;
  };
  const noCard = async () => null, card = name => async () => h("section", { "aria-label": name });
  const ctx = vm.createContext({ crypto, document, h, VIEWS: {}, ROLE_TABS: { teacher: [["dashboard", "Home", "home"]], sro: [["safety", "Safety", "shield"]], school_secretary: [["visitors", "Visitors", "people"]], pupil: [["home", "Home", "home"]] },
    state: { me: { role, displayName: "Kim" }, profiles: [], safety: [{ id: "i1", status: "active" }] },
    fetch: async path => {
      asked.push(path);
      if (path === "/api/visitors/me") return typeof page.answer === "function" ? page.answer() : page.answer;
      if (path === ROSTER) return page.roster || reply(200, { data: { canMark: false, visitors: [], totals: {} } });
      return reply(200, { data: { items: [], unread: 0 } });
    },
    isVP: () => false, $main: () => ({ focus: () => { page.mainFocused++; } }), renderTabs: () => { page.tabsDrawn++; }, renderSignIn: () => { page.signedOut++; }, go: () => {},
    titleIcon: () => null, icon: () => null, empty: t => h("p", {}, t), stat: () => null, announcementsSection: () => null,
    sosBanner: () => null, roomStatusCard: noCard, roomBoardCard: noCard, sroIncidentCard: noCard, rollCallCard: card("Roll call"), ROOM_REPORTERS: [], DISMISSAL_CREW_ROLES: [] });
  vm.runInContext([slice("class ApiError", "const $main"), slice("const VISITOR_DESK_ROLES", "const onDismissalCrew"), slice("const tabsFor = ", "const roleName"), slice("const liveIncidents", "async function checkSafety"),
    slice("VIEWS.safety = ", "// Who is still with the school"), slice("VIEWS.alerts = ", "// ----- 37.6.0 Marketplace")].join("\n"), ctx);
  const run = code => vm.runInContext(code, ctx);
  return Object.assign(page, { asked, document, state: ctx.state, load: () => run("loadVisitorDesk()"), view: async name => [await ctx.VIEWS[name]()].flat(Infinity).filter(Boolean),
    tab: () => run("tabsFor()").some(t => t[0] === "visitors"), grants: () => [ctx.state.visitorDesk, ctx.state.visitorRoster] });
}
const all = n => n && typeof n === "object" ? [n, ...(n.kids || []).flatMap(all), ...(n.replaced || []).flatMap(all)] : [];
const words = view => view.flatMap(all).flatMap(n => n.kids.filter(k => typeof k === "string"));
const deskCard = view => view.find(n => n.attrs["aria-label"] === "Visitor desk");
const retryOf = view => all(deskCard(view)).find(n => n.tag === "button");

for (const [name, answer] of [["503", reply(503, { error: "unavailable" })], ["offline", offline], ["429", reply(429, {})], ["404", reply(404, {})], ["a page that isn't an answer", reply(200, "<html>")], ["an answer with nothing in it", reply(200, { data: {} })]])
  test(`${name}: unknown grants nothing, asks for no roster and offers only to try again`, async () => {
    const page = open("teacher", answer);
    Object.assign(page.state, { visitorDesk: true, visitorRoster: true }); // left from an earlier check
    await page.load();
    assert.deepEqual(page.grants(), [false, false]);
    assert.equal(page.tab(), false);
    for (const screen of ["alerts", "safety"]) {
      const view = await page.view(screen);
      assert.deepEqual(words([deskCard(view)]), [UNKNOWN, "Try again"], screen);
      assert.equal(all(deskCard(view)).find(n => n.kids.includes(UNKNOWN)).attrs.role, "status");
    }
    assert.ok(!page.asked.includes(ROSTER));
  });

for (const [name, answer] of [["403", reply(403, { error: "forbidden" })], ["all false", may()]])
  test(`${name} is a no: nothing is shown and no roster is asked for`, async () => {
    const page = open("teacher", answer);
    await page.load();
    assert.deepEqual(page.grants(), [false, false]);
    assert.equal(page.tab(), false);
    for (const screen of ["alerts", "safety"]) assert.equal(deskCard(await page.view(screen)), undefined, screen);
    assert.ok(!page.asked.includes(ROSTER));
  });

test("trying again during an alert: still unknown keeps the card, a yes puts the roster there and leaves the roll call alone", async () => {
  const page = open("teacher", offline);
  await page.load();
  const view = await page.view("safety"), retry = retryOf(view);
  page.answer = reply(503, {});
  await retry.attrs.onclick();
  assert.deepEqual(words([deskCard(view)]), [UNKNOWN, "Try again"]);
  assert.ok(!page.asked.includes(ROSTER));
  page.answer = may("worksDesk", "readsRoster"); page.document.activeElement = retry;
  const waiting = retry.attrs.onclick();
  assert.deepEqual(page.grants(), [false, false], "nothing is granted while it checks");
  const checks = page.asked.length;
  await retry.attrs.onclick(); // a second press while it checks
  assert.equal(page.asked.length, checks);
  await waiting;
  assert.deepEqual(page.grants(), [true, true]);
  assert.equal(page.tab(), true);
  assert.equal(page.tabsDrawn, 2);
  assert.deepEqual(deskCard(view).replaced.map(n => n.attrs["aria-label"]), ["Visitors on site"]);
  assert.deepEqual(page.asked.filter(p => p === ROSTER), [ROSTER]);
  assert.ok(view.some(n => n.attrs["aria-label"] === "Roll call" && !n.replaced));
  assert.equal(page.mainFocused, 1, "keyboard focus isn't lost with the button");
});

test("an older check that answers after a newer refusal grants nothing", async () => {
  const page = open("teacher", offline);
  await page.load();
  const older = retryOf(await page.view("safety")), newer = retryOf(await page.view("alerts"));
  let answer; page.answer = new Promise(r => { answer = r; });
  const first = older.attrs.onclick();
  page.answer = reply(403, { error: "forbidden" });
  await newer.attrs.onclick();
  answer(may("worksDesk", "readsRoster"));
  await first;
  assert.deepEqual(page.grants(), [false, false]);
  assert.equal(page.tab(), false);
  assert.ok(!page.asked.includes(ROSTER));
});

test("a roster that arrives after a newer refusal is not shown", async () => {
  const page = open("teacher", offline);
  await page.load();
  const older = await page.view("safety"), newer = retryOf(await page.view("alerts"));
  let answer; page.roster = new Promise(r => { answer = r; });
  page.answer = may("worksDesk", "readsRoster");
  const first = retryOf(older).attrs.onclick();
  await new Promise(r => setImmediate(r)); // the older check has granted and is loading the roster
  assert.ok(page.asked.includes(ROSTER));
  page.answer = reply(403, { error: "forbidden" });
  await newer.attrs.onclick();
  answer(reply(200, { data: { canMark: false, visitors: [], totals: {} } }));
  await first;
  assert.deepEqual(page.grants(), [false, false]);
  assert.deepEqual([...deskCard(older).replaced || []], []);
});

test("trying again: a desk worker who doesn't read the roster gets the tab only, and a no takes the card away", async () => {
  for (const [answer, tab] of [[may("worksDesk"), true], [may(), false]]) {
    const page = open("teacher", offline);
    await page.load();
    const view = await page.view("safety");
    page.answer = answer;
    await retryOf(view).attrs.onclick();
    assert.equal(page.tab(), tab);
    assert.deepEqual([...deskCard(view).replaced], []);
    assert.ok(!page.asked.includes(ROSTER));
  }
});

test("a secretary keeps their own tab, and roles that can't be named are never asked about", async () => {
  const secretary = open("school_secretary", offline);
  await secretary.load();
  assert.ok(deskCard(await secretary.view("safety")));
  assert.deepEqual(secretary.grants(), [false, false]);
  const pupil = open("pupil", offline);
  await pupil.load();
  assert.ok(!pupil.asked.includes("/api/visitors/me"));
  assert.equal(deskCard(await pupil.view("alerts")), undefined);
});

test("an answer that arrives after a profile switch grants nothing, and a signed-out session goes to sign-in", async () => {
  let send;
  const page = open("teacher", () => new Promise(resolve => { send = resolve; }));
  const loading = page.load();
  page.state.me = { role: "teacher", displayName: "Kim, other school" };
  send(may("worksDesk", "readsRoster"));
  await loading;
  assert.deepEqual(page.grants(), [false, false]);
  const out = open("teacher", offline);
  await out.load();
  const view = await out.view("alerts");
  out.answer = reply(401, {});
  await retryOf(view).attrs.onclick();
  assert.equal(out.signedOut, 1);
});

test("Me offers it too", () => assert.match(slice("VIEWS.me = ", "// ---- DEV-01"), /state\.visitorUnknown \? visitorUnknownCard\(\) : null/));
