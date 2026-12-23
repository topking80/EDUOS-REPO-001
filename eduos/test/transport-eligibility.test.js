// TRN-06 slice 1: input checks for bus eligibility rules and decisions, and the migration's shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { normalizeEligibilityRules, normalizeEligibilityDecision } from "../src/transport-eligibility.js";

const RULES = { distanceLimits: { K: 1.5, "1": 1.5, "5": 1.5, "9": 2.25 }, hazards: [" Route 9 "], programs: ["Career Center"], courtesyAllowed: false, riderCheck: "warn" };

test("rules: a full replace, per-grade limits in miles, named lists, courtesy and warn or require", () => {
  assert.deepEqual(normalizeEligibilityRules(RULES), { ...RULES, hazards: ["Route 9"] });
  assert.deepEqual(normalizeEligibilityRules({ ...RULES, distanceLimits: {}, hazards: [], programs: [] }).distanceLimits, {});
  assert.ok(normalizeEligibilityRules({ ...RULES, distanceLimits: { K: 1.15 } }), "two decimals despite floating point");
  for (const bad of [
    null, [], {}, { ...RULES, extra: 1 }, (({ riderCheck, ...r }) => r)(RULES),
    { ...RULES, distanceLimits: { "13": 1 } }, { ...RULES, distanceLimits: { K: 0 } }, { ...RULES, distanceLimits: { K: 101 } },
    { ...RULES, distanceLimits: { K: "1.5" } }, { ...RULES, distanceLimits: { K: 1.555 } }, { ...RULES, distanceLimits: [1.5] },
    { ...RULES, hazards: ["Route 9", "Route 9 "] }, { ...RULES, hazards: [""] }, { ...RULES, hazards: ["a\u0007b"] },
    { ...RULES, programs: ["x".repeat(81)] }, { ...RULES, programs: Array.from({ length: 51 }, (_, i) => `P${i}`) },
    { ...RULES, courtesyAllowed: "no" }, { ...RULES, riderCheck: "block" }
  ]) assert.equal(normalizeEligibilityRules(bad), null, JSON.stringify(bad));
});

test("decisions: outcome, basis, a listed name for hazard or program, and a measured distance", () => {
  const year = "2026-2027";
  assert.deepEqual(normalizeEligibilityDecision({ schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: 2.1 }),
    { schoolYear: year, outcome: "eligible", basis: "distance", name: null, distanceMiles: 2.1 });
  assert.equal(normalizeEligibilityDecision({ schoolYear: year, outcome: "eligible", basis: "hazard", name: " Route 9 " }).name, "Route 9");
  assert.equal(normalizeEligibilityDecision({ schoolYear: year, outcome: "not_eligible", distanceMiles: 0.4 }).basis, null);
  assert.equal(normalizeEligibilityDecision({ schoolYear: year, outcome: "eligible", basis: "courtesy" }).basis, "courtesy");
  const error = body => normalizeEligibilityDecision(body).error;
  for (const y of ["2026-27", "2026-2028", 2026, undefined]) assert.equal(error({ schoolYear: y, outcome: "not_eligible" }), "invalid_school_year");
  for (const body of [
    { schoolYear: year, outcome: "eligible" }, { schoolYear: year, outcome: "maybe" },
    { schoolYear: year, outcome: "not_eligible", basis: "distance", distanceMiles: 3 },
    { schoolYear: year, outcome: "eligible", basis: "hazard" }, { schoolYear: year, outcome: "eligible", basis: "program", name: "" },
    { schoolYear: year, outcome: "eligible", basis: "courtesy", name: "Route 9" },
    { schoolYear: year, outcome: "eligible", basis: "plan" },
    // No location, ever.
    { schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: 2, lat: 40.1, lng: -75.2 },
    { schoolYear: year, outcome: "not_eligible", address: "1 Main St" }
  ]) assert.equal(error(body), "invalid_decision", JSON.stringify(body));
  for (const miles of [-0.1, 100.01, 2.005, "2", Infinity]) assert.equal(error({ schoolYear: year, outcome: "eligible", basis: "distance", distanceMiles: miles }), "invalid_distance", String(miles));
  assert.equal(error({ schoolYear: year, outcome: "eligible", basis: "distance" }), "invalid_distance");
});

test("migration 385: forced RLS on both tables, definers only, append-only decisions, no location, no upsert", () => {
  const sql = fs.readFileSync(new URL("../db/385_trn06_eligibility_rules.sql", import.meta.url), "utf8");
  const ddl = sql.split("CREATE FUNCTION eduos_trn_elig_guard")[0].replace(/--.*$/gm, "");
  assert.ok(!/\b(latitude|longitude|lat|lng|geography|geometry|gps|coords|address)\b/i.test(ddl), "no location or address columns");
  const code = sql.replace(/--.*$/gm, "");
  assert.ok(!/ON CONFLICT/i.test(code), "no INSERT ... ON CONFLICT");
  for (const policy of ["ENABLE ROW LEVEL SECURITY", "FORCE ROW LEVEL SECURITY", "tenant_isolation", "definers_only", "eduos_close_to_chief_of_staff"])
    assert.ok(sql.includes(policy), policy);
  assert.match(sql, /BEFORE UPDATE ON transport_eligibility_decisions/);
  for (const fn of sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION (\w+)[\s\S]*?\$\$;?/g))
    if (/SECURITY DEFINER/.test(fn[0])) assert.match(fn[0], /SET search_path = public, pg_temp/, fn[1]);
  assert.ok(!/eduos_transport_manager\(|eduos_safety_lead\(/.test(code), "no owner-trusting helper inside a definer");
  const grants = fs.readFileSync(new URL("../db/runtime_grants.template.sql", import.meta.url), "utf8");
  assert.ok(!/eduos_app/.test(code), "grants only in the template");
  assert.match(grants, /385 \(TRN-06 slice 1\)/);
});
