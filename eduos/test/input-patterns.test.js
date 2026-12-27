// Browsers compile an input's pattern with the v flag and silently skip one that
// doesn't compile, so a bad pattern is a check that quietly isn't there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const files = ["public", "public/app"].flatMap(d => readdirSync(new URL(`${d}/`, root))
  .filter(f => /\.(js|html)$/.test(f)).map(f => `${d}/${f}`)).concat("dev/dev-idp.js");

test("every input pattern compiles the way a browser compiles it", () => {
  let found = 0;
  for (const file of files) {
    for (const [, raw] of readFileSync(new URL(file, root), "utf8").matchAll(/\bpattern(?:=|:\s*)"((?:[^"\\]|\\.)*)"/g)) {
      const pattern = file.endsWith(".html") ? raw : raw.replace(/\\\\/g, "\\");
      found += 1;
      assert.doesNotThrow(() => new RegExp(pattern, "v"), `${file}: ${pattern}`);
    }
  }
  assert.ok(found > 10, "patterns were found");
});
