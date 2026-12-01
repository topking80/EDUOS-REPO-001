import test from "node:test";
import assert from "node:assert/strict";

test("Node provides the built-in .env loader", () => {
  assert.equal(typeof process.loadEnvFile, "function");
});
