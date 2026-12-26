import test from "node:test";
import assert from "node:assert/strict";
import { prepareSchoolMorningBrief } from "../src/school-morning-brief.js";
const schoolId = "11111111-1111-4111-8111-111111111111";
const fixture = () => ({ generatedAt: "2026-12-22T13:00:00.000Z",
  schools: [{ schoolId, day: "2026-12-22", activeSafetyIncidents: 1, coverageNeeded: 2, openServiceWork: 3,
    waiting: { coverage_shift: { count: 1, oldestDays: 2 } },
    attendance: { marked: 8, present: 8, absent: null, tardy: null },
    openReferrals: 1, activeSupportPlans: 1, ignored: "SYNTHETIC_PRIVATE" }],
  district: { waiting: { app_request: { count: 4 } } },
  followups: { overdue: 2, open: 8 } });
test("uses authorized counts in priority order, leaves overlapping categories separate, drops raw details", () => {
  const input = fixture(), before = structuredClone(input);
  const out = prepareSchoolMorningBrief(input);
  assert.equal(out.status, "available");
  assert.deepEqual(out.schools[0], { schoolId, day: "2026-12-22", attendanceMarked: 8,
    attention: [{ kind: "activeSafetyIncidents", count: 1 }, { kind: "coverageNeeded", count: 2 },
      { kind: "openServiceWork", count: 3 }, { kind: "coverage_shift", count: 1 }], unavailable: [] });
  assert.deepEqual(out.district.attention, [{ kind: "app_request", count: 4 }, { kind: "overdueFollowups", count: 2 }]);
  assert.doesNotMatch(JSON.stringify(out), /SYNTHETIC_PRIVATE|openReferrals|activeSupportPlans|oldestDays/);
  assert.deepEqual(input, before);
});
test("suppressed, missing and below-threshold attendance remains unavailable", () => {
  for (const marked of [null, undefined, 0, 1, 4, "8"]) {
    const input = fixture(); input.schools[0].attendance.marked = marked;
    const out = prepareSchoolMorningBrief(input);
    assert.equal(out.status, "partial");
    assert.equal(out.schools[0].attendanceMarked, null);
    assert.ok(out.schools[0].unavailable.includes("attendanceMarked"));
  }
});
test("bad count is unavailable, zero is not an alert", () => {
  const input = fixture();
  Object.assign(input.schools[0], { activeSafetyIncidents: 0, coverageNeeded: -1, openServiceWork: undefined, waiting: { app_request: { count: null }, invented: { count: 9 } } });
  const out = prepareSchoolMorningBrief(input);
  assert.deepEqual(out.schools[0].attention, []);
  assert.deepEqual(out.schools[0].unavailable, ["coverageNeeded", "openServiceWork", "app_request", "other_waiting"]);
});
test("no recorded attention is not a declaration of safety or completeness", () => {
  const input = fixture(); Object.assign(input.schools[0], { activeSafetyIncidents: 0, coverageNeeded: 0, openServiceWork: 0, waiting: {} });
  assert.deepEqual(prepareSchoolMorningBrief(input).schools[0].attention, []);
});
test("invalid envelope, dates and duplicate or malformed schools are rejected rather than silently dropped", () => {
  const input = fixture();
  for (const bad of [null, {}, { ...input, generatedAt: "bad" }, { ...input, schools: null },
    { ...input, schools: [input.schools[0], input.schools[0]] },
    { ...input, schools: [{ ...input.schools[0], day: "2026-02-30" }] },
    { ...input, schools: [{ ...input.schools[0], schoolId: "student" }] }]) {
    assert.equal(prepareSchoolMorningBrief(bad).status, "unavailable");
  }
});
test("empty authorized school list is not missing source data", () => {
  const input = fixture(); input.schools = [];
  assert.equal(prepareSchoolMorningBrief(input).status, "available");
  assert.deepEqual(prepareSchoolMorningBrief(input).schools, []);
});
