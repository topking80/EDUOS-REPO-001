// WATCH-01 slice 7 part 2 (db/361): recorded shows, against real PostgreSQL as
// the runtime role. Once an event is over, its school's principal or the
// superintendent offers the streaming service's recording of it, only once
// media consent is handled; families and viewers watch it through the same
// gate and passes as the live stream, until it's withdrawn or its last day
// passes. Mux's signed address then names the recording's playback ID.
// A key pair made here stands in for Mux; no call leaves the test.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/stream-recordings.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const hours = h => new Date(Date.now() + h * 3600_000).toISOString();
const key = n => `recording-key-${n}-${"0".repeat(20)}`;
const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const muxKey = Buffer.from(privateKey.export({ type: "pkcs1", format: "pem" })).toString("base64");

describe("WATCH-01 recorded shows", { skip }, () => {
  let db, district, google, server, admin, s = {}, gran, musical, pass;
  const as = who => client(server.base, typeof who === "string" ? s[who] : who);
  const publish = (who, body, id = musical) => as(who)("PUT", `/api/events/${id}/stream/recording`, body);
  const withdraw = (who, id = musical) => as(who)("POST", `/api/events/${id}/stream/recording/withdraw`);
  const viewerWatch = (id = musical) => as(gran)("POST", `/api/viewer/events/${id}/recording/access`);
  const familyWatch = (who, id = musical) => as(who)("POST", `/api/events/${id}/recording/access`);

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
    for (const who of ["p1", "p2", "t1", "pa", "supt1", "supt2"]) s[who] = await login(server.base, district, who, { email_verified: true });
    assert.equal((await as("supt1")("PUT", "/api/commerce/payment-methods", { enabledMethods: ["sandbox"], defaultMethod: "sandbox" })).status, 200);
    assert.equal((await as("supt1")("PUT", "/api/commerce/settings", { enabled: true })).status, 200);
    assert.equal((await as("supt1")("PUT", "/api/stream-provider/public-streams", { allowed: true })).status, 200);
    assert.equal((await as("supt1")("PUT", "/api/stream-provider", { provider: "mux", credentials: { signingKeyId: "mux-key-1", signingPrivateKey: muxKey } })).status, 200);
    const r = await as("p1")("POST", "/api/events", { eventKind: "play", title: "Spring musical", startsAt: hours(1), endsAt: hours(3), venue: "Auditorium", publish: true });
    assert.equal(r.status, 201, JSON.stringify(r.body)); musical = r.body.data.id;
    const st = await as("p1")("PUT", `/api/events/${musical}/stream`, { liveEnabled: true, audience: "public", accessMode: "paid_pass", playbackId: "liveMusical01" });
    assert.equal(st.status, 200, JSON.stringify(st.body));
    const t = await as("p1")("POST", `/api/events/${musical}/ticket-types`, { name: "Musical stream", passKind: "stream_pass", priceCents: 800, capacity: 100, salesOpen: true });
    assert.equal(t.status, 201, JSON.stringify(t.body)); pass = t.body.data.id;
    gran = await viewerSession("recording-gran", "Gran");
  });
  after(async () => { await server?.stop(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.(); });

  it("a recording waits until the event is over and media consent is handled", async () => {
    assert.equal((await publish("p1", { playbackId: "recMusical01" })).body.error, "event_not_over");
    // The show ends and the crew switches the live stream off.
    await admin.query("UPDATE school_events SET starts_at=now()-interval '4 hours', ends_at=now()-interval '2 hours' WHERE id=$1", [musical]);
    await admin.query("UPDATE event_streams SET starts_at=now()-interval '4 hours', ends_at=now()-interval '2 hours', live_enabled=false, status='ended' WHERE event_id=$1", [musical]);
    const asset = (await admin.query(`INSERT INTO activity_media_assets(district_id,school_id,event_id,media_kind,storage_key,mime_type,byte_size,uploaded_by)
       VALUES($1,$2,$3,'video','events/musical.mp4','video/mp4',1024,$4) RETURNING id`, [ID.d1, ID.s1, musical, USERS.p1[0]])).rows[0].id;
    await admin.query(`INSERT INTO activity_media_participants(district_id,school_id,media_asset_id,student_id,consent_status,added_by)
       VALUES($1,$2,$3,$4,'pending',$5)`, [ID.d1, ID.s1, asset, ID.alice, USERS.p1[0]]);
    // The live stream hid them; the recording has to say so on its own.
    await admin.query("UPDATE event_streams SET media_consent_required=true, unconsented_minors_masked=true WHERE event_id=$1", [musical]);
    assert.equal((await publish("p1", { playbackId: "recMusical01" })).body.error, "media_consent_masking_required");
    assert.equal((await publish("p1", { playbackId: "recMusical01", unconsentedMinorsMasked: "yes" })).body.error, "invalid_recording");
    const ok = await publish("p1", { playbackId: "recMusical01", unconsentedMinorsMasked: true });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.data, { playbackId: "recMusical01", availableUntil: null, unconsentedMinorsMasked: true });
    const hist = await as("p1")("GET", `/api/events/${musical}/stream/recording`);
    assert.equal(hist.status, 200); assert.equal(hist.body.data[0].playbackId, "recMusical01"); assert.equal(hist.body.data[0].withdrawnAt, null);
  });

  it("only the school's principal or the superintendent publishes, withdraws or sees it", async () => {
    for (const who of ["t1", "pa", "p2"]) {
      const r = await publish(who, { playbackId: "otherRec01" });
      assert.ok([403, 404].includes(r.status), `${who}: ${JSON.stringify(r.body)}`);
      assert.ok([403, 404].includes((await withdraw(who)).status), who);
      assert.ok([403, 404].includes((await as(who)("GET", `/api/events/${musical}/stream/recording`)).status), who);
    }
    assert.equal((await publish("supt2", { playbackId: "otherRec01" })).status, 404, "another district doesn't see the event");
    for (const bad of [{ playbackId: "has space" }, { playbackId: "a".repeat(129) }, { playbackId: "ok01", availableUntil: hours(-1) },
      { playbackId: "ok01", availableUntil: "soon" }, { playbackId: "ok01", note: "x" }]) {
      assert.equal((await publish("p1", bad)).body.error, "invalid_recording", JSON.stringify(bad));
    }
    const app = new pg.Client(db.appUrl); await app.connect();
    try { await assert.rejects(app.query("SELECT * FROM event_stream_recordings"), /permission denied/, "the runtime role has no table access"); }
    finally { await app.end(); }
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM event_stream_recordings WHERE withdrawn_at IS NULL")).rows[0].n, 1);
  });

  it("a viewer finds the recorded show, buys a pass and watches the recording, not the live stream", async () => {
    const list = await as(gran)("GET", "/api/viewer/recordings");
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.deepEqual(list.body.data.map(e => e.title), ["Spring musical"]);
    assert.deepEqual(Object.keys(list.body.data[0]).sort(), ["access", "availableUntil", "eventId", "kind", "passes", "rating", "school", "startsAt", "title"]);
    assert.equal((await as(gran)("POST", `/api/viewer/events/${musical}/access`)).body.error, "stream_not_found", "the live stream is over");
    assert.equal((await viewerWatch()).body.error, "stream_pass_required");
    const order = await as(gran)("POST", "/api/viewer/passes", { ticketTypeId: pass, idempotencyKey: key(1), paymentMethod: "sandbox" });
    assert.equal(order.status, 201, JSON.stringify(order.body));
    const c = await as(gran)("POST", `/api/viewer/passes/${order.body.data.order.id}/confirm`, { testOutcome: "sandbox_success" });
    assert.equal(c.body.data.status, "succeeded", JSON.stringify(c.body));
    const w = await viewerWatch();
    assert.equal(w.status, 200, JSON.stringify(w.body));
    assert.equal(w.body.data.mediaPolicy.unconsentedExcludedOrBlurred, true);
    const url = new URL(w.body.data.playback.hlsUrl);
    assert.equal(url.pathname, "/recMusical01.m3u8", "Mux signs the recording's playback ID, though the live stream is off");
  });

  it("a family member needs the same pass; the school's lead watches without one", async () => {
    const shop = await as("pa")("GET", "/api/commerce/shop");
    assert.equal(shop.status, 200, JSON.stringify(shop.body));
    assert.deepEqual(shop.body.data.recordings.map(r => [r.title, r.streamAccessMode, r.availableUntil]), [["Spring musical", "paid_pass", null]],
      "the family's Tickets page lists the recorded show");
    assert.equal((await familyWatch("pa")).body.error, "stream_pass_required");
    const lead = await familyWatch("p1");
    assert.equal(lead.status, 200, JSON.stringify(lead.body)); assert.equal(new URL(lead.body.data.playback.hlsUrl).pathname, "/recMusical01.m3u8");
    assert.equal((await familyWatch("supt2")).status, 404);
  });

  it("withdrawing the recording, or its last day passing, ends access", async () => {
    assert.equal((await withdraw("p1")).status, 200);
    assert.equal((await viewerWatch()).body.error, "recording_not_found");
    assert.equal((await familyWatch("p1")).body.error, "recording_not_found");
    assert.deepEqual((await as(gran)("GET", "/api/viewer/recordings")).body.data, []);
    assert.deepEqual((await as("pa")("GET", "/api/commerce/shop")).body.data.recordings, [], "and from the family's list");
    assert.equal((await withdraw("p1")).body.error, "recording_not_found");

    assert.equal((await publish("supt1", { playbackId: "recMusical02", availableUntil: hours(24), unconsentedMinorsMasked: true })).status, 200);
    assert.equal(new URL((await viewerWatch()).body.data.playback.hlsUrl).pathname, "/recMusical02.m3u8");
    await admin.query(`UPDATE event_stream_recordings SET published_at=now()-interval '2 days', available_until=now()-interval '1 hour'
       WHERE event_id=$1 AND withdrawn_at IS NULL`, [musical]);
    assert.equal((await viewerWatch()).body.error, "recording_not_found");
    const audits = (await admin.query("SELECT array_agg(action ORDER BY action) AS a FROM audit_events WHERE resource_type='event_stream_recording'")).rows[0].a;
    assert.deepEqual(audits, ["publish", "publish", "withdraw"]);
  });
});
