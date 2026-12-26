import { it } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";

const { requireCsrf, requireSession } = await import("../src/auth.js");
const { parseCurriculumUnitInput: parse, registerCurriculumUnitRoutes } =
  await import("../src/curriculum-unit-routes.js");

it("validates curriculum unit request bodies", () => {
  const draft = { title: "Fractions", body: "Week 1: halves and quarters." };
  for (const [action, valid, invalid] of [
    ["create", { ...draft, kind: "syllabus" }, [{ ...draft, kind: "lesson" }, { ...draft, kind: null }]],
    ["settings", { full_units_required: true }, [{}, { full_units_required: "yes" }, { full_units_required: true, other: 1 }]],
    ["create", draft, [{}, { title: "x" }, { ...draft, title: " " }, { ...draft, title: "x".repeat(201) },
      { ...draft, summary: null }, { ...draft, body: "x".repeat(50001) }, { ...draft, status: "published" },
      { ...draft, authored_by: "00000000-0000-4000-8000-000000000001" }, { ...draft, body: "a\0b" }]],
    ["edit", { summary: "Short" }, [{}, { title: "" }, { version: 2 }]],
    ["submit", {}, [{ status: "submitted" }]],
    ["publish", {}, [{ published_by: "x" }]],
    ["school_review", {}, [{ school_reviewed_by: "x" }]],
    ["tag", { state_standard_ids: ["00000000-0000-4000-8000-000000000001"] }, [{}, { state_standard_ids: "x" },
      { state_standard_ids: ["bad"] }, { state_standard_ids: Array(101).fill("00000000-0000-4000-8000-000000000001") },
      { state_standard_ids: ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000001"] }]],
    ["return", { return_reason: "Add a rubric" }, [{}, { return_reason: " " }, { return_reason: "x".repeat(501) }]],
    ["retire", { retire_reason: "Course dropped" }, [{}, { retire_reason: null }, { retire_reason: "ok", retired_at: "x" }]]
  ]) {
    assert.deepEqual(parse(action, valid), valid);
    for (const body of [...invalid, null, [], 1]) assert.throws(() => parse(action, body), { status: 400 });
  }
});

it("requires reviewed structured lesson and a bounded opaque revision for Studio updates", () => {
  const lesson = { title: "Parts", subject: "Math", grade: "3", minutes: "45", standard: "",
    objective: "Compare", plan: "Teacher plan", student: "Draw", exit: "", key: "Teacher key",
    activity: "", activityChoice: "", practice: null, storyboard: [], sources: [] };
  const input = { confirm: true, kind: "unit", lesson, revision: "42" };
  const output = parse("edit_from_lesson", input);
  assert.equal(output.revision, "42");
  assert.equal(output.kind, "unit");
  assert.match(output.body, /Teacher key/);
  assert.doesNotMatch(JSON.stringify(output), /lesson_studio/);
  for (const edit of [{ revision: undefined }, { revision: 42 }, { revision: "-1" }, { revision: "4294967296" },
    { confirm: false }, { kind: undefined }, { status: "published" }, { authored_by: "teacher" },
    { lesson: { ...lesson, district_id: "foreign" } }]) {
    assert.throws(() => parse("edit_from_lesson", { ...input, ...edit }), { status: 400 });
  }
  for (const invalid of [null, [], 1]) assert.throws(() => parse("edit_from_lesson", invalid), { status: 400 });
  assert.throws(() => parse("edit", { revision: "42" }), { status: 400 });
});

it("registers curriculum unit routes with session-first account limiting and write CSRF", () => {
  const routes = [];
  const capture = method => (path, ...handlers) => routes.push({ method, path, handlers });
  registerCurriculumUnitRoutes({ get: capture("GET"), post: capture("POST"), patch: capture("PATCH"), put: capture("PUT") });
  assert.deepEqual(routes.map(r => `${r.method} ${r.path}`), [
    "POST /api/learning/courses/:id/curriculum-units",
    "POST /api/learning/courses/:id/curriculum-units/from-lesson",
    "POST /api/learning/curriculum-units/:id/versions",
    "PATCH /api/learning/curriculum-units/:id",
    "PATCH /api/learning/curriculum-units/:id/from-lesson",
    "POST /api/learning/curriculum-units/:id/submit",
    "POST /api/learning/curriculum-units/:id/return",
    "POST /api/learning/curriculum-units/:id/school-review",
    "POST /api/learning/curriculum-units/:id/publish",
    "POST /api/learning/curriculum-units/:id/retire",
    "PUT /api/learning/curriculum-units/:id/standards",
    "GET /api/learning/curriculum-settings",
    "PUT /api/learning/curriculum-settings",
    "GET /api/learning/courses/:id/curriculum-units",
    "GET /api/learning/curriculum-units/:id"
  ]);
  for (const { method, handlers } of routes) {
    assert.equal(handlers[0], requireSession);
    const write = method !== "GET";
    if (write) assert.equal(handlers[1], requireCsrf);
    assert.equal(typeof handlers[write ? 2 : 1].resetKey, "function");
    assert.equal(handlers.length, write ? 4 : 3);
  }
});

it("rejects non-district actors before opening a tenant transaction", async () => {
  let handler;
  registerCurriculumUnitRoutes({ get: (_path, ...handlers) => { handler = handlers.at(-1); }, post() {}, patch() {}, put() {} });
  const reply = {};
  const response = { status(code) { reply.status = code; return this; }, json(body) { reply.body = body; } };
  await handler({ actor: { userId: "u" }, params: { id: "00000000-0000-4000-8000-000000000001" } }, response,
    error => { throw error; });
  assert.equal(reply.status, 403);
});
