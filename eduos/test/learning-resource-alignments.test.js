import { it } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";

const { requireCsrf, requireSession } = await import("../src/auth.js");
const { parseResourceAlignmentInput: parse, registerLearningResourceRoutes } =
  await import("../src/learning-resource-routes.js");

it("validates structured alignment input strictly", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const proposal = { learning_standard_id: id };
  assert.deepEqual(parse("propose", proposal), proposal);
  assert.deepEqual(parse("propose", { ...proposal, note: "x".repeat(500) }).note, "x".repeat(500));
  assert.deepEqual(parse("approve"), {});
  assert.deepEqual(parse("retire", { retire_reason: "Superseded" }), { retire_reason: "Superseded" });
  for (const body of [null, [], {}, { learning_standard_id: "invalid" }, { learning_standard_id: [id] },
    { ...proposal, proposed_at: "2026-12-12" }, ...[null, 1, " ", "a\0b", "\uD800", "x".repeat(501)].map(note => ({ ...proposal, note }))]) {
    assert.throws(() => parse("propose", body), { status: 400 });
  }
  for (const body of [null, [], { approved_at: "2026-12-12" }, { approved_by: id }]) {
    assert.throws(() => parse("approve", body), { status: 400 });
  }
  for (const body of [{}, { retire_reason: "\t" }, { retire_reason: "x".repeat(501) }, { retire_reason: "Done", retired_at: "2020-01-01" }]) {
    assert.throws(() => parse("retire", body), { status: 400 });
  }
});

it("registers the five catalog alignment routes with session-first limiting and write CSRF", () => {
  const routes = new Map();
  const capture = method => (path, ...handlers) => routes.set(`${method} ${path}`, handlers);
  registerLearningResourceRoutes({ get: capture("GET"), post: capture("POST"), patch() {}, delete() {} });
  for (const route of [
    "POST /api/resources/:id/alignments", "POST /api/resource-alignments/:id/approve",
    "POST /api/resource-alignments/:id/retire", "GET /api/resources/:id/alignments", "GET /api/state-standards/:id/resources"
  ]) {
    const handlers = routes.get(route);
    assert.equal(handlers[0], requireSession, route);
    const write = route.startsWith("POST");
    if (write) assert.equal(handlers[1], requireCsrf, route);
    assert.equal(typeof handlers[write ? 2 : 1].resetKey, "function", route);
    assert.equal(handlers.length, write ? 4 : 3, route);
  }
});
