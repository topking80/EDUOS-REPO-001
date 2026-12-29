import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInContext, runInNewContext } from "node:vm";

const bridge = readFileSync(new URL("../public/api-bridge.js", import.meta.url), "utf8");
const mesh = readFileSync(new URL("../public/eduos-mesh.js", import.meta.url), "utf8");
function section(start, end) {
  const from = bridge.indexOf(start), to = bridge.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  return bridge.slice(from, to);
}

// Exercise the bridge's refresh, tab rendering and delegated retry with synthetic feeds.
function workspace(activeTab, role = "pupil") {
  const content = { setAttribute() {}, removeAttribute() {}, querySelectorAll: () => [] };
  const noop = () => {};
  const ctx = {
    activeTab, loadingRecords: false, pupilGeneration: 0, studentQuery: "", studentPage: null,
    data: { schools: [], errors: {} }, ext: {}, EXT_TABS: [],
    window: { EduOSMesh: { TABS: [] } }, API: { actor: { role } },
    el: () => content, tabs: () => "", operationalNotices: () => "",
    state: noop, enhance: noop, syncOperationalStream: noop, esc: String, fmtDate: String
  };
  runInNewContext([
    section("async function loadAll()", "function hasGrant("),
    section("function render(tab)", "async function submitForm("),
    section("async function handleAction(", "async function logAgentRun(")
  ].join("\n"), ctx);
  function refresh(label, rejected = [], retry = false) {
    const requests = [];
    ctx.API.request = url => {
      const feed = url.split("?")[0].split("/").pop();
      const pending = Promise.withResolvers();
      requests.push({ feed, ...pending });
      return pending.promise;
    };
    const result = retry
      ? ctx.handleAction({ target: { closest: () => ({ dataset: { action: "retry-load" } }) } })
      : ctx.loadAll();
    for (const { feed, resolve, reject } of requests.reverse()) {
      const name = label + "-" + feed;
      if (rejected.includes(feed)) reject(new Error("Unavailable"));
      else resolve({ data: [{ id: "demo", student_id: "demo", display_name: name, title: name }], page: { nextOffset: 100 } });
    }
    return result;
  }
  return { ctx, content, refresh };
}

const familyFeeds = { pupil: ["students", "attendance", "assignments"], parent: ["students", "attendance", "assignments", "cases"] };
for (const [role, familyList] of Object.entries(familyFeeds)) for (const feed of familyList) {
  test(role + " drops stale " + feed + " on partial failure and can retry", async () => {
    const { ctx, content, refresh } = workspace(feed, role);
    await refresh("prior");
    assert.ok(content.innerHTML.includes("prior-" + feed));
    await refresh("current", [feed]);
    assert.equal(ctx.data[feed].length, 0);
    const linked = feed === "students" || feed === "attendance";
    if (linked) {
      assert.equal(ctx.studentPage, null);
      assert.equal(ctx.data.students.length + ctx.data.attendance.length, 0);
    }
    else assert.equal(ctx.studentPage.nextOffset, 100);
    assert.doesNotMatch(content.innerHTML, /prior-|No (students|attendance|assignments|intervention)|students-more/);
    assert.match(content.innerHTML, /currently unavailable/);
    assert.match(content.innerHTML, /data-action="retry-load"/);
    assert.match(content.innerHTML, /role="status"/);
    const other = linked ? "assignments" : "attendance";
    ctx.render(other);
    assert.ok(content.innerHTML.includes("current-" + other));
    ctx.render(feed);
    await refresh("fresh", [], true);
    assert.ok(content.innerHTML.includes("fresh-" + feed));
    assert.doesNotMatch(content.innerHTML, /retry-load/);
  });
}

for (const [role, feeds] of Object.entries(familyFeeds)) test("total " + role + " failure clears every feed before the existing retry alert", async () => {
  const { ctx, content, refresh } = workspace("attendance", role);
  await refresh("prior");
  await refresh("current", feeds);
  assert.match(content.innerHTML, /Retry loading records/);
  for (const feed of feeds) assert.equal(ctx.data[feed].length, 0);
  assert.equal(ctx.studentPage, null);
});

