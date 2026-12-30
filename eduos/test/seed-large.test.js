import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("large district seeder leaves TLS certificate validation enabled", () => {
  const source = readFileSync(new URL("../dev/seed-large.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /NODE_TLS_REJECT_UNAUTHORIZED|rejectUnauthorized\s*:\s*false/);
});
