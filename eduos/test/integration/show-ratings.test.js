// WATCH-01 slice 8 (db/365): star ratings and the New and Popular lists,
// against real PostgreSQL as the runtime role. Whoever holds a pass for a
// show, a viewer or a family member, gives it 1 to 5 stars once and can
// change them; nobody else can. Viewers see each show's average and count,
// a New list of recorded shows and a Popular list ordered by passes sold in
// the last 30 days, with no sales numbers and nothing about who rated.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/show-ratings.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const hours = h => new Date(Date.now() + h * 3600_000).toISOString();
const key = n => `rating-key-${n}-${"0".repeat(20)}`;

describe("WATCH-01 star ratings and the New and Popular lists", { skip }, () => {
  let db, district, google, server, admin, s = {}, gran, aunt, musical, band, musicalPass, bandPass;
  const as = who => client(server.base, typeof who === "string" ? s[who] : who);
  const viewerRate = (who, id, stars) => as(who)("PUT", `/api/viewer/events/${id}/rating`, { stars });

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
  async function show(title, startsIn) {
    const r = await as("p1")("POST", "/api/events", { eventKind: "play", title, startsAt: hours(startsIn), endsAt: hours(startsIn + 2), venue: "Auditorium", publish: true });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const st = await as("p1")("PUT", `/api/events/${r.body.data.id}/stream`, { liveEnabled: true, audience: "public", accessMode: "paid_pass" });
    assert.equal(st.status, 200, JSON.stringify(st.body));
    const t = await as("p1")("POST", `/api/events/${r.body.data.id}/ticket-types`, { name: `${title} stream`, passKind: "stream_pass", priceCents: 600, capacity: 100, salesOpen: true });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    return [r.body.data.id, t.body.data.id];
  }
  async function viewerBuys(who, typeId, n) {
    const r = await as(who)("POST", "/api/viewer/passes", { ticketTypeId: typeId, idempotencyKey: key(n), paymentMethod: "sandbox" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const c = await as(who)("POST", `/api/viewer/passes/${r.body.data.order.id}/confirm`, { testOutcome: "sandbox_success" });
    assert.equal(c.body.data.status, "succeeded", JSON.stringify(c.body));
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
    for (const who of ["p1", "t1", "pa", "pb", "supt1"]) s[who] = await login(server.base, district, who, { email_verified: true });
    assert.equal((await as("supt1")("PUT", "/api/commerce/payment-methods", { enabledMethods: ["sandbox"], defaultMethod: "sandbox" })).status, 200);
    assert.equal((await as("supt1")("PUT", "/api/commerce/settings", { enabled: true })).status, 200);
    assert.equal((await as("supt1")("PUT", "/api/stream-provider/public-streams", { allowed: true })).status, 200);
    [musical, musicalPass] = await show("Spring musical", 2);
    [band, bandPass] = await show("Band night", 5);
    [gran, aunt] = [await viewerSession("rating-gran", "Gran"), await viewerSession("rating-aunt", "Aunt")];
  });
  after(async () => { await server?.stop(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.(); });

  it("only someone holding a pass for the show rates it, from 1 to 5 stars, and can change it", async () => {
    assert.equal((await viewerRate(gran, musical, 4)).body.error, "stream_pass_required");
    await viewerBuys(gran, musicalPass, 1);
    for (const bad of [0, 6, 4.5, "4", null]) assert.equal((await viewerRate(gran, musical, bad)).body.error, "invalid_rating", String(bad));
    assert.equal((await as(gran)("PUT", `/api/viewer/events/${musical}/rating`, { stars: 4, review: "great" })).body.error, "invalid_rating", "no written reviews");
    const r = await viewerRate(gran, musical, 4);
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.data, { stars: 4 });
    assert.equal((await viewerRate(gran, musical, 5)).status, 200);
    assert.deepEqual((await as(gran)("GET", `/api/viewer/events/${musical}/rating`)).body.data, { stars: 5 });
    assert.equal((await viewerRate(aunt, musical, 1)).body.error, "stream_pass_required", "another viewer's pass doesn't count");
    assert.deepEqual((await as(aunt)("GET", `/api/viewer/events/${musical}/rating`)).body.data, { stars: null });
    assert.equal((await viewerRate(gran, crypto.randomUUID(), 3)).status, 404);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM event_show_ratings")).rows[0].n, 1, "one rating each, changed in place");
  });

  it("a family member with a pass rates it too; staff and family without a pass can't", async () => {
    const order = await as("pa")("POST", `/api/events/${musical}/tickets`, { ticketTypeId: musicalPass, quantity: 1, idempotencyKey: key(2), paymentMethod: "sandbox" });
    assert.equal(order.status, 201, JSON.stringify(order.body));
    assert.equal((await as("pa")("POST", `/api/commerce/payments/${order.body.data.payment.id}/confirm`, { testOutcome: "sandbox_success" })).status, 200);
    const r = await as("pa")("PUT", `/api/events/${musical}/rating`, { stars: 2 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual((await as("pa")("GET", `/api/events/${musical}/rating`)).body.data, { stars: 2 });
    assert.equal((await as("pb")("PUT", `/api/events/${musical}/rating`, { stars: 5 })).body.error, "stream_pass_required");
    assert.equal((await as("t1")("PUT", `/api/events/${musical}/rating`, { stars: 5 })).body.error, "rating_role_required");
    assert.equal((await as("p1")("PUT", `/api/events/${musical}/rating`, { stars: 5 })).body.error, "rating_role_required");
    assert.equal((await as(gran)("PUT", `/api/events/${musical}/rating`, { stars: 5 })).status, 403, "a viewer can't use the family route");
    const app = new pg.Client(db.appUrl); await app.connect();
    try { await assert.rejects(app.query("SELECT * FROM event_show_ratings"), /permission denied/, "the runtime role has no table access"); }
    finally { await app.end(); }
  });

  it("viewers see the average and count, and the Popular list orders shows by recent sales without numbers", async () => {
    const list = (await as(aunt)("GET", "/api/viewer/events")).body.data;
    assert.deepEqual(list.find(e => e.eventId === musical).rating, { average: 3.5, count: 2 });
    assert.deepEqual(list.find(e => e.eventId === band).rating, { average: null, count: 0 });
    await viewerBuys(aunt, bandPass, 3);
    let sh = (await as(aunt)("GET", "/api/viewer/shows")).body.data;
    assert.deepEqual(sh.popular.map(e => e.title), ["Spring musical", "Band night"], "two passes sold beat one");
    assert.ok(sh.popular.every(e => !("sold" in e) && !("soldRecent" in e)), "no sales numbers");
    assert.deepEqual(sh.new, [], "no recorded show yet");
    // Sales older than 30 days don't count.
    await admin.query("UPDATE event_ticket_orders SET created_at = now() - interval '40 days' WHERE event_id=$1", [musical]);
    sh = (await as(aunt)("GET", "/api/viewer/shows")).body.data;
    assert.deepEqual(sh.popular.map(e => e.title), ["Band night"]);
  });

  it("the New list shows recorded shows, newest published first, with their stars", async () => {
    for (const [id, pid] of [[musical, "recMusical01"], [band, "recBand01"]]) {
      await admin.query("UPDATE school_events SET starts_at=now()-interval '4 hours', ends_at=now()-interval '2 hours' WHERE id=$1", [id]);
      await admin.query("UPDATE event_streams SET starts_at=now()-interval '4 hours', ends_at=now()-interval '2 hours', live_enabled=false, status='ended' WHERE event_id=$1", [id]);
      assert.equal((await as("p1")("PUT", `/api/events/${id}/stream/recording`, { playbackId: pid, unconsentedMinorsMasked: true })).status, 200);
    }
    const sh = (await as(aunt)("GET", "/api/viewer/shows")).body.data;
    assert.deepEqual(sh.new.map(e => [e.title, e.recorded]), [["Band night", true], ["Spring musical", true]]);
    assert.deepEqual(sh.new.find(e => e.eventId === musical).rating, { average: 3.5, count: 2 });
    assert.equal((await viewerRate(gran, musical, 3)).status, 200, "a recorded show can still be rated by the pass holder");
    assert.deepEqual((await as(aunt)("GET", "/api/viewer/recordings")).body.data.find(e => e.eventId === musical).rating, { average: 2.5, count: 2 });
  });
});
