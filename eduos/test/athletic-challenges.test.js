// ATH-14 part B slices 1 and 3: the signed challenge messages and the route input checks.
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
const { parseSettings, parseChallenge, parseAcceptance, parseReason, parseSchedule, parseOversight, WITHDRAW_REASONS, BOARD_FIELDS }
  = await import("../src/athletic-challenge-routes.js");

const keys = exchangeKeys("unit-test-exchange-secret-0123456789abcdef");
const other = exchangeKeys("another-deployment-secret-0123456789abcdef");
const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const route = { format: CHALLENGE_FORMAT, gameRef: id, challengeRef: id, fromDistrictId: id, toDistrictId: id, sentAt: "2026-12-19T12:00:00.000Z" };
const acceptance = { ...route, kind: "acceptance", fromSchoolName: "North High", startsAt: "2027-01-09T19:00:00Z", senderHosts: false,
  contact: { email: "ad@north.test" } };
const bad = fn => assert.throws(fn, { status: 400 });

test("a signed message verifies, and a tampered one is refused", () => {
  const signed = signChallengeMessage(acceptance, keys);
  const v = verifyChallengeMessage(signed, keys.public, "acceptance");
  assert.equal(v.ok, true);
  assert.equal(v.sha256, signed.signature.sha256);
  assert.equal(v.fingerprint, keys.fingerprint);
  assert.equal(verifyChallengeMessage({ ...signed, startsAt: "2027-01-10T19:00:00Z" }, keys.public).reason, "altered");
  assert.equal(verifyChallengeMessage({ ...signed, signature: { ...signed.signature, value: signChallengeMessage({ ...acceptance, startsAt: "2027-01-10T19:00:00Z" }, keys).signature.value } },
    keys.public).reason, "bad_signature");
  assert.equal(verifyChallengeMessage(signed, other.public).reason, "wrong_key");
  assert.equal(verifyChallengeMessage({ ...signed, signature: { ...signed.signature, pq: undefined } }, keys.public).reason, "missing_quantum_safe_signature");
  assert.equal(verifyChallengeMessage({ ...signed, signature: undefined }, keys.public).reason, "malformed");
});

test("a key outside the kind's allow-list is refused, signing or checking", () => {
  for (const extra of [{ studentName: "Alice A" }, { roster: [] }, { eligible: true }, { score: 3 }]) {
    assert.throws(() => signChallengeMessage({ ...acceptance, ...extra }, keys), /field_not_allowed|malformed/);
    const signed = signChallengeMessage(acceptance, keys);
    assert.equal(verifyChallengeMessage({ ...signed, ...extra }, keys.public).reason, "field_not_allowed");
  }
  assert.throws(() => signChallengeMessage({ ...acceptance, contact: { email: "a@b.test", home: "1 Main St" } }, keys), /field_not_allowed/);
  assert.throws(() => signChallengeMessage({ ...acceptance, contact: undefined }, keys), /missing_field/);
});

test("a message of the wrong kind or format is refused", () => {
  const signed = signChallengeMessage(acceptance, keys);
  assert.equal(verifyChallengeMessage(signed, keys.public, "decision").reason, "wrong_kind");
  assert.equal(verifyChallengeMessage({ ...signed, kind: "score" }, keys.public).reason, "wrong_kind");
  assert.equal(verifyChallengeMessage({ ...signed, format: "eduos-exchange-1" }, keys.public).reason, "not_a_challenge_message");
  assert.throws(() => signChallengeMessage({ ...route, kind: "decision", decision: "maybe" }, keys), /malformed/);
  assert.equal(verifyChallengeMessage(signChallengeMessage({ ...route, kind: "decision", decision: "decline", reasonCode: "other" }, keys), keys.public, "decision").ok, true);
  assert.equal(verifyChallengeMessage(signChallengeMessage({ ...route, kind: "district_approval" }, keys), keys.public, "district_approval").ok, true);
  // Only slice 3's roster, part C's medical card and the association roster name athletes, and only slice 2's game score carries a score; every other kind carries no student field.
  for (const [kind, [required, optional]] of Object.entries(KINDS)) {
    if (!["eligibility_roster", "medical_card", "association_roster", "game_score"].includes(kind)) assert.ok(![...required, ...optional].some(k => /student|athlete|roster|eligib|result|score/i.test(k)), kind);
  }
});

