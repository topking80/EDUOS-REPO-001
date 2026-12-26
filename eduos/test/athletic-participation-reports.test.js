import { test } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { parseParticipationReport, participantCell, MIN_REPORT_CELL } =
  await import("../src/athletic-participation-report-routes.js");

test("validates and normalizes report filters", () => {
  const range = { from: "2025-07-01", to: "2026-06-30" };
  assert.deepEqual(parseParticipationReport({ schoolYear: "2025-2026" }), { ...range, schoolId: null, sportTitle: null });
  const schoolId = "12345678-1234-4123-8123-123456789abc";
  assert.deepEqual(parseParticipationReport({ ...range, schoolId: schoolId.toUpperCase(), sportTitle: "Soccer" }),
    { ...range, schoolId, sportTitle: "Soccer" });
  assert.equal(parseParticipationReport({ from: "2024-02-29", to: "2024-02-29" }).from, "2024-02-29");
  for (const invalid of [{}, { from: range.from }, { ...range, schoolYear: "2025-2026" },
    { schoolYear: "2025-2027" }, { schoolYear: ["2025-2026"] }, { schoolYear: "0000-0001" },
    ...[{ from: "2025-02-29" }, { from: "2027-01-01" }, { to: [range.to] }, { districtId: schoolId },
      { schoolId: "wrong" }, { sportTitle: "  " }, { sportTitle: "a\0b" }, { sportTitle: "a".repeat(161) },
      { sportTitle: ["Soccer"] }].map(extra => ({ ...range, ...extra }))]) {
    assert.throws(() => parseParticipationReport(invalid), { status: 400 });
  }
});

test("suppresses zero, small cells and complementary totals at any size", () => {
  assert.equal(MIN_REPORT_CELL, 10);
  for (const cell of [participantCell(0), participantCell(9), participantCell(19, true)]) {
    assert.deepEqual(cell, { count: null, suppressed: true });
  }
  assert.deepEqual(participantCell(10), { count: 10, suppressed: false });
});
