// TC-06: transfer packages are signed; any change is caught (pure).
import { test } from "node:test";
import assert from "node:assert/strict";
import { transferKeys, signTransfer, verifyTransfer, readTransfer, TRANSFER_FORMAT } from "../src/history-transfer.js";

import OLDER from "./fixtures/sec-09-older-files.json" with { type: "json" };
import { OLDER_SIGNATURE_ENDS } from "../src/federation/policy-bundle.js";

const keys = transferKeys("a-test-only-transfer-secret-of-at-least-32-chars");
const body = () => ({ format: TRANSFER_FORMAT, packageId: "p1", createdAt: "2026-11-24T12:00:00.000Z", student: { name: "Alice A" },
  items: [{ sourceEntryId: "e1", kind: "official_record", title: "Report card", body: "Reading: strong" }] });
test("a signed package verifies, and names its signer's fingerprint", () => {
  const pkg = signTransfer(body(), keys);
  const v = verifyTransfer(JSON.parse(JSON.stringify(pkg)));
  assert.equal(v.ok, true); assert.equal(v.fingerprint, keys.fingerprint); assert.equal(v.body.items[0].title, "Report card");
  assert.equal(transferKeys("a-test-only-transfer-secret-of-at-least-32-chars").fingerprint, keys.fingerprint, "the same secret, the same key");
});
test("changing anything, swapping the key, or dropping the signature is caught", () => {
  const pkg = signTransfer(body(), keys);
  const changed = structuredClone(pkg); changed.items[0].body = "Reading: needs work";
  assert.equal(verifyTransfer(changed).reason, "altered");
  const other = transferKeys("another-test-only-secret-that-is-32-chars-long!");
  const swapped = structuredClone(pkg); [swapped.signature.publicKey] = other.signer.public.split("."); swapped.signature.keyFingerprint = other.olderFingerprint;
  assert.equal(verifyTransfer(swapped).reason, "bad_signature");
  const resigned = signTransfer({ ...body(), items: [] }, other);
  assert.equal(verifyTransfer(resigned).ok, true, "a different signer is valid but has a different fingerprint");
  assert.notEqual(verifyTransfer(resigned).fingerprint, keys.fingerprint);
  const { signature, ...unsigned } = pkg;
  assert.equal(verifyTransfer(unsigned).reason, "not_a_transfer_package");
  assert.throws(() => signTransfer(body(), null), /transfer_signing_not_configured/);
  assert.throws(() => transferKeys("short"), /at least 32/);
});
test("SEC-09: the fingerprint people compare covers both keys, so no half can be swapped or dropped unnoticed", t => {
  t.mock.timers.enable({ apis: ["Date"], now: OLDER_SIGNATURE_ENDS - 1 }); // while the older signature still counts
  const pkg = signTransfer(body(), keys), v = verifyTransfer(pkg);
  assert.deepEqual([v.quantumSafe, v.keyId], [true, keys.olderFingerprint]);
  assert.match(keys.fingerprint, /^[0-9a-f]{32}$/); assert.notEqual(keys.fingerprint, keys.olderFingerprint);
  // Someone who has broken Ed25519 signs with the district's own Ed25519 key and a new ML-DSA-65 key.
  const other = transferKeys("another-test-only-secret-that-is-32-chars-long!");
  const [ed] = keys.signer.public.split("."), [, theirs] = other.signer.public.split(".");
  const forged = verifyTransfer(signTransfer(body(), { signer: { ...keys.signer, public: `${ed}.${theirs}`, pq: other.signer.pq } }));
  assert.equal(forged.ok, true); assert.notEqual(forged.fingerprint, keys.fingerprint, "the office on the phone hears a different number");
  // Or leaves the second signature out.
  const stripped = structuredClone(pkg); delete stripped.signature.pq;
  assert.deepEqual([verifyTransfer(stripped).ok, verifyTransfer(stripped).quantumSafe, verifyTransfer(stripped).fingerprint], [true, false, keys.olderFingerprint]);
  const wrong = structuredClone(pkg); wrong.signature.pq.value = signTransfer({ ...body(), items: [] }, keys).signature.pq.value;
  assert.equal(verifyTransfer(wrong).reason, "bad_signature");
  assert.equal(verifyTransfer({ ...pkg, signature: { ...pkg.signature, pq: {} } }).reason, "malformed");
});
test("SEC-09: a file signed before still opens, marked as the older kind", t => {
  t.mock.timers.enable({ apis: ["Date"], now: OLDER_SIGNATURE_ENDS - 1 }); // while the older signature still counts
  const v = verifyTransfer(OLDER.transfer);
  assert.deepEqual([v.ok, v.quantumSafe, v.fingerprint], [true, false, "93b0b5d5bc6358423bdcc19f71686bd7"]);
  const { signature, ...old } = OLDER.transfer, now = signTransfer(old, transferKeys("sec-09-fixed-test-secret-not-used-anywhere")).signature;
  const { pq, ...rest } = now;
  assert.deepEqual(rest, signature, "what an older EduOS reads hasn't changed");
});
test("the receiving side reads a package into items ready to add; anything off-format is refused whole", () => {
  const good = { format: TRANSFER_FORMAT, packageId: "p1", createdAt: "2026-11-24T12:00:00.000Z",
    source: { districtId: "d-1", districtName: "Old District", schoolName: "Elm School" }, receiving: { name: "New District" },
    basis: { kind: "enrollment_request", note: "Request dated Nov 20" }, includes: { records: true, familyItems: false },
    student: { name: "Alice A", localStudentNumber: "S1-A", gradeLevel: "3" },
    items: [{ sourceEntryId: "e1", revision: 2, type: "event", kind: "official_record", title: " Report card ", body: "Reading: strong",
      occurredAt: "2026-05-01T00:00:00Z", schoolYear: "2025-26", source: "school", audience: "school", author: "Ms. Ray",
      photos: [{ description: "Alice holding the certificate", caption: "Spring" }] }] };
  const r = readTransfer(good);
  assert.equal(r.ok, true);
  assert.deepEqual(r.meta, { packageId: "p1", packagedAt: "2026-11-24T12:00:00.000Z", sourceDistrictId: "d-1", sourceDistrictName: "Old District",
    sourceSchoolName: "Elm School", addressedTo: "New District", basis: "enrollment_request", basisNote: "Request dated Nov 20", includesFamily: false,
    studentName: "Alice A", studentNumber: "S1-A", studentGrade: "3" });
  assert.equal(r.items[0].title, "Report card");
  assert.equal(r.items[0].body, "Reading: strong\n\nPhotos (not transferred): Alice holding the certificate: Spring", "what the photos showed stays with the item");
  assert.equal(r.items[0].audience, "school"); assert.equal(r.items[0].author, "Ms. Ray");
  const bad = f => { const b = structuredClone(good); f(b); return readTransfer(b).reason; };
  assert.equal(bad(b => { b.items[0].kind = "grade_change"; }), "malformed");
  assert.equal(bad(b => { b.items[0].type = "transcript"; }), "malformed");
  assert.equal(bad(b => { b.items[0].title = "x".repeat(181); }), "malformed");
  assert.equal(bad(b => { b.items[0].occurredAt = "soon"; }), "malformed");
  assert.equal(bad(b => { b.items[0].kind = "family_memory"; }), "malformed", "family items only when the family agreed");
  assert.equal(bad(b => { delete b.student; }), "malformed");
  assert.equal(bad(b => { b.items = {}; }), "malformed");
  const odd = structuredClone(good); odd.items[0].source = "hacker"; odd.items[0].audience = "everyone";
  assert.deepEqual([readTransfer(odd).items[0].source, readTransfer(odd).items[0].audience], ["other", null]);
});

test("SEC-09: after 31 December 2027 a history file signed only the older way is refused", t => {
  t.mock.timers.enable({ apis: ["Date"], now: OLDER_SIGNATURE_ENDS });
  assert.equal(verifyTransfer(OLDER.transfer).reason, "older_signature_ended");
  assert.equal(verifyTransfer(signTransfer(body(), keys)).ok, true);
});
