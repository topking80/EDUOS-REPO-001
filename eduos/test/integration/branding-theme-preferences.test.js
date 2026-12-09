import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

test("legacy display preference contract includes the new default selected theme", () => {
  const source = readFileSync(fileURLToPath(new URL("./branding.test.js", import.meta.url)), "utf8");
  assert.match(source, /selectedTheme: "gold"/);
});
