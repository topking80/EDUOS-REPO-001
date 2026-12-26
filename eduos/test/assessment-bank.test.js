import { it } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";

const { requireCsrf, requireSession } = await import("../src/auth.js");
const { parseAssessmentBankInput: parse, registerAssessmentBankRoutes } = await import("../src/assessment-bank-routes.js");

const id = "00000000-0000-4000-8000-000000000001";
const item = { subject: "Math", grade_level: "3", prompt: "Choose the half.",
  kind: "mc", choices: ["1/2", "1/3"], answer_key: { index: 0 } };

it("validates assessment bank input and quiz answer keys", () => {
  for (const [action, body] of [
    ["create", item], ["create", { ...item, kind: "short", choices: undefined, answer_key: { accepted: ["one half"] } }],
    ["create", { ...item, kind: "numeric", choices: undefined, answer_key: { value: "1/2", tolerance: 0 } }],
    ["list", {}], ["list", { subject: "Math", grade_level: "3", standard_id: id, status: "retired" }],
    ["approve", {}], ["retire", { retire_reason: "Superseded" }], ["copy", { bank_item_id: id }]
  ]) assert.deepEqual(parse(action, body), body);

  for (const [action, bodies] of [
    ["create", [{}, ...[
      { subject: undefined }, { subject: "x".repeat(41) }, { grade_level: undefined }, { grade_level: "12345" },
      { prompt: " " }, { prompt: "x".repeat(1001) }, { prompt: "a\0b" }, { prompt: "\uD800" },
      { kind: "source", choices: undefined, answer_key: {} }, { points: null }, { points: "1" }, { points: 0.001 }, { points: 101 },
      { choices: "abc" }, { choices: ["a"] }, { choices: Array(7).fill("x") }, { choices: ["a", " "] },
      { choices: ["a", "x".repeat(201)] }, { answer_key: { index: 2 } }, { answer_key: { index: 0, extra: true } },
      { answer_key: [] }, { standard_id: null }, { standard_id: "bad" }, { confirm_not_students: "true" },
      { authored_at: "2020-01-01" }, { authored_by: id }, { status: "approved" }
    ].map(change => ({ ...item, ...change })),
    { ...item, kind: "short", answer_key: { accepted: ["1"] } },
    { ...item, kind: "short", choices: undefined, answer_key: { accepted: ["\0"] } },
    { ...item, kind: "short", choices: undefined, answer_key: { accepted: ["\uD800"] } },
    { ...item, kind: "numeric", choices: undefined, answer_key: { value: { toString: 3 } } },
    { ...item, kind: "numeric", choices: undefined, answer_key: { value: "2/0" } },
    { ...item, kind: "numeric", choices: undefined, answer_key: { value: "1", tolerance: -1 } }]],
    ["list", [{ subject: ["Math", "Science"] }, { grade_level: "" }, { standard_id: "bad" }, { status: "pending" }, { limit: 500 }]],
    ["approve", [{ approved_at: "2020-01-01" }]],
    ["retire", [{}, { retire_reason: "\t" }, { retire_reason: "x".repeat(501) }, { retire_reason: "ok", retired_at: 0 }]],
    ["copy", [{}, { bank_item_id: "bad" }, { bank_item_id: id, points: 9 }]]
  ]) {
    for (const body of [...bodies, null, [], 1]) assert.throws(() => parse(action, body), { status: 400 });
  }
});

it("registers authenticated, account-limited routes with CSRF on writes", () => {
  const routes = [];
  const capture = method => (path, ...handlers) => routes.push({ method, path, handlers });
  registerAssessmentBankRoutes({ get: capture("GET"), post: capture("POST") });
  assert.deepEqual(routes.map(r => `${r.method} ${r.path}`), [
    "GET /api/assessment-bank/items",
    "POST /api/assessment-bank/items",
    "POST /api/assessment-bank/items/:id/approve",
    "POST /api/assessment-bank/items/:id/retire",
    "POST /api/assignments/:id/quiz-items/from-bank"
  ]);
  for (const { method, handlers } of routes) {
    assert.equal(handlers[0], requireSession);
    const write = method === "POST";
    if (write) assert.equal(handlers[1], requireCsrf);
    assert.equal(typeof handlers[write ? 2 : 1].resetKey, "function");
  }
});

it("rejects sessions without a district before opening a transaction", async () => {
  let handler;
  registerAssessmentBankRoutes({ get: (_path, ...handlers) => { handler = handlers.at(-1); }, post() {} });
  await handler({ actor: {}, params: {} }, {
    status(code) { assert.equal(code, 403); return this; },
    json(body) { assert.deepEqual(body, { error: "forbidden" }); }
  }, assert.fail);
});
