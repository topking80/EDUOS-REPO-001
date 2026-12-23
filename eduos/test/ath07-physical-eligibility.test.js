// ATH-07 slice 1: the latest physical clearance counts in sports eligibility,
// by the district's physical rule (block, warn or off). Plain words only; no
// condition, exam detail or reason ever leaves as anything but these texts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluateStudent, evaluateTeam, physicalCheck, physicalExpiry, validPhysicalCutoff } from "../src/sports-eligibility.js";
import { ruleVersion } from "../src/federation/eligibility.js";

const root = new URL("../", import.meta.url);
const now = new Date("2026-12-22T15:00:00Z");
const today = "2026-12-22";
const base = { minCoursePercent: 60, minAttendancePercent: 90, windowDays: 30, minRecords: 5 };
const good = { attendance: { present: 10, absent: 0, tardy: 0, excused: 0, records: 10 }, courses: [] };
const phys = expiresOn => ({ clearedOn: "2026-01-10", expiresOn });
const run = (physical, physicalRule, st = good) => evaluateStudent({ ...st, physical }, { ...base, physicalRule }, now, today);

test("block: a missing or expired physical makes the athlete not eligible, with plain words", () => {
  assert.deepEqual(run(null, "block"), { status: "not_eligible", reasons: [{ rule: "physical", text: "No physical on file" }], warnings: [] });
  assert.deepEqual(run(phys("2026-12-21"), "block"), { status: "not_eligible", reasons: [{ rule: "physical", text: "Physical expired" }], warnings: [] });
  assert.deepEqual(run(phys("2026-12-22"), "block").status, "eligible", "the expiry day itself still counts");
  assert.deepEqual(run(phys("2027-06-30"), "block"), { status: "eligible", reasons: [], warnings: [] });
});

test("expiring within 30 days warns under block and warn, and never blocks", () => {
  for (const rule of ["block", "warn"]) {
    assert.deepEqual(run(phys("2027-01-21"), rule), { status: "eligible", reasons: [], warnings: [{ rule: "physical", text: "Physical expires on 21 Jan 2027" }] }, rule);
    assert.deepEqual(run(phys("2027-01-22"), rule).warnings, [], `${rule}: 31 days out is not expiring`);
    assert.equal(run(phys("2026-12-22"), rule).warnings[0].text, "Physical expires on 22 Dec 2026");
  }
});

test("warn: missing or expired is a warning, not a reason; off ignores the physical", () => {
  assert.deepEqual(run(null, "warn"), { status: "eligible", reasons: [], warnings: [{ rule: "physical", text: "No physical on file" }] });
  assert.deepEqual(run(phys("2026-01-01"), "warn"), { status: "eligible", reasons: [], warnings: [{ rule: "physical", text: "Physical expired" }] });
  for (const p of [null, phys("2026-01-01"), phys("2027-01-01")]) assert.deepEqual(run(p, "off"), { status: "eligible", reasons: [], warnings: [] });
});

test("an unknown or absent rule falls back to block, the owner's default", () => {
  assert.equal(run(null, undefined).status, "not_eligible");
  assert.equal(run(null, "sometimes").status, "not_eligible");
});

test("block decides even without enough records; other rules still apply alongside it", () => {
  const thin = { attendance: { present: 1, absent: 0, tardy: 0, excused: 0, records: 1 }, courses: [] };
  const r = run(null, "block", thin);
  assert.equal(r.status, "not_eligible");
  assert.deepEqual(r.reasons.map(x => x.rule), ["physical", "records"]);
  assert.equal(run(phys("2027-06-30"), "block", thin).status, "not_enough_records");
  assert.equal(run(null, "warn", thin).status, "not_enough_records");
  const poor = { attendance: { present: 5, absent: 5, tardy: 0, excused: 0, records: 10 }, courses: [] };
  assert.deepEqual(run(phys("2026-01-01"), "block", poor).reasons.map(x => x.rule), ["physical", "attendance"]);
});

test("no clinical words, and the team view carries the school's today and the rule", () => {
  const team = evaluateTeam({ policy: { ...base, physicalRule: "warn" }, today: "2026-12-22",
    students: [{ studentId: "s", name: "A", grade: "9", jersey: 1, ...good, physical: phys("2027-01-05") }] }, new Date("2026-12-23T03:00:00Z"));
  assert.equal(team.policy.physicalRule, "warn");
  assert.deepEqual(team.students[0].warnings, [{ rule: "physical", text: "Physical expires on 5 Jan 2027" }]);
  assert.doesNotMatch(JSON.stringify(team), /injur|concuss|diagnos|condition|asthma|clinician/i);
  assert.deepEqual(physicalCheck({ expiresOn: "2027-03-03" }, "2027-02-10"), { state: "expiring", text: "Physical expires on 3 Mar 2027" });
});

test("the physical rule changes the attestation rule version; the length does not", () => {
  assert.notEqual(ruleVersion({ ...base, physicalRule: "block" }), ruleVersion({ ...base, physicalRule: "off" }));
  assert.equal(ruleVersion({ ...base, physicalRule: "block", physicalDays: 365 }), ruleVersion({ ...base, physicalRule: "block", physicalDays: 400 }));
});

test("db/364 adds the setting to the superintendent's table and the dates to the inputs, with no new table", async () => {
  const sql = await readFile(new URL("db/364_ath07_physical_in_eligibility.sql", root), "utf8");
  // Existing rows and districts start on warn (owner, "Start on warn"); new ones block.
  assert.match(sql, /ADD COLUMN physical_rule text NOT NULL DEFAULT 'warn' CHECK \(physical_rule IN \('block','warn','off'\)\)/);
  assert.match(sql, /ALTER COLUMN physical_rule SET DEFAULT 'block'/);
  assert.match(sql, /ALTER TABLE districts ALTER COLUMN physical_rule_start SET DEFAULT 'block'/);
  assert.match(sql, /ADD COLUMN physical_days integer NOT NULL DEFAULT 365 CHECK \(physical_days BETWEEN 30 AND 800\)/);
  assert.match(sql, /SECURITY DEFINER SET search_path = public, pg_temp/);
  assert.match(sql, /IF NOT eduos_can_see_eligibility\(p_activity\)/);
  assert.match(sql, /'physical', \(SELECT jsonb_build_object\('clearedOn', p\.cleared_on, 'expiresOn', p\.expires_on\)/);
  assert.doesNotMatch(sql, /CREATE TABLE|GRANT|eduos_app/);
});

test("annual expiry includes the cutoff and clamps leap day in the target year", () => {
  const june = { month: 6, day: 30 };
  assert.equal(physicalExpiry("2026-06-30", june), "2026-06-30");
  assert.equal(physicalExpiry("2026-07-01", june), "2027-06-30");
  const leap = { month: 2, day: 29 };
  assert.equal(physicalExpiry("2023-02-28", leap), "2023-02-28");
  assert.equal(physicalExpiry("2023-03-01", leap), "2024-02-29");
  assert.equal(physicalExpiry("2024-03-01", leap), "2025-02-28");
  assert.equal(physicalExpiry("2024-02-29"), "2025-02-28");
  assert.equal(physicalExpiry("2026-01-01", { days: 30 }), "2026-01-31");
});

test("annual expiry accepts a real month/day pair, omission or explicit clear", () => {
  for (const pair of [[], [null, null], [2, 29], [12, 31]]) assert.ok(validPhysicalCutoff(...pair));
  for (const pair of [[null], [6], [null, 1], [2, 30], [4, 31], [13, 1], [1, 0], ["6", 30], [1, 1.5]])
    assert.equal(validPhysicalCutoff(...pair), false);
});