test("a parent's lost child link hides support plans while they are still loading", async () => {
  const { ctx, content, refresh } = workspace("cases", "parent");
  await refresh("prior");
  const gate = Promise.withResolvers();
  ctx.API.request = async url => {
    if (url.includes("students")) throw new Error("Unavailable");
    return gate.promise;
  };
  const done = ctx.loadAll();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ctx.data.cases.length, 0);
  assert.doesNotMatch(content.innerHTML, /prior-/);
  assert.match(content.innerHTML, /currently unavailable/);
  gate.resolve({ data: [] });
  await done;
});

for (const role of ["teacher", "principal"]) test(role + " retains last attendance and warning", async () => {
  const { content, refresh } = workspace("attendance", role);
  await refresh("prior");
  await refresh("current", ["attendance"]);
  assert.match(content.innerHTML, /prior-attendance/);
  assert.match(content.innerHTML, /Some sections could not be refreshed/);
});

for (const outcome of ["rejected", "empty", "attendance failure"]) {
  test("parent: delayed support plans stay hidden after " + outcome + " link refresh", async () => {
    const { ctx, content, refresh } = workspace("cases", "parent");
    await refresh("prior");
    const plans = Promise.withResolvers();
    ctx.API.request = async url => {
      if (url === "/api/cases") return plans.promise;
      if (url.includes("students")) {
        if (outcome === "rejected") throw new Error("Offline");
        return { data: outcome === "empty" ? [] : [{ id: "demo" }] };
      }
      if (url === "/api/attendance" && outcome === "attendance failure") throw new Error("Offline");
      return { data: [] };
    };
    const done = ctx.loadAll();
    await new Promise(resolve => setImmediate(resolve));
    const held = content.innerHTML;
    plans.resolve({ data: [{ student_id: "demo", title: "stale-plan" }] });
    await done;
    assert.equal(ctx.data.cases.length, 0);
    for (const html of [held, content.innerHTML]) {
      assert.doesNotMatch(html, /prior-|stale-plan|No intervention/);
      assert.match(html, /currently unavailable/);
      assert.match(html, /role="status"/);
      assert.match(html, /data-action="retry-load"/);
    }
    await refresh("fresh", [], true);
    assert.match(content.innerHTML, /fresh-cases/);
  });
}

for (const view of ["complete", "paged", "search"]) {
  test("parent: support plans for another linked child survive a " + view + " directory view", async () => {
    const { ctx, content } = workspace("cases", "parent");
    if (view === "search") ctx.studentQuery = "no match";
    ctx.API.request = async url => {
      if (url.includes("students")) return {
        data: view === "search" ? [] : view === "paged" ? [{ id: "a" }] : [{ id: "a" }, { id: "b" }],
        page: { nextOffset: view === "paged" ? 1 : null }
      };
      if (url === "/api/cases") return { data: [{ student_id: "b", title: "second-plan" }] };
      if (url === "/api/attendance" && view === "complete") return { data: [{ student_id: "b" }] };
      return { data: [] };
    };
    await ctx.loadAll();
    assert.match(content.innerHTML, /second-plan/);
    assert.doesNotMatch(content.innerHTML, /retry-load/);
    assert.equal(ctx.data.attendance.length, view === "complete" ? 1 : 0);
  });
}

test("parent: complete directory excludes a removed sibling and a clean unlink confirms empty", async () => {
  const { ctx, content, refresh } = workspace("cases", "parent");
  await refresh("prior");
  ctx.API.request = async url => {
    if (url.includes("students")) return { data: [{ id: "other" }], page: { nextOffset: null } };
    return { data: url === "/api/cases" ? [{ student_id: "demo", title: "removed-plan" }] : [] };
  };
  await ctx.loadAll();
  assert.equal(ctx.data.cases.length, 0);
  assert.match(content.innerHTML, /currently unavailable/);
  ctx.API.request = async () => ({ data: [] });
  await ctx.loadAll();
  assert.doesNotMatch(content.innerHTML, /removed-plan|retry-load|currently unavailable/);
  assert.match(content.innerHTML, /No intervention/);
});

test("parent: a prior generation or replaced actor cannot restore support plans", async () => {
  const { ctx, content, refresh } = workspace("cases", "parent");
  const finish = deferRefresh(ctx);
  await refresh("current", ["students"]);
  await finish();
  assert.equal(ctx.data.cases.length, 0);
  const changed = deferRefresh(ctx);
  ctx.API.actor = { role: "parent", schoolId: "other" };
  await changed();
  assert.equal(ctx.data.cases.length, 0);
  assert.doesNotMatch(content.innerHTML, /late|current-cases/);
  assert.match(content.innerHTML, /retry-load/);
});

