// WATCH-01 slice 5 (db/352): a viewer signs in to the phone app, against real
// PostgreSQL as the runtime role. The app opens the system browser with its
// own PKCE challenge and a registered redirect; the server hands back a
// single-use code; the app redeems it with its verifier for a bearer viewer
// session. Refusals first: an unregistered redirect, a wrong verifier, a
// replayed or expired code, and a server with phone sign-in off.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/viewer-native.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, startIdp, baseEnv, run, createDatabase, seed, startServer, login } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const APP_REDIRECT = "org.eduos.app:/oauth2redirect";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const pkce = () => { const verifier = crypto.randomBytes(48).toString("base64url"); return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") }; };

describe("WATCH-01 viewer sign-in on the phone", { skip }, () => {
  let db, district, google, server, admin, env;

  async function nativeSignIn(sub, challenge, { redirect = APP_REDIRECT } = {}) {
    const q = new URLSearchParams({ next: "native", app_challenge: challenge, app_redirect: redirect });
    const start = await fetch(`${server.base}/auth/viewer/google/login?${q}`, { redirect: "manual" });
    if (start.status !== 302) return { status: start.status, text: await start.text() };
    const a = new URL(start.headers.get("location"));
    const code = crypto.randomBytes(12).toString("hex");
    google.codes.set(code, { sub, nonce: a.searchParams.get("nonce"), email: `${sub}@example.test`, email_verified: true, name: "Gran" });
    const cb = await fetch(`${server.base}/auth/viewer/google/callback?code=${code}&state=${encodeURIComponent(a.searchParams.get("state"))}`,
      { redirect: "manual", headers: { cookie: cookieOf(start, "eduos_viewer_state_") } });
    return { status: cb.status, location: cb.headers.get("location"), cookie: cookieOf(cb, "eduos_session=") };
  }
  const redeem = (code, verifier) => fetch(`${server.base}/auth/viewer/native/token`, { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ code, code_verifier: verifier }) }).then(async r => ({ status: r.status, body: await r.json() }));
  const bearer = (token, csrf) => async (method, p, body) => {
    const headers = { authorization: `Bearer ${token}`, ...(csrf ? { "x-csrf-token": csrf } : {}), ...(body ? { "content-type": "application/json" } : {}) };
    const r = await fetch(`${server.base}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, body: json ?? text };
  };

  before(async () => {
    db = await createDatabase();
    [district, google] = await Promise.all([startIdp(), startIdp()]);
    env = baseEnv({ OIDC_ISSUER: district.issuer, EDUOS_APP_ROLE: db.names.app, NATIVE_APP_REDIRECT_URIS: APP_REDIRECT,
      VIEWER_GOOGLE_CLIENT_ID: "eduos-it", VIEWER_GOOGLE_CLIENT_SECRET: "g-secret", VIEWER_GOOGLE_ISSUER: google.issuer });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, district.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
  });
  after(async () => { await server?.stop(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.(); });

  it("refuses an unregistered redirect, a wrong verifier, a replayed code and an expired one", async () => {
    const { challenge, verifier } = pkce();
    const bad = await nativeSignIn("nat-refuse", challenge, { redirect: "evil.app:/cb" });
    assert.equal(bad.status, 400, "an unregistered app redirect never starts a sign-in");
    assert.equal((await nativeSignIn("nat-refuse", "short")).status, 400, "a malformed challenge is refused");

    const r = await nativeSignIn("nat-refuse", challenge);
    assert.equal(r.status, 303); assert.equal(r.cookie, undefined, "a phone sign-in sets no browser session");
    const back = new URL(r.location);
    assert.equal(`${back.protocol}${back.pathname}`, APP_REDIRECT);
    const code = back.searchParams.get("code");
    assert.equal((await redeem(code, pkce().verifier)).body.error, "invalid_grant", "another verifier is refused");
    assert.equal((await redeem(code, verifier)).body.error, "invalid_grant", "and the code is gone after one try");
    assert.equal((await redeem("x", "short")).status, 400);

    const late = pkce(), r2 = await nativeSignIn("nat-refuse", late.challenge);
    await admin.query("UPDATE viewer_native_handoffs SET expires_at = now() - interval '1 second'");
    assert.equal((await redeem(new URL(r2.location).searchParams.get("code"), late.verifier)).body.error, "invalid_grant", "an expired code is refused");
    assert.equal(Number((await admin.query("SELECT count(*) FROM viewer_sessions")).rows[0].count), 0, "no session was made");
  });

  it("a redeemed code gives a bearer viewer session that reaches only the viewer routes and signs out", async () => {
    const { challenge, verifier } = pkce();
    const r = await nativeSignIn("nat-gran", challenge);
    const t = await redeem(new URL(r.location).searchParams.get("code"), verifier);
    assert.equal(t.status, 200, JSON.stringify(t.body));
    assert.equal(t.body.tokenType, "Bearer"); assert.equal(t.body.kind, "viewer"); assert.ok(t.body.csrfToken);
    const as = bearer(t.body.sessionToken, t.body.csrfToken);
    const me = await as("GET", "/api/viewer/me");
    assert.equal(me.status, 200); assert.equal(me.body.data.displayName, "Gran"); assert.equal(me.body.data.signedInWith, "Google");
    assert.equal((await as("GET", "/api/viewer/events")).status, 200);
    assert.equal((await as("GET", "/api/students")).status, 403, "a viewer's phone session reaches no district route");
    assert.equal((await bearer(t.body.sessionToken)("POST", "/api/viewer/passes", { ticketTypeId: crypto.randomUUID(), idempotencyKey: "k".repeat(20) })).body.error,
      "csrf_validation_failed", "writes need the session's CSRF token");
    const audit = (await admin.query("SELECT array_agg(e.action ORDER BY e.id) AS a FROM viewer_audit_events e JOIN viewer_accounts v ON v.id=e.viewer_id WHERE v.email='nat-gran@example.test'")).rows[0].a;
    assert.deepEqual(audit, ["sign_up", "sign_in"]);
    assert.equal((await as("POST", "/auth/logout")).status, 204);
    assert.equal((await as("GET", "/api/viewer/me")).status, 401, "signed out");

    // A district session can't redeem a viewer code into anything else: the district exchange doesn't know it.
    const again = pkce(), r2 = await nativeSignIn("nat-gran", again.challenge);
    const d = await fetch(`${server.base}/auth/native/token`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: new URL(r2.location).searchParams.get("code"), code_verifier: again.verifier }) });
    assert.equal(d.status, 400, "a viewer handoff is not a district handoff");
  });

  it("a browser sign-in is unchanged, and a district user still signs in", async () => {
    const start = await fetch(`${server.base}/auth/viewer/google/login`, { redirect: "manual" });
    assert.equal(start.status, 302);
    assert.ok(await login(server.base, district, "p1", { email_verified: true }));
  });
});

describe("WATCH-01 viewer phone sign-in with NATIVE_APP_REDIRECT_URIS unset", { skip }, () => {
  let db, district, google, server;
  before(async () => {
    db = await createDatabase();
    [district, google] = await Promise.all([startIdp(), startIdp()]);
    const env = baseEnv({ OIDC_ISSUER: district.issuer, EDUOS_APP_ROLE: db.names.app,
      VIEWER_GOOGLE_CLIENT_ID: "eduos-it", VIEWER_GOOGLE_CLIENT_SECRET: "g-secret", VIEWER_GOOGLE_ISSUER: google.issuer });
    assert.equal((await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl })).code, 0);
    await seed(db.adminUrl, district.issuer);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
  });
  after(async () => { await server?.stop(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.(); });

  it("refuses to start or redeem a phone sign-in", async () => {
    const q = new URLSearchParams({ next: "native", app_challenge: pkce().challenge, app_redirect: APP_REDIRECT });
    assert.equal((await fetch(`${server.base}/auth/viewer/google/login?${q}`, { redirect: "manual" })).status, 400);
    const r = await fetch(`${server.base}/auth/viewer/native/token`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "c".repeat(43), code_verifier: pkce().verifier }) });
    assert.equal(r.status, 404);
  });
});