test("a game score carries two team numbers and an outcome, and nothing else", () => {
  const score = { ...route, kind: "game_score", homeScore: 62, awayScore: 55, outcome: "final" };
  assert.deepEqual(KINDS.game_score, [["format", "kind", "gameRef", "challengeRef", "fromDistrictId", "toDistrictId", "sentAt", "homeScore", "awayScore", "outcome"], []]);
  const signed = signChallengeMessage(score, keys);
  assert.equal(verifyChallengeMessage(signed, keys.public, "game_score").ok, true);
  assert.equal(verifyChallengeMessage({ ...signed, homeScore: 63 }, keys.public).reason, "altered");
  for (const outcome of ["forfeit_by_host", "forfeit_by_opponent", "no_contest"]) assert.equal(verifyChallengeMessage(signChallengeMessage({ ...score, outcome }, keys), keys.public).ok, true, outcome);
  // A student, a roster, a reason or anything else is refused signing and checking.
  for (const extra of [{ athletes: [] }, { studentName: "Alice A" }, { reasonCode: "other" }, { note: "Great game" }, { verifiedBy: "x" }]) {
    assert.throws(() => signChallengeMessage({ ...score, ...extra }, keys), /field_not_allowed|malformed/);
    assert.equal(verifyChallengeMessage({ ...signed, ...extra }, keys.public).reason, "field_not_allowed");
  }
  for (const changes of [{ homeScore: -1 }, { awayScore: 1000 }, { homeScore: 6.5 }, { awayScore: "55" }, { outcome: "won" }, { outcome: undefined }])
    assert.throws(() => signChallengeMessage({ ...score, ...changes }, keys), /malformed|missing_field/);
  assert.equal(verifyChallengeMessage(signed, keys.public, "eligibility_roster").reason, "wrong_kind");
});

test("a roster carries each athlete as exactly name and eligible, and nothing else", () => {
  const roster = { ...route, kind: "eligibility_roster", asOf: "2026-12-20T12:00:00.000Z", athletes: [{ name: "Alice A", eligible: true }, { eligible: false, name: "Bob B" }] };
  assert.deepEqual(KINDS.eligibility_roster, [["format", "kind", "gameRef", "challengeRef", "fromDistrictId", "toDistrictId", "sentAt", "asOf", "athletes"], []]);
  const signed = signChallengeMessage(roster, keys);
  assert.equal(verifyChallengeMessage(signed, keys.public, "eligibility_roster").ok, true);
  assert.equal(verifyChallengeMessage({ ...signed, athletes: [{ name: "Alice A", eligible: false }, roster.athletes[1]] }, keys.public).reason, "altered");
  // An extra key on the message, or a third key on an athlete, is refused signing and checking.
  for (const extra of [{ withheld: 1 }, { reasons: [] }, { schoolName: "North High" }, { grade: "3" }]) {
    assert.throws(() => signChallengeMessage({ ...roster, ...extra }, keys), /field_not_allowed|malformed/);
    assert.equal(verifyChallengeMessage({ ...signed, ...extra }, keys.public).reason, "field_not_allowed");
  }
  for (const third of [{ grade: "3" }, { jersey: 12 }, { studentId: id }, { reason: "attendance" }, { status: "eligible" }]) {
    const athletes = [{ name: "Alice A", eligible: true, ...third }];
    assert.throws(() => signChallengeMessage({ ...roster, athletes }, keys), /field_not_allowed/);
    assert.equal(verifyChallengeMessage({ ...signed, athletes }, keys.public).reason, "field_not_allowed");
  }
  for (const athletes of [[{ name: "Alice A" }], [{ name: "Alice A", eligible: "yes" }], [{ name: "", eligible: true }], [{ name: 7, eligible: true }], ["Alice A"], [null]])
    assert.throws(() => signChallengeMessage({ ...roster, athletes }, keys), /field_not_allowed/);
  assert.throws(() => signChallengeMessage({ ...roster, athletes: { name: "Alice A", eligible: true } }, keys), /malformed/);
  assert.throws(() => signChallengeMessage({ ...roster, athletes: undefined }, keys), /missing_field/);
  // Athletes belong to the roster kind only.
  assert.throws(() => signChallengeMessage({ ...acceptance, athletes: roster.athletes }, keys), /field_not_allowed/);
});

