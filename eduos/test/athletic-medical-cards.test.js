// ATH-14 part C: the medical_card message carries exactly one athlete's name and
// the HO-02 action card, never the clinical text; the route and slip input checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { exchangeKeys } from "../src/federation/exchange.js";
import { CHALLENGE_FORMAT, KINDS, signChallengeMessage, verifyChallengeMessage } from "../src/federation/challenge.js";

process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { parseSend, parseTrainer, cardOut } = await import("../src/athletic-medical-card-routes.js");
const { parseSlip, parseSignature } = await import("../src/district-sports-slip-routes.js");

const keys = exchangeKeys("unit-test-exchange-secret-0123456789abcdef");
const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const card = { format: CHALLENGE_FORMAT, kind: "medical_card", gameRef: id, challengeRef: id, fromDistrictId: id, toDistrictId: id, sentAt: "2026-12-20T12:00:00.000Z",
  cardRef: id, athleteName: "Alice A", conditionName: "Peanut allergy", whatToDo: "Use the auto-injector, then call 911.", medicineLocation: "Team bag", whoToCall: "Coach" };
const bad = fn => assert.throws(fn, { status: 400 });

test("a medical card is exactly the route, the athlete's name and the four card fields", () => {
  assert.deepEqual(KINDS.medical_card, [["format", "kind", "gameRef", "challengeRef", "fromDistrictId", "toDistrictId", "sentAt", "cardRef", "athleteName", "conditionName", "whatToDo"],
    ["medicineLocation", "whoToCall"]]);
  const signed = signChallengeMessage(card, keys);
  assert.equal(verifyChallengeMessage(signed, keys.public, "medical_card").ok, true);
  const { medicineLocation, whoToCall, ...short } = card;
  assert.equal(verifyChallengeMessage(signChallengeMessage(short, keys), keys.public, "medical_card").ok, true, "where and who are optional");
  for (const extra of [{ clinicalText: "x" }, { planType: "allergy" }, { studentId: id }, { visits: [] }, { reviewBy: "2027-01-01" }]) {
    assert.throws(() => signChallengeMessage({ ...card, ...extra }, keys), /field_not_allowed|malformed/, Object.keys(extra)[0]);
    const { signature, ...body } = signChallengeMessage(card, keys);
    assert.equal(verifyChallengeMessage({ ...body, ...extra, signature }, keys.public).ok, false);
  }
  assert.throws(() => signChallengeMessage({ ...card, whatToDo: "" }, keys), /malformed/);
  assert.throws(() => signChallengeMessage({ ...card, conditionName: "x".repeat(81) }, keys), /malformed/);
  assert.throws(() => signChallengeMessage({ ...card, athleteName: { first: "Alice" } }, keys), /malformed/);
  assert.equal(verifyChallengeMessage(signed, keys.public, "eligibility_roster").reason, "wrong_kind");
});

test("a received card is rebuilt from its allowed fields only", () => {
  const out = cardOut({ id, athlete_name: "Alice A", condition_name: "Peanut allergy", what_to_do: "Inject", medicine_location: null, who_to_call: "Coach",
    received_at: "t", expires_at: "t", treated_at: null, treated_by: null, clinical_text: "never", sha256: "f".repeat(64) });
  assert.deepEqual(Object.keys(out).sort(), ["athleteName", "conditionName", "expiresAt", "id", "medicineLocation", "receivedAt", "treatedAt", "treatedBy", "whatToDo", "whoToCall"]);
  assert.ok(!JSON.stringify(out).includes("never"));
});

test("send and trainer requests are strict", () => {
  assert.deepEqual(parseSend({ studentIds: [id] }), [id]);
  for (const b of [{}, { studentIds: [] }, { studentIds: [id, id] }, { studentIds: ["x"] }, { studentIds: [id], note: "x" }, { studentIds: Array(101).fill(id) }]) bad(() => parseSend(b));
  assert.equal(parseTrainer({ trainerId: null }), null);
  assert.equal(parseTrainer({ trainerId: id }), id);
  for (const b of [{}, { trainerId: "x" }, { trainerId: id, extra: 1 }]) bad(() => parseTrainer(b));
});

test("a district sports slip has a season of at most a year and a real statement; a signature is explicit", () => {
  const slip = { seasonName: " Winter ", startsOn: "2026-12-01", endsOn: "2027-03-01", statement: "  The action card travels to the host school.  " };
  assert.deepEqual(parseSlip(slip), { seasonName: "Winter", startsOn: "2026-12-01", endsOn: "2027-03-01", statement: "The action card travels to the host school." });
  for (const b of [{ ...slip, endsOn: "2026-11-30" }, { ...slip, endsOn: "2028-01-01" }, { ...slip, startsOn: "2026-02-31" }, { ...slip, statement: "short" },
    { ...slip, seasonName: "W" }, { ...slip, version: 3 }]) bad(() => parseSlip(b));
  const sig = { studentId: id, decision: "granted", signedName: "Parent A", consent: true, statementSha256: "a".repeat(64), verificationId: id };
  assert.equal(parseSignature(sig).signedName, "Parent A");
  // SIGN-01 (db/372): a yes carries the fresh sign-in; a no carries none.
  assert.equal(parseSignature(sig).verificationId, id);
  const { verificationId, ...no } = { ...sig, decision: "declined" };
  assert.equal(parseSignature(no).verificationId, null);
  for (const b of [{ ...sig, consent: false }, { ...sig, decision: "maybe" }, { ...sig, signedName: "P" }, { ...sig, statementSha256: "x" }, { ...sig, studentId: "x" },
    { ...sig, verificationId: undefined }, { ...sig, verificationId: "x" }, { ...no, verificationId }]) bad(() => parseSignature(b));
});
