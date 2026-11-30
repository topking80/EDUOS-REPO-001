// The SIS import looks up the school's date once per batch, never per row:
// eduos_school_today() checks the zone against pg_timezone_names, and per row
// it made a 6,000-mark import take over five minutes on a busy CI runner
// (mesh.test.js "lists are paged and the SIS import has no row cap" timed out).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("no row-wise eduos_school_today() in the SIS import's set queries", () => {
  const src = readFileSync(new URL("../src/sis-import.js", import.meta.url), "utf8");
  for (const q of src.match(/`[^`]*unnest\([^`]*`/g) || []) assert.doesNotMatch(q, /eduos_school_today\(/, q.slice(0, 120));
  assert.match(src, /schoolToday\?\?=/, "the date is fetched once and reused");
});
