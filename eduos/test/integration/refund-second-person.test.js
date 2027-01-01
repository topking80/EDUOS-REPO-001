// FIN-13 (db/436): a second person on every ticket and marketplace refund,
// against real PostgreSQL as the runtime role. A principal or the superintendent
// asks; a different leader, or an office official delegated for that school (or
// for district purchases), confirms; the database refuses any other way.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/refund-second-person.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const ALL = { dpa_signed: true, coppa: true, ferpa_school_official: true, data_minimized: true, no_ads_or_profiling: true, no_tracking_or_biometrics: true, deletion_on_request: true, security_reviewed: true };
const SEC = { sec1: "a0000000-0000-4000-8000-0000000000e1", sec2: "a0000000-0000-4000-8000-0000000000e2" };
const hours = h => new Date(Date.now() + h * 3600_000).toISOString();
const days = d => new Date(Date.now() + d * 86400_000).toISOString();

describe("FIN-13: a second person on ticket and marketplace refunds", { skip }, () => {
  let db, idp, server, admin, s = {}, eventId, typeId, n = 0;
  const as = who => client(server.base, s[who]);
  const ask = (who, pid) => as(who)("POST", `/api/commerce/payments/${pid}/refund`, {});
  const waiting = async who => (await as(who)("GET", "/api/commerce/refund-requests")).body.data;
  const decide = (who, id, decision = "approved") => as(who)("POST", `/api/commerce/refund-requests/${id}/decision`, { decision });
  const name = (who, body) => as(who)("PUT", "/api/commerce/refund-delegates", body);
  const requestFor = async pid => (await admin.query("SELECT * FROM viewer_refund_requests WHERE payment_id=$1 ORDER BY requested_at DESC LIMIT 1", [pid])).rows[0];
  const statusOf = async pid => (await admin.query("SELECT status FROM commerce_payments WHERE id=$1", [pid])).rows[0].status;
  const refundLines = async pid => (await admin.query("SELECT count(DISTINCT edal_entry_id)::int AS n FROM commerce_ledger_entries WHERE payment_id=$1 AND entry_kind='refund'", [pid])).rows[0].n;

  async function sale() {
    const buy = await as("pa")("POST", `/api/events/${eventId}/tickets`, { ticketTypeId: typeId, quantity: 1, idempotencyKey: `fin13-sale-${++n}-${"x".repeat(12)}` });
    assert.equal(buy.status, 201, JSON.stringify(buy.body));
    const paid = await as("pa")("POST", `/api/commerce/payments/${buy.body.data.payment.id}/confirm`, {});
    assert.equal(paid.body.data.status, "succeeded", JSON.stringify(paid.body));
    return { id: buy.body.data.payment.id, code: paid.body.data.tickets[0].code };
  }
  // What the runtime role itself can do, as a given person, without the API.
  async function directly(who, role, schoolId, sql, params) {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await app.query("BEGIN");
      for (const [k, v] of [["app.district_id", ID.d1], ["app.user_id", who], ["app.role", role], ["app.school_id", schoolId || ""]]) await app.query("SELECT set_config($1,$2,true)", [k, v]);
      return await app.query(sql, params);
    } finally { await app.query("ROLLBACK").catch(() => {}); await app.end(); }
  }

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [sub, school] of [["sec1", ID.s1], ["sec2", ID.s2]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$4,$5)", [SEC[sub], idp.issuer, sub, `Secretary ${sub}`, `${sub}@d1.test`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,'school_secretary',true)", [SEC[sub], ID.d1, school]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const who of ["supt1", "supt1b", "supt2", "p1", "p2", "t1", "vp1", "pa", "sec1", "sec2"]) s[who] = await login(server.base, idp, who, { email_verified: true });
    assert.equal((await as("supt1")("PUT", "/api/commerce/payment-methods", { enabledMethods: ["sandbox"], defaultMethod: "sandbox" })).status, 200);
    assert.equal((await as("supt1")("PUT", "/api/commerce/settings", { enabled: true })).status, 200);
    const act = await as("p1")("POST", "/api/activities", { kind: "sport", title: "Falcons Football", status: "published" });
    const ev = await as("p1")("POST", `/api/activities/${act.body.data.id}/events`, { title: "Friday Night Football", startsAt: hours(48), endsAt: hours(51), venue: "Main field", publish: true });
    assert.equal(ev.status, 201, JSON.stringify(ev.body)); eventId = ev.body.data.id;
    typeId = (await as("p1")("POST", `/api/events/${eventId}/ticket-types`, { name: "Adult", priceCents: 1000, capacity: 100, salesOpen: true })).body.data.id;
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("asking refunds nothing, and the asker can never confirm", async () => {
    const p = await sale();
    const r = await ask("p1", p.id);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.data.status, "waiting_for_second_person");
    assert.equal(await statusOf(p.id), "succeeded");
    assert.equal(await refundLines(p.id), 0);
    assert.equal((await ask("p1", p.id)).body.error, "refund_already_requested");
    assert.equal((await ask("supt1", p.id)).body.error, "refund_already_requested");
    const [mine] = (await waiting("p1")).filter(x => x.paymentId === p.id);
    assert.deepEqual([mine.mine, mine.canConfirm], [true, false]);
    assert.equal((await decide("p1", mine.id)).body.error, "refund_confirm_not_allowed");
    assert.equal(await statusOf(p.id), "succeeded");
    // Nobody else without the right sees or confirms it.
    for (const who of ["p2", "t1", "pa", "sec1", "sec2"]) {
      assert.deepEqual((await waiting(who)).filter(x => x.paymentId === p.id), [], who);
      assert.equal((await decide(who, mine.id)).status, 403, who);
    }
    assert.equal((await decide("supt2", mine.id)).status, 404, "another district");
    const done = await decide("supt1", mine.id);
    assert.equal(done.status, 200, JSON.stringify(done.body)); assert.equal(done.body.data.status, "refunded");
    assert.equal((await decide("supt1", mine.id)).status, 404, "decided once");
    assert.equal(await refundLines(p.id), 1);
  });

  it("a vice principal acts with the principal's authority: asks, confirms, and a delegate confirms their ask", async () => {
    const p = await sale();
    assert.equal((await ask("p1", p.id)).status, 201);
    const [seen] = (await waiting("vp1")).filter(x => x.paymentId === p.id);
    assert.equal(seen.canConfirm, true);
    assert.equal((await decide("vp1", seen.id)).body.data.status, "refunded");

    const q = await sale();
    assert.equal((await ask("vp1", q.id)).status, 201);
    assert.equal((await decide("vp1", (await requestFor(q.id)).id)).status, 403, "never their own");
    assert.equal((await name("p1", { userId: SEC.sec1, expiresAt: days(30) })).status, 200);
    const done = await decide("sec1", (await requestFor(q.id)).id);
    assert.equal(done.status, 200, JSON.stringify(done.body)); assert.equal(done.body.data.status, "refunded");
    const ran = (await admin.query("SELECT actor_user_id, actor_role FROM audit_events WHERE action='refund' AND resource_id=$1", [q.id])).rows[0];
    assert.deepEqual([ran.actor_user_id, ran.actor_role], [USERS.vp1[0], "vice_principal"]);
    assert.equal((await as("p1")("POST", "/api/commerce/refund-delegates/remove", { userId: SEC.sec1 })).status, 200);
  });

  it("only a principal (own school) or the superintendent names a delegate: a school secretary, for up to 90 days", async () => {
    const body = { userId: SEC.sec1, expiresAt: days(30) };
    for (const who of ["t1", "vp1", "sec1"]) assert.equal((await name(who, body)).status, 403, who);
    assert.equal((await name("p2", body)).body.error, "refund_delegate_not_eligible", "not that principal's school");
    assert.equal((await name("p1", { userId: USERS.t1[0], expiresAt: days(30) })).body.error, "refund_delegate_not_eligible", "not office staff");
    assert.equal((await name("p1", { userId: USERS.p1[0], expiresAt: days(30) })).body.error, "refund_delegate_not_eligible", "nobody names themselves");
    assert.equal((await name("p1", { userId: SEC.sec1, expiresAt: days(91) })).body.error, "refund_delegate_expiry_invalid");
    assert.equal((await name("supt2", { ...body, schoolId: ID.s1 })).status, 403, "another district");
    const app = new pg.Client(db.appUrl); await app.connect();
    try { await assert.rejects(app.query("SELECT * FROM refund_delegates"), /permission denied/); } finally { await app.end(); }
  });

  it("a delegated office official confirms a leader's request, and the refund runs as that leader", async () => {
    const p = await sale();
    assert.equal((await name("p1", { userId: SEC.sec1, expiresAt: days(30) })).status, 200);
    assert.equal((await name("p2", { userId: SEC.sec2, expiresAt: days(30) })).status, 200);
    assert.deepEqual((await as("p1")("GET", "/api/commerce/refund-delegates")).body.data.map(d => d.name), ["Secretary sec1"]);
    assert.equal((await ask("p1", p.id)).status, 201);
    assert.equal((await ask("sec1", p.id)).status, 403, "a delegate has no direct route");
    assert.deepEqual((await waiting("sec2")).filter(x => x.paymentId === p.id), [], "another school's delegate");
    // A delegate who has moved to another school keeps no say over the old one.
    await assert.rejects(directly(SEC.sec1, "school_secretary", ID.s2, "SELECT * FROM eduos_refund_decide($1,'approved')", [(await requestFor(p.id)).id]), /not allowed/);
    const [req] = (await waiting("sec1")).filter(x => x.paymentId === p.id);
    assert.equal(req.canConfirm, true);
    assert.equal((await decide("sec2", req.id)).status, 403);
    const done = await decide("sec1", req.id);
    assert.equal(done.status, 200, JSON.stringify(done.body)); assert.equal(done.body.data.status, "refunded");
    const row = await requestFor(p.id);
    assert.deepEqual([row.requested_by, row.decided_by, row.status], [USERS.p1[0], SEC.sec1, "approved"]);
    assert.ok(row.spent_at);
    const audit = (await admin.query("SELECT action,actor_user_id,detail FROM audit_events WHERE action IN ('confirm_refund_request','refund') AND (resource_id=$1 OR resource_id=$2)", [p.id, req.id])).rows;
    assert.equal(audit.find(a => a.action === "confirm_refund_request").actor_user_id, SEC.sec1);
    const ran = audit.find(a => a.action === "refund");
    assert.equal(ran.actor_user_id, USERS.p1[0]); assert.match(ran.detail, new RegExp(`confirmedBy=${SEC.sec1}`));
    assert.equal(await refundLines(p.id), 1);
  });

  it("a removed or expired delegation, and a request no leader asked for, are refused", async () => {
    const p = await sale();
    assert.equal((await ask("p1", p.id)).status, 201);
    const id = (await requestFor(p.id)).id;
    assert.equal((await as("p1")("POST", "/api/commerce/refund-delegates/remove", { userId: SEC.sec1 })).status, 200);
    assert.equal((await decide("sec1", id)).status, 403, "removed");
    assert.equal((await name("p1", { userId: SEC.sec1, expiresAt: days(30) })).status, 200);
    await admin.query("UPDATE refund_delegates SET named_at=now()-interval '2 days', expires_at=now()-interval '1 day' WHERE user_id=$1 AND removed_at IS NULL", [SEC.sec1]);
    assert.equal((await decide("sec1", id)).status, 403, "expired");
    assert.equal((await name("p1", { userId: SEC.sec1, expiresAt: days(30) })).status, 200);
    // Asked by someone who may not ask: a delegate cannot confirm it, and a leader is told why.
    await admin.query("UPDATE viewer_refund_requests SET requested_by=$2 WHERE id=$1", [id, USERS.t1[0]]);
    assert.equal((await decide("sec1", id)).status, 403);
    assert.equal((await decide("p1", id)).body.error, "refund_asker_not_eligible");
    assert.equal(await statusOf(p.id), "succeeded");
    assert.equal((await decide("p1", id, "declined")).status, 200);
  });

  it("the asker withdraws and others cannot; a declined or withdrawn request cannot be confirmed", async () => {
    const p = await sale();
    assert.equal((await ask("p1", p.id)).status, 201);
    const first = (await requestFor(p.id)).id;
    assert.equal((await decide("supt1", first, "withdrawn")).status, 403);
    assert.equal((await decide("p1", first, "withdrawn")).status, 200);
    assert.equal((await decide("supt1", first)).status, 404);
    assert.equal((await ask("p1", p.id)).status, 201, "can ask again");
    const second = (await requestFor(p.id)).id;
    assert.equal((await decide("supt1", second, "declined")).status, 200);
    assert.equal((await decide("supt1", second)).status, 404);
    assert.equal(await statusOf(p.id), "succeeded");
  });

  it("two people confirming at once make one refund; a ticket scanned in between blocks it", async () => {
    const p = await sale();
    assert.equal((await ask("p1", p.id)).status, 201);
    const id = (await requestFor(p.id)).id;
    const both = await Promise.all([decide("supt1", id), decide("sec1", id)]);
    assert.deepEqual(both.map(r => r.status).sort(), [200, 404], JSON.stringify(both.map(r => r.body)));
    assert.equal(await refundLines(p.id), 1);

    const used = await sale();
    assert.equal((await ask("p1", used.id)).status, 201);
    assert.equal((await as("p1")("POST", `/api/events/${eventId}/check-in`, { ticketCode: used.code })).status, 200);
    const pending = (await requestFor(used.id)).id;
    const r = await decide("supt1", pending);
    assert.equal(r.status, 409); assert.equal(r.body.error, "ticket_already_used");
    assert.equal((await requestFor(used.id)).status, "pending", "the decision rolled back");
    assert.equal(await statusOf(used.id), "succeeded");
  });

  it("the database refuses a refund without a confirmed request from two people", async () => {
    const p = await sale();
    const move = "UPDATE commerce_payments SET status='refund_pending', pending_since=now(), pending_actor='{}'::jsonb WHERE id=$1";
    await assert.rejects(directly(USERS.supt1[0], "superintendent", "", move, [p.id]), /second person/);
    assert.equal((await ask("p1", p.id)).status, 201);
    await assert.rejects(directly(USERS.p1[0], "principal", ID.s1, move, [p.id]), /second person/, "a waiting request is not a yes");
    await assert.rejects(directly(USERS.p1[0], "principal", ID.s1, "SELECT * FROM eduos_refund_decide($1,'approved')", [(await requestFor(p.id)).id]), /not allowed/);
    await admin.query("UPDATE viewer_refund_requests SET status='approved', decided_by=$2, decided_at=now() WHERE payment_id=$1 AND status='pending'", [p.id, USERS.supt1[0]]);
    await assert.rejects(directly(USERS.supt1b[0], "superintendent", "", move, [p.id]), /second person/, "a third person is neither of the two");
    assert.equal((await directly(USERS.supt1[0], "superintendent", "", move, [p.id])).rowCount, 1);
    await admin.query("UPDATE viewer_refund_requests SET spent_at=now() WHERE payment_id=$1", [p.id]);
    await assert.rejects(directly(USERS.supt1[0], "superintendent", "", move, [p.id]), /second person/, "one confirmation, one attempt");
  });

  it("a district purchase: the superintendent asks, a district delegate confirms", async () => {
    const v = await as("supt1")("POST", "/api/marketplace/vendors", { name: "MathCo", website: "https://mathco.example" });
    const l = await as("supt1")("POST", "/api/marketplace/listings", { vendorId: v.body.data.id, name: "Math Garden", category: "Math", description: "Adaptive practice.", launchUrl: "https://mathgarden.example/launch" });
    const listingId = l.body.data.id;
    assert.equal((await as("supt1")("POST", `/api/marketplace/listings/${listingId}/review`, { status: "approved", checklist: ALL, dpaExpiresOn: "2099-06-30" })).status, 200);
    const req = await as("t1")("POST", `/api/marketplace/listings/${listingId}/request`, { reason: "Grade 3 math", seats: 30 });
    assert.equal((await as("supt1")("POST", `/api/marketplace/requests/${req.body.data.id}/approve`, {})).status, 200);
    const fe = (await as("supt1")("GET", "/api/commerce/marketplace")).body.data.licenses[0];
    assert.equal((await as("supt1")("POST", `/api/commerce/marketplace/listings/${listingId}/price`, { unitPriceCents: 1250, priceUnit: "seat" })).status, 200);
    const co = await as("supt1")("POST", `/api/commerce/marketplace/fee-events/${fe.feeEventId}/checkout`, { idempotencyKey: `fin13-market-${"x".repeat(12)}` });
    assert.equal(co.status, 201, JSON.stringify(co.body));
    const pid = co.body.data.payment.id;
    assert.equal((await as("supt1")("POST", `/api/commerce/payments/${pid}/confirm`, {})).body.data.status, "succeeded");
    assert.equal((await ask("p1", pid)).status, 404, "principals don't refund district purchases");
    assert.equal((await ask("supt1b", pid)).body.error, "refund_purchaser_only");
    assert.equal((await ask("supt1", pid)).status, 201);
    const id = (await requestFor(pid)).id;
    assert.equal((await decide("sec2", id)).status, 403, "a school delegation doesn't cover district purchases");
    assert.equal((await decide("p1", id)).status, 403);
    assert.equal((await name("supt1", { userId: SEC.sec2, expiresAt: days(30) })).status, 200);
    const done = await decide("sec2", id);
    assert.equal(done.status, 200, JSON.stringify(done.body)); assert.equal(done.body.data.status, "refunded");
    assert.equal(await statusOf(pid), "refunded");
  });
});
