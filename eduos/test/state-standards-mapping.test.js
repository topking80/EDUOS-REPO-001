import { it } from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";

const { requireCsrf, requireSession } = await import("../src/auth.js");
const { parseStateStandardsInput: parse, registerLearningStandardsMappingRoutes } =
  await import("../src/learning-standards-mapping-routes.js");

const set = { state_code: "PR", subject: "Math", title: "Standards", version: "2024", adopted_on: "2024-02-29" };
const standard = { code: "3.A-1", grade_level: "3", description: "Test description" };
const id = "00000000-0000-4000-8000-000000000001";
const mapping = { learning_standard_id: id, state_standard_id: id, relation: "partial" };

it("validates crosswalk requests before they reach SQL", () => {
  for (const [action, valid, invalid] of [
    ["set", set, [
      { ...set, state_code: "ZZ" }, { ...set, state_code: "pr" }, { ...set, adopted_on: "2023-02-29" },
      { ...set, adopted_on: "0000-01-01" }, { ...set, source_url: "http://example.test" },
      { ...set, source_url: "https://user:pass@example.test" }, { ...set, source_url: null },
      { ...set, subject: " " }, { ...set, status: "published" }
    ]],
    ["standards", { standards: [standard] }, [
      { standards: [] }, { standards: Array(501).fill(standard) }, { standards: [standard, standard] },
      { standards: [null] }, { standards: [{ ...standard, code: "3/1" }] },
      { standards: [{ ...standard, description: "\uD800" }] }, { standards: [{ ...standard, grade_level: 3 }] }
    ]],
    ["mapping", mapping, [
      { ...mapping, learning_standard_id: "bad" }, { ...mapping, state_standard_id: [] },
      { ...mapping, relation: "related" }, { ...mapping, note: "x".repeat(501) },
      { ...mapping, note: "a\0b" }, { ...mapping, approved_by: id }
    ]],
    ["retire", { retire_reason: "Superseded" }, [{}, { retire_reason: " " }, { retire_reason: "x".repeat(501) }]],
    ["approve", {}, [{ approved_at: "2025-01-01" }, null]],
    ["publish", {}, [{ created_by: id }, []]]
  ]) {
    assert.deepEqual(parse(action, valid), valid);
    for (const body of invalid) assert.throws(() => parse(action, body), { status: 400 });
  }
});

it("registers every route with session-first limiting and CSRF on writes", () => {
  const registered = [];
  const capture = method => (path, ...handlers) => registered.push({ method, path, handlers });
  registerLearningStandardsMappingRoutes({ get: capture("GET"), post: capture("POST") });
  assert.equal(registered.filter(route => route.method === "GET").length, 3);
  assert.equal(registered.filter(route => route.method === "POST").length, 7);
  for (const { method, handlers } of registered) {
    assert.equal(handlers[0], requireSession);
    const write = method === "POST";
    if (write) assert.equal(handlers[1], requireCsrf);
    assert.equal(typeof handlers[write ? 2 : 1].resetKey, "function");
    assert.equal(handlers.length, write ? 4 : 3);
  }
});
