// SIGN-01 in the web app: each signing the server guards with a fresh sign-in
// sends the proof (verificationId). Without it the server answers 400 every time
// (audit 12 Dec: certify eligibility and permission slips could never succeed).
import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const app = fs.readFileSync("public/app/app.js", "utf8");

it("permission slips, eligibility attestations and wellbeing opt-ins go through withSigning", () => {
  for (const [kind, route] of [["permission_slip", "/api/permission-slips/"], ["eligibility_attestation", "/api/activities/${activity.id}/attestations"], ["wellbeing_consent", "/api/wellbeing/consent"]]) {
    const at = app.indexOf(`withSigning("${kind}"`);
    assert.ok(at > 0, `${kind} uses withSigning`);
    const call = app.slice(at, at + 400);
    assert.ok(call.includes(route) && call.includes("verificationId"), `${kind} sends verificationId to ${route}`);
  }
});

it("a family's yes to the athletic association and to MaxPreps or Hudl carries the proof; a no doesn't wait on one", () => {
  const assoc = app.slice(app.indexOf('withSigning("association_consent"'), app.indexOf('withSigning("association_consent"') + 300);
  assert.match(assoc, /share, verificationId/);
  const sharing = app.slice(app.indexOf('withSigning("athlete_sharing"'), app.indexOf('withSigning("athlete_sharing"') + 300);
  assert.match(sharing, /verifications: \{ \[sv\]: id \}/);
  assert.match(app, /api\.put\(url, \{ agreementId: a\.id, share \}\)/);
  assert.match(app, /api\.put\(url, \{ \[sv\]: false \}\)/);
});

it("a yes on the district sports slip carries the proof; a no doesn't wait on one", () => {
  const card = app.slice(app.indexOf("async function familySportsSlipCard"), app.indexOf("async function familySportsSlipCard") + 3000);
  assert.match(card, /if \(decision === "granted"\) await withSigning\("district_sports_slip", \{ slipId: s\.id, studentId: s\.studentId \}, "activities", verificationId => send\(\{ verificationId \}\)\);/);
  assert.match(card, /else await send\(\{\}\);/);
});

it("the signing helper asks for a verification that returns to the app", () => {
  assert.match(app, /api\.post\("\/api\/signing\/verifications", \{ kind, subject, next: "\/app\/" \}\)/);
});

it("boot keeps the returned proof in memory only and tidies the address", () => {
  assert.match(app, /const proof = qs\.get\("verification"\)/);
  assert.match(app, /state\.signProof = proof;/);
  assert.doesNotMatch(app, /localStorage/);
});

it("the attestation uses the api helper, so it always carries a CSRF token", () => {
  assert.doesNotMatch(app, /fetch\(`\/api\/activities\/\$\{activity\.id\}\/attestations`, \{ method: "POST"/);
});
