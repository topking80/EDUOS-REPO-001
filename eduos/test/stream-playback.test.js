// WATCH-01 slice 6: Mux signed playback addresses (src/stream-playback.js).
// A key pair made here stands in for the district's Mux URL signing key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";

process.env.DATABASE_URL ||= "postgresql://u@127.0.0.1:1/db";
process.env.PUBLIC_ORIGIN ||= "http://localhost";
process.env.OIDC_ISSUER ||= "https://idp.example.test";
process.env.OIDC_CLIENT_ID ||= "eduos-test";
process.env.OIDC_CLIENT_SECRET ||= "test-secret";
process.env.OIDC_REDIRECT_URI ||= "http://localhost/auth/callback";
const { muxPlayback } = await import("../src/stream-playback.js");

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pkcs1 = privateKey.export({ type: "pkcs1", format: "pem" });
const expiresAt = new Date(Math.floor(Date.now() / 1000) * 1000 + 900_000).toISOString();
const decode = part => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

test("signs Mux's playback token: RS256, the playback ID, the video audience, the key ID and the stream token's expiry", () => {
  const p = muxPlayback({ playbackId: "abc123XYZ", signingKeyId: "key-1", signingPrivateKey: Buffer.from(pkcs1).toString("base64") }, expiresAt);
  const url = new URL(p.hlsUrl);
  assert.equal(`${url.origin}${url.pathname}`, "https://stream.mux.com/abc123XYZ.m3u8");
  assert.deepEqual([...url.searchParams.keys()], ["token"]);
  const [h, c, sig] = url.searchParams.get("token").split(".");
  assert.deepEqual(decode(h), { alg: "RS256", typ: "JWT" });
  assert.deepEqual(decode(c), { sub: "abc123XYZ", aud: "v", exp: Date.parse(expiresAt) / 1000, kid: "key-1" },
    "the service learns the playback ID and an expiry, nothing about the viewer, the school or any student");
  assert.ok(verify("sha256", Buffer.from(`${h}.${c}`), publicKey, Buffer.from(sig, "base64url")));
  assert.deepEqual([p.provider, p.expiresAt], ["mux", expiresAt]);
});

test("takes the key as Mux gives it (base64 PEM) or as PEM text, PKCS#1 or PKCS#8", () => {
  const pkcs8 = privateKey.export({ type: "pkcs8", format: "pem" });
  for (const k of [pkcs1, pkcs8, Buffer.from(pkcs8).toString("base64")]) {
    const token = new URL(muxPlayback({ playbackId: "p1", signingKeyId: "k", signingPrivateKey: k }, expiresAt).hlsUrl).searchParams.get("token");
    const [h, c, sig] = token.split(".");
    assert.ok(verify("sha256", Buffer.from(`${h}.${c}`), publicKey, Buffer.from(sig, "base64url")));
  }
  assert.throws(() => muxPlayback({ playbackId: "p1", signingKeyId: "k", signingPrivateKey: Buffer.from("not a key").toString("base64") }, expiresAt), "a key that isn't one throws");
});
