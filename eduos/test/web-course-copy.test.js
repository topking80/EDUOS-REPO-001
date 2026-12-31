// APP-03: uncertain lesson/unit copies must reconcile the selected course, never repeat the POST.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const extract = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));
const source = [
  extract("const copyUnconfirmed = ", "async function copyCoachingPlan"),
  extract("async function copyMaterial(", "async function materialsSection"),
  extract("async function copyLibraryItem(", "VIEWS.portfolioreview ="),
].join("\n");
class ApiError extends Error {
  constructor(status, body) { super("request failed"); this.status = status; this.body = body; }
}
async function copy(path, kind, failure, cancel = false) {
  const posts = [], said = [], went = [];
  const target = { courseId: "selected-course", unitId: kind === "lesson" ? "selected-unit" : null };
  const context = { ApiError, toast: t => said.push(t), openView: (view, values) => went.push([view, values.courseId || values.lessonId]), dialogForm: async () => cancel ? null : target,
    api: { get: async () => ({ data: { courses: [{ id: "other-course" }, { id: "selected-course" }] } }),
      post: async (url, body) => { posts.push([url, body]); if (failure) throw failure; return { data: { kind, id: "new-lesson" } }; } } };
  runInNewContext(source + "\nthis.copyMaterial = copyMaterial; this.copyLibraryItem = copyLibraryItem;", context);
  const item = { id: "m1", title: "A copy", kind };
  if (path === "portfolio") await context.copyLibraryItem(item, {});
  else await context.copyMaterial(item, path === "draft" ? "/api/drafts/m1/copy" : undefined);
  return { posts, said, went, target };
}
const endpoints = { materials: "/api/materials/m1/copy", draft: "/api/drafts/m1/copy", portfolio: "/api/portfolio/library/m1/copy" };
for (const path of Object.keys(endpoints)) for (const kind of ["lesson", "unit"]) {
  it(`APP-03 ${path} ${kind}: uncertain response reads selected course without repeating copy`, async () => {
    for (const failure of [new TypeError("fetch failed"), new ApiError(500), new ApiError(503), new ApiError(504)]) {
      const r = await copy(path, kind, failure);
      assert.match(r.said.at(-1), /couldn't confirm the copy.*Check your course before copying again/);
      assert.deepEqual(r.went, [["course", "selected-course"]]);
      assert.deepEqual(r.posts, [[endpoints[path], r.target]]);
    }
  });
  it(`APP-03 ${path} ${kind}: refusal, cancel and confirmed success retain existing behavior`, async () => {
    const refused = await copy(path, kind, new ApiError(409));
    assert.equal(refused.said.at(-1), "Couldn't copy it.");
    assert.deepEqual(refused.went, []);
    assert.equal(refused.posts.length, 1);
    const canceled = await copy(path, kind, null, true);
    assert.deepEqual(canceled.posts, []);
    assert.deepEqual(canceled.went, []);
    const ok = await copy(path, kind);
    assert.equal(ok.posts.length, 1);
    assert.match(ok.said.at(-1), /Copied/);
    assert.deepEqual(ok.went, path === "portfolio" ? [] : kind === "lesson" ? [["lesson", "new-lesson"]] : [["course", "selected-course"]]);
  });
}
it("APP-03: incomplete draft keeps the correction message and stays in place", async () => {
  const r = await copy("draft", "lesson", new ApiError(422, { error: "draft_incomplete" }));
  assert.equal(r.said.at(-1), "Fill in every title, goal and lesson text first.");
  assert.deepEqual(r.went, []);
});
