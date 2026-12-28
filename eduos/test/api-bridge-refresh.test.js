import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const bridge = readFileSync(new URL("../public/api-bridge.js", import.meta.url), "utf8");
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

for (const feed of ["students", "attendance", "assignments"]) {
  test("pupil drops stale " + feed + " on partial failure and can retry", async () => {
    const { ctx, content, refresh } = workspace(feed);
    await refresh("prior");
    assert.ok(content.innerHTML.includes("prior-" + feed));
    await refresh("current", [feed]);
    assert.equal(ctx.data[feed].length, 0);
    if (feed !== "assignments") {
      assert.equal(ctx.studentPage, null);
      assert.equal(ctx.data.students.length + ctx.data.attendance.length, 0);
    }
    else assert.equal(ctx.studentPage.nextOffset, 100);
    assert.doesNotMatch(content.innerHTML, /prior-|No (students|attendance|assignments)|students-more/);
    assert.match(content.innerHTML, /currently unavailable/);
    assert.match(content.innerHTML, /data-action="retry-load"/);
    assert.match(content.innerHTML, /role="status"/);
    const other = feed !== "assignments" ? "assignments" : "attendance";
    ctx.render(other);
    assert.ok(content.innerHTML.includes("current-" + other));
    ctx.render(feed);
    await refresh("fresh", [], true);
    assert.ok(content.innerHTML.includes("fresh-" + feed));
    assert.doesNotMatch(content.innerHTML, /retry-load/);
  });
}

test("total pupil failure clears every feed before the existing retry alert", async () => {
  const { ctx, content, refresh } = workspace("attendance");
  await refresh("prior");
  const feeds = ["students", "assignments", "attendance"];
  await refresh("current", feeds);
  assert.match(content.innerHTML, /Retry loading records/);
  for (const feed of feeds) assert.equal(ctx.data[feed].length, 0);
  assert.equal(ctx.studentPage, null);
});

for (const role of ["parent", "teacher"]) test(role + " retains last attendance and warning", async () => {
  const { content, refresh } = workspace("attendance", role);
  await refresh("prior");
  await refresh("current", ["attendance"]);
  assert.match(content.innerHTML, /prior-attendance/);
  assert.match(content.innerHTML, /Some sections could not be refreshed/);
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

test("older pupil success cannot overwrite a later failed refresh", async () => {
  const { ctx, content, refresh } = workspace("attendance");
  const finish = deferRefresh(ctx);
  await refresh("current", ["attendance"]);
  await finish();
  assert.match(content.innerHTML, /currently unavailable/);
  assert.equal(ctx.data.attendance.length, 0);
  assert.equal(ctx.data.assignments[0].title, "current-assignments");
});

test("replaced pupil context discards outstanding results and prior records", async () => {
  const { ctx, content, refresh } = workspace("attendance");
  await refresh("prior");
  const finish = deferRefresh(ctx);
  ctx.API.actor = { role: "pupil", schoolId: "second" };
  await finish();
  assert.doesNotMatch(content.innerHTML, /prior-|late/);
  assert.match(content.innerHTML, /retry-load/);
  assert.equal(ctx.data.students.length + ctx.data.attendance.length + ctx.data.assignments.length, 0);
});

test("an empty student list after unlink cannot display a delayed attendance row", async () => {
  const { ctx, content, refresh } = workspace("attendance");
  await refresh("prior");
  ctx.API.request = async url => ({ data: url === "/api/attendance" ? [{ student_id: "demo", display_name: "late" }] : [] });
  await ctx.loadAll();
  assert.equal(ctx.data.attendance.length, 0);
  assert.match(content.innerHTML, /currently unavailable/);
});

test("successful unlink clears the old view and shows confirmed empty attendance", async () => {
  const { ctx, content, refresh } = workspace("attendance");
  await refresh("prior");
  const finish = deferRefresh(ctx);
  ctx.API.request = async () => ({ data: [] });
  await ctx.loadAll();
  await finish();
  assert.match(content.innerHTML, /No attendance events available/);
  assert.doesNotMatch(content.innerHTML, /late|prior-|retry-load/);
  assert.equal(ctx.studentPage, null);
});

test("session expiry during refresh discards other successful pupil reads", async () => {
  const { ctx, content, refresh } = workspace("attendance");
  await refresh("prior");
  const finish = deferRefresh(ctx);
  ctx.API.actor = null;
  await finish();
  assert.match(content.innerHTML, /role="alert"/);
  assert.equal(ctx.data.students.length + ctx.data.attendance.length + ctx.data.assignments.length, 0);
});
