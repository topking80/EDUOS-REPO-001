import { test } from "node:test";
import assert from "node:assert/strict";
import { client } from "./integration/harness.js";

test("a client made from a failed sign-in says why, and one with no session on purpose still works", () => {
  assert.throws(() => client("http://127.0.0.1", { status: 500, body: "no", log: () => "OIDC nonce mismatch" }), /sign-in failed \(500\): no\nOIDC nonce mismatch/);
  assert.equal(typeof client("http://127.0.0.1", {}), "function");
  assert.equal(typeof client("http://127.0.0.1", { status: 303, cookie: "eduos_session=x" }), "function");
});
