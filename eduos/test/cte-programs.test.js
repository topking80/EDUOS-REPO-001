import { it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";

const { requireCsrf, requireSession } = await import("../src/auth.js");
const { parseCteInput, registerCteProgramRoutes } = await import("../src/cte-program-routes.js");

it("accepts the CTE write contract and rejects malformed or extra fields", () => {
  const program = { title: "Welding", career_cluster: "advanced_manufacturing", cip_code: "48.0508" };
  const course = { course_id: randomUUID(), course_role: "capstone", sequence_position: 8 };
  assert.equal(parseCteInput("create", program), program);
  const unicodeTitle = { ...program, title: "📘".repeat(200) };
  assert.equal(parseCteInput("create", unicodeTitle), unicodeTitle);
  assert.equal(parseCteInput("add_course", course), course);
  assert.deepEqual(parseCteInput("publish"), {});
  assert.deepEqual(parseCteInput("remove_course"), {});
  assert.deepEqual(parseCteInput("retire", { retire_reason: "Replaced" }), { retire_reason: "Replaced" });

  for (const [action, body] of [
    ["create", null], ["create", []], ["create", { ...program, title: "\t" }],
    ["create", { ...program, title: "📘".repeat(201) }], ["create", { ...program, title: "Bad\0Title" }],
    ["create", { ...program, career_cluster: "other" }], ["create", { ...program, cip_code: "48.0508\n" }],
    ["create", { ...program, cip_code: 48.0508 }], ["create", { ...program, cip_code: null }],
    ["create", { ...program, description: null }], ["create", { ...program, description: "x".repeat(2001) }],
    ["create", { ...program, created_by: randomUUID() }], ["create", { ...program, status: "published" }],
    ["add_course", { ...course, course_id: "bad" }], ["add_course", { ...course, course_role: "other" }],
    ...[0, 9, "2", 1.5].map(sequence_position => ["add_course", { ...course, sequence_position }]),
    ["add_course", { ...course, added_by: randomUUID() }], ["publish", { published_at: "yesterday" }],
    ["remove_course", { other: true }], ["retire", {}], ["retire", { retire_reason: "\t" }],
    ["retire", { retire_reason: "x".repeat(501) }]
  ]) {
    assert.throws(() => parseCteInput(action, body), { status: 400 }, action);
  }
});


it("registers CTE catalog and participation routes with session, CSRF on writes and an account limiter", () => {
  const registered = [];
  const app = Object.fromEntries(["get", "post", "delete"].map(method =>
    [method, (path, ...handlers) => registered.push({ method, path, handlers })]));
  registerCteProgramRoutes(app);
  assert.deepEqual(registered.map(({ method, path }) =>
    [method, path.slice("/api/learning".length)]), [
    ["get", "/cte-programs"], ["get", "/cte-programs/:id"], ["post", "/cte-programs"],
    ["post", "/cte-programs/:id/courses"], ["delete", "/cte-programs/:id/courses/:courseId"],
    ["post", "/cte-programs/:id/publish"], ["post", "/cte-programs/:id/retire"],
    ["get", "/cte-programs/:id/participants"], ["get", "/students/:studentId/cte-participation"],
    ["post", "/cte-programs/:id/participants"], ["post", "/cte-participants/:id/complete"],
    ["post", "/cte-participants/:id/withdraw"]
  ]);
  for (const { method, handlers } of registered) {
    assert.equal(handlers[0], requireSession);
    if (method !== "get") assert.equal(handlers[1], requireCsrf);
    assert.equal(typeof handlers.at(-2).resetKey, "function");
  }
});
