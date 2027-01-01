import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const player = app.slice(app.indexOf("// HD-01:"), app.indexOf("VIEWS.me ="));

function fixture(profile = {}, edit = () => {}) {
  const state = { tab: "me", me: { role: "teacher", membershipRole: "teacher", schoolId: "s1", districtId: "d1", helpGuideVersion: 1, ...profile } };
  const buttons = new Map();
  const document = { documentElement: { dataset: {} },
    addEventListener(type, fn) { this[type] = fn; },
    removeEventListener(type, fn) { if (this[type] === fn) delete this[type]; }
  };
  function h(tag, attrs, ...children) {
    const node = {
      ...attrs, children, isConnected: true, classList: { add() {}, remove() {} },
      setAttribute() {}, focus() { document.activeElement = this; },
      remove() { this.isConnected = false; },
      replaceChildren() { this.children = []; this.textContent = ""; },
      append(child) { this.children.push(child); }
    };
    if (tag === "button") buttons.set(children[0], node);
    return node;
  }
  const context = { state, document, h, liveIncidents: () => [], displaySettings: () => null, matchMedia: () => ({ matches: false }) };
  const guide = vm.runInNewContext(player + "\naccessibilityGuide", context);
  edit(guide);
  const view = context.staffHelp();
  if (!view) return null;
  const [controls, panel] = view;
  function click(name) {
    if (name === "Find accessibility settings") {
      // A user must reveal the guide before choosing it.
      const menu = panel.children[2];
      if (menu.hidden) buttons.get("Help").onclick();
      menu.children[1].open = true;
    }
    buttons.get(name).onclick();
  }
  click("Help");
  click("Find accessibility settings");
  if (buttons.has("Start") && panel.isConnected) click("Start");
  return { state, controls, panel, click, buttons, document, status: panel.children[0] };
}

test("HD-01 filters registered guide steps locally and discards a stale school search", () => {
  const { state, panel, click, buttons, document } = fixture();
  click("Stop");
  click("Help");
  const nodes = node => [node, ...(node?.children || []).flatMap(nodes)];
  const all = nodes(panel);
  const search = all.find(node => node?.id === "guide-search");
  const start = buttons.get("Find accessibility settings");
  const result = all.find(node => node?.children?.includes(start));
  const filter = value => { search.value = value; search.oninput(); };
  filter("unlisted");
  assert.equal(result.hidden, true);
  filter("  ACCESSIBILITY  motion ");
  assert.equal(result.hidden, false);
  const focus = document.activeElement;
  filter("   ");
  assert.equal(result.hidden, false);
  assert.equal(document.activeElement, focus);
  state.me.schoolId = "s2";
  filter("contrast");
  assert.equal(panel.isConnected, false);
});

test("HD-01 requires an enabled teacher profile and preserves pupil safety Help", () => {
  for (const profile of [{ role: "pupil" }, { role: "parent" }, { membershipRole: "pupil" }, { schoolId: null },
    { districtId: null }, { helpGuideVersion: undefined }, { helpGuideVersion: 2 }]) assert.equal(fixture(profile), null);
  const pupil = app.slice(app.indexOf("VIEWS.help ="), app.indexOf("// ---- Apps in the app"));
  assert.match(pupil, /call 911/);
  assert.match(pupil, /call or text 988/);
  assert.match(pupil, /api\/resources/);
  assert.match(pupil, /href: r.source.url/);
  assert.doesNotMatch(pupil, /staffHelp/);
});

test("HD-01 previews the registered steps and changes nothing until Start", () => {
  const { click, status, buttons, document } = fixture();
  assert.match(status.textContent, /Step 1/);
  click("Find accessibility settings");
  assert.equal(status.textContent, "", "opening a preview ends a running walkthrough");
  click("Cancel");
  assert.equal(status.textContent, "");
  assert.equal(document.activeElement, buttons.get("Find accessibility settings"));
  for (const change of [s => s.me = { ...s.me, schoolId: "s2" }, s => s.me.helpGuideVersion = 2, s => s.tab = "home"]) {
    const view = fixture();
    view.click("Find accessibility settings");
    const startNow = view.buttons.get("Start");
    change(view.state);
    startNow.onclick();
    assert.equal(view.status.textContent, "", "stale Start is refused");
    assert.equal(view.panel.isConnected, false);
  }
});

