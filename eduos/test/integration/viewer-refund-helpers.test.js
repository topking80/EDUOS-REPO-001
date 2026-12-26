// WATCH-01 slice 9 part 2 (db/368): refund helpers for viewer passes, against
// real PostgreSQL as the runtime role. The owner chose "Helper asks,
// principal confirms": a school's principal (or the superintendent) names
// staff there as helpers; a helper sees only that school's viewer sales and
// asks for a refund; the principal or superintendent confirms it, and the
// district's own refund runs as them. Family sales, another school's sales,
// a second refund and a helper confirming are all refused. Sandbox only.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/viewer-refund-helpers.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const hours = h => new Date(Date.now() + h * 3600_000).toISOString();
const days = d => new Date(Date.now() + d * 86400_000).toISOString();
const key = n => `refund-helper-key-${n}-${"0".repeat(20)}`;

describe("WATCH-01 refund helpers: helper asks, principal confirms", { skip }, () => {
  let db, district, google, server, admin, s = {}, gran, aunt, granSale, auntSale, familySale, otherSchoolSale;
  const as = who => client(server.base, typeof who === "string" ? s[who] : who);
  const name = (who, body) => as(who)("PUT", "/api/commerce/viewer-refund-helpers", body);
  const ask = (who, paymentId) => as(who)("POST", `/api/commerce/viewer-sales/${paymentId}/refund-request`);
  const decide = (who, id, decision) => as(who)("POST", `/api/commerce/viewer-refund-requests/${id}/decision`, { decision });

  async function viewerSession(sub, nm) {
    const start = await fetch(`${server.base}/auth/viewer/google/login`, { redirect: "manual" });
    const a = new URL(start.headers.get("location"));
    const code = crypto.randomBytes(12).toString("hex");
    google.codes.set(code, { sub, nonce: a.searchParams.get("nonce"), email: `${sub}@example.test`, email_verified: true, name: nm });
    const cb = await fetch(`${server.base}/auth/viewer/google/callback?code=${code}&state=${encodeURIComponent(a.searchParams.get("state"))}`,
      { redirect: "manual", headers: { cookie: cookieOf(start, "eduos_viewer_state_") } });
    const cookie = cookieOf(cb, "eduos_session=");
    const csrf = (await (await fetch(`${server.base}/api/csrf`, { headers: { cookie } })).json()).csrfToken;
    return { cookie, csrf };
  }
  async function show(principal, title) {
    const r = await as(principal)("POST", "/api/events", { eventKind: "play", title, startsAt: hours(3), endsAt: hours(5), venue: "Hall", publish: true });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await as(principal)("PUT", `/api/events/${r.body.data.id}/stream`, { liveEnabled: true, audience: "public", accessMode: "paid_pass" })).status, 200);
    const t = await as(principal)("POST", `/api/events/${r.body.data.id}/ticket-types`, { name: `${title} stream`, passKind: "stream_pass", priceCents: 700, capacity: 100, salesOpen: true });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    return [r.body.data.id, t.body.data.id];
  }
  async function viewerBuys(who, typeId, n) {
    const r = await as(who)("POST", "/api/viewer/passes", { ticketTypeId: typeId, idempotencyKey: key(n), paymentMethod: "sandbox" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const c = await as(who)("POST", `/api/viewer/passes/${r.body.data.order.id}/confirm`, { testOutcome: "sandbox_success" });
    assert.equal(c.body.data.status, "succeeded", JSON.stringify(c.body));
    return r.body.data.payment.id;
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
    for (const who of ["p1", "p2", "t1", "vp1", "pa", "supt1", "supt2"]) s[who] = await login(server.base, district, who, { email_verified: true });
    assert.equal((await as("supt1")("PUT", "/api/commerce/payment-methods", { enabledMethods: ["sandbox"], defaultMethod: "sandbox" })).status, 200);
    assert.equal((await as("supt1")("PUT", "/api/commerce/settings", { enabled: true })).status, 200);
    assert.equal((await as("supt1")("PUT", "/api/stream-provider/public-streams", { allowed: true })).status, 200);
    const [musical, musicalPass] = await show("p1", "Spring musical");
    const [, otherPass] = await show("p2", "Choir night");
    [gran, aunt] = [await viewerSession("refund-gran", "Gran"), await viewerSession("refund-aunt", "Aunt")];
    granSale = await viewerBuys(gran, musicalPass, 1);
    auntSale = await viewerBuys(aunt, musicalPass, 2);
    otherSchoolSale = await viewerBuys(gran, otherPass, 3);
    const fam = await as("pa")("POST", `/api/events/${musical}/tickets`, { ticketTypeId: musicalPass, quantity: 1, idempotencyKey: key(4), paymentMethod: "sandbox" });
    assert.equal(fam.status, 201, JSON.stringify(fam.body)); familySale = fam.body.data.payment.id;
    assert.equal((await as("pa")("POST", `/api/commerce/payments/${familySale}/confirm`, { testOutcome: "sandbox_success" })).status, 200);
  });
  after(async () => { await server?.stop(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.(); });

  it("only a school's principal or the superintendent names a helper, from that school's staff, for up to 90 days", async () => {
    assert.equal((await as("t1")("GET", "/api/commerce/viewer-sales")).status, 403, "not a helper yet");
    assert.equal((await ask("t1", granSale)).body.error, "refund_helper_required");
    assert.equal((await name("t1", { userId: USERS.vp1[0], expiresAt: days(30) })).status, 403, "a teacher can't name anyone");
    assert.equal((await name("p1", { userId: USERS.p1[0], expiresAt: days(30) })).body.error, "refund_helper_not_eligible", "nobody names themselves");
    assert.equal((await name("p1", { userId: USERS.pa[0], expiresAt: days(30) })).body.error, "refund_helper_not_eligible", "a parent isn't staff");
    assert.equal((await name("p2", { userId: USERS.t1[0], expiresAt: days(30) })).body.error, "refund_helper_not_eligible", "another school's teacher");
    assert.equal((await name("p1", { userId: USERS.t1[0], expiresAt: days(91) })).body.error, "refund_helper_expiry_invalid");
    assert.equal((await name("supt2", { userId: USERS.t1[0], expiresAt: days(30), schoolId: ID.s1 })).status, 403, "another district");
    const r = await name("p1", { userId: USERS.t1[0], expiresAt: days(30) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual((await as("p1")("GET", "/api/commerce/viewer-refund-helpers")).body.data.map(h => h.name), ["Teacher S1"]);
    assert.deepEqual((await as("supt1")("GET", `/api/commerce/viewer-refund-helpers?schoolId=${ID.s1}`)).body.data.map(h => h.name), ["Teacher S1"]);
  });

  it("a helper sees only their school's viewer sales and asks once; family and other-school sales are refused", async () => {
    const sales = await as("t1")("GET", "/api/commerce/viewer-sales");
    assert.equal(sales.status, 200, JSON.stringify(sales.body));
    assert.deepEqual(sales.body.data.map(x => x.payer).sort(), ["Aunt", "Gran"], "no family sale, no other school");
    assert.ok(sales.body.data.every(x => x.canRequest));
    assert.equal((await ask("t1", familySale)).body.error, "payment_not_found");
    assert.equal((await ask("t1", otherSchoolSale)).body.error, "payment_not_found");
    assert.equal((await ask("t1", granSale)).status, 201);
    assert.equal((await ask("t1", granSale)).body.error, "refund_already_requested");
    assert.equal((await as("t1")("GET", "/api/commerce/report")).status, 403, "a helper doesn't get the school's report");
    assert.equal((await as("t1")("GET", "/api/commerce/viewer-refund-requests")).status, 403, "a helper can't see the queue to confirm");
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await assert.rejects(app.query("SELECT * FROM viewer_refund_requests"), /permission denied/);
      await assert.rejects(app.query("SELECT * FROM viewer_refund_delegates"), /permission denied/);
    } finally { await app.end(); }
  });

  it("the principal confirms: the district's refund runs as them, once; a helper can't confirm", async () => {
    const queue = await as("p1")("GET", "/api/commerce/viewer-refund-requests");
    assert.equal(queue.status, 200, JSON.stringify(queue.body));
    assert.deepEqual(queue.body.data.map(q => [q.payer, q.requestedBy]), [["Gran", "Teacher S1"]]);
    const id = queue.body.data[0].id;
    assert.equal((await decide("t1", id, "approved")).status, 403, "a helper has no refund permission");
    assert.equal((await decide("p2", id, "approved")).status, 403, "another school's principal");
    const ok = await decide("p1", id, "approved");
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const pay = (await admin.query("SELECT status FROM commerce_payments WHERE id=$1", [granSale])).rows[0];
    assert.equal(pay.status, "refunded");
    assert.equal((await decide("p1", id, "approved")).status, 404, "a request is decided once");
    assert.equal((await ask("t1", granSale)).body.error, "payment_not_refundable", "no second refund of the same sale");
    const refundLines = (await admin.query("SELECT count(*)::int AS n FROM commerce_ledger_entries WHERE payment_id=$1 AND entry_kind='refund'", [granSale])).rows[0].n;
    assert.ok(refundLines > 0, "the refund has its breakdown lines");
    const who = (await admin.query("SELECT array_agg(action ORDER BY action) AS a FROM audit_events WHERE resource_type IN ('viewer_refund_request','commerce_payment') AND action LIKE '%refund%'")).rows[0].a;
    assert.ok(who.includes("request_refund") && who.includes("confirm_refund_request"));
  });

  it("the superintendent can decline; the sale stays paid. Removing a helper ends their access", async () => {
    assert.equal((await ask("t1", auntSale)).status, 201);
    const id = (await as("supt1")("GET", `/api/commerce/viewer-refund-requests?schoolId=${ID.s1}`)).body.data[0].id;
    assert.equal((await decide("supt1", id, "declined")).status, 200);
    assert.equal((await admin.query("SELECT status FROM commerce_payments WHERE id=$1", [auntSale])).rows[0].status, "succeeded");
    assert.equal((await as("p1")("POST", "/api/commerce/viewer-refund-helpers/remove", { userId: USERS.t1[0] })).status, 200);
    assert.equal((await as("t1")("GET", "/api/commerce/viewer-sales")).status, 403);
    assert.equal((await ask("t1", auntSale)).body.error, "refund_helper_required");
  });
});
