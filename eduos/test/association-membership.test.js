import { test } from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { parseMembershipRequest } = await import("../src/association-membership-routes.js");

const schoolId = "51000000-0000-4000-8000-000000000001";
const sport = "afffffff-0000-4000-8000-000000000002";
const request = { schoolId, associationRef: "us-tx-uil", associationName: " UIL ",
  activityScope: [sport], effectiveFrom: "2028-02-29", effectiveTo: "2028-02-29" };

test("membership request normalizes inputs and omits a null optional class", () => {
  assert.deepEqual(parseMembershipRequest({ ...request, activityScope: [sport.toUpperCase()], membershipClass: null }),
    { ...request, associationName: "UIL" });
  assert.equal(parseMembershipRequest({ ...request, membershipClass: " 4A " }).membershipClass, "4A");
});

test("membership request rejects malformed dates, IDs, text and unexpected fields", () => {
  for (const patch of [
    { effectiveFrom: "2027-02-29" }, { effectiveTo: "2028-02-28" }, { effectiveFrom: "0000-01-01" },
    { effectiveTo: "2028-04-31" }, { effectiveTo: "2028-02-29T00:00:00Z" }, { effectiveTo: 20280229 },
    { associationRef: ["us-tx-uil"] }, { associationRef: "us-tx-uil\n" }, { associationRef: "TX UIL" },
    { associationName: "UIL\0" }, { associationName: "🏀" }, { associationName: "A\ud800" }, { membershipClass: 1 }, { membershipClass: " " },
    { activityScope: [] }, { activityScope: [sport, sport.toUpperCase()] }, { activityScope: [null] },
    { activityScope: [sport, [sport]] }, { schoolId: [schoolId] }, { status: "active" },
  ]) {
    assert.throws(() => parseMembershipRequest({ ...request, ...patch }), { status: 400 }, JSON.stringify(patch));
  }
  assert.throws(() => parseMembershipRequest(null), { status: 400 });
});