test("HD-01 pauses, resumes, and advances only through Help and Display", () => {
  const { click, status, document, buttons } = fixture();
  assert.match(status.textContent, /Step 1/);
  click("Pause");
  click("Help");
  assert.match(status.textContent, /Paused/);
  click("Resume");
  assert.match(status.textContent, /Step 2/);
  click("Display");
  assert.match(status.textContent, /complete/);
  click("Stop");
  assert.equal(status.textContent, "");
  assert.equal(document.activeElement, buttons.get("Help"));
  assert.doesNotMatch(player, /fetch|api\.|querySelector|\.click\(|dispatchEvent|href|innerHTML|storage|indexedDB|cookie|clipboard|mediaDevices|attendance|grading|health|custody|finance|emergency|messaging|monitoring/i);
});

test("HD-01 rejects unknown catalog IDs and treats instructions as text", () => {
  for (const edit of [g => g.id = "other", g => g.steps[0].id = "other", g => g.steps[0].target = "#anything",
    g => g.version++]) {
    const view = fixture({}, edit);
    assert.ok(!view || !view.panel.isConnected);
  }
  const payload = '<a href="https://invalid.example" onclick="click()">#other</a>';
  const { status, document, buttons } = fixture({}, g => g.steps[0].text = payload);
  assert.ok(status.textContent.endsWith(payload));
  assert.equal(document.activeElement, buttons.get("Help"));
  assert.deepEqual(status.children, []);
});

test("HD-01 queued callbacks cannot cross pause, stop or restart", async () => {
  const { buttons, click, status } = fixture();
  const latePause = assert.doesNotReject(Promise.resolve().then(buttons.get("Pause").onclick));
  click("Pause");
  const lateResume = assert.doesNotReject(Promise.resolve().then(buttons.get("Resume").onclick));
  click("Stop");
  await Promise.all([latePause, lateResume]);
  assert.equal(status.textContent, "");
  click("Help");
  click("Find accessibility settings");
  click("Start");
  const oldStop = assert.doesNotReject(Promise.resolve().then(buttons.get("Stop").onclick));
  click("Help");
  click("Find accessibility settings");
  click("Start");
  await oldStop;
  assert.match(status.textContent, /Step 1/);
});

test("HD-01 discards pending work on sign-out, role, school, district, route or release change", async () => {
  for (const change of [s => s.me = null, s => s.me.role = "pupil", s => s.me.membershipRole = null,
    s => s.me.schoolId = "s2", s => s.me.districtId = "d2", s => s.tab = "more", s => s.me.helpGuideVersion++]) {
    const { state, buttons, click, controls, panel, status } = fixture();
    const late = assert.doesNotReject(Promise.resolve().then(buttons.get("Pause").onclick));
    change(state);
    click("Help");
    assert.equal(panel.isConnected, false);
    await late;
    assert.equal(status.textContent, "");
    assert.equal(controls.children.length, 0);
  }
  for (const name of ["go", "useMembership", "renderSignIn", "boot"])
    assert.match(app, new RegExp(`function ${name}\\([^\\n]*\\) \\{\\s*state\\.discardGuide\\?\\.\\(\\)`));
});

for (const action of ["Cancel", "Escape"]) {
  for (const mode of ["expanded", "collapsed", "closed menu", "removed"]) {
    test(`HD-01 preview ${action} returns focus only to a visible control (${mode})`, () => {
      const { state, panel, click, buttons, document } = fixture();
      click("Stop");
      click("Help");
      const [, list, preview] = panel.children[2].children;
      const guide = buttons.get("Find accessibility settings");
      click("Find accessibility settings");
      assert.equal(document.activeElement, preview);
      const cancel = action === "Cancel" ? buttons.get("Cancel").onclick : document.keydown;
      if (mode === "collapsed") list.open = false;
      if (mode === "closed menu") click("Help");
      if (mode === "removed") state.discardGuide();
      document.activeElement = null;
      cancel({ key: "Escape" });
      assert.equal(preview.hidden, true);
      assert.equal(document.activeElement, mode === "expanded" ? guide : mode === "collapsed" ? list.children[0] : null);
    });
  }
}

test("HD-01 closing Display after completion restores the Display step", () => {
  const { click, status, buttons, document } = fixture();
  click("Help");
  click("Display");
  assert.match(status.textContent, /Guide complete/);
  click("Display");
  assert.match(status.textContent, /Step 2 of 2/);
  assert.equal(document.activeElement, buttons.get("Display"));
  click("Display");
  click("Help");
  assert.match(status.textContent, /Step 1 of 2/);
  click("Help");
  assert.match(status.textContent, /Guide complete/);
});

test("HD-01 Resume recognizes Display opened manually while paused", () => {
  const { click, status, buttons, document } = fixture();
  click("Help");
  click("Pause");
  click("Display");
  assert.match(status.textContent, /Paused/);
  click("Resume");
  assert.match(status.textContent, /Guide complete/);
  assert.equal(document.activeElement, buttons.get("Stop"));
});