test("an association roster carries each athlete as exactly name, school, grade and eligible, and nothing else", () => {
  const roster = { format: CHALLENGE_FORMAT, kind: "association_roster", gameRef: id, fromDistrictId: id, associationId: id, sentAt: "2026-12-21T12:00:00.000Z",
    school: "North High", athletes: [{ name: "Alice A", school: "North High", grade: "10", eligible: true }, { name: "Bob B", school: "North High", grade: null, eligible: false }] };
  assert.deepEqual(KINDS.association_roster, [["format", "kind", "gameRef", "fromDistrictId", "associationId", "sentAt", "school", "athletes"], []]);
  const signed = signChallengeMessage(roster, keys);
  assert.equal(verifyChallengeMessage(signed, keys.public, "association_roster").ok, true);
  assert.equal(verifyChallengeMessage({ ...signed, athletes: [{ ...roster.athletes[0], eligible: false }, roster.athletes[1]] }, keys.public).reason, "altered");
  for (const extra of [{ toDistrictId: id }, { reasons: [] }, { challengeRef: id }]) assert.throws(() => signChallengeMessage({ ...roster, ...extra }, keys), /field_not_allowed/);
  for (const fifth of [{ reason: "attendance" }, { studentId: id }, { status: "eligible" }, { jersey: 4 }]) {
    const athletes = [{ ...roster.athletes[0], ...fifth }];
    assert.throws(() => signChallengeMessage({ ...roster, athletes }, keys), /field_not_allowed/);
    assert.equal(verifyChallengeMessage({ ...signed, athletes }, keys.public).reason, "field_not_allowed");
  }
  for (const athletes of [[{ name: "Alice A", school: "North High", eligible: true }], [{ name: "Alice A", school: "", grade: "9", eligible: true }],
    [{ name: "Alice A", school: "North High", grade: 9, eligible: true }], [{ name: "Alice A", school: "North High", grade: "9", eligible: "yes" }],
    [{ name: "Alice A", eligible: true }]]) assert.throws(() => signChallengeMessage({ ...roster, athletes }, keys), /field_not_allowed/);
  assert.throws(() => signChallengeMessage({ ...roster, school: "" }, keys), /malformed/);
  // Two-key athletes stay slice 3's; four-key athletes stay the association's.
  assert.throws(() => signChallengeMessage({ ...route, kind: "eligibility_roster", asOf: roster.sentAt, athletes: roster.athletes }, keys), /field_not_allowed/);
  assert.throws(() => signChallengeMessage({ ...roster, athletes: [{ name: "Alice A", eligible: true }] }, keys), /field_not_allowed/);
  assert.deepEqual(parseOversight({ associationId: id }), { associationId: id, playoff: false }, "slice 2 callers send no playoff");
  assert.deepEqual(parseOversight({ associationId: id, playoff: true }), { associationId: id, playoff: true });
  for (const b of [{}, { associationId: "UIL" }, { associationId: id, extra: 1 }, { associationId: id, playoff: "yes" }, { associationId: id, playoff: null }])
    bad(() => parseOversight(b));
});

test("an association official change carries the game, the official's name, the role and assigned or removed, and nothing else", () => {
  const change = { format: CHALLENGE_FORMAT, kind: "association_official", gameRef: id, associationId: id, sentAt: "2026-12-21T12:00:00.000Z",
    officialName: "Pat Referee", role: "referee", change: "assigned" };
  assert.deepEqual(KINDS.association_official, [["format", "kind", "gameRef", "associationId", "sentAt", "officialName", "role", "change"], []]);
  const signed = signChallengeMessage(change, keys);
  assert.equal(verifyChallengeMessage(signed, keys.public, "association_official").ok, true);
  assert.equal(verifyChallengeMessage({ ...signed, role: "umpire" }, keys.public).reason, "altered");
  assert.equal(verifyChallengeMessage(signed, keys.public, "association_roster").reason, "wrong_kind");
  assert.ok(signChallengeMessage({ ...change, change: "removed", role: "line" }, keys));
  for (const extra of [{ reason: "Sick" }, { officialId: id }, { registrationRef: "TX-1" }, { email: "x@y.test" }, { toDistrictId: id }, { fromDistrictId: id }])
    assert.throws(() => signChallengeMessage({ ...change, ...extra }, keys), /field_not_allowed/);
  for (const k of ["officialName", "role", "change", "gameRef"]) assert.throws(() => signChallengeMessage({ ...change, [k]: undefined }, keys), /missing_field/);
  for (const bad of [{ role: "coach" }, { change: "moved" }, { officialName: " " }, { officialName: "x".repeat(201) }, { officialName: ["Pat"] }])
    assert.throws(() => signChallengeMessage({ ...change, ...bad }, keys), /malformed/);
});

