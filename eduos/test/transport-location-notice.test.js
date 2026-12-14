import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Audit 12 December 2026, FLT-11: TRN-GPS keeps the bus's latest position during
// an open run (db/215), so the leaders' Transport notice must not say "no GPS".
for (const file of ["public/app/app.js", "mobile/flutter/lib/ui/screens/operations_screen.dart"]) {
  test(`${file} describes bus location truthfully`, () => {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /No GPS or location data is collected/);
    assert.match(src, /During a run, the driver\\?'s phone may share the bus\\?'s latest location; it is never kept per student and is removed when the run ends\./);
  });
}
