// TRN-06 slice 1: input checks for bus eligibility rules and decisions, and the migration's shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { normalizeEligibilityRules, normalizeEligibilityDecision, normalizeHomeAddress, normalizeBusRequest, normalizeSecondLook, answerWords } from "../src/transport-eligibility.js";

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
  const sql = fs.readFileSync(new URL("../db/386_trn06_eligibility_rules.sql", import.meta.url), "utf8");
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

const HOME = { street: " 12 Elm Street ", unit: "Apt 4", city: "Hilltop", postalCode: "05001-1234" };

test("home address: street, optional unit, city and postal code, one line each, no markup, no location", () => {
  assert.deepEqual(normalizeHomeAddress(HOME), { street: "12 Elm Street", unit: "Apt 4", city: "Hilltop", postalCode: "05001-1234" });
  for (const unit of [undefined, null, "", "  "]) assert.equal(normalizeHomeAddress({ ...HOME, unit }).unit, null, String(unit));
  assert.equal(normalizeHomeAddress({ ...HOME, postalCode: "SW1A 1AA" }).postalCode, "SW1A 1AA");
  assert.ok(normalizeHomeAddress({ ...HOME, street: "x".repeat(120) }));
  for (const bad of [
    null, [], {}, "12 Elm Street", { ...HOME, street: "" }, { ...HOME, street: "   " }, { ...HOME, street: "x".repeat(121) },
    { ...HOME, street: "12 Elm\nStreet" }, { ...HOME, street: "12 Elm\rStreet" }, { ...HOME, city: "Hill\u0007top" }, { ...HOME, city: "Hill\u0085top" },
    { ...HOME, street: "<b>12 Elm</b>" }, { ...HOME, unit: "<script>" }, { ...HOME, unit: "x".repeat(41) }, { ...HOME, unit: 4 },
    { ...HOME, city: "x".repeat(81) }, { ...HOME, city: undefined }, { ...HOME, postalCode: "0" }, { ...HOME, postalCode: "1234567890123" },
    { ...HOME, postalCode: "05001;1" }, { ...HOME, postalCode: 5001 }, { ...HOME, street: 12 },
    // No coordinates or any other key, ever.
    { ...HOME, lat: 40.1, lng: -75.2 }, { ...HOME, latitude: 40.1 }, { ...HOME, state: "VT" }
  ]) assert.equal(normalizeHomeAddress(bad), null, JSON.stringify(bad));
});

