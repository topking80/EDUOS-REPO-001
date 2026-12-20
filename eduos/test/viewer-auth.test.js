// WATCH-01 slice 1: viewer sign-in settings and the pieces of the provider
// answer EduOS keeps (no database; test/integration/viewer-accounts.test.js
// covers the sign-in itself).
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

Object.assign(process.env, { DATABASE_URL: "postgresql://eduos_app:s3cret-pw@127.0.0.1:1/eduos", PUBLIC_ORIGIN: "http://localhost:8080",
  OIDC_ISSUER: "http://idp.test", OIDC_CLIENT_ID: "x", OIDC_CLIENT_SECRET: "x", OIDC_REDIRECT_URI: "http://localhost:8080/auth/callback" });
const { parseViewerProviders } = await import("../src/config.js");
const { viewerEmail, viewerDisplayName, viewerProviderList, appleClientSecret } = await import("../src/viewer-auth.js");

const APPLE = { VIEWER_APPLE_CLIENT_ID: "org.example.watch", VIEWER_APPLE_TEAM_ID: "TEAM123456", VIEWER_APPLE_KEY_ID: "KEY1234567", VIEWER_APPLE_PRIVATE_KEY_FILE: "/k.p8" };

test("no provider is on until its client ID is set; each needs its secret", () => {
  assert.deepEqual(parseViewerProviders({}, "https://eduos.example"), {});
  assert.throws(() => parseViewerProviders({ VIEWER_GOOGLE_CLIENT_ID: "g" }), /VIEWER_GOOGLE_CLIENT_SECRET/);
  assert.throws(() => parseViewerProviders({ VIEWER_APPLE_CLIENT_ID: "a" }), /VIEWER_APPLE_TEAM_ID/);
  assert.throws(() => parseViewerProviders({ VIEWER_MICROSOFT_CLIENT_ID: "m", VIEWER_MICROSOFT_CLIENT_SECRET: "s", VIEWER_MICROSOFT_EMAIL_VERIFICATION: "any" }), /claim, entra or trusted/);
});

test("defaults: each provider's own issuer, Microsoft personal accounts, a callback on this origin", () => {
  const p = parseViewerProviders({ VIEWER_GOOGLE_CLIENT_ID: "g", VIEWER_GOOGLE_CLIENT_SECRET: "gs", VIEWER_MICROSOFT_CLIENT_ID: "m",
    VIEWER_MICROSOFT_CLIENT_SECRET: "ms", ...APPLE }, "https://eduos.example/");
  assert.equal(p.google.issuer, "https://accounts.google.com");
  assert.equal(p.google.redirectUri, "https://eduos.example/auth/viewer/google/callback");
  assert.equal(p.microsoft.issuer, "https://login.microsoftonline.com/9188040d-6c67-4c5b-b053-a3673ad5f6ad/v2.0");
  assert.equal(p.microsoft.emailVerification, "entra");
  assert.equal(p.apple.issuer, "https://appleid.apple.com");
  assert.equal(p.apple.clientSecret, undefined);
  assert.deepEqual(viewerProviderList(p).map(x => x.label), ["Google", "Microsoft", "Apple"]);
});

test("production refuses a provider reached without HTTPS", () => {
  assert.throws(() => parseViewerProviders({ VIEWER_GOOGLE_CLIENT_ID: "g", VIEWER_GOOGLE_CLIENT_SECRET: "s", VIEWER_GOOGLE_ISSUER: "http://idp.local" },
    "https://eduos.example", "production"), /HTTPS in production/);
});

test("the email counts only when the provider vouches for it", () => {
  const claim = { emailVerification: "claim" }, entra = { emailVerification: "entra" };
  assert.equal(viewerEmail({ email: "A@B.test", email_verified: true }, claim), "a@b.test");
  assert.equal(viewerEmail({ email: "a@b.test", email_verified: "true" }, claim), "a@b.test", "Apple sends a string");
  assert.equal(viewerEmail({ email: "a@b.test", email_verified: "false" }, claim), null);
  assert.equal(viewerEmail({ email: "a@b.test" }, claim), null);
  assert.equal(viewerEmail({ email: "a@b.test" }, entra), null);
  assert.equal(viewerEmail({ email: "a@b.test", xms_edov: true }, entra), "a@b.test");
  assert.equal(viewerEmail({ email: "not an email", email_verified: true }, claim), null);
});

test("the name: the claim, else Apple's posted name, else the email's first part; control characters dropped", () => {
  assert.equal(viewerDisplayName({ name: " Grace\u0007  Gran " }, undefined, "g@x.test"), "Grace Gran");
  assert.equal(viewerDisplayName({}, JSON.stringify({ name: { firstName: "Alex", lastName: "Alum" } }), "a@x.test"), "Alex Alum");
  assert.equal(viewerDisplayName({}, "{not json", "pat@x.test"), "pat");
  assert.equal(viewerDisplayName({ name: "x".repeat(300) }, undefined, "p@x.test").length, 120);
});

test("Apple's client secret: an ES256 JWT from the team to Apple, for this client, five minutes long", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "apple-"));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  writeFileSync(path.join(dir, "k.p8"), privateKey.export({ type: "pkcs8", format: "pem" }));
  const p = parseViewerProviders({ ...APPLE, VIEWER_APPLE_PRIVATE_KEY_FILE: path.join(dir, "k.p8") }, "https://eduos.example").apple;
  const jwt = await appleClientSecret(p, 1_800_000_000);
  const { jwtVerify } = await import("jose");
  const { payload, protectedHeader } = await jwtVerify(jwt, publicKey, { currentDate: new Date(1_800_000_100_000) });
  assert.deepEqual(protectedHeader, { alg: "ES256", kid: "KEY1234567" });
  assert.deepEqual(payload, { iss: "TEAM123456", sub: "org.example.watch", aud: "https://appleid.apple.com", iat: 1_800_000_000, exp: 1_800_000_300 });
});
