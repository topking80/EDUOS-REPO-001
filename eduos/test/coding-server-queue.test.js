import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("SRV-06: durable offline queue rejects invalid state and preserves concurrent task records", () => {
  const script = fileURLToPath(new URL("../deploy/coding-server/test-offline-queue.py", import.meta.url));
  const result = spawnSync("python3", [script], { encoding: "utf8", timeout: 120_000 });
  assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
});
