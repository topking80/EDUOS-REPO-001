import { test } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { parseContest, parseContestFilter, parseContestResult } = await import("../src/athletic-contest-routes.js");
const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const contest = { eventId: id, hostRegistrationId: id, opponentName: "Away", contestKind: "conference" };
const result = { homeScore: 0, awayScore: 999, outcome: "final" };
const bad = fn => assert.throws(fn, { status: 400 });

test("contest input requires one opponent and omits optional nulls", () => {
  assert.deepEqual(parseContest({ ...contest, opponentRegistrationId: null, opponentName: " Away " }), contest);
  assert.equal(parseContest({ ...contest, opponentName: null, opponentRegistrationId: id }).opponentRegistrationId, id);
  for (const changes of [{ opponentName: null }, { opponentRegistrationId: id }, { opponentName: " " },
    { opponentName: "a".repeat(121) }, { opponentName: "bad\0name" }, { eventId: "bad" },
    { hostRegistrationId: null }, { contestKind: "friendly" }, { status: "scheduled" }]) {
    bad(() => parseContest({ ...contest, ...changes }));
  }
  bad(() => parseContest(null));
});

test("results validate integer scores, outcome, and correction reason", () => {
  assert.deepEqual(parseContestResult(result), result);
  assert.deepEqual(parseContestResult({ ...result, reason: " Typo " }, true), { ...result, reason: "Typo" });
  for (const changes of [{ homeScore: -1 }, { homeScore: "1" }, { awayScore: null },
    { awayScore: 1000 }, { awayScore: 0.5 }, { outcome: "win" }, { reason: "Typo" }]) {
    bad(() => parseContestResult({ ...result, ...changes }));
  }
  for (const reason of [undefined, null, "  ", "a".repeat(501)]) {
    bad(() => parseContestResult({ ...result, reason }, true));
  }
});

test("contest filters refuse unknown, malformed or repeated parameters", () => {
  assert.deepEqual(parseContestFilter({ registrationId: id, status: "cancelled" }), { registrationId: id, status: "cancelled" });
  for (const query of [{ registrationId: [id, id] }, { status: "verified" }, { schoolId: id }]) {
    bad(() => parseContestFilter(query));
  }
});