test("migration 388: one closed address table, definers only, delete on replace and on leaving, no location, grants in the template", () => {
  const sql = fs.readFileSync(new URL("../db/388_trn06_home_addresses.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  const ddl = code.split("CREATE FUNCTION")[0];
  assert.ok(!/\b(latitude|longitude|lat|lng|geography|geometry|gps|coords|distance)\b/i.test(ddl), "no location columns");
  assert.ok(!/ON CONFLICT/i.test(code), "no INSERT ... ON CONFLICT");
  assert.match(code, /UNIQUE \(district_id,student_id\)/, "one current address per learner");
  for (const policy of ["ENABLE ROW LEVEL SECURITY", "FORCE ROW LEVEL SECURITY", "tenant_isolation", "definers_only", "eduos_close_to_chief_of_staff"])
    assert.ok(code.includes(policy), policy);
  assert.match(code, /AFTER UPDATE OF school_id, records_deleted_at ON students/);
  for (const fn of sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION (\w+)[\s\S]*?\$\$;?/g))
    if (/SECURITY DEFINER/.test(fn[0])) assert.match(fn[0], /SET search_path = public, pg_temp/, fn[1]);
  assert.ok(!/eduos_is_table_owner\(\)\s*(OR|AND)|eduos_transport_manager\(|eduos_safety_lead\(|eduos_is_linked_student\(/.test(code.split("SELECT eduos_close_to_chief_of_staff")[1]),
    "the definers test roles themselves and call no owner-trusting helper");
  assert.ok(!/eduos_app/.test(code), "grants only in the template");
  const grants = fs.readFileSync(new URL("../db/runtime_grants.template.sql", import.meta.url), "utf8");
  assert.match(grants, /388 \(TRN-06 slice 2\)[\s\S]*GRANT EXECUTE ON FUNCTION eduos_trn_addr_get\(uuid\), eduos_trn_addr_set\(uuid,text,text,text,text\) TO eduos_app;/);
  assert.match(grants, /REVOKE ALL ON FUNCTION eduos_trn_addr_school\(uuid\), eduos_trn_addr_on_leave\(\) FROM eduos_app;/);
  assert.ok(!/ON transport_home_addresses/.test(grants), "no table grant");
});

const REQUEST = { schoolYear: "2026-2027", address: { street: "12 Elm Street", city: "Hilltop", postalCode: "05001" } };

test("bus request: school year, the home address, an optional listed program and an optional note; nothing else", () => {
  assert.deepEqual(normalizeBusRequest({ ...REQUEST, program: " Career Center ", note: " Our walk\ncrosses Route 9. " }),
    { schoolYear: "2026-2027", address: { street: "12 Elm Street", unit: null, city: "Hilltop", postalCode: "05001" }, program: "Career Center", note: "Our walk\ncrosses Route 9." });
  for (const blank of [undefined, null, "", "  "]) assert.deepEqual([normalizeBusRequest({ ...REQUEST, program: blank, note: blank }).program, normalizeBusRequest({ ...REQUEST, note: blank }).note], [null, null]);
  assert.equal(normalizeBusRequest({ ...REQUEST, note: "x".repeat(500) }).note.length, 500);
  for (const [bad, error] of [
    [null, "invalid_request"], [[], "invalid_request"], [{ ...REQUEST, lat: 40.1, lng: -75.2 }, "invalid_request"], [{ ...REQUEST, studentId: "x" }, "invalid_request"],
    [{ ...REQUEST, schoolYear: "2026-2028" }, "invalid_school_year"], [{ ...REQUEST, schoolYear: 2026 }, "invalid_school_year"], [{ address: REQUEST.address }, "invalid_school_year"],
    [{ schoolYear: "2026-2027" }, "invalid_address"], [{ ...REQUEST, address: { ...REQUEST.address, street: "" } }, "invalid_address"],
    [{ ...REQUEST, address: { ...REQUEST.address, latitude: 40.1 } }, "invalid_address"],
    [{ ...REQUEST, note: "x".repeat(501) }, "invalid_request"], [{ ...REQUEST, note: "a\u0007b" }, "invalid_request"], [{ ...REQUEST, note: "a\rb" }, "invalid_request"],
    [{ ...REQUEST, note: "a\u0085b" }, "invalid_request"], [{ ...REQUEST, note: 5 }, "invalid_request"],
    [{ ...REQUEST, program: "x".repeat(81) }, "invalid_request"], [{ ...REQUEST, program: "Career\nCenter" }, "invalid_request"], [{ ...REQUEST, program: ["Career Center"] }, "invalid_request"]
  ]) assert.deepEqual(normalizeBusRequest(bad), { error }, JSON.stringify(bad));
});

test("second look: a required note, nothing else", () => {
  assert.equal(normalizeSecondLook({ note: " Please look again. " }), "Please look again.");
  for (const bad of [null, {}, { note: "" }, { note: "   " }, { note: "x".repeat(501) }, { note: "a\u0000b" }, { note: "ok", decision: "eligible" }])
    assert.equal(normalizeSecondLook(bad), null, JSON.stringify(bad));
});

test("answer words: the basis in plain words, no code words", () => {
  assert.equal(answerWords({ outcome: "eligible", basis: "distance", limitMiles: "1.50", schoolYear: "2026-2027" }), "Eligible for the bus: lives more than 1.5 miles from school.");
  assert.equal(answerWords({ outcome: "eligible", basis: "distance", limitMiles: null, schoolYear: "2026-2027" }), "Eligible for the bus: lives too far from school to walk.");
  assert.equal(answerWords({ outcome: "eligible", basis: "hazard", name: "Route 9", schoolYear: "2026-2027" }), "Eligible for the bus: the walk crosses Route 9.");
  assert.equal(answerWords({ outcome: "eligible", basis: "program", name: "Career Center", schoolYear: "2026-2027" }), "Eligible for the bus: attends the Career Center.");
  assert.equal(answerWords({ outcome: "eligible", basis: "program", name: "The Arts Academy", schoolYear: "2026-2027" }), "Eligible for the bus: attends The Arts Academy.");
  assert.equal(answerWords({ outcome: "eligible", basis: "courtesy", schoolYear: "2026-2027" }), "Courtesy seat for 2026-27.");
  assert.equal(answerWords({ outcome: "not_eligible", basis: null, schoolYear: "2026-2027" }), "Not eligible for the bus.");
});

test("migration 389: forced RLS, definers only, append-only, one second look per decision, no address copy or location, grants in the template", () => {
  const sql = fs.readFileSync(new URL("../db/389_trn06_requests.sql", import.meta.url), "utf8");
  const code = sql.replace(/--.*$/gm, "");
  const ddl = code.split("CREATE FUNCTION")[0];
  assert.ok(!/\b(latitude|longitude|lat|lng|geography|geometry|gps|coords|street|city|postal_code|unit)\b/i.test(ddl), "no address copy, no location columns");
  assert.ok(!/ON CONFLICT/i.test(code), "no INSERT ... ON CONFLICT");
  assert.ok(!/\bUPDATE\s+transport_/i.test(code), "nothing updates a row");
  assert.ok(!/transport_rider_assignments/.test(code), "nothing touches a rider");
  assert.match(code, /decision_id uuid NOT NULL UNIQUE REFERENCES transport_eligibility_decisions/, "one second look per decision");
  for (const policy of ["ENABLE ROW LEVEL SECURITY", "FORCE ROW LEVEL SECURITY", "tenant_isolation", "definers_only", "eduos_close_to_chief_of_staff", "eduos_trn_elig_guard()"])
    assert.ok(code.includes(policy), policy);
  assert.match(code, /eduos_trn_addr_set\(p_student/, "the address goes through slice 2's closed record");
  assert.match(code, /eduos_trn_elig_decide\(s\.id/, "the superintendent's answer goes through slice 1's decision path");
  for (const fn of sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION (\w+)[\s\S]*?\$\$;?/g))
    if (/SECURITY DEFINER/.test(fn[0])) assert.match(fn[0], /SET search_path = public, pg_temp/, fn[1]);
  assert.ok(!/eduos_is_table_owner\(\)\s*(OR|AND)|eduos_transport_manager\(|eduos_safety_lead\(|eduos_is_linked_student\(/.test(code.split("CREATE FUNCTION eduos_trn_req_answer")[1]),
    "the definers test roles themselves and call no owner-trusting helper");
  assert.ok(!/eduos_app/.test(code), "grants only in the template");
  const grants = fs.readFileSync(new URL("../db/runtime_grants.template.sql", import.meta.url), "utf8");
  assert.match(grants, /389 \(TRN-06 slice 3\)[\s\S]*GRANT EXECUTE ON FUNCTION eduos_trn_req_file\(uuid,text,text,text,text,text,text,text\)/);
  assert.match(grants, /REVOKE ALL ON FUNCTION eduos_trn_req_answer\(uuid,uuid,uuid,text,timestamptz\), eduos_trn_req_guardians\(uuid\), eduos_trn_req_staff\(uuid\),\s+eduos_retention_feature_trn_requests\(jsonb\) FROM eduos_app;/);
  assert.ok(!/ON transport_eligibility_(requests|second_look)/.test(grants), "no table grant");
});
