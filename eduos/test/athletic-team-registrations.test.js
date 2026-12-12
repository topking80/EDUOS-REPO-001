import { test } from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { parseTeamRegistration } = await import("../src/athletic-team-registration-routes.js");

const id = "B0000000-0000-4000-8000-00000000000A";
const input = { activityId: id, membershipId: id, associationRef: "us-tx-uil",
  level: "varsity", effectiveFrom: "2096-02-29", effectiveTo: "2096-02-29" };

test("normalizes team registration IDs and omits null optional fields", () => {
  assert.deepEqual(parseTeamRegistration({ ...input, placementId: null, headCoachId: null }),
    { ...input, activityId: id.toLowerCase(), membershipId: id.toLowerCase() });
  assert.equal(parseTeamRegistration({ ...input, headCoachId: id, placementId: id }).placementId, id.toLowerCase());
});

test("rejects malformed team registration requests", () => {
  for (const body of [null, [], {}, { ...input, schoolId: id }, { ...input, activityId: [] },
    { ...input, membershipId: "" }, { ...input, associationRef: "UIL" }, { ...input, level: "junior" },
    { ...input, effectiveFrom: "2096-02-30" }, { ...input, effectiveTo: "2096-02-28" },
    { ...input, effectiveTo: "infinity" }, { ...input, placementId: "" }, { ...input, headCoachId: 5 }]) {
    assert.throws(() => parseTeamRegistration(body), { status: 400 });
  }
});