function deferRefresh(ctx) {
  const pending = Promise.withResolvers();
  ctx.API.request = () => pending.promise;
  const done = ctx.loadAll();
  return async () => {
    pending.resolve({ data: [{ display_name: "late", title: "late" }] });
    await done;
  };
}

for (const role of ["pupil", "parent"]) {
test("older " + role + " success cannot overwrite a later failed refresh", async () => {
  const { ctx, content, refresh } = workspace("attendance", role);
  const finish = deferRefresh(ctx);
  await refresh("current", ["attendance"]);
  await finish();
  assert.match(content.innerHTML, /currently unavailable/);
  assert.equal(ctx.data.attendance.length, 0);
  assert.equal(ctx.data.assignments[0].title, "current-assignments");
});

test("replaced " + role + " context discards outstanding results and prior records", async () => {
  const { ctx, content, refresh } = workspace("attendance", role);
  await refresh("prior");
  const finish = deferRefresh(ctx);
  ctx.API.actor = { role, schoolId: "second" };
  await finish();
  assert.doesNotMatch(content.innerHTML, /prior-|late/);
  assert.match(content.innerHTML, /retry-load/);
  assert.equal(ctx.data.students.length + ctx.data.attendance.length + ctx.data.assignments.length, 0);
});

test(role + ": an empty student list after unlink cannot display a delayed attendance row", async () => {
  const { ctx, content, refresh } = workspace("attendance", role);
  await refresh("prior");
  ctx.API.request = async url => ({ data: url === "/api/attendance" ? [{ student_id: "demo", display_name: "late" }] : [] });
  await ctx.loadAll();
  assert.equal(ctx.data.attendance.length, 0);
  assert.match(content.innerHTML, /currently unavailable/);
});

test(role + ": successful unlink clears the old view and shows confirmed empty attendance", async () => {
  const { ctx, content, refresh } = workspace("attendance", role);
  await refresh("prior");
  const finish = deferRefresh(ctx);
  ctx.API.request = async () => ({ data: [] });
  await ctx.loadAll();
  await finish();
  assert.match(content.innerHTML, /No attendance events available/);
  assert.doesNotMatch(content.innerHTML, /late|prior-|retry-load/);
  assert.equal(ctx.studentPage, null);
});

test("session expiry during refresh discards other successful " + role + " reads", async () => {
  const { ctx, content, refresh } = workspace("attendance", role);
  await refresh("prior");
  const finish = deferRefresh(ctx);
  ctx.API.actor = null;
  await finish();
  assert.match(content.innerHTML, /role="alert"/);
  assert.equal(ctx.data.students.length + ctx.data.attendance.length + ctx.data.assignments.length, 0);
});

for (const failed of ["students", "attendance", "assignments"]) {
  test("hide stale " + role + " records while another request stalls after " + failed + " rejects", async () => {
    const tab = failed === "students" ? "attendance" : failed;
    const { ctx, content, refresh } = workspace(tab, role);
    await refresh("prior");
    const gate = Promise.withResolvers();
    ctx.API.request = async url => {
      if (url.includes(failed)) throw new Error("Unavailable");
      return gate.promise;
    };
    const done = ctx.loadAll();
    await new Promise(resolve => setImmediate(resolve));
    const pending = content.innerHTML;
    assert.equal(ctx.data[failed].length, 0);
    if (failed === "assignments") {
      assert.equal(ctx.data.attendance.length, 1);
    } else {
      assert.equal(ctx.studentPage, null);
      assert.equal(ctx.data.students.length + ctx.data.attendance.length, 0);
      assert.equal(ctx.data.assignments.length, 1);
    }
    await refresh("retry", [], true);
    gate.resolve({ data: [] });
    await done;
    assert.ok(content.innerHTML.includes("retry-" + tab));
    assert.doesNotMatch(pending, /prior-/);
    assert.match(pending, /retry-load/);
    assert.match(pending, /role="status"|role="alert"/);
  });
}

test("expired " + role + " session clears all feeds before the last request settles", async () => {
  const { ctx, content, refresh } = workspace("assignments", role);
  await refresh("prior");
  const gate = Promise.withResolvers();
  ctx.API.request = async url => {
    if (url.includes("attendance")) {
      ctx.API.actor = null;
      throw new Error("Session expired");
    }
    return gate.promise;
  };
  const done = ctx.loadAll();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ctx.data.students.length + ctx.data.attendance.length + ctx.data.assignments.length, 0);
  assert.equal(ctx.studentPage, null);
  assert.match(content.innerHTML, /role="alert"/);
  gate.resolve({ data: [{ display_name: "late" }] });
  await done;
  assert.doesNotMatch(content.innerHTML, /prior-|late/);
});

