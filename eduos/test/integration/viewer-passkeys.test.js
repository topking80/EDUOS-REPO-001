// WATCH-01 slice 1b: viewer passkeys against real PostgreSQL as the runtime
// role. A viewer who just signed in with a provider adds a passkey, then signs
// in with it. Refusals: stale sign-ins, other viewers' challenges, replays,
// copied keys (counter), other origins, removed passkeys and disabled accounts.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/viewer-passkeys.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, startIdp, baseEnv, run, createDatabase, seed, startServer } from "./harness.js";
import { fakePasskey } from "../helpers/fake-passkey.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const ORIGIN = "http://localhost", RP = { rpId: "localhost", origin: ORIGIN };
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));

describe("WATCH-01 viewer passkeys", { skip }, () => {
  let db, district, google, server, admin;
  const call = async (method, p, { session, csrf, body, origin } = {}) => {
    const headers = {};
    if (session) headers.cookie = session;
    if (csrf) headers["x-csrf-token"] = csrf;
    if (origin) headers.origin = origin;
    if (body !== undefined) headers["content-type"] = "application/json";
    const r = await fetch(`${server.base}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, body: json ?? text, cookie: cookieOf(r, "eduos_session=") };
  };
  async function googleViewer(sub) {
    const start = await fetch(`${server.base}/auth/viewer/google/login`, { redirect: "manual" });
    const a = new URL(start.headers.get("location"));
    const code = crypto.randomBytes(12).toString("hex");
    google.codes.set(code, { sub, nonce: a.searchParams.get("nonce"), email: `${sub}@example.test`, email_verified: true, name: sub });
    const cb = await fetch(`${server.base}/auth/viewer/google/callback?code=${code}&state=${encodeURIComponent(a.searchParams.get("state"))}`,
      { redirect: "manual", headers: { cookie: cookieOf(start, "eduos_viewer_state_") } });
    const session = cookieOf(cb, "eduos_session=");
    const csrf = (await call("GET", "/api/csrf", { session })).body.csrfToken;
    return { session, csrf };
  }
  async function addPasskey(v, pk, name = "My phone") {
    const opts = await call("POST", "/api/viewer/passkeys/options", { ...v, body: {} });
    assert.equal(opts.status, 200, JSON.stringify(opts.body));
    return call("POST", "/api/viewer/passkeys", { ...v, body: { name, credential: pk.create(opts.body.data.challenge) } });
  }
  async function passkeySignIn(pk, options = {}, { origin = ORIGIN } = {}) {
    const opts = await call("POST", "/auth/viewer/passkey/options", { body: {} });
    assert.equal(opts.status, 200);
    return call("POST", "/auth/viewer/passkey", { origin, body: { credential: pk.get(opts.body.data.challenge, options) } });
  }

  before(async () => {
    db = await createDatabase();
    [district, google] = await Promise.all([startIdp(), startIdp()]);
    const env = baseEnv({ OIDC_ISSUER: district.issuer, EDUOS_APP_ROLE: db.names.app,
      VIEWER_GOOGLE_CLIENT_ID: "eduos-it", VIEWER_GOOGLE_CLIENT_SECRET: "g-secret", VIEWER_GOOGLE_ISSUER: google.issuer });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, district.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
  });
  after(async () => { await server?.stop(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.(); });

  it("a viewer adds a passkey after a provider sign-in and signs in with it", async () => {
    const v = await googleViewer("pk-gran");
    const opts = await call("POST", "/api/viewer/passkeys/options", { ...v, body: {} });
    assert.equal(opts.body.data.rp.id, "localhost");
    assert.equal(opts.body.data.attestation, "none");
    assert.equal(opts.body.data.authenticatorSelection.userVerification, "required");
    const pk = fakePasskey(RP);
    const added = await call("POST", "/api/viewer/passkeys", { ...v, body: { name: "Gran's phone", credential: pk.create(opts.body.data.challenge) } });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    const list = await call("GET", "/api/viewer/passkeys", v);
    assert.deepEqual(list.body.data.map(p => p.name), ["Gran's phone"]);

    const signed = await passkeySignIn(pk);
    assert.equal(signed.status, 200, JSON.stringify(signed.body));
    assert.ok(signed.cookie);
    const me = await call("GET", "/api/viewer/me", { session: signed.cookie });
    assert.deepEqual(me.body.data, { displayName: "pk-gran", email: "pk-gran@example.test", signedInWith: "Passkey" });
    // Still a viewer: no district route.
    assert.equal((await call("GET", "/api/students", { session: signed.cookie })).body.error, "district_context_required");
    // A passkey session can't add another passkey: that takes a fresh provider sign-in.
    const csrf = (await call("GET", "/api/csrf", { session: signed.cookie })).body.csrfToken;
    const again = await call("POST", "/api/viewer/passkeys/options", { session: signed.cookie, csrf, body: {} });
    assert.equal(again.status, 403); assert.equal(again.body.error, "recent_sign_in_required");
    assert.deepEqual((await admin.query(`SELECT e.action, e.provider FROM viewer_audit_events e JOIN viewer_identities i ON i.viewer_id = e.viewer_id
      WHERE i.oidc_subject = 'pk-gran' ORDER BY e.id`)).rows.map(r => `${r.action}:${r.provider}`),
      ["sign_up:google", "sign_in:google", "passkey_added:passkey", "sign_in:passkey"]);
  });

  it("SEC-09: offers quantum-safe passkeys first, and one registers and signs in", async () => {
    const v = await googleViewer("pk-quantum");
    const opts = await call("POST", "/api/viewer/passkeys/options", { ...v, body: {} });
    assert.deepEqual(opts.body.data.pubKeyCredParams.map(p => p.alg), [-49, -48, -7, -257]);
    const pk = fakePasskey({ ...RP, kind: "ml-dsa-65" });
    const added = await call("POST", "/api/viewer/passkeys", { ...v, body: { name: "Password manager", credential: pk.create(opts.body.data.challenge) } });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.equal((await passkeySignIn(pk)).status, 200);
    assert.deepEqual((await admin.query("SELECT alg, public_key->>'kty' AS kty FROM viewer_passkeys WHERE credential_id=$1", [pk.id])).rows, [{ alg: -49, kty: "AKP" }]);
  });

  it("refuses a replayed answer, a copied key's counter, another origin and a wrong user handle", async () => {
    const v = await googleViewer("pk-replay");
    const pk = fakePasskey(RP);
    assert.equal((await addPasskey(v, pk)).status, 201);
    const opts = await call("POST", "/auth/viewer/passkey/options", { body: {} });
    const answer = pk.get(opts.body.data.challenge);
    assert.equal((await call("POST", "/auth/viewer/passkey", { origin: ORIGIN, body: { credential: answer } })).status, 200);
    const replay = await call("POST", "/auth/viewer/passkey", { origin: ORIGIN, body: { credential: answer } });
    assert.equal(replay.status, 400); assert.equal(replay.body.error, "challenge_not_valid");
    const copied = await passkeySignIn(pk, { count: 1 });
    assert.equal(copied.status, 401, "the counter must go up");
    assert.equal((await passkeySignIn(pk, {}, { origin: "https://evil.example" })).status, 403);
    assert.equal((await passkeySignIn(pk, { origin: "https://evil.example" })).status, 401, "the browser's origin in the answer");
    assert.equal((await passkeySignIn(pk, { userHandle: "AAAAAAAAAAAAAAAAAAAAAA" })).status, 401);
    assert.equal((await passkeySignIn(fakePasskey(RP))).status, 401, "an unknown passkey");
  });

  it("a registration challenge is the viewer's own, needs a recent provider sign-in, and isn't a sign-in challenge", async () => {
    const a = await googleViewer("pk-a"), b = await googleViewer("pk-b");
    const pk = fakePasskey(RP);
    const aOpts = await call("POST", "/api/viewer/passkeys/options", { ...a, body: {} });
    const stolen = await call("POST", "/api/viewer/passkeys", { ...b, body: { name: "x", credential: pk.create(aOpts.body.data.challenge) } });
    assert.equal(stolen.status, 400); assert.equal(stolen.body.error, "challenge_not_valid");
    const signIn = await call("POST", "/auth/viewer/passkey/options", { body: {} });
    const wrongPurpose = await call("POST", "/api/viewer/passkeys", { ...a, body: { name: "x", credential: pk.create(signIn.body.data.challenge) } });
    assert.equal(wrongPurpose.status, 400);
    await admin.query(`UPDATE viewer_sessions s SET created_at = now() - interval '11 minutes' FROM viewer_identities i WHERE i.viewer_id = s.viewer_id AND i.oidc_subject = 'pk-a'`);
    const stale = await call("POST", "/api/viewer/passkeys/options", { ...a, body: {} });
    assert.equal(stale.status, 403); assert.equal(stale.body.error, "recent_sign_in_required");
    assert.equal((await call("POST", "/api/viewer/passkeys/options", { session: a.session, body: {} })).status, 403, "the CSRF token is checked");
  });

  it("a removed passkey and a disabled account don't sign in; nobody else can remove a viewer's passkey", async () => {
    const v = await googleViewer("pk-owner"), other = await googleViewer("pk-other");
    const pk = fakePasskey({ ...RP, kind: "rsa" }), pk2 = fakePasskey(RP);
    const id = (await addPasskey(v, pk)).body.data.id;
    assert.equal((await addPasskey(v, pk2, "Laptop")).status, 201);
    assert.equal((await call("POST", `/api/viewer/passkeys/${id}/remove`, { ...other, body: {} })).status, 404);
    assert.equal((await call("POST", `/api/viewer/passkeys/${id}/remove`, { ...v, body: {} })).status, 204);
    assert.equal((await passkeySignIn(pk)).status, 401);
    assert.deepEqual((await call("GET", "/api/viewer/passkeys", v)).body.data.map(p => p.name), ["Laptop"]);
    assert.equal((await passkeySignIn(pk2)).status, 200);
    await admin.query("UPDATE viewer_accounts a SET status = 'disabled' FROM viewer_identities i WHERE i.viewer_id = a.id AND i.oidc_subject = 'pk-owner'");
    assert.equal((await passkeySignIn(pk2)).status, 401);
    // The runtime role can't read passkeys or challenges directly.
    const app = new pg.Client(db.appUrl); await app.connect();
    try { for (const t of ["viewer_passkeys", "viewer_passkey_challenges"]) await assert.rejects(app.query(`SELECT 1 FROM ${t}`), /permission denied/); }
    finally { await app.end(); }
  });
});
