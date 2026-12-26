// FED-05: signing and checking Master Control policy bundles.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { BUNDLE_FORMAT, bundleKeys, signBundle, verifyBundle, parsePublicKey, OLDER_SIGNATURE_ENDS } from "../src/federation/policy-bundle.js";

const secret = crypto.randomBytes(24).toString("hex");
const body = { format: BUNDLE_FORMAT, bundle_id: "pb-1", release_id: "rel-1", kind: "release", version: 3, previous_sha256: null, issued_at: "2026-11-26",
  effective_from: "2026-12-01", district: { node_id: "dist-1", name: "Lakeside", tenant_ref: "tenant-1", jurisdiction_id: "US-TX" }, issuer: { node_id: "sea-tx", name: "TEA" },
  catalog_version: "0.4.0", policies: [{ id: "security.mfa.required_for_staff", value: true, source: "ps-1", locked_by: "ps-1", chain: [] }] };

test("a signed bundle checks out against the public key, as base64 or PEM", t => {
  t.mock.timers.enable({ apis: ["Date"], now: OLDER_SIGNATURE_ENDS - 1 }); // while the older signature still counts
  const keys = bundleKeys(secret);
  assert.equal(bundleKeys(secret).fingerprint, keys.fingerprint, "the same secret gives the same key");
  const pkg = signBundle(body, keys);
  const trusted = parsePublicKey(keys.public);
  assert.equal(trusted.fingerprint, keys.fingerprint);
  assert.deepEqual(verifyBundle(pkg, trusted).body, body);
  const pem = crypto.createPublicKey({ key: Buffer.from(keys.public.split(".")[0], "base64"), format: "der", type: "spki" }).export({ type: "spki", format: "pem" });
  assert.equal(verifyBundle(pkg, parsePublicKey(pem)).ok, true);
  assert.equal(bundleKeys(""), null);
  assert.throws(() => bundleKeys("short"), /at least 32/);
});

