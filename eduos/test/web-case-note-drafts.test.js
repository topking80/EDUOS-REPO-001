import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

// APP-08: a counselor's confidential note draft belongs to one student. It is never saved
// under another, never dropped without asking, and goes away when access ends.
const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");
const source = `let interventionsWriteBusy = false;
${app.match(/^class ApiError .*$/m)[0]}
${app.match(/^const safe = .*$/m)[0]}
${app.match(/^const interventionBody = [\s\S]*?^\);$/m)[0]}
${app.slice(app.indexOf("VIEWS.interventions = async"), app.indexOf("async function substituteCoverageView"))}
ApiError;`;

const NOTES = "/api/interventions/case-notes";
const ALICE = { id: "s1", displayName: "Alice" }, BEN = { id: "s2", displayName: "Ben" };

async function open({ role = "counselor", students = [ALICE, BEN] } = {}) {
  const t = { students, notes: { s1: ["Note about Alice"], s2: ["Note about Ben"] }, fail: {}, posts: [], reads: [], asked: [], toasts: [], answer: true };
  const state = t.state = { me: { role, userId: "u1", schoolId: "school-1" }, tab: "interventions" };
  const h = (tag, attrs = {}, ...kids) => {
    const node = { tag, attrs: attrs || {}, id: attrs?.id, kids: kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false), value: attrs?.value ?? "", isConnected: true, on: {} };
    node.addEventListener = (type, fn) => { node.on[type] = fn; };
    node.children = node.kids;
    return node;
  };
  const refuse = key => { const f = t.fail[key]; if (f) throw f === "offline" ? new TypeError("Failed to fetch") : new ApiError(f.status, { error: f.error }); };
  const api = {
    async get(path) {
      if (path.startsWith(NOTES)) {
        const id = new URL(path, "https://eduos.test").searchParams.get("studentId");
        t.reads.push(id); refuse("read");
        return { data: t.notes[id].map(note => ({ note })) };
      }
      if (path.endsWith("/people")) { refuse("people"); return { data: { students: t.students, staff: [] } }; }
      return { data: [] };
    },
    async post(path, body) { t.posts.push([path, { ...body }]); await t.hold; refuse("save"); return { data: {} }; }
  };
  const VIEWS = {};
  t.render = async () => {
    const nodes = await VIEWS.interventions();
    if (t.nodes) t.nodes.forEach(n => { n.isConnected = false; });
    t.nodes = [];
    const walk = n => { if (n && typeof n === "object") { t.nodes.push(n); n.kids.forEach(walk); } };
    [nodes].flat().forEach(walk);
  };
  const ApiError = runInNewContext(source, { VIEWS, state, api, h, empty: text => h("p", {}, text), toast: m => t.toasts.push(m),
    ask: async q => { t.asked.push(q.title); return t.answer; }, go: () => t.render(), staffDistrict: () => false, fmtDay: String,
    workforceCredentialPanel: async () => null, cteParticipationCard: async () => null, readingResultsCard: async () => null, readinessPanels: async () => [] });
  await t.render();
  t.el = id => t.nodes.find(n => n.id === id);
  t.text = () => t.nodes.flatMap(n => n.kids.filter(k => typeof k === "string")).join("\n");
  t.type = text => { const n = t.el("case-note-text"); n.value = text; n.on.input(); };
  t.pick = async id => { const n = t.el("case-note-student"); n.value = id; await n.on.change(); await new Promise(setImmediate); };
  t.save = () => t.nodes.find(n => n.tag === "form" && n.kids.some(k => k.id === "case-note-student")).attrs.onsubmit({ preventDefault() {} });
  return t;
}

test("a saved note goes to the student it was written for, then the draft clears", async () => {
  const t = await open();
  t.type("About Alice");
  await t.save();
  assert.deepEqual(t.posts, [[NOTES, { studentId: "s1", note: "About Alice" }]]);
  assert.equal(t.el("case-note-text").value, "");
  assert.equal(t.state.caseNoteDraft, null);
  assert.deepEqual(t.toasts, ["Saved."]);
});

test("changing student asks first: keep stays put, discard empties the box", async () => {
  const t = await open();
  t.type("About Alice");
  t.answer = false;
  await t.pick("s2");
  assert.deepEqual(t.asked, ["Discard this draft?"]);
  assert.equal(t.el("case-note-student").value, "s1");
  assert.equal(t.el("case-note-text").value, "About Alice");
  assert.deepEqual(t.reads, ["s1"]);

  t.answer = true;
  await t.pick("s2");
  assert.equal(t.el("case-note-student").value, "s2");
  assert.equal(t.el("case-note-text").value, "");
  assert.match(t.text(), /Note about Ben/);
  assert.doesNotMatch(t.text(), /Note about Alice/);
  t.type("About Ben");
  await t.save();
  assert.deepEqual(t.posts, [[NOTES, { studentId: "s2", note: "About Ben" }]]);
});

