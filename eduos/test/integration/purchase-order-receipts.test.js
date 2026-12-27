import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
describe("FIN-05 purchase order receipts", { skip }, () => {
  let db, idp, server, admin, runtime, env, s = {}, vendor, budgetLine;
  const P1 = "a0000000-0000-4000-8000-000000000003";
  const as = name => client(server.base, s[name]);
  const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.body.data; };
  const runtimeAs = async (districtId, userId, role, schoolId, fn) => {
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.membership_role',$3,true)",
        [districtId, userId, role, schoolId]);
      return await fn();
    } finally { await runtime.query("ROLLBACK"); }
  };
  const R = "/api/purchasing/requests", F = "/api/finance/controls", V = "/api/purchasing/vendors";
  const record = (who, requestId, invoiceNumber, amountCents, idempotencyKey) =>
    as(who)("POST", `${R}/${requestId}/invoices`, { invoiceNumber, amountCents, idempotencyKey });
  const read = async requestId => ok(await as("p1")("GET", `${R}/${requestId}/invoices`));

  // A request, its captured quote, its approved FIN-13 action and its issued
  // purchase order, all through the same routes a purchaser uses.
  const newOrder = async (amountCents, tag) => {
    const request = ok(await as("p1")("POST", R, { schoolId: ID.s1, title: `Invoice fixture ${tag}`,
      vendorId: vendor.id, justification: "Approved consumable purchase for invoice testing.",
      amountCents, currency: "USD", idempotencyKey: `fin05-${tag}-request-key-001` }), 201);
    // FIN-04 slice 2: a school purchase order needs its budget line first.
    ok(await as("p1")("POST", `${R}/${request.id}/budget-line`, { budgetLineId: budgetLine.id }), 201);
    ok(await as("vp1")("POST", `${R}/${request.id}/quote`,
      { lineItems: [{ description: "Purchased goods", quantity: 4, unitPriceCents: 100 },
        { description: "Other goods", quantity: 1, unitPriceCents: amountCents - 400 }] }), 201);
    ok(await as("supt1")("POST", `${F}/${request.financialControlId}/decision`, { approve: true }));
    const order = ok(await as("vp1")("POST", `${R}/${request.id}/purchase-order`,
      { idempotencyKey: `fin05-${tag}-order-key-0001` }), 201);
    return { requestId: request.id, order };
  };

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const who of ["supt1", "p1", "p2", "vp1", "pa"]) {
      s[who] = await login(server.base, idp, who);
    }
    vendor = ok(await as("p1")("POST", V, { name: "FIN-05 Invoice Vendor" }), 201);
    // FIN-04 slice 2: every school purchase order in this suite needs a budget line.
    const budget = ok(await as("p1")("POST", "/api/finance/school-budgets",
      { schoolId: ID.s1, fiscalYear: "2025-26" }), 201);
    budgetLine = ok(await as("p1")("POST", `/api/finance/school-budgets/${budget.id}/lines`,
      { lineNo: 1, category: "instruction", description: "FIN-05 invoice orders", amountCents: 10000000 }), 201);
    ok(await as("p1")("POST", `/api/finance/school-budgets/${budget.id}/submit`, {}));
    ok(await as("supt1")("POST", `/api/finance/school-budgets/${budget.id}/decision`, { approve: true }));
  });
  after(async () => {
    await server?.stop(); await runtime?.end(); await admin?.end(); await idp?.close(); await db?.drop();
  });

  const delivery = (quantity, tag, position = 1) => ({ quantity, position, idempotencyKey: `receipt-key-test-${tag}` });

  it("matches live invoices in order and reallocates after a reversal, rejection or cancellation", async () => {
    const { requestId } = await newOrder(700, "matching");
    const path = `${R}/${requestId}/receipts`;
    const body = delivery(3, "partial");
    const badCsrf = client(server.base, { ...s.p1, csrf: "invalid" });
    assert.equal((await badCsrf("POST", path, body)).status, 403);
    const receipt = ok(await as("p1")("POST", path, body), 201);
    assert.equal(receipt.recordedBy, P1);
    assert.ok(Date.parse(receipt.recordedAt));
    assert.deepEqual(ok(await as("p1")("POST", path, body), 201), receipt);
    assert.equal((await as("vp1")("POST", path, body)).status, 409);
    assert.equal((await as("p1")("POST", path, { ...body, quantity: 1 })).status, 409);
    const list = ok(await as("p1")("GET", path));
    assert.deepEqual(list.receipts, [receipt]);
    assert.equal(list.receivedCents, 300);
    assert.equal(list.totalCents, 700);
    const invoices = [];
    for (const amount of [200, 200, 300]) {
      const n = invoices.length;
      invoices.push(ok(await record("p1", requestId, `INV-${n}`, amount, `fin05-match-invoice-${n}`), 201));
    }
    const check = async (received, statuses) => {
      const summary = await read(requestId);
      assert.equal(summary.receivedCents, received);
      assert.deepEqual(summary.invoices.map(i => i.matchStatus), statuses);
    };
    await check(300, ["matched", "partly_received", "not_received"]);
    const reverse = `${path}/${receipt.id}/reversal`;
    const correction = { quantity: 2, reason: "Counting error", idempotencyKey: "receipt-test-reversal" };
    assert.equal((await badCsrf("POST", reverse, correction)).status, 403);
    const reversal = ok(await as("vp1")("POST", reverse, correction), 201);
    assert.equal(reversal.reversalOf, receipt.id);
    assert.equal(reversal.amountCents, -200);
    assert.deepEqual(ok(await as("vp1")("POST", reverse, correction), 201), reversal);
    assert.equal((await as("vp1")("POST", reverse, { ...correction, reason: "Different reason" })).status, 409);
    await check(100, ["partly_received", "not_received", "not_received"]);
    ok(await as("supt1")("POST", path, delivery(3, "replace")), 201);
    for (const target of [reverse, `${path}/${reversal.id}/reversal`]) {
      assert.equal((await as("p1")("POST", target, { ...correction, idempotencyKey: "receipt-invalid-reversal" })).status, 409);
    }
    assert.equal((await as("p1")("POST", reverse, { ...correction, reason: "  ab " })).status, 400);
    assert.equal((await as("p1")("POST", path, delivery(1, "excess"))).status, 409);
    await check(400, ["matched", "matched", "not_received"]);
    ok(await as("supt1")("POST", `${F}/${invoices[0].financialControlId}/decision`, { approve: false, reason: "Duplicate bill" }));
    await check(400, ["not_counted", "matched", "partly_received"]);
    ok(await as("p1")("POST", `${F}/${invoices[1].financialControlId}/cancel`, { reason: "Duplicate bill" }));
    await check(400, ["not_counted", "not_counted", "matched"]);
    ok(await as("vp1")("POST", path, delivery(1, "second", 2)), 201);
    assert.equal((await read(requestId)).receivedCents, 700);
    const audits = (await admin.query("SELECT detail FROM audit_events WHERE resource_id IN ($1,$2)", [receipt.id, reversal.id])).rows;
    assert.equal(audits.length, 2);
    assert.ok(audits.every(a => !a.detail.includes(correction.reason)));
  });

  it("holds an invoice's payment until its goods are recorded as received", async () => {
    const { requestId } = await newOrder(700, "hold");
    const path = `${R}/${requestId}/receipts`;
    const first = ok(await record("p1", requestId, "INV-HOLD-1", 300, "fin05-hold-invoice-0001"), 201);
    const second = ok(await record("p1", requestId, "INV-HOLD-2", 100, "fin05-hold-invoice-0002"), 201);
    const decide = (who, invoice, approve) => as(who)("POST", `${F}/${invoice.financialControlId}/decision`,
      approve ? { approve } : { approve, reason: "Wrong goods" });
    const refused = async invoice => {
      const r = await decide("supt1", invoice, true);
      assert.deepEqual([r.status, r.body.error], [409, "invoice_goods_not_received"]);
    };
    assert.equal((await decide("p1", first, true)).status, 403, "the recorder still can't approve their own invoice");
    await refused(first);
    ok(await as("vp1")("POST", path, delivery(2, "hold-part")), 201);
    await refused(first);
    await refused(second);
    assert.deepEqual((await read(requestId)).invoices.map(i => i.controlStatus), ["submitted", "submitted"], "a refused approval leaves the payment undecided");
    const events = (await admin.query("SELECT event_type FROM financial_control_events WHERE action_id=$1", [first.financialControlId])).rows;
    assert.deepEqual(events.map(e => e.event_type), ["submitted"], "and records no approval");
    ok(await as("vp1")("POST", path, delivery(1, "hold-rest")), 201);
    assert.equal(ok(await decide("supt1", first, true)).status, "approved");
    await refused(second);
    assert.equal(ok(await decide("supt1", second, false)).status, "rejected", "a payment can always be rejected");
  });

  it("serializes competing deliveries and refuses malformed or unauthorized requests", async () => {
    const { requestId } = await newOrder(700, "race");
    const path = `${R}/${requestId}/receipts`;
    for (const body of [delivery(0, "zero"), delivery(1, "unknown", 3), { ...delivery(1, "extra"), amountCents: 1 }]) {
      assert.equal((await as("p1")("POST", path, body)).status, 400);
    }
    for (const who of ["p2", "pa"]) {
      assert.equal((await as(who)("POST", path, delivery(1, who))).status, 403);
      assert.equal((await as(who)("GET", path)).status, who === "pa" ? 403 : 404);
    }
    const results = await Promise.all(["p1", "vp1"].map(who => as(who)("POST", path, delivery(3, who))));
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    assert.equal(ok(await as("p1")("GET", path)).receivedCents, 300);
  });

  it("enforces finance scope and append-only history under direct SQL", async () => {
    const { requestId } = await newOrder(700, "scope");
    const receipt = ok(await as("p1")("POST", `${R}/${requestId}/receipts`, delivery(1, "sql")), 201);
    const denied = async who => {
      const [user,,, [[district, school, role]]] = USERS[who];
      await runtimeAs(ID[district], user, role, ID[school] || "", async () => {
        assert.equal((await runtime.query("SELECT * FROM purchase_order_receipts WHERE id=$1", [receipt.id])).rowCount, 0);
        await assert.rejects(runtime.query("SELECT * FROM eduos_purchase_order_receipt_record($1,1,1,$2,NULL,NULL)",
          [requestId, "receipt-test-sql-denied"]), { code: "42501" });
      });
    };
    for (const who of ["p2", "pa", "pu", "supt2"]) await denied(who);
    for (const [disable, restore] of [
      ["UPDATE memberships SET status='disabled' WHERE user_id=$1", "UPDATE memberships SET status='active' WHERE user_id=$1"],
      ["UPDATE users SET status='disabled' WHERE id=$1", "UPDATE users SET status='active' WHERE id=$1"]
    ]) {
      await admin.query(disable, [P1]);
      try { await denied("p1"); } finally { await admin.query(restore, [P1]); }
    }
    await runtimeAs(ID.d1, P1, "principal", ID.s1, async () => {
      await assert.rejects(runtime.query("SELECT * FROM eduos_purchase_order_receipt_record($1,1,4,$2,NULL,NULL)",
        [requestId, "receipt-test-direct-over"]), { code: "23514" });
    });
    for (const sql of ["UPDATE purchase_order_receipts SET quantity=2 WHERE id=$1", "DELETE FROM purchase_order_receipts WHERE id=$1"]) {
      await assert.rejects(runtime.query(sql, [receipt.id]), { code: "42501" });
      await assert.rejects(admin.query(sql, [receipt.id]), /append-only/);
    }
    await assert.rejects(runtime.query("INSERT INTO purchase_order_receipts DEFAULT VALUES"), { code: "42501" });
  });
});
