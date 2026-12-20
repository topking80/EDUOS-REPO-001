// DIST-LINKS 03: the signed federal district list file (src/federation/district-directory.js).
import test from "node:test";
import assert from "node:assert/strict";
import { bundleKeys, parsePublicKey } from "../src/federation/policy-bundle.js";
import { DIRECTORY_FORMAT, signDirectory, verifyDirectory } from "../src/federation/district-directory.js";
import { parseKeyRing, verifyWithRing } from "../src/federation/key-ring.js";

const keys = bundleKeys("a-test-signing-secret-that-is-long-enough-1");
const other = bundleKeys("another-test-signing-secret-long-enough-22");
const trusted = parsePublicKey(keys.public);
const body = (records = [{ nces_lea_id: "4702100", jurisdiction: "TN", name: "Knox County Schools", city: "Knoxville", website: "https://www.knoxschools.org/" }]) => ({
  format: DIRECTORY_FORMAT, issued_at: "2026-12-19T12:00:00Z",
  release: { id: "7b0c3f2e-1d2a-4c3b-9a8f-0123456789ab", reporting_year: "2024-2025", source_url: "https://nces.ed.gov/ccd/files.asp", source_sha256: "a".repeat(64) }, records });

test("a file signed by Master Control's key is accepted", () => {
  const v = verifyDirectory(signDirectory(body(), keys), trusted);
  assert.equal(v.ok, true);
  assert.equal(v.body.records[0].name, "Knox County Schools");
  assert.match(v.sha256, /^[0-9a-f]{64}$/);
});

test("a changed, re-keyed or wrong-format file is refused", () => {
  const signed = signDirectory(body(), keys);
  assert.equal(verifyDirectory({ ...signed, records: [{ ...signed.records[0], website: "https://evil.example/" }] }, trusted).reason, "altered");
  assert.equal(verifyDirectory(signDirectory(body(), other), trusted).reason, "wrong_key");
  assert.equal(verifyDirectory({ ...signed, format: "eduos-policy-bundle-1" }, trusted).reason, "not_a_district_directory");
  assert.equal(verifyDirectory({ ...signed, signature: { ...signed.signature, value: Buffer.alloc(64).toString("base64") } }, trusted).reason, "bad_signature");
  assert.throws(() => signDirectory({ ...body(), format: "x" }, keys), /not a district directory/);
});

test("a signed file with bad records is malformed", () => {
  const dup = { nces_lea_id: "4702100", jurisdiction: "TN", name: "Again" };
  for (const records of [[{ nces_lea_id: "12", jurisdiction: "TN", name: "Short id" }], [{ nces_lea_id: "4702100", jurisdiction: "ZZ", name: "Bad state" }],
    [{ nces_lea_id: "4702100", jurisdiction: "TN", name: " " }], [body().records[0], dup], "not a list"])
    assert.equal(verifyDirectory(signDirectory(body(records), keys), trusted).reason, "malformed");
  assert.equal(verifyDirectory(signDirectory({ ...body(), release: { ...body().release, source_url: "http://nces.ed.gov/" } }, keys), trusted).reason, "malformed");
});

test("works with the key ring and refuses a revoked key", () => {
  const signed = signDirectory(body(), keys);
  assert.equal(verifyWithRing(verifyDirectory, signed, parseKeyRing(`${other.public},${keys.public}`)).ok, true);
  assert.equal(verifyWithRing(verifyDirectory, signed, parseKeyRing(other.public, keys.fingerprint)).reason, "key_revoked");
});
