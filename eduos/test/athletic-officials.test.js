import { test } from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { parseOfficial, parseAssignment } = await import("../src/athletic-official-routes.js");

const id = "a0000000-0000-4000-8000-000000000001";
const official = { associationRef: "us-tx-uil", registrationRef: " A-1 ", displayName: " Test Official ",
  activityScope: [id.toUpperCase()], certifiedFrom: "2028-02-29", certifiedTo: "2028-02-29",
  certificationEvidence: " Registry entry " };

test("official input is strict and omits null staff links", () => {
  assert.deepEqual(parseOfficial({ ...official, staffUserId: null }), { ...official, registrationRef: "A-1",
    displayName: "Test Official", activityScope: [id], certificationEvidence: "Registry entry" });
  for (const bad of [null, [], { ...official, email: "test@example.test" }, { ...official, status: "active" },
    { ...official, associationRef: "TX" }, { ...official, registrationRef: " " },
    { ...official, activityScope: [] }, { ...official, activityScope: [id, id.toUpperCase()] },
    { ...official, certifiedFrom: "2027-02-29" }, { ...official, certifiedTo: "2028-02-28" },
    { ...official, certificationEvidence: "a\0b" }, { ...official, staffUserId: "" }]) {
    assert.throws(() => parseOfficial(bad), { status: 400 });
  }
});

test("assignment input requires two IDs and a known role", () => {
  const assignment = { contestId: id, officialId: id, role: "umpire" };
  assert.deepEqual(parseAssignment({ ...assignment, officialId: id.toUpperCase() }), assignment);
  for (const bad of [null, [], { ...assignment, schoolId: id }, { ...assignment, contestId: null },
    { ...assignment, officialId: "bad" }, { ...assignment, role: "coach" }]) {
    assert.throws(() => parseAssignment(bad), { status: 400 });
  }
});
