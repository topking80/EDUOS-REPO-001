import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { integerString, validDate } from "../src/master-control/service-catalog.js";

test("FED-09 validates real ISO dates and lossless bigint inputs", () => {
  for (const date of ["2024-02-29", "0001-01-01", "9999-12-31"]) assert.equal(validDate(date), true, date);
  for (const date of ["2025-02-29", "2024-04-31", "0000-01-01", "2024-1-01", "2024-01-01\n", null]) assert.equal(validDate(date), false, date);
  assert.equal(integerString(Number.MAX_SAFE_INTEGER), "9007199254740991");
  assert.equal(integerString("9223372036854775807"), "9223372036854775807");
  assert.equal(integerString(0), "0");
  for (const value of [Number.MAX_SAFE_INTEGER + 1, "9223372036854775808", 1.5, -1, "01", "+1", "1e3", "1\n", null]) {
    assert.equal(integerString(value), null, value);
  }
});

test("FED-09 routes authenticate and enforce CSRF before the principal limiter", () => {
  const routes = readFileSync(new URL("../src/master-control/service-catalog.js", import.meta.url), "utf8");
  assert.match(routes, /keyGenerator: req => req\.principal/);
  assert.match(routes, /app\[method\]\([^\n]+, requireOperator, limit,/);
  const app = readFileSync(new URL("../src/master-control/app.js", import.meta.url), "utf8");
  assert.match(app, /function requireOperator[\s\S]+?csrf_failed[\s\S]+?req\.principal = s\.principal_id/);
});
