import { test } from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { parseGrouping, parsePlacement } = await import("../src/competition-grouping-routes.js");

const id = "a0000000-0000-4000-8000-000000000001";
const dates = { effectiveFrom: "2028-02-29", effectiveTo: "2028-02-29" };
const grouping = { ...dates, associationRef: "us-tx-uil", groupingType: "conference", name: " North ",
  activityScope: [id.toUpperCase()], exclusive: false, recognitionEvidence: " Minutes 12 " };
const placement = { ...dates, schoolId: id, groupingId: id, activityId: id, basis: "alignment", basisEvidence: " Minutes 12 " };

test("competition grouping input is strict and normalizes optional values", () => {
  assert.deepEqual(parseGrouping({ ...grouping, parentGroupingId: null }),
    { ...grouping, name: "North", activityScope: [id], recognitionEvidence: "Minutes 12" });
  for (const bad of [null, [], { ...grouping, status: "active" }, { ...grouping, associationRef: "TX" },
    { ...grouping, groupingType: "school" }, { ...grouping, parentGroupingId: "" },
    { ...grouping, activityScope: [] }, { ...grouping, activityScope: [id, id.toUpperCase()] },
    { ...grouping, exclusive: "false" }, { ...grouping, effectiveFrom: "2027-02-29" },
    { ...grouping, effectiveTo: "2028-02-28" }, { ...grouping, recognitionEvidence: "\t \n" }]) {
    assert.throws(() => parseGrouping(bad), { status: 400 });
  }
});

test("placement input requires an activity, basis, evidence and ordered dates", () => {
  assert.deepEqual(parsePlacement({ ...placement, schoolId: id.toUpperCase() }),
    { ...placement, basisEvidence: "Minutes 12" });
  for (const bad of [{ ...placement, requestedBy: id }, { ...placement, activityId: null },
    { ...placement, groupingId: "bad" }, { ...placement, schoolId: null }, { ...placement, basis: "other" },
    { ...placement, basisEvidence: "\0abc" }, { ...placement, effectiveTo: "2028-02-30" }]) {
    assert.throws(() => parsePlacement(bad), { status: 400 });
  }
});
