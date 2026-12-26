// FED-08: trusting several Master Control keys during a rotation, and
// refusing revoked ones.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { BUNDLE_FORMAT, bundleKeys, signBundle, verifyBundle, OLDER_SIGNATURE_ENDS } from "../src/federation/policy-bundle.js";
import { parseKeyRing, verifyWithRing } from "../src/federation/key-ring.js";

const key = () => bundleKeys(crypto.randomBytes(24).toString("hex"));
const bundle = k => signBundle({ format: BUNDLE_FORMAT, bundle_id: "pb-1", release_id: "rel-1", kind: "release", version: 1, previous_sha256: null, issued_at: "2026-11-26",
  effective_from: "2026-11-26", district: { node_id: "d", name: "D", tenant_ref: "t", jurisdiction_id: "US-TX" }, issuer: { node_id: "s", name: "S" }, catalog_version: "0.6.0", policies: [] }, k);

test("a ring holds every listed key once, and never a revoked one", () => {
  const a = key(), b = key(), c = key();
  const ring = parseKeyRing(`${a.public}, ${b.public}\n${a.public} ${c.public} not-a-key`, `${c.fingerprint} zz`);
  assert.deepEqual(ring.fingerprints, [a.fullFingerprint, b.fullFingerprint]);
  assert.ok(ring.revoked.has(c.fingerprint)); assert.equal(ring.revoked.size, 1);
  assert.equal(parseKeyRing("").configured, false);
});

test("PEM blocks work too", () => {
  const a = key(), b = key();
  const pem = k => `-----BEGIN PUBLIC KEY-----\n${k.public.split(".")[0].match(/.{1,64}/g).join("\n")}\n-----END PUBLIC KEY-----`;
  assert.deepEqual(parseKeyRing(`${pem(a)}\n${pem(b)}`).fingerprints, [a.fingerprint, b.fingerprint]);
});

test("SEC-09: once a signer's pair is listed it wins over the Ed25519 key alone, and either form of the fingerprint revokes it", t => {
  t.mock.timers.enable({ apis: ["Date"], now: OLDER_SIGNATURE_ENDS - 1 }); // while the older signature still counts
  const a = key(), old = a.public.split(".")[0];
  const oneSignature = bundle(a); delete oneSignature.signature.pq;
  assert.equal(verifyWithRing(verifyBundle, oneSignature, parseKeyRing(old)).ok, true, "the pair isn't known yet");
  assert.equal(verifyWithRing(verifyBundle, bundle(a), parseKeyRing(old)).ok, true);
  for (const listed of [`${old},${a.public}`, `${a.public},${old}`]) {
    const ring = parseKeyRing(listed);
    assert.deepEqual(ring.fingerprints, [a.fullFingerprint]);
    assert.equal(verifyWithRing(verifyBundle, bundle(a), ring).ok, true);
    assert.equal(verifyWithRing(verifyBundle, oneSignature, ring).reason, "missing_quantum_safe_signature");
  }
  for (const fp of [a.fingerprint, a.fullFingerprint]) {
    const ring = parseKeyRing(a.public, fp);
    assert.deepEqual([ring.configured, [...ring.revoked]], [false, [a.fingerprint]]);
    assert.equal(verifyWithRing(verifyBundle, bundle(a), ring).reason, "key_revoked");
    assert.equal(verifyWithRing(verifyBundle, oneSignature, ring).reason, "key_revoked");
  }
});

test("during a rotation either key verifies; a revoked or unknown one doesn't", () => {
  const a = key(), b = key(), c = key(), d = key();
  const ring = parseKeyRing(`${a.public},${b.public},${c.public}`, c.fingerprint);
  assert.equal(verifyWithRing(verifyBundle, bundle(a), ring).ok, true);
  assert.equal(verifyWithRing(verifyBundle, bundle(b), ring).ok, true);
  assert.equal(verifyWithRing(verifyBundle, bundle(c), ring).reason, "key_revoked");
  assert.equal(verifyWithRing(verifyBundle, bundle(d), ring).reason, "wrong_key");
  const changed = bundle(c); changed.version = 2;
  assert.equal(verifyWithRing(verifyBundle, changed, ring).reason, "altered", "tampering is reported first");
});
