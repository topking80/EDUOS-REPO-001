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
  const lesson = { ...draft, lesson_studio: true };
  for (const [action, valid, invalid] of [
    ["create", lesson, [{ ...lesson, key: "private" }, { ...lesson, status: "submitted" }, { ...lesson, summary: null }]],
    ["edit", { ...lesson, revision: "23" }, [lesson, { ...lesson, revision: null }, { ...lesson, revision: 23 }]],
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

it("registers curriculum unit routes with session-first account limiting and write CSRF", () => {
  const routes = [];
  const capture = method => (path, ...handlers) => routes.push({ method, path, handlers });
  registerCurriculumUnitRoutes({ get: capture("GET"), post: capture("POST"), patch: capture("PATCH"), put: capture("PUT") });
  assert.deepEqual(routes.map(r => `${r.method} ${r.path}`), [
    "POST /api/learning/courses/:id/curriculum-units",
    "POST /api/learning/curriculum-units/:id/versions",
    "PATCH /api/learning/curriculum-units/:id",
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
