// LRN-06 slice 1 (db/375): input checks for course groups and versions, and
// the contracts the routes and migration keep (full behaviour:
// test/integration/lrn06-course-groups.test.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validGroupName, validMemberIds, validVersionInput, MAX_GROUP_MEMBERS } from "../src/course-groups.js";

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const U = n => `b0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("group names: 1 to 60 characters after trimming", () => {
  assert.ok(validGroupName("Extra support"));
  for (const bad of ["", "   ", "x".repeat(61), null, 7, ["a"]]) assert.equal(validGroupName(bad), false, JSON.stringify(bad));
  assert.ok(validGroupName(` ${"x".repeat(60)} `));
});

test("member lists: distinct learner ids, at most the limit; an empty list empties the group", () => {
  assert.ok(validMemberIds([]));
  assert.ok(validMemberIds([U(1), U(2)]));
  assert.equal(validMemberIds([U(1), U(1)]), false, "no duplicates");
  assert.equal(validMemberIds(["not-an-id"]), false);
  assert.equal(validMemberIds(U(1)), false, "a list, not one id");
  assert.ok(validMemberIds(Array.from({ length: MAX_GROUP_MEMBERS }, (_, i) => U(i + 1))));
  assert.equal(validMemberIds(Array.from({ length: MAX_GROUP_MEMBERS + 1 }, (_, i) => U(i + 1))), false);
});

test("versions: a new one names its group; a change names at least one field; null means the base's", () => {
  assert.ok(validVersionInput({ groupId: U(1) }, { creating: true }));
  assert.ok(validVersionInput({ groupId: U(1), instructions: "Read pages 1-3", dueAt: "2027-01-10T15:00:00Z" }, { creating: true }));
  assert.equal(validVersionInput({ instructions: "x" }, { creating: true }), false, "no group");
  assert.equal(validVersionInput({ groupId: U(1), dueAt: "soon" }, { creating: true }), false);
  assert.equal(validVersionInput({ groupId: U(1), instructions: "x".repeat(10001) }, { creating: true }), false);
  assert.equal(validVersionInput({ groupId: U(1), instructions: 5 }, { creating: true }), false);
  assert.equal(validVersionInput(null, { creating: true }), false);
  assert.ok(validVersionInput({ dueAt: null }, { creating: false }), "back to the base due date");
  assert.ok(validVersionInput({ items: [] }, { creating: false }), "back to the base questions");
  assert.equal(validVersionInput({}, { creating: false }), false, "nothing to change");
  assert.equal(validVersionInput({ groupId: U(2), instructions: "x" }, { creating: false }), false, "a version never moves to another group");
  assert.equal(validVersionInput({ points: 5 }, { creating: false }), false, "points stay the base assignment's");
});

test("routes: session, per-account limiter, then CSRF on writes; staff-only reads", () => {
  const src = read("src/course-group-routes.js");
  assert.match(src, /keyGenerator: req => `course-groups:\$\{req\.actor\.userId\}`/);
  assert.match(src, /const write = \[requireSession, limiter, requireCsrf, requirePermission\("learning", "teach"\)\];/);
  assert.match(read("src/server.js"), /registerCourseGroupRoutes\(app\);/);
});

test("migration 375: forced row security, staff-only group reads, grants only in the template", () => {
  const sql = read("db/375_lrn06_course_groups.sql");
  for (const t of ["course_groups", "course_group_members", "assignment_versions"]) {
    assert.ok(sql.includes(`'${t}'`), `${t} in the row-security loop`);
    assert.match(sql, new RegExp(`eduos_close_to_chief_of_staff\\('${t}'\\)`));
  }
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /CREATE POLICY version_scope ON quiz_items AS RESTRICTIVE FOR SELECT/);
  assert.doesNotMatch(sql.replace(/--[^\n]*/g, ""), /\beduos_app\b|\bGRANT\b/);
  const t = read("db/runtime_grants.template.sql");
  assert.match(t, /GRANT SELECT, INSERT, DELETE ON course_groups, course_group_members TO eduos_app;/);
  assert.match(t, /REVOKE ALL ON FUNCTION eduos_assignment_current_version\(uuid, uuid\), eduos_quiz_items_of\(uuid\), eduos_assignment_version_stamp\(\) FROM eduos_app;/);
  assert.doesNotMatch(t, /ON assignment_versions[^;]*DELETE|DELETE[^;]*ON [^;]*assignment_versions/, "versions are removed only by the definer");
});