test(role + ": late rejection from an older refresh cannot clear a successful retry", async () => {
  const { ctx, content, refresh } = workspace("attendance", role);
  const gate = Promise.withResolvers();
  ctx.API.request = () => gate.promise;
  const old = ctx.loadAll();
  await refresh("current");
  gate.reject(new Error("late"));
  await old;
  assert.match(content.innerHTML, /current-attendance/);
  assert.doesNotMatch(content.innerHTML, /retry-load/);
});
}

// Home is filled by eduos-mesh.js, so these run the real one.
function homeWorkspace(role = "pupil", youngLearner = true) {
  const { ctx, content } = workspace("home", role);
  runInContext(mesh, ctx);
  // The bridge's own context object, so Home can ask it to repaint.
  Object.assign(ctx, { notify() {}, openTab() {} });
  runInContext(section("// Home repaint", "// 32.2.0 accessibility pass"), ctx);
  const serve = (held = {}) => {
    ctx.API.request = async url => {
      if (url in held) return held[url];
      if (url !== "/api/home") return { data: [] };
      return { data: { youngLearner, children: [{ display_name: "Former Child", due_7d: 4 }] } };
    };
  };
  const shown = () => /Former|api-badge">4<|<b>4<\/b>/.test(content.innerHTML);
  return { ctx, content, serve, shown };
}

for (const [who, role, young] of [["young pupil", "pupil", true], ["pupil", "pupil", false], ["parent", "parent", false]]) {
  test("failed Home refresh drops a " + who + "'s previous child and can retry", async () => {
    const { ctx, content, serve, shown } = homeWorkspace(role, young);
    serve();
    await ctx.loadAll();
    assert.ok(shown());
    const failed = Promise.reject(new Error("Unavailable"));
    failed.catch(() => {});
    serve({ "/api/home": failed });
    await ctx.loadAll();
    assert.ok(!shown());
    assert.match(content.innerHTML, /could not be loaded/);
    assert.match(content.innerHTML, /data-action="retry-load"/);
    serve();
    await ctx.loadAll();
    assert.ok(shown());
  });
}

test("an older Home reply cannot restore the previous child after a newer one fails", async () => {
  const { ctx, content, serve, shown } = homeWorkspace();
  const older = Promise.withResolvers(), apps = Promise.withResolvers();
  serve({ "/api/home": older.promise });
  const first = ctx.loadAll();
  await new Promise(resolve => setImmediate(resolve));
  const failed = Promise.reject(new Error("Unavailable"));
  failed.catch(() => {});
  serve({ "/api/home": failed, "/api/my/apps": apps.promise });
  const second = ctx.loadAll();
  await new Promise(resolve => setImmediate(resolve));
  older.resolve({ data: { youngLearner: true, children: [{ display_name: "Former Child", due_7d: 4 }] } });
  // Both runs now wait on the held apps request.
  await new Promise(resolve => setImmediate(resolve));
  apps.resolve({ data: [] });
  await Promise.all([first, second]);
  assert.ok(!shown());
  assert.match(content.innerHTML, /could not be loaded/);
});

const tick = () => new Promise(resolve => setImmediate(resolve));
const rejected = message => { const p = Promise.reject(new Error(message)); p.catch(() => {}); return p; };

for (const role of ["pupil", "parent"]) test("a failed " + role + " Home read leaves the screen while the apps request is still pending", async () => {
  const { ctx, content, serve, shown } = homeWorkspace(role);
  serve();
  await ctx.loadAll();
  const apps = Promise.withResolvers();
  serve({ "/api/home": rejected("Unavailable"), "/api/my/apps": apps.promise });
  const done = ctx.loadAll();
  await tick();
  assert.ok(!shown());
  assert.match(content.innerHTML, /could not be loaded/);
  assert.match(content.innerHTML, /data-action="retry-load"/);
  apps.resolve({ data: [] });
  await done;
});

