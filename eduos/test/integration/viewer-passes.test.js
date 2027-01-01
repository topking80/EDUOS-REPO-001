// WATCH-01 slice 3: a viewer buys a stream pass in the sandbox, against real
// PostgreSQL as the runtime role. Refusals first: no admission tickets, no
// school-only streams, no district sessions, no one else's orders. Then a
// stream pass and a season pass go through the district's own checkout, the
// school refunds one, and the database holds the same rules on its own.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/viewer-passes.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const hours = h => new Date(Date.now() + h * 3600_000).toISOString();
const key = n => `viewer-pass-key-${n}-${"0".repeat(20)}`;

describe("WATCH-01 viewers buy stream passes", { skip }, () => {
  let db, district, google, server, admin, principal, supt, teacher, gran, aunt;
  let playPass, admission, schoolOnlyPass, seasonPass, play;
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
  async function event(title, audience, body = {}) {
    const r = await as(principal)("POST", "/api/events", { eventKind: "play", title, startsAt: hours(24), endsAt: hours(27), venue: "Auditorium", publish: true });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const s = await as(principal)("PUT", `/api/events/${r.body.data.id}/stream`, { accessMode: "paid_pass", audience, ...body });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    return r.body.data.id;
  }
  async function type(eventId, body) {
    const r = await as(principal)("POST", `/api/events/${eventId}/ticket-types`, { capacity: 100, salesOpen: true, ...body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data.id;
  }
  const buy = (who, ticketTypeId, n, extra = {}) => as(who)("POST", "/api/viewer/passes", { ticketTypeId, idempotencyKey: key(n), paymentMethod: "sandbox", ...extra });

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
    [principal, supt, teacher] = await Promise.all(["p1", "supt1", "t1"].map(s => login(server.base, district, s, { email_verified: true })));
    assert.equal((await as(supt)("PUT", "/api/commerce/payment-methods", { enabledMethods: ["sandbox"], defaultMethod: "sandbox" })).status, 200);
    assert.equal((await as(supt)("PUT", "/api/commerce/settings", { enabled: true })).status, 200);
    assert.equal((await as(supt)("PUT", "/api/stream-provider/public-streams", { allowed: true })).status, 200);

    play = await event("Spring musical", "public");
    playPass = await type(play, { name: "Musical stream", passKind: "stream_pass", priceCents: 800 });
    admission = await type(play, { name: "Front row", passKind: "admission", priceCents: 1200 });
    const assembly = await event("Awards assembly", "school");
    schoolOnlyPass = await type(assembly, { name: "Assembly stream", passKind: "stream_pass", priceCents: 300 });
    const ss = await as(principal)("POST", "/api/stream-seasons", { title: "Performing arts", schoolYear: "2026-2027", startsAt: hours(-24), endsAt: hours(24 * 180) });
    assert.equal(ss.status, 201, JSON.stringify(ss.body));
    const concert = await event("Winter concert", "public", { streamSeasonId: ss.body.data.id });
    seasonPass = await type(concert, { name: "Season stream", passKind: "season_stream_pass", streamSeasonId: ss.body.data.id, priceCents: 2500 });
    [gran, aunt] = [await viewerSession("pass-gran", "Gran"), await viewerSession("pass-aunt", "Aunt")];
  });
  after(async () => { await server?.stop(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.(); });

  it("the catalog names each pass's ticket type; a viewer can't buy admission, a school-only stream, or with a bad request", async () => {
    const item = (await as(gran)("GET", "/api/viewer/events")).body.data.find(e => e.eventId === play);
    assert.deepEqual(item.passes, [{ ticketTypeId: playPass, kind: "stream_pass", priceCents: 800, currency: "USD" }]);
    for (const t of [admission, schoolOnlyPass, crypto.randomUUID()]) {
      const r = await buy(gran, t, `refused-${t}`);
      assert.equal(r.status, 404, JSON.stringify(r.body)); assert.equal(r.body.error, "pass_not_available");
    }
    assert.equal((await buy(gran, playPass, 0, { quantity: 2 })).status, 400, "no extra fields: one pass per order");
    assert.equal((await as(gran)("POST", "/api/viewer/passes", { ticketTypeId: playPass, idempotencyKey: "short" })).status, 400);
    for (const who of [principal, supt, teacher]) {
      const r = await as(who)("GET", "/api/viewer/passes");
      assert.equal(r.status, 403); assert.equal(r.body.error, "viewer_context_required");
    }
    assert.equal((await as(gran)("GET", "/api/commerce/status")).status, 403, "a viewer reaches no district commerce route");
    assert.equal(Number((await admin.query("SELECT count(*) FROM event_ticket_orders WHERE ticket_type_id = ANY($1)", [[admission, schoolOnlyPass]])).rows[0].count), 0);
  });

  it("a viewer buys a stream pass in the sandbox; a replay returns the same order; no ticket codes or school details come back", async () => {
    const r = await buy(gran, playPass, 1);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const { order, payment } = r.body.data;
    assert.equal(order.status, "payment_pending"); assert.equal(order.totalCents, 800);
    assert.equal(payment.status, "requires_confirmation"); assert.equal(payment.sandbox, true);
    const again = await buy(gran, playPass, 1);
    assert.equal(again.status, 201); assert.equal(again.body.data.order.id, order.id); assert.equal(again.body.data.payment.id, payment.id); assert.equal(again.body.data.replayed, true);
    assert.equal((await buy(gran, seasonPass, 1)).body.error, "idempotency_key_reused");

    const conf = await as(gran)("POST", `/api/viewer/passes/${order.id}/confirm`, { testOutcome: "sandbox_success" });
    assert.equal(conf.status, 200, JSON.stringify(conf.body));
    assert.equal(conf.body.data.status, "succeeded"); assert.match(conf.body.data.receipt.number, /^R-\d{8}-[0-9A-F]{10}$/);
    assert.deepEqual(Object.keys(conf.body.data).sort(), ["order", "payment", "receipt", "status"], "no ticket codes");
    const mine = (await as(gran)("GET", "/api/viewer/passes")).body.data;
    assert.equal(mine.length, 1);
    assert.deepEqual(Object.keys(mine[0]).sort(), ["currency", "eventId", "orderId", "paidAt", "passKind", "paymentId", "paymentStatus", "refundedAt", "school", "startsAt", "status", "title", "totalCents"]);
    assert.equal(mine[0].status, "paid"); assert.equal(mine[0].passKind, "stream_pass"); assert.equal(mine[0].title, "Spring musical"); assert.equal(mine[0].paymentStatus, "succeeded");

    // The buyer is the viewer's own users row: no district membership, an issuer no identity provider uses.
    const buyer = (await admin.query(`SELECT u.oidc_issuer, u.display_name, o.buyer_user_id,
        (SELECT count(*)::int FROM district_users d WHERE d.user_id=u.id) AS districts
        FROM event_ticket_orders o JOIN users u ON u.id=o.buyer_user_id WHERE o.id=$1`, [order.id])).rows[0];
    assert.deepEqual([buyer.oidc_issuer, buyer.display_name, buyer.districts], ["urn:eduos:viewer", "Gran", 0]);
    // The existing books: the settlement in EDAL by the buyer, the split in the ledger, a receipt, and audit as 'viewer'.
    const books = (await admin.query(`SELECT
        (SELECT count(*)::int FROM edal_entries WHERE kind='commerce_settlement' AND recorded_by=$1 AND subject_student_id IS NULL) AS edal,
        (SELECT sum(l.amount_cents)::int FROM commerce_ledger_entries l JOIN commerce_payments p ON p.id=l.payment_id
          WHERE p.ticket_order_id=$2 AND l.line IN ('school_share','district_share','state_share','processing_fee','sales_tax','network_fee')) AS split,
        (SELECT count(*)::int FROM commerce_receipts r JOIN commerce_payments p ON p.id=r.payment_id WHERE p.ticket_order_id=$2 AND r.payer_user_id=$1) AS receipts,
        (SELECT array_agg(DISTINCT actor_role) FROM audit_events WHERE actor_user_id=$1) AS roles`, [buyer.buyer_user_id, order.id])).rows[0];
    assert.equal(books.edal, 1); assert.equal(books.split, 800); assert.equal(books.receipts, 1); assert.deepEqual(books.roles, ["viewer"]);
    // WATCH-01 answer 5: the school's and the district's report give this sale its own breakdown record.
    for (const lead of [principal, supt]) {
      const sale = (await as(lead)("GET", "/api/commerce/report")).body.data.payments.find(p => p.payer === "Gran");
      const settled = sale.breakdown.filter(l => l.kind === "settlement");
      assert.deepEqual(settled.find(l => l.line === "gross"), { kind: "settlement", line: "gross", recipient: "payer", amountCents: 800 });
      assert.equal(settled.filter(l => l.line !== "gross").reduce((n, l) => n + l.amountCents, 0), 800, "the parts add up to the sale");
      assert.ok(settled.some(l => l.recipient === "school") && settled.some(l => l.recipient === "district"), "the school and district shares are named");
    }
  });

  it("a season pass is bought the same way; another viewer sees none of it and can't confirm it", async () => {
    const r = await buy(gran, seasonPass, 2);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await as(gran)("POST", `/api/viewer/passes/${r.body.data.order.id}/confirm`, { testOutcome: "sandbox_success" })).body.data.status, "succeeded");
    assert.deepEqual((await as(gran)("GET", "/api/viewer/passes")).body.data.map(p => p.passKind).sort(), ["season_stream_pass", "stream_pass"]);

    assert.deepEqual((await as(aunt)("GET", "/api/viewer/passes")).body.data, []);
    const theirs = await as(aunt)("POST", `/api/viewer/passes/${r.body.data.order.id}/confirm`, { testOutcome: "sandbox_success" });
    assert.equal(theirs.status, 404); assert.equal(theirs.body.error, "pass_order_not_found");
    // Aunt's own pending pass, declined in the sandbox, leaves nothing paid.
    const own = await buy(aunt, playPass, 3);
    const declined = await as(aunt)("POST", `/api/viewer/passes/${own.body.data.order.id}/confirm`, { testOutcome: "sandbox_decline" });
    assert.equal(declined.status, 200, JSON.stringify(declined.body)); assert.equal(declined.body.data.status, "declined");
    assert.equal((await as(aunt)("GET", "/api/viewer/passes")).body.data[0].status, "cancelled");
  });

  it("the school sees the viewer's sale and refunds it; the viewer's pass shows refunded", async () => {
    const report = await as(principal)("GET", "/api/commerce/report");
    assert.equal(report.status, 200, JSON.stringify(report.body));
    const sale = report.body.data.payments.find(p => p.payer === "Gran" && p.title === "Spring musical");
    assert.ok(sale, "the principal sees the sale"); assert.equal(sale.refundable, true);
    assert.equal((await as(principal)("POST", `/api/commerce/payments/${sale.id}/refund`, {})).status, 201, "the principal asks");
    const waiting = (await as(supt)("GET", "/api/commerce/refund-requests")).body.data.find(x => x.paymentId === sale.id);
    const ref = await as(supt)("POST", `/api/commerce/refund-requests/${waiting.id}/decision`, { decision: "approved" });
    assert.equal(ref.status, 200, JSON.stringify(ref.body)); assert.equal(ref.body.data.status, "refunded");
    const pass = (await as(gran)("GET", "/api/viewer/passes")).body.data.find(p => p.passKind === "stream_pass");
    assert.equal(pass.status, "refunded"); assert.equal(pass.paymentStatus, "refunded"); assert.ok(pass.refundedAt);
    const tickets = (await admin.query("SELECT array_agg(DISTINCT t.status) AS s FROM event_tickets t JOIN commerce_payments p ON p.ticket_order_id=t.order_id WHERE p.id=$1", [sale.id])).rows[0].s;
    assert.deepEqual(tickets, ["refunded"], "a refund ends the pass");
  });

  it("the database holds the rules on its own: stream passes only, one at a time; a buyer row joins no district", async () => {
    const buyer = (await admin.query("SELECT buyer_user_id FROM viewer_accounts WHERE email='pass-gran@example.test'")).rows[0].buyer_user_id;
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      const tryInsert = async (typeId, quantity) => {
        await app.query("BEGIN");
        for (const [k, v] of Object.entries({ "app.district_id": ID.d1, "app.school_id": ID.s1, "app.role": "viewer", "app.user_id": buyer }))
          await app.query("SELECT set_config($1, $2, true)", [k, v]);
        try {
          await app.query(`INSERT INTO event_ticket_orders(district_id,school_id,event_id,buyer_user_id,ticket_type_id,quantity,total_cents,currency,status,idempotency_key)
            VALUES($1,$2,$3,$4,$5,$6,0,'USD','complimentary',$7)`, [ID.d1, ID.s1, play, buyer, typeId, quantity, key(`db-${quantity}-${typeId}`)]);
          return "inserted";
        } catch (e) { return e.code; } finally { await app.query("ROLLBACK"); }
      };
      assert.equal(await tryInsert(admission, 1), "42501", "no admission tickets for a viewer");
      assert.equal(await tryInsert(playPass, 2), "42501", "one pass per order");
      assert.equal(await tryInsert(playPass, 1), "inserted", "the control case passes");
    } finally { await app.end(); }
    await assert.rejects(admin.query("INSERT INTO district_users(district_id,user_id) VALUES($1,$2)", [ID.d1, buyer]), /cannot join a district/);
    const added = await as(supt)("POST", `/api/users/${buyer}/memberships`, { role: "parent" });
    assert.ok(added.status >= 400, `a superintendent can't add a viewer's buyer row to the district (${added.status})`);
    // A viewer's buyer row is never a staff member, parent or pupil in a district.
    assert.equal(Number((await admin.query("SELECT count(*) FROM memberships WHERE user_id=$1", [buyer])).rows[0].count), 0);
  });
});
