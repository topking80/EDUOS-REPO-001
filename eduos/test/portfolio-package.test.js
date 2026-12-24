// TEACH-05: a teacher's package is hashed and signed; any change is caught.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FORMAT, signingKeys, seal, check, itemText, toFile, fromFile, olderSignatureEnded } from "../src/portfolio-package.js";
import OLDER from "./fixtures/sec-09-older-files.json" with { type: "json" };

const manifest = () => ({ format: FORMAT, owner: { name: "Teacher S1" }, issuedBy: { district: "D1" }, issuedAt: "2026-11-23T15:00:00.000Z",
  items: [{ kind: "lesson", title: "Halves", body: { objective: "Show halves", content: "Fold." }, approval: null, rights: null, schoolKeepsCopy: true }], licenses: [], excluded: [] });

test("sealed and checked, signed with a key derived from the secret", () => {
  const keys = signingKeys("s".repeat(40));
  assert.equal(signingKeys("s".repeat(40)).public, keys.public, "the same secret gives the same key");
  const s = seal(manifest(), keys);
  assert.deepEqual(check(manifest(), s), { ok: true, signed: true, quantumSafe: true });
  const changed = manifest(); changed.items[0].body.content = "Fold twice.";
  assert.equal(check(changed, s).ok, false, "a changed lesson fails");
  assert.equal(check(manifest(), { ...s, publicKey: signingKeys("t".repeat(40)).public }).ok, false, "another key fails");
  assert.equal(check({ ...manifest(), format: "X" }, s).ok, false);
});

test("SEC-09: both signatures must pass, and neither can be left out", () => {
  const s = seal(manifest(), signingKeys("s".repeat(40))), [sig, pqSig] = s.signature.split("."), [pub, pqPub] = s.publicKey.split(".");
  const ok = (signature, publicKey) => check(manifest(), { ...s, signature, publicKey }).ok;
  const later = seal({ ...manifest(), issuedAt: "2027-01-01T00:00:00.000Z" }, signingKeys("s".repeat(40))).signature.split(".");
  assert.equal(ok(sig, s.publicKey), false); assert.equal(ok(s.signature, pub), false);
  assert.equal(ok(`${sig}.${later[1]}`, s.publicKey), false); assert.equal(ok(`${later[0]}.${pqSig}`, s.publicKey), false);
  assert.equal(ok(pqSig, pqPub), false); assert.equal(ok(`${sig}.`, `${pub}.`), false);
});

test("SEC-09: a package survives its file, an older EduOS can read it, and an older package still checks out", () => {
  const p = { manifest: manifest(), ...seal(manifest(), signingKeys("s".repeat(40))) }, f = toFile(p);
  assert.deepEqual(fromFile(JSON.parse(JSON.stringify(f))), p);
  assert.ok(!f.signature.includes(".") && !f.publicKey.includes("."), "what an older EduOS reads is the Ed25519 half alone");
  assert.equal(check(manifest(), fromFile({ ...f, pq: { signature: f.pq.signature } })).ok, false);
  const unsigned = { manifest: manifest(), ...seal(manifest(), null) };
  assert.deepEqual(fromFile(toFile(unsigned)), unsigned);
  assert.deepEqual(check(OLDER.manifest, fromFile({ manifest: OLDER.manifest, ...OLDER.seal })), { ok: true, signed: true, quantumSafe: false });
});

test("unsigned when the deployment has no key; short secrets are refused", () => {
  const s = seal(manifest(), null);
  assert.equal(s.signature, null);
  assert.deepEqual(check(manifest(), s), { ok: true, signed: false });
  assert.throws(() => signingKeys("short"), /32 characters/);
  assert.throws(() => seal({ format: "nope" }, null));
});

test("item text covers what a student's name could be in", () => {
  assert.match(itemText({ kind: "unit", title: "U", body: { summary: "S", lessons: [{ title: "L", objective: "O", content: "Alice's turn" }] } }), /Alice/);
  assert.match(itemText({ kind: "coaching_plan", title: "P", body: { items: [{ title: "Drill", description: "Bob in goal" }] } }), /Bob/);
});

test("SEC-09: after 31 December 2027 a package from outside with only the older signature is refused; signed both ways or unsigned isn't affected", t => {
  const older = check(OLDER.manifest, OLDER.seal), both = check(manifest(), seal(manifest(), signingKeys("s".repeat(40)))), unsigned = check(manifest(), seal(manifest(), null));
  assert.deepEqual([older, both, unsigned].map(v => v.ok), [true, true, true]);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-12-31T23:59:59-08:00") });
  assert.deepEqual([older, both, unsigned].map(olderSignatureEnded), [false, false, false]);
  t.mock.timers.setTime(Date.parse("2028-01-01T12:00:00Z"));
  assert.deepEqual([older, both, unsigned].map(olderSignatureEnded), [true, false, false]);
});