test("setup takes a state model and a retention, and only the signed exchange can be turned on", () => {
  assert.deepEqual(parseSettings({ enabled: true, stateModel: "signed_exchange", closedRetentionDays: 365, stateRuleReference: " UIL 1206 " }),
    { enabled: true, stateModel: "signed_exchange", closedRetentionDays: 365, stateRuleReference: "UIL 1206", shareEligibility: false });
  assert.equal(parseSettings({ enabled: true, stateModel: "signed_exchange", closedRetentionDays: 9, shareEligibility: true }).shareEligibility, true);
  bad(() => parseSettings({ enabled: true, stateModel: "signed_exchange", closedRetentionDays: 9, shareEligibility: "yes" }));
  assert.equal(parseSettings({ enabled: false, stateModel: "shared_table", closedRetentionDays: 30 }).stateRuleReference, null);
  assert.throws(() => parseSettings({ enabled: true, stateModel: "shared_table", closedRetentionDays: 30 }), { status: 400, code: "shared_table_not_built" });
  for (const b of [{ enabled: true, stateModel: "signed_exchange" }, { enabled: true, stateModel: "signed_exchange", closedRetentionDays: 0 },
    { enabled: true, stateModel: "signed_exchange", closedRetentionDays: 1.5 }, { enabled: "yes", stateModel: "signed_exchange", closedRetentionDays: 9 },
    { enabled: true, stateModel: "state_portal", closedRetentionDays: 9 }, { enabled: true, stateModel: "signed_exchange", closedRetentionDays: 9, extra: 1 }]) bad(() => parseSettings(b));
});

test("a challenge needs a team, a window, home or away and a chosen contact", () => {
  const ok = { registrationId: id, genderDivision: "girls", windowFrom: "2027-01-04", windowTo: "2027-01-31", homeAway: "either", shareEmail: false, phone: "+1 (512) 555-0100" };
  assert.deepEqual(parseChallenge(ok), { ...ok, note: null });
  assert.throws(() => parseChallenge({ ...ok, phone: undefined }), { code: "contact_required" });
  for (const changes of [{ registrationId: "x" }, { genderDivision: "mixed" }, { windowFrom: "2027-02-30" }, { windowTo: "2027-01-01" },
    { windowTo: "2028-02-01" }, { homeAway: "neutral" }, { note: "x".repeat(501) }, { phone: "call me" }, { shareEmail: "yes" }, { roster: [] }]) bad(() => parseChallenge({ ...ok, ...changes }));
});

test("an acceptance is rounded to the minute; reasons and schedules are strict", () => {
  const a = parseAcceptance({ registrationId: id, startsAt: "2027-01-09T13:00:45.123-06:00", shareEmail: true });
  assert.equal(a.startsAt, "2027-01-09T19:00:00Z");
  for (const s of ["tomorrow", "2027-01-09", "2027-01-09T19:00"]) bad(() => parseAcceptance({ registrationId: id, startsAt: s, shareEmail: true }));
  bad(() => parseAcceptance({ registrationId: id, startsAt: "2027-01-09T19:00Z", shareEmail: true, weHost: "yes" }));
  assert.equal(parseReason(WITHDRAW_REASONS)({ reasonCode: "posted_in_error" }), "posted_in_error");
  for (const b of [{}, { reasonCode: "because" }, { reason: "Filled" }]) bad(() => parseReason(WITHDRAW_REASONS)(b));
  assert.deepEqual(parseSchedule({ eventId: id, contestKind: "non_conference" }), { eventId: id, contestKind: "non_conference" });
  for (const b of [{ eventId: id, contestKind: "championship" }, { eventId: id }, { eventId: id, contestKind: "scrimmage", opponentName: "X" }]) bad(() => parseSchedule(b));
  assert.ok(!BOARD_FIELDS.some(k => /student|athlete|roster|eligib|result|score|registration/i.test(k)));
});
