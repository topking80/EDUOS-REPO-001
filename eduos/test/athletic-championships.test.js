import { test } from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { parseChampionship, parseChampionshipEntry } = await import("../src/athletic-championship-routes.js");
const { parseContest } = await import("../src/athletic-contest-routes.js");

const id = "12345678-1234-4123-8123-123456789abc";
const championship = {
  associationRef: "state-athletics", activityTitle: "Basketball", name: "State finals", level: "varsity",
  startsOn: "2098-02-01", endsOn: "2098-02-03", entryLimit: 32, sourceEvidence: "Published bulletin",
  format: "single_elimination",
};
const entry = { registrationId: id, qualificationBasis: "automatic_bid" };
const bad = { status: 400 };

test("championships validate dates, bounds, vocabulary and optional fields", () => {
  assert.deepEqual(parseChampionship({ ...championship, classification: null }), championship);
  for (const changes of [{ startsOn: "2098-02-29" }, { endsOn: "infinity" }, { endsOn: "2098-01-31" },
    { entryLimit: 0 }, { entryLimit: 513 }, { entryLimit: "32" }, { activityTitle: " " }, { level: "club" },
    { classification: "X".repeat(101) }, { format: "unknown" }, { sourceEvidence: "a\0b" },
    { associationRef: "State Athletics" }, { status: "published" }]) {
    assert.throws(() => parseChampionship({ ...championship, ...changes }), bad);
  }
  for (const body of [null, [], 1]) assert.throws(() => parseChampionship(body), bad);
});

test("entries require the reference or evidence for their qualification basis", () => {
  assert.deepEqual(parseChampionshipEntry({ ...entry, seed: null, placementId: null, qualificationEvidence: null }), entry);
  for (const changes of [{ qualificationBasis: "grouping_finish" }, { qualificationBasis: "appeal_decision" },
    { qualificationBasis: "at_large", qualificationEvidence: "  " }, { seed: 0 }, { seed: 513 },
    { seed: "1" }, { placementId: id }, { registrationId: true }, { schoolId: id }]) {
    assert.throws(() => parseChampionshipEntry({ ...entry, ...changes }), bad);
  }
  assert.equal(parseChampionshipEntry({ ...entry, qualificationBasis: "grouping_finish", placementId: id }).placementId, id);
  assert.equal(parseChampionshipEntry({ ...entry, qualificationBasis: "appeal_decision",
    qualificationEvidence: " Approved state appeal 42 " }).qualificationEvidence, "Approved state appeal 42");
});

test("only a championship contest names a championship and requires an opponent registration", () => {
  const values = { eventId: id, hostRegistrationId: id, opponentRegistrationId: id, contestKind: "championship" };
  assert.deepEqual(parseContest({ ...values, championshipId: id }), { ...values, championshipId: id });
  for (const changes of [{ championshipId: null }, { championshipId: "not-uuid" },
    { championshipId: id, contestKind: "conference" },
    { championshipId: id, opponentRegistrationId: null, opponentName: "External team" }]) {
    assert.throws(() => parseContest({ ...values, ...changes }), bad);
  }
  assert.equal(Object.hasOwn(parseContest({ ...values, contestKind: "conference", championshipId: null }), "championshipId"), false);
});
