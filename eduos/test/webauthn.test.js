// WATCH-01 slice 1b: the passkey checks in src/webauthn.js against a software
// passkey with real keys (test/helpers/fake-passkey.js). No database.
import test from "node:test";
import assert from "node:assert/strict";
import { cborDecode, coseToJwk, verifyAssertion, verifyRegistration } from "../src/webauthn.js";
import { cbor, fakePasskey } from "./helpers/fake-passkey.js";

const RP = { rpId: "eduos.example", origin: "https://eduos.example" };
const expect = challenge => ({ challenge, ...RP });

for (const [kind, alg] of [["ec", -7], ["rsa", -257], ["ml-dsa-65", -49], ["ml-dsa-44", -48]]) test(`a ${kind} passkey registers and signs in`, () => {
  const pk = fakePasskey({ ...RP, kind });
  const key = verifyRegistration(pk.create("reg-challenge"), expect("reg-challenge"));
  assert.equal(key.credentialId, pk.id);
  assert.equal(key.alg, alg);
  const { signCount } = verifyAssertion(pk.get("sign-challenge"), key, expect("sign-challenge"));
  assert.equal(signCount, 1);
});

test("registration refuses another challenge, origin, relying party, an unverified user and a mismatched id", () => {
  const pk = fakePasskey(RP);
  assert.throws(() => verifyRegistration(pk.create("a"), expect("b")), /challenge/);
  assert.throws(() => verifyRegistration(pk.create("a", { origin: "https://evil.example" }), expect("a")), /origin/);
  assert.throws(() => verifyRegistration(pk.create("a", { rp: "evil.example" }), expect("a")), /relying party/);
  assert.throws(() => verifyRegistration(pk.create("a", { flags: 0x01 }), expect("a")), /user verification/);
  const other = { ...pk.create("a"), id: fakePasskey(RP).id };
  assert.throws(() => verifyRegistration(other, expect("a")), /credential id/);
  const asGet = pk.get("a");
  assert.throws(() => verifyRegistration({ ...asGet, response: { ...asGet.response, attestationObject: asGet.response.authenticatorData } }, expect("a")), /client data type/);
});

test("sign-in refuses a wrong key, a forged signature, a counter that doesn't go up, and another origin", () => {
  const pk = fakePasskey(RP);
  const key = verifyRegistration(pk.create("r"), expect("r"));
  const stranger = verifyRegistration(fakePasskey(RP).create("r"), expect("r"));
  assert.throws(() => verifyAssertion(pk.get("s"), stranger, expect("s")), /signature/);
  const signed = pk.get("s");
  const forged = { ...signed, response: { ...signed.response, signature: pk.get("other").response.signature } };
  assert.throws(() => verifyAssertion(forged, key, expect("s")), /signature/);
  assert.throws(() => verifyAssertion(pk.get("s", { count: 5 }), { ...key, signCount: 5 }, expect("s")), /counter/);
  assert.throws(() => verifyAssertion(pk.get("s", { origin: "https://evil.example" }), key, expect("s")), /origin/);
  assert.throws(() => verifyAssertion(pk.get("s", { flags: 0x01 }), key, expect("s")), /user verification/);
});

test("SEC-09: a quantum-safe passkey is refused for another signature, another key, or a key that isn't what it says", () => {
  const pk = fakePasskey({ ...RP, kind: "ml-dsa-65" }), key = verifyRegistration(pk.create("r"), expect("r"));
  const signed = pk.get("s"), forged = { ...signed, response: { ...signed.response, signature: pk.get("other").response.signature } };
  assert.throws(() => verifyAssertion(forged, key, expect("s")), /signature/);
  assert.throws(() => verifyAssertion(pk.get("s"), { ...key, alg: -7 }, expect("s")), "the stored algorithm decides, not the key");
  assert.throws(() => verifyAssertion(pk.get("s"), verifyRegistration(fakePasskey({ ...RP, kind: "ml-dsa-65" }).create("r"), expect("r")), expect("s")), /signature/);
  const raw = Buffer.alloc(1952, 1);
  for (const bad of [[[1, 7], [3, -49], [-1, raw.subarray(1)]], [[1, 7], [3, -48], [-1, raw]], [[1, 7], [3, -50], [-1, raw]], [[1, 2], [3, -49], [-1, raw]], [[1, 7], [3, -49], [-1, "x".repeat(1952)]], [[1, 7], [3, -49]]])
    assert.throws(() => coseToJwk(new Map(bad)), /not supported/);
});

test("CBOR decoding refuses what WebAuthn never sends", () => {
  assert.deepEqual(cborDecode(cbor(new Map([["a", 1], [-2, Buffer.from([1, 2])]])))[0], new Map([["a", 1], [-2, Buffer.from([1, 2])]]));
  assert.throws(() => cborDecode(Buffer.from([0x5f])), /indefinite/);
  assert.throws(() => cborDecode(Buffer.from([0x58, 10, 1])), /truncated/);
  assert.throws(() => cborDecode(Buffer.from([0xc0])), /not supported/);
  let deep = cbor(1); for (let i = 0; i < 12; i++) deep = Buffer.concat([Buffer.from([0x81]), deep]);
  assert.throws(() => cborDecode(deep), /too deep/);
});
