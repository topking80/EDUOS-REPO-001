// WATCH-01 slice 1: viewer accounts (people outside every district) sign up
// and sign in with Google, Apple or Microsoft, against real PostgreSQL as the
// runtime role, with one mock provider per sign-in option. Negative cases
// first: a viewer reaches no district, family or private-school route, and no
// district session reaches the viewer routes.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/viewer-accounts.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { PG_URL, startIdp, baseEnv, run, createDatabase, seed, startServer, login } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));

describe("WATCH-01 viewer accounts", { skip }, () => {
  let db, district, google, microsoft, apple, server, admin;

  // One viewer round trip: /auth/viewer/:p/login -> provider -> callback (GET, or Apple's form POST).
  async function viewerSignIn(provider, idp, claims, { stateFrom = provider, keepCookie = true, user, previous } = {}) {
    const start = await fetch(`${server.base}/auth/viewer/${stateFrom}/login`, { redirect: "manual" });
    assert.equal(start.status, 302, await start.text());
    const authorize = new URL(start.headers.get("location"));
    const state = authorize.searchParams.get("state"), nonce = authorize.searchParams.get("nonce");
    const code = crypto.randomBytes(12).toString("hex");
    idp.codes.set(code, { nonce, ...claims });
    const cookie = [keepCookie ? cookieOf(start, "eduos_viewer_state_") : null, previous].filter(Boolean).join("; ");
    const cb = provider === "apple"
      ? await fetch(`${server.base}/auth/viewer/apple/callback`, { method: "POST", redirect: "manual",
          headers: { "content-type": "application/x-www-form-urlencoded", cookie }, body: new URLSearchParams({ code, state, ...(user ? { user } : {}) }) })
      : await fetch(`${server.base}/auth/viewer/${provider}/callback?code=${code}&state=${encodeURIComponent(state)}`, { redirect: "manual", headers: { cookie } });
    const session = cookieOf(cb, "eduos_session=");
    let csrf = null;
    if (session) csrf = (await (await fetch(`${server.base}/api/csrf`, { headers: { cookie: session } })).json()).csrfToken;
    return { authorize, state, code, status: cb.status, location: cb.headers.get("location"), session, csrf, text: cb.status === 303 ? "" : await cb.text() };
  }
  const as = (session, csrf) => async (method, p, body) => {
    const headers = { cookie: session };
    if (csrf) headers["x-csrf-token"] = csrf;
    if (body !== undefined) headers["content-type"] = "application/json";
    const r = await fetch(`${server.base}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, body: json ?? text };
  };
  const count = async (sql, params = []) => Number((await admin.query(sql, params)).rows[0].n);

  before(async () => {
    db = await createDatabase();
    [district, google, microsoft, apple] = await Promise.all([startIdp(), startIdp(), startIdp(), startIdp()]);
    const dir = mkdtempSync(path.join(tmpdir(), "viewer-apple-"));
    const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    writeFileSync(path.join(dir, "key.p8"), privateKey.export({ type: "pkcs8", format: "pem" }));
    const env = baseEnv({ OIDC_ISSUER: district.issuer, EDUOS_APP_ROLE: db.names.app,
      VIEWER_GOOGLE_CLIENT_ID: "eduos-it", VIEWER_GOOGLE_CLIENT_SECRET: "g-secret", VIEWER_GOOGLE_ISSUER: google.issuer,
      VIEWER_MICROSOFT_CLIENT_ID: "eduos-it", VIEWER_MICROSOFT_CLIENT_SECRET: "m-secret", VIEWER_MICROSOFT_ISSUER: microsoft.issuer,
      VIEWER_APPLE_CLIENT_ID: "eduos-it", VIEWER_APPLE_TEAM_ID: "TEAM123456", VIEWER_APPLE_KEY_ID: "KEY1234567",
      VIEWER_APPLE_PRIVATE_KEY_FILE: path.join(dir, "key.p8"), VIEWER_APPLE_ISSUER: apple.issuer });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, district.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
  });
  after(async () => {
    await server?.stop(); await admin?.end();
    await Promise.all([district, google, microsoft, apple].map(i => i?.close()));
    await db?.drop?.();
  });

  it("lists the sign-in options that are on, without a session", async () => {
    const r = await as("")("GET", "/api/viewer/providers");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data.map(p => p.id).sort(), ["apple", "google", "microsoft"]);
    assert.equal((await fetch(`${server.base}/auth/viewer/yahoo/login`, { redirect: "manual" })).status, 404);
  });

  it("a new person signs up with Google: a viewer account and nothing in any district", async () => {
    const users = await count("SELECT count(*) n FROM users"), memberships = await count("SELECT count(*) n FROM memberships");
    const r = await viewerSignIn("google", google, { sub: "g-gran", email: "Gran@Example.test", email_verified: true, name: "Grace Gran" });
    assert.equal(`${r.authorize.origin}${r.authorize.pathname}`, `${google.issuer}/authorize`);
    assert.equal(r.authorize.searchParams.get("redirect_uri"), "http://localhost/auth/viewer/google/callback");
    assert.equal(r.authorize.searchParams.get("code_challenge_method"), "S256");
    assert.equal(r.authorize.searchParams.get("prompt"), "select_account");
    assert.equal(r.status, 303, r.text);
    assert.equal(r.location, "/watch/");
    assert.ok(r.session && r.csrf);
    const me = await as(r.session)("GET", "/api/viewer/me");
    assert.equal(me.status, 200);
    assert.deepEqual(me.body.data, { displayName: "Grace Gran", email: "gran@example.test", signedInWith: "Google" });
    // No district account, role or session was created for the viewer.
    assert.equal(await count("SELECT count(*) n FROM users"), users);
    assert.equal(await count("SELECT count(*) n FROM memberships"), memberships);
    assert.equal(await count("SELECT count(*) n FROM sessions s JOIN viewer_sessions v ON v.token_hash = s.token_hash"), 0);
    const acct = (await admin.query("SELECT a.id, a.email, i.provider, i.oidc_issuer FROM viewer_accounts a JOIN viewer_identities i ON i.viewer_id = a.id WHERE i.oidc_subject = 'g-gran'")).rows;
    assert.equal(acct.length, 1); assert.equal(acct[0].provider, "google"); assert.equal(acct[0].oidc_issuer, google.issuer);
    assert.deepEqual((await admin.query("SELECT action FROM viewer_audit_events WHERE viewer_id = $1 ORDER BY id", [acct[0].id])).rows.map(x => x.action), ["sign_up", "sign_in"]);
    // Nothing secret is stored: only hashes of the session and its CSRF token.
    const stored = (await admin.query("SELECT token_hash, csrf_token_hash FROM viewer_sessions WHERE viewer_id = $1", [acct[0].id])).rows[0];
    assert.notEqual(stored.token_hash, r.session.split("=")[1]); assert.notEqual(stored.csrf_token_hash, r.csrf);
  });

  it("a viewer gets 403 on every district, family and private-school route (sample of each group)", async () => {
    const r = await viewerSignIn("google", google, { sub: "g-gran", email: "gran@example.test", email_verified: true });
    const api = as(r.session, r.csrf);
    for (const [method, p] of [["GET", "/api/me"], ["GET", "/api/students"], ["GET", "/api/schools"], ["GET", "/api/family/children"],
      ["GET", "/api/attendance"], ["GET", "/api/audit"], ["GET", "/api/memberships"], ["GET", "/api/session/contexts"],
      ["GET", `/api/homeschool/learners/${crypto.randomUUID()}/plan`], ["GET", "/api/private-school/me"], ["POST", "/api/private-school/schools"],
      ["POST", `/api/events/${crypto.randomUUID()}/stream/access`], ["POST", "/api/assignments"], ["POST", "/api/session/context"]]) {
      const res = await api(method, p, method === "POST" ? {} : undefined);
      assert.equal(res.status, 403, `${method} ${p}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.error, "district_context_required", `${method} ${p}`);
    }
  });

  it("no district session reaches the viewer routes, and the runtime role can't read the viewer tables", async () => {
    const parent = await login(server.base, district, "pa", { email_verified: true });
    const r = await as(parent.cookie)("GET", "/api/viewer/me");
    assert.equal(r.status, 403); assert.equal(r.body.error, "viewer_context_required");
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      for (const t of ["viewer_accounts", "viewer_identities", "viewer_sessions", "viewer_pending_logins", "viewer_audit_events"])
        await assert.rejects(app.query(`SELECT 1 FROM ${t} LIMIT 1`), /permission denied/, t);
    } finally { await app.end(); }
  });

  it("signing in again opens no second account; a second sign-in revokes the browser's previous session", async () => {
    const first = await viewerSignIn("google", google, { sub: "g-pop", email: "pop@example.test", email_verified: true, name: "Pop" });
    const again = await viewerSignIn("google", google, { sub: "g-pop", email: "pop.new@example.test", email_verified: true, name: "Someone Else" }, { previous: first.session });
    assert.equal(again.status, 303);
    assert.equal(await count("SELECT count(*) n FROM viewer_identities WHERE oidc_subject = 'g-pop'"), 1);
    assert.equal((await as(first.session)("GET", "/api/viewer/me")).status, 401);
    const me = await as(again.session)("GET", "/api/viewer/me");
    assert.deepEqual(me.body.data, { displayName: "Pop", email: "pop.new@example.test", signedInWith: "Google" });
  });

  it("refuses an email the provider doesn't vouch for, and opens no account", async () => {
    const r = await viewerSignIn("google", google, { sub: "g-unverified", email: "x@example.test", email_verified: false });
    assert.equal(r.status, 403); assert.ok(!r.session);
    assert.match(r.text, /verified email/);
    assert.equal(await count("SELECT count(*) n FROM viewer_identities WHERE oidc_subject = 'g-unverified'"), 0);
  });

  it("refuses a replayed state, a state from another provider, a missing browser cookie and a wrong nonce", async () => {
    const ok = await viewerSignIn("google", google, { sub: "g-replay", email: "r@example.test", email_verified: true });
    assert.equal(ok.status, 303);
    const replay = await fetch(`${server.base}/auth/viewer/google/callback?code=${ok.code}&state=${encodeURIComponent(ok.state)}`, { redirect: "manual" });
    assert.equal(replay.status, 400);
    const crossed = await viewerSignIn("microsoft", microsoft, { sub: "m-x", email: "mx@example.test", xms_edov: true }, { stateFrom: "google" });
    assert.equal(crossed.status, 400); assert.ok(!crossed.session);
    const noCookie = await viewerSignIn("google", google, { sub: "g-nocookie", email: "nc@example.test", email_verified: true }, { keepCookie: false });
    assert.equal(noCookie.status, 400);
    const start = await fetch(`${server.base}/auth/viewer/google/login`, { redirect: "manual" });
    const state = new URL(start.headers.get("location")).searchParams.get("state");
    google.codes.set("badnonce", { sub: "g-nonce", nonce: "not-the-nonce", email: "n@example.test", email_verified: true });
    const wrongNonce = await fetch(`${server.base}/auth/viewer/google/callback?code=badnonce&state=${encodeURIComponent(state)}`,
      { redirect: "manual", headers: { cookie: cookieOf(start, "eduos_viewer_state_") } });
    assert.equal(wrongNonce.status, 401);
    assert.equal(await count("SELECT count(*) n FROM viewer_identities WHERE oidc_subject IN ('g-nocookie','g-nonce','m-x')"), 0);
  });

  it("Microsoft: the email counts only when Microsoft marks its domain verified (xms_edov)", async () => {
    const no = await viewerSignIn("microsoft", microsoft, { sub: "m-aunt", email: "aunt@example.test" });
    assert.equal(no.status, 403);
    const yes = await viewerSignIn("microsoft", microsoft, { sub: "m-aunt", email: "aunt@example.test", xms_edov: true, name: "Aunt May" });
    assert.equal(yes.status, 303, yes.text);
    assert.equal((await as(yes.session)("GET", "/api/viewer/me")).body.data.signedInWith, "Microsoft");
  });

  it("Apple: form-post answer, the \"true\" string, and the name Apple posts once", async () => {
    const r = await viewerSignIn("apple", apple, { sub: "a-alum", email: "alum@privaterelay.example.test", email_verified: "true" },
      { user: JSON.stringify({ name: { firstName: "Alex", lastName: "Alum" } }) });
    assert.equal(r.authorize.searchParams.get("response_mode"), "form_post");
    assert.equal(r.authorize.searchParams.get("scope"), "openid email name");
    assert.equal(r.status, 303, r.text);
    assert.equal((await as(r.session)("GET", "/api/viewer/me")).body.data.displayName, "Alex Alum");
    // Only Apple answers with a POST.
    const post = await fetch(`${server.base}/auth/viewer/google/callback`, { method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" }, body: "code=x&state=y" });
    assert.equal(post.status, 405);
  });

  it("signs out: the session ends and the sign-out is recorded", async () => {
    const r = await viewerSignIn("google", google, { sub: "g-out", email: "out@example.test", email_verified: true });
    const api = as(r.session, r.csrf);
    assert.equal((await as(r.session)("POST", "/auth/logout")).status, 403, "sign-out checks the CSRF token");
    assert.equal((await api("POST", "/auth/logout")).status, 204);
    assert.equal((await api("GET", "/api/viewer/me")).status, 401);
    assert.equal(await count(`SELECT count(*) n FROM viewer_audit_events e JOIN viewer_identities i ON i.viewer_id = e.viewer_id
      WHERE i.oidc_subject = 'g-out' AND e.action = 'sign_out'`), 1);
  });

  it("a disabled viewer account gets no session, and its live sessions stop working", async () => {
    const r = await viewerSignIn("google", google, { sub: "g-off", email: "off@example.test", email_verified: true });
    await admin.query("UPDATE viewer_accounts a SET status = 'disabled' FROM viewer_identities i WHERE i.viewer_id = a.id AND i.oidc_subject = 'g-off'");
    assert.equal((await as(r.session)("GET", "/api/viewer/me")).status, 401);
    const again = await viewerSignIn("google", google, { sub: "g-off", email: "off@example.test", email_verified: true });
    assert.equal(again.status, 403); assert.ok(!again.session);
  });
});
