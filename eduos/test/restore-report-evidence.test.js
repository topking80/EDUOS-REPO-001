import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sanitize } from "../scripts/restore-report-evidence.js";

const restore = readFileSync(new URL("../scripts/restore-drill.js", import.meta.url), "utf8");
const checks = Object.fromEntries([...restore.matchAll(/\bcheck\("([^"]+)"/g)]
  .map(([, name]) => [name, { ok: true, ms: 1 }]));
const sample = { ok: true, created: true, ms: 20, checks, dumpBytes: 100,
  sourceDatabaseBytes: 200, databaseBytes: 200,
  headroom: { ok: true, neededBytes: 200, minFreeBytes: 10, minFreeInodes: 10,
    volumes: [{ freeBytes: 1000, freeInodes: null, path: "private" }] },
  isolation: { checked: 5, withRows: 2, runtimeCannotRead: ["private"], notForced: [] },
  snapshotAt: "private", credentials: "private" };

test("INF-05 successful report retains check outcomes, timings and numeric evidence only", () => {
  const actual = sanitize(sample, "success");
  assert.deepEqual(actual.checks, checks);
  assert.equal(actual.isolation.runtimeCannotReadCount, 1);
  assert.equal(actual.headroom.volumes[0].freeInodes, null);
  assert.equal(actual.databaseBytes, 200);
  assert.ok(!JSON.stringify(actual).includes("private"));
});

test("INF-05 partial failure reports keep attempted checks, not untrusted text", () => {
  const actual = sanitize({ ok: false, created: false, ms: 10,
    checks: { dump: { ok: false, ms: 1, error: "private" }, private: { ok: true, ms: 1 } } }, "failure");
  assert.deepEqual(actual.checks, { dump: { ok: false, ms: 1 } });
  assert.ok(!JSON.stringify(actual).includes("private"));
});

test("INF-05 rejects invalid, incomplete or mismatched success reports", () => {
  for (const bad of [{ ...sample, checks: {} }, { ...sample, ok: false },
    { ...sample, ms: "private" }, { ...sample, created: false },
    { ...sample, isolation: null }]) assert.throws(() => sanitize(bad, "success"));
  assert.throws(() => sanitize(sample, "failure"));
});

test("INF-05 workflow uploads only sanitized report paths with scoped retention", () => {
  const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const step = ci.slice(ci.indexOf("      - name: Sanitize synthetic restore report (INF-05)"),
    ci.indexOf("      - name: Logs on failure", ci.indexOf("      - name: Sanitize synthetic restore report (INF-05)")));
  assert.match(step, /path: \$\{\{ runner.temp \}\}\/restore-report-success\.json\n          if-no-files-found: error\n          retention-days: 30/);
  assert.match(step, /path: \$\{\{ runner.temp \}\}\/restore-report-failure\.json\n          if-no-files-found: ignore\n          retention-days: 7/);
  assert.equal((step.match(/path:/g) ?? []).length, 2);
  assert.doesNotMatch(step, /\.dump|eduos\.json|continue-on-error/);
});
