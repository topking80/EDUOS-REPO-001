import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const web = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
function section(start, end) {
  const at = web.indexOf(start);
  return web.slice(at, web.indexOf(end, at));
}
const noop = () => {};
function h(tag, attrs, ...children) {
  return { tag, ...attrs, children: children.flat(Infinity).filter(Boolean), textContent: children[0],
    replaceChildren(...nodes) { this.children = nodes; }, dispatchEvent: noop };
}
function nodes(root, tag) {
  return [root, ...(root.children || []).flatMap(x => nodes(x, tag))].filter(x => x.tag === tag);
}

function navigation() {
  const main = h("main", {});
  let focuses = 0;
  main.focus = () => focuses++;
  main.setAttribute = (key, value) => { main[key] = value; };
  main.querySelector = selector => nodes(main, selector)[0];
  const state = { me: { role: "parent" }, safety: [] };
  const document = { body: { classList: { toggle: noop, remove: noop } } };
  const VIEWS = { safety: () => h("h2", {}, "Safety"), home: () => h("h2", {}, "Home") };
  const go = runInNewContext(section("async function go(", "async function checkSafety(") +
    section("function districtAlertBanner()", "function districtAlertSendCard()") + "\ngo", {
    state, VIEWS, document, h, STAFF_ROLES: [], DISMISSAL_CREW_ROLES: [], clearInterval: noop,
    location: {}, history: { pushState: noop }, window: { scrollTo: noop }, navigator: { onLine: true },
    viewHash: tab => tab, locationKey: noop, renderTabs: noop, $main: () => main,
    familyBar: noop, refreshUnread: noop, icon: noop, fmtTime: noop
  });
  return { go, state, VIEWS, main, document, focuses: () => focuses };
}

for (const reject of [false, true]) {
  for (const target of ["same tab", "emergency", "profile"]) {
    test(`late view ${reject ? "failure" : "success"} cannot take over after ${target}`, async () => {
      const { go, state, VIEWS, main, document, focuses } = navigation();
      const pending = Promise.withResolvers();
      VIEWS.home = () => pending.promise;
      const old = go("home");
      VIEWS.home = () => h("h2", {}, "New");
      if (target === "emergency") state.safety = [{ status: "active" }];
      if (target === "profile") state.me = { role: "teacher" };
      else await go("home");
      const before = [main.children, document.title, main["aria-label"], focuses()];
      if (target === "emergency") assert.equal(document.title, "Safety · EduOS");
      if (reject) pending.reject(new Error("late"));
      else pending.resolve(h("h2", {}, "Old"));
      await old;
      assert.deepEqual([main.children, document.title, main["aria-label"], focuses()], before);
    });
  }
}

test("a weather alert keeps its accessible name while the screen names the page", async () => {
  const { go, state, main, document } = navigation();
  state.districtAlerts = { alerts: [{ id: "1", title: "Weather" }] };
  await go("home");
  const [banner] = nodes(main, "section");
  const title = nodes(banner, "p").find(p => p.class === "sos-title");
  assert.equal(title.textContent, "Weather");
  assert.equal(title.id, "da-1");
  assert.equal(banner["aria-labelledby"], title.id);
  assert.equal(main.querySelector("h2").textContent, "Home");
  assert.equal(document.title, "Home · EduOS");
  assert.equal(main["aria-label"], "Home");
});

test("active Canvas cards offer sync and OAuth actions together", () => {
  const card = runInNewContext(section("const card = (c) => {", "\n  };") + "\n}; card",
    { h, CONNECTOR_KIND: {}, CONNECTOR_STATUS: {}, chip: noop });
  const actions = status => nodes(card({ kind: "canvas", status }), "button").map(x => x.textContent);
  for (const label of ["Preview", "Import", "Connect Canvas", "Disconnect Canvas"]) {
    assert.ok(actions("active").includes(label), label);
    assert.ok(!actions("disabled").includes(label), label);
  }
});

test("pickup shows learner failures, accepts a new search and clears empty results", async () => {
  const api = { get: async path => {
    if (path === "/api/pickup/admin") return { data: { pendingAdults: [], earlyDismissals: [], restrictions: [], log: [] } };
    if (path === "/api/students?q=A%26B&limit=50") return { data: [{ id: "201", display_name: "A&B" }] };
    if (path.includes("q=none")) return { data: [] };
    throw new Error("offline");
  } };
  const admin = runInNewContext(section("function pickupLearnerPicker(", "// ---------------- 32.6") + "\npickupAdmin",
    { api, h, Event, state: { me: { role: "superintendent" } }, empty: noop, safe: p => p.catch(noop) });
  const root = h("div", {}, await admin());
  const form = nodes(root, "form")[0], status = nodes(form, "p")[0], select = nodes(root, "select")[0];
  const search = value => {
    nodes(form, "input")[0].value = value;
    return form.onsubmit({ preventDefault: noop });
  };
  assert.match(status.textContent, /Couldn't load/);
  await search("A&B");
  assert.equal(select.children[1].value, "201");
  await search("none");
  assert.match(status.textContent, /No learners/);
  assert.equal(select.children.length, 1);
  await search("offline");
  assert.match(status.textContent, /Couldn't load/);
});
