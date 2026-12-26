// Learning writes (quiz answers, submits, grading) are limited per account, after
// requireSession. A per-address limiter put every pupil behind one school address
// in a single 240-a-minute budget, so a class quiz lost answers to 429s.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = fs.readFileSync("src/learning-routes.js", "utf8");

it("learning write limiter is keyed on the signed-in account", () => {
  const def = src.match(/const limiter = rateLimit\(\{([^;]*?)\}\);/s);
  assert.ok(def, "limiter definition found");
  assert.match(def[1], /keyGenerator: req => `learning:\$\{req\.actor\.userId\}`/);
});

it("learning write chain runs requireSession before the limiter", () => {
  assert.match(src, /const write = \(action\) => \[requireSession, limiter, requireCsrf, requirePermission\("learning", action\)\];/);
});
