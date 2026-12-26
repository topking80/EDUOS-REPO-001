// Audit 12 Dec (WEBA-1, WEBA-12): dates are the person's own calendar day, never the UTC day.
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";

const app = fs.readFileSync("public/app/app.js", "utf8");
const grab = name => { const m = app.match(new RegExp(`^const ${name} = .*$`, "m")); assert.ok(m, name); return m[0].replace(/^const \w+ = /, "").replace(/;$/, ""); };

it("fmtDay reads a date-only value at local noon, so a DATE never shows as the day before", () => {
  const fmtDay = runInNewContext(grab("fmtDay"), { Date });
  // Same calendar day whatever the zone this test runs in.
  assert.equal(fmtDay("2026-12-14"), new Date(2026, 11, 14, 12).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }));
  assert.equal(fmtDay(""), "");
});

it("localDay is the local calendar day, and no form default uses the UTC day", () => {
  const localDay = runInNewContext(grab("localDay"), { Date, String });
  const d = new Date();
  assert.equal(localDay(), `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  assert.match(localDay(14), /^\d{4}-\d{2}-\d{2}$/);
  // Only dpAdd (pure date arithmetic on a date) may still slice an ISO string.
  const left = app.split("\n").filter(l => /toISOString\(\)\.slice\(0, ?10\)/.test(l));
  assert.deepEqual(left.map(l => l.trim().slice(0, 12)), ["const dpAdd "]);
});
