// ATH-13 appeals, slice 2: the route input checks and the signed
// association_appeal and association_appeal_update messages. No field takes a student.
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
const { parseAppeal, parseHearing, parseDecision, appealMessage, appealUpdateMessage } = await import("../src/state-association-routes.js");

const ID = "11111111-1111-4111-8111-111111111111";
const code = fn => { try { fn(); return null; } catch (e) { return e.code ?? e.message; } };
const keys = exchangeKeys("unit-test-exchange-secret-0123456789abcdef");
const terms = { reasonCode: "conduct", summary: "Conduct toward an official.", appealBy: "2099-01-31", startsOn: "2099-02-01", games: 1 };

test("an appeal takes its grounds only; a hearing a day; a decision its outcome, reason and, when reduced, terms", () => {
  assert.equal(parseAppeal({ grounds: "  The transcript arrived late.  " }), "The transcript arrived late.");
  for (const b of [{}, { grounds: "no" }, { grounds: "x".repeat(2001) }, { grounds: "Line\nbreak" }, { grounds: "Fine grounds.", studentName: "Alice" }])
    assert.equal(code(() => parseAppeal(b)), "invalid_appeal", JSON.stringify(b));
  assert.equal(parseHearing({ hearingOn: "2099-03-01" }), "2099-03-01");
  for (const b of [{}, { hearingOn: "2099-02-30" }, { hearingOn: "03/01/2099" }, { hearingOn: "2099-03-01", room: "B" }])
    assert.equal(code(() => parseHearing(b)), "invalid_hearing", JSON.stringify(b));
  assert.deepEqual(parseDecision({ decision: "upheld", reason: "The rule is clear" }), { decision: "upheld", reason: "The rule is clear", terms: null });
  assert.equal(parseDecision({ decision: "reduced", reason: "Shorter", terms }).terms.games, 1);
  for (const b of [{ decision: "changed", reason: "The rule is clear" }, { decision: "reduced", reason: "Shorter" }, { decision: "overturned", reason: "Wrong", terms },
    { decision: "upheld", reason: "The rule is clear", studentName: "Alice" }])
    assert.equal(code(() => parseDecision(b)), "invalid_decision", JSON.stringify(b));
  assert.equal(code(() => parseDecision({ decision: "upheld", reason: "no" })), "reason_required");
  assert.equal(code(() => parseDecision({ decision: "reduced", reason: "Shorter", terms: { ...terms, studentName: "Alice" } })), "invalid_terms");
});

test("the appeal messages carry their allowed keys only, in each direction", () => {
  const route = { appealRef: ID, sanctionRef: ID, associationId: ID, fromDistrictId: ID, version: 1 };
  const filed = appealMessage(route, "filed", { grounds: "The transcript arrived late." });
  assert.equal(verifyChallengeMessage(signChallengeMessage(filed, keys), keys.public, "association_appeal").ok, true);
  const withdrawn = appealMessage(route, "withdrawn", { note: "We accept it" });
  assert.equal(verifyChallengeMessage(signChallengeMessage(withdrawn, keys), keys.public, "association_appeal").ok, true);
  for (const bad of [{ ...filed, studentName: "Alice" }]) assert.throws(() => signChallengeMessage(bad, keys), /field_not_allowed/);
  for (const bad of [{ ...filed, grounds: undefined }, { ...withdrawn, note: undefined }, { ...filed, change: "decided" }, { ...filed, note: "Also a reason" },
    { ...filed, version: "1" }, { ...filed, grounds: "x".repeat(2001) }])
    assert.throws(() => signChallengeMessage(JSON.parse(JSON.stringify(bad)), keys), /malformed|missing_field/, JSON.stringify(bad).slice(0, 80));
  // A district's message is not an association's, and the other way round.
  assert.equal(verifyChallengeMessage(signChallengeMessage(filed, keys), keys.public, "association_appeal_update").reason, "wrong_kind");

  const appeal = { id: ID, sanctionId: ID, associationId: ID, districtId: ID, version: 2, hearingOn: null, decision: null };
  const hearing = appealUpdateMessage({ ...appeal, hearingOn: "2099-03-01" }, "hearing_set", null);
  assert.deepEqual(Object.keys(hearing).sort(), ["appealRef", "associationId", "change", "format", "hearingOn", "kind", "sanctionRef", "sentAt", "toDistrictId", "version"]);
  const decided = appealUpdateMessage({ ...appeal, hearingOn: "2099-03-01", decision: "reduced" }, "decided", "Shortened on appeal");
  const superseded = appealUpdateMessage(appeal, "superseded", null);
  for (const m of [hearing, decided, superseded]) assert.equal(verifyChallengeMessage(signChallengeMessage(m, keys), keys.public, "association_appeal_update").ok, true);
  for (const bad of [{ ...decided, decision: "changed" }, { ...decided, note: undefined }, { ...hearing, hearingOn: undefined }, { ...superseded, decision: "upheld" },
    { ...hearing, hearingOn: "soon" }])
    assert.throws(() => signChallengeMessage(JSON.parse(JSON.stringify(bad)), keys), /malformed/, JSON.stringify(bad).slice(0, 80));
  assert.throws(() => signChallengeMessage({ ...decided, grounds: "Copied grounds" }, keys), /field_not_allowed/);
});