test("altered, re-signed, foreign and malformed bundles are refused", () => {
  const keys = bundleKeys(secret), trusted = parsePublicKey(keys.public);
  const pkg = signBundle(body, keys);
  const changed = structuredClone(pkg); changed.policies[0].value = false;
  assert.equal(verifyBundle(changed, trusted).reason, "altered");
  const other = signBundle(body, bundleKeys(crypto.randomBytes(24).toString("hex")));
  assert.equal(verifyBundle(other, trusted).reason, "wrong_key");
  const forged = { ...pkg, signature: { ...pkg.signature, value: other.signature.value } };
  assert.equal(verifyBundle(forged, trusted).reason, "bad_signature");
  assert.equal(verifyBundle({ hello: 1 }, trusted).reason, "not_a_policy_bundle");
  assert.equal(verifyBundle({ ...pkg, signature: undefined }, trusted).reason, "malformed");
  const noPolicies = signBundle({ ...body, policies: "all" }, keys);
  assert.equal(verifyBundle(noPolicies, trusted).reason, "malformed");
  assert.equal(parsePublicKey("not a key"), null);
  assert.equal(parsePublicKey(crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" })), null, "Ed25519 only");
});

// Signed by EduOS before SEC-09, with the fixed secret below.
const FIXED = "sec-09-fixed-test-secret-not-used-anywhere";
const OLD_FILE = {"format":"eduos-policy-bundle-1","bundle_id":"pb-old","release_id":"rel-old","kind":"release","version":1,"previous_sha256":null,"issued_at":"2026-12-01","effective_from":"2026-12-01","district":{"node_id":"dist-1","name":"Lakeside","tenant_ref":"tenant-1","jurisdiction_id":"US-TX"},"issuer":{"node_id":"sea-tx","name":"TEA"},"catalog_version":"0.6.0","policies":[],"signature":{"alg":"Ed25519","keyFingerprint":"5210ad9c02a2311f581294a29fe7b9ef","sha256":"dbb2c6e428ec55beba9ccb7a4956f1567d9583a18c3550cc020ed1258cd61bd8","value":"bxIQQdhh9MR61k5KyGYOyTYutcjfIptD4edQJi5uJE5gRyGNJtu/W9e9kFhPuauanUmEyQsJKaxNn/eLmGfzCg=="}};

test("SEC-09: one secret always gives the same two keys, so no new secret is needed", () => {
  assert.equal(bundleKeys(FIXED).fullFingerprint, "5210ad9c02a2311f581294a29fe7b9ef.2e4d36a763842b11ebcabd2ccf488118");
});

test("SEC-09: a file from before still opens with the old key, and what older versions read hasn't changed", t => {
  t.mock.timers.enable({ apis: ["Date"], now: OLDER_SIGNATURE_ENDS - 1 }); // while the older signature still counts
  const keys = bundleKeys(FIXED), oldKey = parsePublicKey(keys.public.split(".")[0]);
  assert.equal(verifyBundle(OLD_FILE, oldKey).ok, true);
  assert.equal(verifyBundle(OLD_FILE, parsePublicKey(keys.public)).reason, "missing_quantum_safe_signature");
  const { signature, ...old } = OLD_FILE, now = signBundle(old, keys).signature;
  const { pq, ...rest } = now;
  assert.deepEqual(rest, signature, "Ed25519 gives the same signature for the same body and key");
  assert.equal(pq.alg, "ML-DSA-65");
});

test("SEC-09: with the pair known, both signatures must pass", () => {
  const keys = bundleKeys(secret), trusted = parsePublicKey(keys.public), pkg = signBundle(body, keys);
  const other = signBundle(body, bundleKeys(FIXED)).signature, later = signBundle({ ...body, version: 4 }, keys).signature;
  const withPq = pq => ({ ...pkg, signature: { ...pkg.signature, pq } });
  assert.equal(verifyBundle(pkg, trusted).ok, true);
  assert.equal(verifyBundle(withPq(undefined), trusted).reason, "missing_quantum_safe_signature");
  assert.equal(verifyBundle(withPq(null), trusted).reason, "missing_quantum_safe_signature");
  assert.equal(verifyBundle(withPq(later.pq), trusted).reason, "bad_signature", "the ML-DSA-65 signature of another file");
  assert.equal(verifyBundle(withPq(other.pq), trusted).reason, "wrong_key", "another signer's ML-DSA-65 signature");
  assert.equal(verifyBundle(withPq({ ...other.pq, keyFingerprint: keys.pq.fingerprint }), trusted).reason, "bad_signature");
  assert.equal(verifyBundle(withPq({ ...pkg.signature.pq, alg: "none" }), trusted).reason, "malformed");
  assert.equal(verifyBundle(withPq({ ...pkg.signature.pq, value: 7 }), trusted).reason, "malformed");
  assert.equal(verifyBundle({ ...pkg, signature: { ...pkg.signature, value: later.value } }, trusted).reason, "bad_signature", "the Ed25519 half still counts");
});

test("SEC-09: a public key pair is an Ed25519 key, a dot and an ML-DSA-65 key, and nothing else", () => {
  const keys = bundleKeys(secret), [ed, pq] = keys.public.split(".");
  assert.equal(parsePublicKey(keys.public).spki, keys.public);
  assert.equal(parsePublicKey(keys.public).fullFingerprint, keys.fullFingerprint);
  const smaller = crypto.generateKeyPairSync("ml-dsa-44").publicKey.export({ type: "spki", format: "der" }).toString("base64");
  for (const bad of [pq, `${pq}.${ed}`, `${ed}.${ed}`, `${ed}.${smaller}`, `${ed}.`, `${ed}.${pq}.${pq}`, `${ed}.not-a-key`]) assert.equal(parsePublicKey(bad), null);
});

test("missing signing keys and unsigned bundles are refused", () => {
  assert.equal(bundleKeys(""), null);
  assert.equal(bundleKeys(undefined), null);
  assert.throws(() => signBundle(body, null), /policy_signing_not_configured/);
  const keys = bundleKeys(secret), signed = signBundle(body, keys);
  const { signature, ...unsigned } = signed;
  assert.deepEqual(verifyBundle(unsigned, parsePublicKey(keys.public)), { ok: false, reason: "malformed" });
  assert.deepEqual(verifyBundle(signed, null), { ok: false, reason: "wrong_key" });
  assert.equal(verifyBundle(unsigned, null).ok, false);
});

test("SEC-09: after 31 December 2027 a file with only the older signature is refused, and one with both still opens", t => {
  const keys = bundleKeys(FIXED), oldKey = parsePublicKey(keys.public.split(".")[0]), trusted = parsePublicKey(keys.public);
  const { signature: _s, ...old } = OLD_FILE, both = signBundle(old, keys);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-12-31T23:59:59-08:00") });
  assert.equal(verifyBundle(OLD_FILE, oldKey).ok, true, "still the last day in California");
  t.mock.timers.setTime(Date.parse("2028-01-01T12:00:00Z"));
  assert.equal(verifyBundle(OLD_FILE, oldKey).reason, "older_signature_ended");
  assert.equal(verifyBundle(both, oldKey).reason, "older_signature_ended", "the receiver needs the sender's two-part key too");
  assert.equal(verifyBundle(both, trusted).ok, true);
  assert.equal(verifyBundle({ ...OLD_FILE, version: 99 }, oldKey).reason, "altered", "a changed file still says so");
  assert.equal(verifyBundle(OLD_FILE, oldKey, Date.parse("2026-12-01")).ok, true, "one accepted before the end still checks out in Master Control's records");
});
