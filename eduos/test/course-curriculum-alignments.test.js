import { it } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";

const { requireCsrf, requireSession } = await import("../src/auth.js");
const { parseCurriculumInput: parse, registerCourseCurriculumAlignmentRoutes } =
  await import("../src/course-curriculum-alignment-routes.js");

it("validates curriculum alignment request bodies", () => {
  const proposal = { state_standard_set_id: "00000000-0000-4000-8000-000000000001" };
  assert.deepEqual(parse("approve"), {});
  for (const [action, valid, invalid] of [
    ["propose", proposal, [
      {}, { state_standard_set_id: "bad" }, { ...proposal, note: null }, { ...proposal, note: " " },
      { ...proposal, note: "x".repeat(501) }, { ...proposal, note: "a\0b" }, { ...proposal, note: "\uD800" },
      { ...proposal, proposed_at: "2025-01-01" }, { ...proposal, proposed_by: proposal.state_standard_set_id }
    ]],
    ["approve", {}, [{ approved_at: "2025-01-01" }, { status: "approved" }]],
    ["retire", { retire_reason: "Superseded" }, [{}, { retire_reason: null }, { retire_reason: "\t" },
      { retire_reason: "x".repeat(501) }, { retire_reason: "ok", retired_at: "2025-01-01" }]]
  ]) {
    assert.deepEqual(parse(action, valid), valid);
    for (const body of [...invalid, null, [], 1]) assert.throws(() => parse(action, body), { status: 400 });
  }
});

it("registers curriculum routes with session-first account limiting and write CSRF", () => {
  const routes = [];
  const capture = method => (path, ...handlers) => routes.push({ method, path, handlers });
  registerCourseCurriculumAlignmentRoutes({ get: capture("GET"), post: capture("POST") });
  assert.deepEqual(routes.map(r => `${r.method} ${r.path}`), [
    "POST /api/learning/courses/:id/curriculum-alignments",
    "POST /api/learning/curriculum-alignments/:id/approve",
    "POST /api/learning/curriculum-alignments/:id/retire",
    "GET /api/learning/courses/:id/curriculum-alignments",
    "GET /api/learning/courses/:id/curriculum-coverage"
  ]);
  for (const { method, handlers } of routes) {
    assert.equal(handlers[0], requireSession);
    const write = method === "POST";
    if (write) assert.equal(handlers[1], requireCsrf);
    assert.equal(typeof handlers[write ? 2 : 1].resetKey, "function");
    assert.equal(handlers.length, write ? 4 : 3);
  }
});

it("rejects non-district actors before opening a tenant transaction", async () => {
  let handler;
  registerCourseCurriculumAlignmentRoutes({ get: (_path, ...handlers) => { handler = handlers.at(-1); }, post() {} });
  const reply = {};
  const response = {
    status(code) { reply.status = code; return this; },
    json(body) { reply.body = body; }
  };
  await handler({ actor: {}, params: { id: "00000000-0000-4000-8000-000000000001" } }, response, assert.fail);
  assert.deepEqual(reply, { status: 403, body: { error: "forbidden" } });
});
