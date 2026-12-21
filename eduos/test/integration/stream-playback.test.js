// WATCH-01 slice 6: the streaming service connection, against real PostgreSQL
// as the runtime role. With Mux chosen and its URL signing key on file, a
// family member or viewer the stream gate lets in gets Mux's signed playback
// address; the address names only the playback ID and an expiry. The key
// stays unreadable to the runtime role, and the one reader (db/356) answers
// only for a live stream in the caller's own district.
// A key pair made here stands in for Mux; no call leaves the test.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/stream-playback.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const hours = h => new Date(Date.now() + h * 3600_000).toISOString();
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const muxKey = Buffer.from(privateKey.export({ type: "pkcs1", format: "pem" })).toString("base64");
const decode = part => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

function checkMux(playback, playbackId, expiresAt) {
  const url = new URL(playback.hlsUrl);
  assert.equal(`${url.origin}${url.pathname}`, `https://stream.mux.com/${playbackId}.m3u8`);
  const [h, c, sig] = url.searchParams.get("token").split(".");
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${c}`), publicKey, Buffer.from(sig, "base64url")), "signed with the district's key");
  assert.deepEqual(decode(c), { sub: playbackId, aud: "v", exp: Math.floor(Date.parse(expiresAt) / 1000), kid: "mux-key-1" },
    "Mux learns the playback ID and an expiry, never who watches or any student");
  assert.equal(playback.expiresAt, expiresAt);
}

describe("WATCH-01 streaming service connection", { skip }, () => {
  let db, district, google, server, admin, principal, supt, supt2, parent, teacher, gran;
  let play, show;
  const as = s => client(server.base, s);

  async function viewerSession(sub, name) {
    const start = await fetch(`${server.base}/auth/viewer/google/login`, { redirect: "manual" });
    const a = new URL(start.headers.get("location"));
    const code = crypto.randomBytes(12).toString("hex");
    google.codes.set(code, { sub, nonce: a.searchParams.get("nonce"), email: `${sub}@example.test`, email_verified: true, name });
    const cb = await fetch(`${server.base}/auth/viewer/google/callback?code=${code}&state=${encodeURIComponent(a.searchParams.get("state"))}`,
      { redirect: "manual", headers: { cookie: cookieOf(start, "eduos_viewer_state_") } });
    const cookie = cookieOf(cb, "eduos_session=");
    const csrf = (await (await fetch(`${server.base}/api/csrf`, { headers: { cookie } })).json()).csrfToken;
    return { cookie, csrf };
  }
  const stream = (id, body) => as(principal)("PUT", `/api/events/${id}/stream`, { liveEnabled: true, accessMode: "free", ...body });
  async function event(title, streamBody) {
    const r = await as(principal)("POST", "/api/events", { eventKind: "concert", title, startsAt: hours(1), endsAt: hours(3), venue: "Gym", publish: true });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const s = await stream(r.body.data.id, streamBody);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    return r.body.data.id;
  }
  const familyWatch = id => as(parent)("POST", `/api/events/${id}/stream/access`);
  const viewerWatch = id => as(gran)("POST", `/api/viewer/events/${id}/access`);
  const provider = body => as(supt)("PUT", "/api/stream-provider", body);

  before(async () => {
    db = await createDatabase();
    [district, google] = await Promise.all([startIdp(), startIdp()]);
    const env = baseEnv({ OIDC_ISSUER: district.issuer, EDUOS_APP_ROLE: db.names.app,
      VIEWER_GOOGLE_CLIENT_ID: "eduos-it", VIEWER_GOOGLE_CLIENT_SECRET: "g-secret", VIEWER_GOOGLE_ISSUER: google.issuer });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, district.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl, COMMERCE_SECRETS_KEY: "k".repeat(16) + "-commerce-test-key-0123456789" });
    [principal, supt, supt2, parent, teacher] = await Promise.all(["p1", "supt1", "supt2", "pa", "t1"].map(s => login(server.base, district, s, { email_verified: true })));
    assert.equal((await as(supt)("PUT", "/api/stream-provider/public-streams", { allowed: true })).status, 200);
    play = await event("Winter concert", { audience: "school" });
    show = await event("Band showcase", { audience: "public" });
    gran = await viewerSession("playback-gran", "Gran");
  });
  after(async () => { await server?.stop(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.(); });

  it("without a connected service the gate still answers, and says why there's no video", async () => {
    const r = await familyWatch(play);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.playback, null); assert.equal(r.body.data.playbackReason, "stream_playback_id_missing");
    assert.equal((await stream(play, { audience: "school", playbackId: "concertPlayback01" })).body.data.playbackId, "concertPlayback01");
    assert.equal((await familyWatch(play)).body.data.playbackReason, "stream_provider_not_connected");
    assert.equal((await provider({ provider: "mux" })).status, 200);
    assert.equal((await familyWatch(play)).body.data.playbackReason, "stream_provider_credentials_missing");
  });

  it("only a school lead sets or sees the playback ID, and only letters and numbers are taken", async () => {
    for (const bad of ["has space", "../x", "a".repeat(129), "ünï"]) {
      const r = await stream(play, { audience: "school", playbackId: bad });
      assert.equal(r.status, 400, bad); assert.equal(r.body.error, "invalid_stream_playback_id");
    }
    assert.equal((await as(teacher)("PUT", `/api/events/${play}/stream`, { playbackId: "x1" })).status, 403);
    assert.equal((await as(principal)("GET", `/api/events/${play}/stream`)).body.data.playbackId, "concertPlayback01");
    const family = await as(parent)("GET", `/api/events/${play}/stream`);
    assert.equal(family.status, 200, JSON.stringify(family.body)); assert.equal("playbackId" in family.body.data, false);
    assert.equal("provider_event_ref" in family.body.data, false);
    // Saving other settings keeps the ID.
    assert.equal((await stream(play, { audience: "school" })).body.data.playbackId, "concertPlayback01");
  });

  it("with Mux's signing key on file, a family member and a viewer the gate lets in get Mux's signed address", async () => {
    const saved = await provider({ provider: "mux", credentials: { signingKeyId: "mux-key-1", signingPrivateKey: muxKey } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body)); assert.equal(saved.body.data.hasCredentials, true);
    assert.equal(JSON.stringify(saved.body).includes(muxKey.slice(0, 40)), false, "the key is never sent back");

    const fam = await familyWatch(play);
    assert.equal(fam.status, 200, JSON.stringify(fam.body)); assert.equal(fam.body.data.playbackReason, null);
    checkMux(fam.body.data.playback, "concertPlayback01", fam.body.data.expiresAt);

    assert.equal((await stream(show, { audience: "public", playbackId: "showPlayback02" })).status, 200);
    const v = await viewerWatch(show);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    checkMux(v.body.data.playback, "showPlayback02", v.body.data.expiresAt);

    const logged = (await admin.query("SELECT string_agg(detail, ' ') AS d FROM audit_events WHERE action IN ('stream_access','settings')")).rows[0].d;
    assert.equal(logged.includes(muxKey.slice(0, 40)) || logged.includes("token="), false, "no key or signed address in the audit log");
  });

  it("the gate still decides first: no address when it refuses", async () => {
    assert.equal((await stream(play, { audience: "school", liveEnabled: false })).status, 200);
    const r = await familyWatch(play);
    assert.equal(r.status, 403); assert.equal(r.body.error, "stream_live_kill_switch_off"); assert.equal(r.body.data, undefined);
    assert.equal((await stream(play, { audience: "school" })).status, 200);
    assert.equal((await as(gran)("POST", `/api/viewer/events/${play}/access`)).body.error, "stream_not_found", "a viewer gets nothing for a school-only stream");
  });

  it("the runtime role still can't read the key; the one reader answers only for a live stream in its own district", async () => {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await app.query("BEGIN");
      const ctx = (d, school) => app.query("SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true), set_config('app.role','parent',true)", [d, school]);
      await ctx(ID.d1, ID.s1);
      await app.query("SAVEPOINT denied");
      await assert.rejects(app.query("SELECT secrets_enc FROM district_stream_settings"), /permission denied/);
      await app.query("ROLLBACK TO SAVEPOINT denied");
      const streamId = (await admin.query("SELECT id FROM event_streams WHERE event_id=$1 ORDER BY created_at DESC LIMIT 1", [play])).rows[0].id;
      const own = (await app.query("SELECT * FROM eduos_stream_playback_secret($1)", [streamId])).rows[0];
      assert.equal(own.provider, "mux"); assert.match(own.secrets_enc, /^c1\./);
      await app.query("ROLLBACK");

      await app.query("BEGIN");
      await ctx(ID.d2, ID.sd2);
      const other = (await app.query("SELECT * FROM eduos_stream_playback_secret($1)", [streamId])).rows[0];
      assert.deepEqual([other.provider, other.secrets_enc], [null, null], "another district's session gets nothing");
      await app.query("ROLLBACK");

      await admin.query("UPDATE event_streams SET live_enabled=false WHERE id=$1", [streamId]);
      await app.query("BEGIN");
      await ctx(ID.d1, ID.s1);
      assert.equal((await app.query("SELECT * FROM eduos_stream_playback_secret($1)", [streamId])).rows[0].secrets_enc, null, "nothing while the kill switch is off");
      await app.query("ROLLBACK");
      await admin.query("UPDATE event_streams SET live_enabled=true WHERE id=$1", [streamId]);
      await assert.rejects(app.query("SELECT * FROM eduos_stream_playback_secret($1)", [streamId]), /session context required/);
    } finally { await app.end(); }
  });

  it("a service EduOS can't sign for yet says so, and choosing none clears the key", async () => {
    assert.equal((await provider({ provider: "cloudflare_stream" })).status, 200);
    assert.equal((await familyWatch(play)).body.data.playbackReason, "stream_provider_not_supported");
    assert.equal((await provider({ provider: "none" })).body.data.hasCredentials, false);
    assert.equal((await familyWatch(play)).body.data.playbackReason, "stream_provider_not_connected");
    assert.equal((await as(supt2)("PUT", "/api/stream-provider", { provider: "mux", credentials: { signingKeyId: "k", signingPrivateKey: "x".repeat(4001) } })).body.error,
      "invalid_stream_credentials");
  });
});
