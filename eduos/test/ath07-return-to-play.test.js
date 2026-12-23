// ATH-07 slice 4: an open return-to-play hold counts in sports eligibility by
// the district's physical rule, always as "Not medically cleared".
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluateStudent, evaluateTeam } from "../src/sports-eligibility.js";

const now = new Date("2026-12-23T15:00:00Z");
const today = "2026-12-23";
const policy = rule => ({ minCoursePercent: 60, minAttendancePercent: 90, windowDays: 30, minRecords: 5, physicalRule: rule });
const athlete = { attendance: { present: 10, absent: 0, tardy: 0, excused: 0, records: 10 }, courses: [],
  physical: { clearedOn: "2026-08-01", expiresOn: "2027-08-01" } };
const held = { rule: "physical", text: "Not medically cleared" };

test("block: an open hold is a reason; warn: a warning; off: nothing", () => {
  assert.deepEqual(evaluateStudent({ ...athlete, held: true }, policy("block"), now, today), { status: "not_eligible", reasons: [held], warnings: [] });
  assert.deepEqual(evaluateStudent({ ...athlete, held: true }, policy("warn"), now, today), { status: "eligible", reasons: [], warnings: [held] });
  assert.deepEqual(evaluateStudent({ ...athlete, held: true }, policy("off"), now, today), { status: "eligible", reasons: [], warnings: [] });
  assert.deepEqual(evaluateStudent({ ...athlete, held: false }, policy("block"), now, today), { status: "eligible", reasons: [], warnings: [] });
});

test("a hold blocks even without enough records, and sits beside a missing physical", () => {
  const thin = { attendance: { records: 0 }, courses: [], held: true, physical: null };
  assert.deepEqual(evaluateStudent(thin, policy("block"), now, today).reasons.map(r => r.text),
    ["No physical on file", "Not medically cleared", "Not enough attendance or grade records yet. Check with the school office."]);
});

test("the team view carries the same words and no condition", () => {
  const team = evaluateTeam({ policy: policy("block"), today, students: [{ studentId: "s", name: "A", grade: "9", jersey: 4, ...athlete, held: true }] }, now);
  assert.deepEqual(team.students[0].reasons, [held]);
  assert.doesNotMatch(JSON.stringify(team), /injur|concuss|illness|coach|hold/i);
});

test("the hold flag reaches eligibility as a boolean only, and screens and notices name no condition", async () => {
  const sql = await readFile(new URL("../db/384_ath07d_return_to_play_holds.sql", import.meta.url), "utf8");
  const inputs = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION eduos_sports_eligibility_inputs"));
  assert.match(inputs, /'held', EXISTS \(SELECT FROM ho_rtp_holds h WHERE h\.district_id=d AND h\.student_id=s\.id AND h\.lifted_at IS NULL\)/);
  assert.doesNotMatch(inputs, /reason/);
  const routes = await readFile(new URL("../src/activity-operations-routes.js", import.meta.url), "utf8");
  for (const body of routes.match(/body: [^\n]*/g)) assert.doesNotMatch(body, /injur|concuss|illness/i, body);
});
