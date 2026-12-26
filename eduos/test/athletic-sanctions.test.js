// ATH-13 sanctions, slice 1: the route input checks and the signed
// association_members and association_sanction messages. No field takes a student.
import { test } from "node:test";
import assert from "node:assert/strict";
import { exchangeKeys } from "../src/federation/exchange.js";
import { signChallengeMessage, verifyChallengeMessage } from "../src/federation/challenge.js";

process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { parseMembers, parseSanction, parseAmend, parseFineMark, termsFit, sanctionMessage } = await import("../src/state-association-routes.js");

const ID = "11111111-1111-4111-8111-111111111111", TEAM = "22222222-2222-4222-8222-222222222222";
const terms = (more = {}) => ({ reasonCode: "conduct", summary: "Conduct toward an official.", appealBy: "2099-01-31", ...more });
const code = fn => { try { fn(); return null; } catch (e) { return e.code ?? e.message; } };
const keys = exchangeKeys("unit-test-exchange-secret-0123456789abcdef");

test("the member list names its association_ref only", () => {
  assert.equal(parseMembers({ associationRef: "us-tx-uil" }), "us-tx-uil");
  for (const b of [{}, { associationRef: "US-TX" }, { associationRef: "x" }, { associationRef: "us-tx-uil", schools: [] }])
    assert.equal(code(() => parseMembers(b)), "invalid_members", JSON.stringify(b));
});

test("each kind takes its own terms, and the target fits the kind", () => {
  const coach = { districtId: ID, targetKind: "coach", schoolRef: ID, teamRef: TEAM, coachName: " Casey Coach ", kind: "coach_suspension", terms: terms({ startsOn: "2099-02-01", games: 2 }) };
  assert.deepEqual(parseSanction(coach), { districtId: ID, targetKind: "coach", schoolRef: ID, teamRef: TEAM, coachName: "Casey Coach", kind: "coach_suspension",
    terms: { reasonCode: "conduct", summary: "Conduct toward an official.", appealBy: "2099-01-31", startsOn: "2099-02-01", games: 2 } });
  const school = { districtId: ID, targetKind: "school", schoolRef: ID, kind: "warning", terms: terms() };
  assert.equal(parseSanction(school).teamRef, null);
  for (const [bad, why] of [[{ ...school, studentId: ID }, "invalid_sanction"], [{ ...school, targetKind: "student" }, "invalid_sanction"],
    [{ ...school, kind: "forfeit", terms: terms({ gameOn: "2099-01-01", gameOpponent: "S2" }) }, "invalid_sanction"],
    [{ ...coach, kind: "warning" }, "invalid_sanction"], [{ ...school, teamRef: TEAM }, "invalid_sanction"], [{ ...coach, coachName: undefined }, "invalid_sanction"],
    [{ ...school, terms: terms({ studentName: "Alice" }) }, "invalid_terms"], [{ ...school, terms: terms({ startsOn: "2099-01-01" }) }, "invalid_terms"],
    [{ ...coach, terms: terms({ startsOn: "2099-02-01", endsOn: "2099-03-01", games: 2 }) }, "invalid_terms"],
    [{ ...school, kind: "fine", terms: terms({ fineAmountCents: 1.5, fineDueOn: "2099-01-01" }) }, "invalid_terms"],
    [{ ...school, terms: terms({ summary: "no" }) }, "invalid_terms"], [{ ...school, terms: terms({ appealBy: "2099-02-30" }) }, "invalid_terms"]])
    assert.equal(code(() => parseSanction(bad)), why, JSON.stringify(bad));
  assert.equal(termsFit("fine", terms({ fineAmountCents: 100, fineDueOn: "2099-01-01" })), true);
  assert.equal(termsFit("forfeit", terms({ gameOn: "2099-01-01", gameOpponent: "S2", gameRef: TEAM })), true);
  assert.equal(termsFit("postseason_ban", terms({ startsOn: "2099-01-01" })), false);
  assert.equal(code(() => parseAmend({ terms: terms(), reason: "no" })), "reason_required");
  assert.equal(code(() => parseFineMark({ mark: "refunded", reason: "Paid by check" })), "invalid_fine_mark");
});

test("the signed messages carry their allowed keys only", () => {
  const sanction = sanctionMessage({ sanctionRef: ID, associationId: ID, associationName: "UIL", toDistrictId: ID, version: 1, targetKind: "school", schoolRef: ID,
    schoolName: "S1", sanctionKind: "warning", reasonCode: "conduct", summary: "Conduct toward an official.", appealBy: "2099-01-31", teamRef: null, studentName: "Alice" }, "issued");
  assert.equal(sanction.studentName, undefined, "only the sanction's own fields are copied");
  assert.equal(Object.hasOwn(sanction, "teamRef"), false, "empty fields are left out, as the definer does");
  assert.equal(verifyChallengeMessage(signChallengeMessage(sanction, keys), keys.public, "association_sanction").ok, true);
  assert.throws(() => signChallengeMessage({ ...sanction, studentName: "Alice" }, keys), /field_not_allowed/);
  assert.throws(() => signChallengeMessage({ ...sanction, sanctionKind: "expulsion" }, keys), /malformed/);
  const members = { format: sanction.format, kind: "association_members", associationId: ID, fromDistrictId: ID, sentAt: sanction.sentAt, associationRef: "us-tx-uil",
    schools: [{ schoolRef: ID, name: "S1", sports: ["Soccer"], teams: [{ teamRef: TEAM, sport: "Soccer", level: "varsity", from: "2026-08-01", to: "2027-06-30" }] }] };
  assert.equal(verifyChallengeMessage(signChallengeMessage(members, keys), keys.public, "association_members").ok, true);
  for (const bad of [{ ...members.schools[0], coach: "Casey Coach" }, { ...members.schools[0], teams: [{ ...members.schools[0].teams[0], athletes: [] }] }])
    assert.throws(() => signChallengeMessage({ ...members, schools: [bad] }, keys), /field_not_allowed/);
});
