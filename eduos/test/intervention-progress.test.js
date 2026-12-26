import { it } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";

const { requireCsrf, requireSession } = await import("../src/auth.js");
const { registerCounselorInterventionsRoutes, validateInterventionProgress: validate } =
  await import("../src/counselor-interventions-routes.js");

const id = "00000000-0000-4000-8000-000000000001";
const params = { id, measureId: id };
const measure = { name: "Words read", unit: "words", baseline: 1, target: 2, direction: "increase" };
const point = { observed_on: "2024-02-29", value: -1.25 };

it("validates progress UUIDs, exact request keys, text, numbers, direction and dates", () => {
  for (const [action, body] of [
    ["list"], ["create", measure], ["create", { ...measure, target: -1e9, direction: "decrease" }],
    ["retire", { retire_reason: "Replaced" }], ["point", point], ["point", { ...point, value: 1e9, note: "Observed" }]
  ]) {
    assert.doesNotThrow(() => validate(action, params, body));
    assert.throws(() => validate(action, { ...params, id: "bad" }, body), { status: 400 });
  }
  for (const [action, valid, changes] of [
    ["create", measure, [
      { name: " " }, { name: "x".repeat(121) }, { name: "bad\0input" }, { name: "\ud800" },
      { unit: "" }, { unit: "x".repeat(41) }, { baseline: "1" }, { baseline: -1e9 - 1 },
      { target: 1e9 + 1 }, { target: Infinity }, { target: NaN }, { target: 1 }, { target: 0 },
      { direction: "decrease" }, { direction: "decrease", target: 1 }, { direction: "sideways" },
      { direction: "sideways", target: 0 }, { created_by: id }
    ]],
    ["retire", { retire_reason: "Replaced" }, [
      { retire_reason: " " }, { retire_reason: null }, { retire_reason: "x".repeat(501) }, { retired_by: id }
    ]],
    ["point", point, [
      { observed_on: "2023-02-29" }, { observed_on: "2024-2-29" }, { observed_on: "0000-01-01" },
      { observed_on: "2024-02-29T00:00:00Z" }, { observed_on: null }, { value: "1" }, { value: null },
      { value: Infinity }, { value: -1e9 - 1 }, { note: null }, { note: " " }, { note: "x".repeat(501) },
      { recorded_at: "2024-01-01" }
    ]]
  ]) {
    for (const body of [null, [], {}, ...changes.map(change => ({ ...valid, ...change }))]) {
      assert.throws(() => validate(action, params, body), { status: 400 });
    }
    if (action !== "create") {
      assert.throws(() => validate(action, { id, measureId: "bad" }, valid), { status: 400 });
    }
  }
});

it("registers progress routes with session before the account limiter and CSRF on writes", () => {
  const routes = [];
  const capture = method => (path, ...handlers) => {
    if (path.includes("/measures")) routes.push({ method, path, handlers });
  };
  registerCounselorInterventionsRoutes({ get: capture("GET"), post: capture("POST"), patch() {} });
  const root = "/api/interventions/plans/:id/measures";
  assert.deepEqual(routes.map(r => [r.method, r.path]), [
    ["GET", root], ["POST", root], ["POST", `${root}/:measureId/retire`], ["POST", `${root}/:measureId/points`]
  ]);
  for (const { method, handlers } of routes) {
    assert.equal(handlers[0], requireSession);
    assert.equal(typeof handlers[1].resetKey, "function");
    assert.equal(handlers.includes(requireCsrf), method === "POST");
  }
});