for (const role of ["pupil", "parent"]) test("a " + role + " session that expires on the Home read says so before the apps request settles", async () => {
  const { ctx, content, serve, shown } = homeWorkspace(role);
  serve();
  await ctx.loadAll();
  const apps = Promise.withResolvers();
  serve({ "/api/my/apps": apps.promise });
  const request = ctx.API.request;
  ctx.API.request = async url => {
    if (url !== "/api/home") return request(url);
    ctx.API.actor = null;
    throw new Error("Session expired");
  };
  const done = ctx.loadAll();
  await tick();
  assert.ok(!shown());
  assert.match(content.innerHTML, /role="alert">Session changed/);
  apps.resolve({ data: [] });
  await done;
  assert.ok(!shown());
});

for (const role of ["pupil", "parent"]) test("a Home reply that arrives after the " + role + " changes is not shown", async () => {
  const { ctx, serve, shown } = homeWorkspace(role);
  const home = Promise.withResolvers();
  serve({ "/api/home": home.promise });
  const done = ctx.loadAll();
  await tick();
  ctx.API.actor = { role, schoolId: "second" };
  home.resolve({ data: { youngLearner: true, children: [{ display_name: "Former Child", due_7d: 4 }] } });
  await done;
  assert.ok(!shown());
});

test("an older failed Home read does not warn over a newer success", async () => {
  const { ctx, content, serve, shown } = homeWorkspace();
  const older = Promise.withResolvers();
  serve({ "/api/home": older.promise });
  const first = ctx.loadAll();
  await tick();
  serve();
  await ctx.loadAll();
  older.reject(new Error("late"));
  await first;
  assert.equal(ctx.data.errors.home, undefined);
  ctx.render("home");
  assert.ok(shown());
  assert.doesNotMatch(content.innerHTML, /could not be refreshed|retry-load/);
});

test("a failed students read hides Home while another read is still pending", async () => {
  const { ctx, content, serve, shown } = homeWorkspace();
  serve();
  await ctx.loadAll();
  const held = Promise.withResolvers();
  serve({ "/api/students?limit=100": rejected("Unavailable"), "/api/assignments": held.promise });
  const done = ctx.loadAll();
  await tick();
  assert.ok(!shown());
  assert.match(content.innerHTML, /data-action="retry-load"/);
  serve();
  held.resolve({ data: [] });
  await done;
  assert.ok(shown());
});

test("a Home failure does not pull a pupil back from another tab", async () => {
  const { ctx, serve } = homeWorkspace();
  serve();
  await ctx.loadAll();
  const home = Promise.withResolvers();
  serve({ "/api/home": home.promise });
  const done = ctx.loadAll();
  await tick();
  ctx.render("attendance");
  home.reject(new Error("Unavailable"));
  await tick();
  assert.equal(ctx.activeTab, "attendance");
  await done;
});

// loadAll refuses to overlap for a parent, but pressing the Home tab reads Home again while it runs.
for (const fails of [false, true]) test("an older parent Home " + (fails ? "failure does not warn over a newer success" : "reply cannot restore the child after a newer read fails"), async () => {
  const { ctx, content, serve, shown } = homeWorkspace("parent");
  const older = Promise.withResolvers();
  const load = () => ctx.window.EduOSMesh.load("home", ctx.meshCtx());
  serve();
  await ctx.loadAll();
  serve({ "/api/home": older.promise });
  const first = load();
  if (fails) serve(); else serve({ "/api/home": rejected("Unavailable") });
  await load();
  if (fails) older.reject(new Error("late"));
  else older.resolve({ data: { children: [{ display_name: "Former Child", due_7d: 4 }] } });
  await first;
  ctx.render("home");
  assert.equal(shown(), fails);
  assert.equal(ctx.data.errors.home, fails ? undefined : "Unavailable");
});

for (const role of ["teacher", "principal"]) test(role + " keeps the last Home summary when a refresh fails", async () => {
  const { ctx, content, serve } = homeWorkspace(role);
  serve({ "/api/home": { data: { students: 4321 } } });
  await ctx.loadAll();
  serve({ "/api/home": rejected("Unavailable") });
  await ctx.loadAll();
  assert.match(content.innerHTML, /4,321/);
  assert.match(content.innerHTML, /Some sections could not be refreshed/);
});
