import { test } from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { parseNationalChampionshipEntry } = await import("../src/athletic-national-championship-routes.js");

const stateEntryId = "12345678-1234-4123-8123-123456789abc";
const entry = { stateEntryId, qualificationBasis: "state_finish" };

test("national entries validate the state reference, qualification, seed and evidence", () => {
  assert.deepEqual(parseNationalChampionshipEntry({ ...entry, seed: null, qualificationEvidence: null }), entry);
  for (const changes of [{ stateEntryId: null }, { schoolId: stateEntryId }, { qualificationBasis: "automatic_bid" },
    { qualificationBasis: "at_large" }, { qualificationBasis: "appeal_decision", qualificationEvidence: " " },
    { qualificationEvidence: "a\0b" }, { seed: 0 }, { seed: 513 }, { seed: "1" }]) {
    assert.throws(() => parseNationalChampionshipEntry({ ...entry, ...changes }), { status: 400 });
  }
  assert.deepEqual(parseNationalChampionshipEntry({ ...entry, qualificationBasis: "appeal_decision",
    qualificationEvidence: " Approved national appeal 42 ", seed: 1 }),
  { ...entry, qualificationBasis: "appeal_decision", qualificationEvidence: "Approved national appeal 42", seed: 1 });
});
