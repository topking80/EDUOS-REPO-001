import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Audit FLT-15: the web board counted "and N more" from the 50-name list, not from everyone not reported yet.
const app = readFileSync(new URL("../public/app/app.js", import.meta.url), "utf8");

test("the web board counts the rest of the not-reported list from the total", () => {
  assert.match(app, /t\.unaccounted > 12 \? h\("p", \{ class: "small muted" \}, `and \$\{t\.unaccounted - 12\} more`\)/);
  assert.doesNotMatch(app, /b\.unaccounted\.length - 12/);
});
