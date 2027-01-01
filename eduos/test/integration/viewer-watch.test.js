// WATCH-01 slice 4: a viewer watches a public stream, against real PostgreSQL
// as the runtime role. The district's own gate decides (kill switch, media
// consent, pass); a viewer reaches only public streams; a refund, the kill
// switch or the district switch ends access, also for a token already issued;
// one viewer's token is refused for another.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/viewer-watch.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const hours = h => new Date(Date.now() + h * 3600_000).toISOString();
const key = n => `viewer-watch-key-${n}-${"0".repeat(20)}`;

describe("WATCH-01 viewers watch public streams", { skip }, () => {
  let db, district, google, server, admin, principal, supt, parent, gran, aunt;
  let musical, musicalPass, assembly, freeShow;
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
  const stream = (id, body) => as(principal)("PUT", `/api/events/${id}/stream`, { liveEnabled: true, ...body });
  async function event(title, streamBody) {
    const r = await as(principal)("POST", "/api/events", { eventKind: "play", title, startsAt: hours(1), endsAt: hours(4), venue: "Auditorium", publish: true });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const s = await stream(r.body.data.id, streamBody);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    return r.body.data.id;
  }
  const watch = (who, id) => as(who)("POST", `/api/viewer/events/${id}/access`);
  const check = (who, id, token) => as(who)("GET", `/api/viewer/events/${id}/stream/verify?token=${encodeURIComponent(token)}`);
  async function buyAndPay(who, typeId, n) {
    const r = await as(who)("POST", "/api/viewer/passes", { ticketTypeId: typeId, idempotencyKey: key(n), paymentMethod: "sandbox" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const c = await as(who)("POST", `/api/viewer/passes/${r.body.data.order.id}/confirm`, { testOutcome: "sandbox_success" });
    assert.equal(c.body.data.status, "succeeded", JSON.stringify(c.body));
    return r.body.data.order.id;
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
    [principal, supt, parent] = await Promise.all(["p1", "supt1", "pa"].map(s => login(server.base, district, s, { email_verified: true })));
    assert.equal((await as(supt)("PUT", "/api/commerce/payment-methods", { enabledMethods: ["sandbox"], defaultMethod: "sandbox" })).status, 200);
    assert.equal((await as(supt)("PUT", "/api/commerce/settings", { enabled: true })).status, 200);
    assert.equal((await as(supt)("PUT", "/api/stream-provider/public-streams", { allowed: true })).status, 200);
    musical = await event("Spring musical", { audience: "public", accessMode: "paid_pass" });
    const t = await as(principal)("POST", `/api/events/${musical}/ticket-types`, { name: "Musical stream", passKind: "stream_pass", priceCents: 800, capacity: 100, salesOpen: true });
    assert.equal(t.status, 201, JSON.stringify(t.body)); musicalPass = t.body.data.id;
    assembly = await event("Awards assembly", { audience: "school", accessMode: "free" });
    freeShow = await event("Band showcase", { audience: "public", accessMode: "free" });
    [gran, aunt] = [await viewerSession("watch-gran", "Gran"), await viewerSession("watch-aunt", "Aunt")];
  });
  after(async () => { await server?.stop(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.(); });

  it("a viewer reaches only public streams: a school-only stream, an unknown event and district sessions are refused", async () => {
    for (const id of [assembly, crypto.randomUUID()]) {
      const r = await watch(gran, id);
      assert.equal(r.status, 404, JSON.stringify(r.body)); assert.equal(r.body.error, "stream_not_found");
    }
    assert.equal((await watch(gran, "not-an-id")).status, 400);
    for (const who of [principal, parent]) {
      const r = await watch(who, musical);
      assert.equal(r.status, 403); assert.equal(r.body.error, "viewer_context_required");
    }
    assert.equal((await as(gran)("POST", `/api/events/${musical}/stream/access`)).status, 403, "a viewer can't use the district gate");
  });

  it("a free public stream opens without a pass; a paid one needs the viewer's own pass", async () => {
    const free = await watch(gran, freeShow);
    assert.equal(free.status, 200, JSON.stringify(free.body)); assert.equal(free.body.data.accessMode, "free");
    const none = await watch(gran, musical);
    assert.equal(none.status, 403); assert.equal(none.body.error, "stream_pass_required");
    await buyAndPay(gran, musicalPass, 1);
    const ok = await watch(gran, musical);
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.match(ok.body.data.token, /\./);
    assert.deepEqual(Object.keys(ok.body.data).sort(), ["accessMode", "eventId", "expiresAt", "mediaPolicy", "playback", "playbackEnabled", "playbackReason", "token"], "no stream, school or student details");
    assert.equal((await watch(aunt, musical)).body.error, "stream_pass_required", "another viewer's pass doesn't count");

    const v = await check(gran, musical, ok.body.data.token);
    assert.equal(v.status, 200, JSON.stringify(v.body)); assert.equal(v.body.data.valid, true);
    const stolen = await check(aunt, musical, ok.body.data.token);
    assert.equal(stolen.status, 403); assert.equal(stolen.body.error, "stream_token_scope_mismatch");
    assert.equal((await check(gran, freeShow, ok.body.data.token)).body.error, "stream_token_scope_mismatch", "a token is for one event");
    const roles = (await admin.query("SELECT array_agg(DISTINCT detail) AS d FROM audit_events WHERE action='stream_access' AND actor_role='viewer'")).rows[0].d;
    assert.ok(roles.every(d => d.includes("viewer=1")));
  });

  it("the kill switch, media consent and the district switch close the stream, also for a token already issued", async () => {
    const token = (await watch(gran, musical)).body.data.token;
    assert.equal((await stream(musical, { audience: "public", accessMode: "paid_pass", liveEnabled: false })).status, 200);
    assert.equal((await watch(gran, musical)).body.error, "stream_live_kill_switch_off");
    assert.equal((await check(gran, musical, token)).body.error, "stream_live_kill_switch_off");

    const asset = (await admin.query(`INSERT INTO activity_media_assets(district_id,school_id,event_id,media_kind,storage_key,mime_type,byte_size,uploaded_by)
       VALUES($1,$2,$3,'video','events/musical.mp4','video/mp4',1024,$4) RETURNING id`, [ID.d1, ID.s1, musical, USERS.p1[0]])).rows[0].id;
    await admin.query(`INSERT INTO activity_media_participants(district_id,school_id,media_asset_id,student_id,consent_status,added_by)
       VALUES($1,$2,$3,$4,'pending',$5)`, [ID.d1, ID.s1, asset, ID.alice, USERS.p1[0]]);
    assert.equal((await stream(musical, { audience: "public", accessMode: "paid_pass", mediaConsentRequired: true, unconsentedMinorsMasked: false })).status, 200);
    assert.equal((await watch(gran, musical)).body.error, "media_consent_masking_required");
    assert.equal((await stream(musical, { audience: "public", accessMode: "paid_pass", mediaConsentRequired: true, unconsentedMinorsMasked: true })).status, 200);
    const masked = await watch(gran, musical);
    assert.equal(masked.status, 200, JSON.stringify(masked.body)); assert.equal(masked.body.data.mediaPolicy.unconsentedExcludedOrBlurred, true);

    assert.equal((await as(supt)("PUT", "/api/stream-provider/public-streams", { allowed: false })).status, 200);
    assert.equal((await watch(gran, musical)).body.error, "stream_not_found");
    assert.equal((await check(gran, musical, masked.body.data.token)).body.error, "stream_not_found");
    assert.equal((await as(supt)("PUT", "/api/stream-provider/public-streams", { allowed: true })).status, 200);
    assert.equal((await stream(musical, { audience: "school", accessMode: "paid_pass", mediaConsentRequired: true, unconsentedMinorsMasked: true })).status, 200);
    assert.equal((await watch(gran, musical)).body.error, "stream_not_found", "a stream the school takes back from the public closes");
    assert.equal((await stream(musical, { audience: "public", accessMode: "paid_pass", mediaConsentRequired: true, unconsentedMinorsMasked: true })).status, 200);
  });

  it("a refund ends the viewer's access, also for a token already issued", async () => {
    const token = (await watch(gran, musical)).body.data.token;
    const sale = (await as(principal)("GET", "/api/commerce/report")).body.data.payments.find(p => p.payer === "Gran");
    assert.equal((await as(principal)("POST", `/api/commerce/payments/${sale.id}/refund`, {})).status, 201, "the principal asks");
    const waiting = (await as(supt)("GET", "/api/commerce/refund-requests")).body.data.find(x => x.paymentId === sale.id);
    assert.equal((await as(supt)("POST", `/api/commerce/refund-requests/${waiting.id}/decision`, { decision: "approved" })).body.data.status, "refunded");
    assert.equal((await watch(gran, musical)).body.error, "stream_pass_required");
    assert.equal((await check(gran, musical, token)).body.error, "stream_pass_required");
  });
});