test("changing student with nothing written doesn't ask", async () => {
  const t = await open();
  await t.pick("s2");
  assert.deepEqual(t.asked, []);
  assert.equal(t.el("case-note-student").value, "s2");
});

test("a refresh of the screen keeps the draft with its student", async () => {
  const t = await open();
  await t.pick("s2");
  t.type("About Ben");
  await t.render();
  assert.equal(t.el("case-note-student").value, "s2");
  assert.equal(t.el("case-note-text").value, "About Ben");
});

test("the box and the picker are locked while a note is being saved", async () => {
  const t = await open();
  t.type("About Alice");
  let release; t.hold = new Promise(resolve => { release = resolve; });
  t.fail.save = { status: 500 };
  const saving = t.save();
  assert.equal(t.el("case-note-text").readOnly, true);
  assert.equal(t.el("case-note-student").disabled, true);
  await t.save();
  release(); await saving;
  assert.equal(t.posts.length, 1);
  assert.equal(t.el("case-note-text").readOnly, false);
  assert.equal(t.el("case-note-student").disabled, false);
});

for (const failure of ["offline", { status: 500 }, { status: 503 }, { status: 403, error: "csrf_validation_failed" }]) {
  test(`a failed save (${failure.error || failure.status || failure}) keeps the draft and never says it was saved`, async () => {
    const t = await open();
    t.type("About Alice");
    t.fail.save = failure;
    await t.save();
    assert.equal(t.el("case-note-text").value, "About Alice");
    assert.deepEqual({ ...t.state.caseNoteDraft }, { studentId: "s1", text: "About Alice" });
    assert.equal(t.toasts.length, 1);
    assert.match(t.toasts[0], /Your draft is still here/);
    assert.match(t.text(), /Note about Alice/);
  });
}

for (const failure of [{ status: 403, error: "forbidden" }, { status: 404, error: "student_not_found" }]) {
  for (const when of ["save", "read"]) {
    test(`a ${failure.status} on ${when} clears the draft and the notes and says access ended`, async () => {
      const t = await open();
      t.type("About Alice");
      t.fail[when] = failure;
      await (when === "save" ? t.save() : t.render());
      assert.equal(t.state.caseNoteDraft, null);
      assert.equal(t.el("case-note-text").value, "");
      assert.equal(t.el("case-note-text").attrs.disabled, true);
      assert.equal(t.el("case-note-student").value, "");
      assert.match(t.text(), /access to that student's case notes has ended/);
      assert.doesNotMatch(t.text(), /Note about|No case notes/);
      assert.ok(!t.toasts.includes("Saved."));
      // Nothing can be saved until a student is chosen.
      const sent = t.posts.length;
      await t.save();
      assert.equal(t.posts.length, sent);
      t.fail = {};
      await t.pick("s2");
      assert.match(t.text(), /Note about Ben/);
      assert.doesNotMatch(t.text(), /has ended/);
    });
  }
}

test("a student who leaves the list is never swapped for the first one", async () => {
  const t = await open();
  await t.pick("s2");
  t.type("About Ben");
  t.students = [ALICE];
  await t.render();
  assert.equal(t.el("case-note-student").value, "");
  assert.equal(t.el("case-note-text").value, "");
  assert.match(t.text(), /has ended/);
  assert.deepEqual(t.reads, ["s1", "s2"]);
});

test("a failed student list is not taken for lost access", async () => {
  const t = await open();
  t.type("About Alice");
  t.fail.people = "offline";
  await t.render();
  assert.match(t.text(), /Couldn't load students/);
  assert.doesNotMatch(t.text(), /has ended|No students to display/);
  t.fail = {};
  await t.render();
  assert.equal(t.el("case-note-text").value, "About Alice");
});

test("a failed notes read says so instead of showing none", async () => {
  const t = await open();
  t.type("About Alice");
  t.fail.read = { status: 500 };
  await t.render();
  assert.match(t.text(), /Couldn't load case notes/);
  assert.doesNotMatch(t.text(), /No case notes/);
  assert.equal(t.el("case-note-text").value, "About Alice");
});

test("other roles never ask for case notes", async () => {
  for (const role of ["principal", "vice_principal", "teacher", "nurse", "superintendent"]) {
    const t = await open({ role });
    assert.deepEqual(t.reads, [], role);
    assert.equal(t.el("case-note-text"), undefined, role);
  }
});

test("signing out or switching profile drops the draft", () => {
  for (const start of ["async function boot() {", "function renderSignIn() {"]) {
    const body = app.slice(app.indexOf(start), app.indexOf(start) + 400);
    assert.match(body, /state\.caseNoteDraft = state\.caseNoteStudentId = state\.caseNoteEnded = null;/);
  }
});
