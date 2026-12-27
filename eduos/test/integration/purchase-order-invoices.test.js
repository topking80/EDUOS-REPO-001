// FIN-05 slice 1: vendor invoices against issued purchase orders. Verified as
// the non-owner runtime role and through the authenticated API, including the
// purchase-order ceiling, FIN-13 separation of duties and concurrent invoices.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
describe("FIN-05 vendor invoices against purchase orders", { skip }, () => {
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
      { lineItems: [{ description: "Purchased goods", quantity: 1, unitPriceCents: amountCents }] }), 201);
    ok(await as("supt1")("POST", `${F}/${request.financialControlId}/decision`, { approve: true }));
    // The suite is close to the per-account purchasing rate limit, so the vice
    // principal captures the quote and issues the order rather than the initiator.
    const order = ok(await as("vp1")("POST", `${R}/${request.id}/purchase-order`,
      { idempotencyKey: `fin05-${tag}-order-key-0001` }), 201);
    return { requestId: request.id, order };
  };
  // A payment is approved only once its goods are recorded as received.
  const receive = async (requestId, tag) => {
    ok(await as("vp1")("POST", `${R}/${requestId}/receipts`, { position: 1, quantity: 1, idempotencyKey: `fin05-${tag}-receipt-key-001` }), 201);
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
    for (const who of ["supt1", "supt1b", "p1", "p2", "vp1", "t1", "pa", "pu", "supt2"]) {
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

  it("records an invoice within the order and reports the remaining amount", async () => {
    const { requestId, order } = await newOrder(100000, "within");
    const created = ok(await record("p1", requestId, "INV-1001", 60000, "fin05-within-invoice-key-001"), 201);
    assert.equal(created.purchaseOrderId, order.id);
    assert.equal(created.invoiceNumber, "INV-1001");
    assert.equal(created.amountCents, 60000);
    assert.equal(created.currency, "USD");
    assert.equal(created.receivedBy, P1);
    assert.equal(created.controlStatus, "submitted");

    const summary = await read(requestId);
    assert.equal(summary.orderNumber, order.orderNumber);
    assert.deepEqual({ totalCents: summary.totalCents, invoicedCents: summary.invoicedCents,
      remainingCents: summary.remainingCents }, { totalCents: 100000, invoicedCents: 60000, remainingCents: 40000 });
    assert.equal(summary.invoices.length, 1);

    const replay = ok(await record("p1", requestId, "INV-1001", 60000, "fin05-within-invoice-key-001"), 201);
    assert.equal(replay.id, created.id, "an exact retry returns the same invoice");
    assert.equal((await record("p1", requestId, "INV-1001-OTHER", 60000, "fin05-within-invoice-key-001")).status, 409,
      "a reused key with different terms is refused");
  });

  it("refuses a duplicate invoice number on the same purchase order", async () => {
    const { requestId } = await newOrder(100000, "dupe");
    ok(await record("p1", requestId, "INV-DUP", 10000, "fin05-dupe-invoice-key-0001"), 201);
    assert.equal((await record("p1", requestId, "INV-DUP", 10000, "fin05-dupe-invoice-key-0002")).status, 409,
      "the same invoice number cannot be recorded twice");
    assert.equal((await read(requestId)).invoicedCents, 10000);
  });

  it("refuses an invoice above the order total through the API and direct SQL", async () => {
    const { requestId } = await newOrder(100000, "over");
    assert.equal((await record("p1", requestId, "INV-OVER", 100001, "fin05-over-invoice-key-001")).status, 409,
      "100001 exceeds the 100000 order");
    await runtimeAs(ID.d1, P1, "principal", ID.s1, async () => {
      await assert.rejects(runtime.query("SELECT eduos_purchase_order_invoice_record($1,$2,$3,$4)",
        [requestId, "INV-SQL-OVER", 100001, "fin05-over-direct-key-0001"]), e => e.code === "23514",
      "direct SQL refuses the over-order invoice");
    });
    assert.equal((await read(requestId)).invoicedCents, 0, "the refused invoice encumbers nothing");
  });

  it("keeps approved and executed invoices against the order and frees rejected or cancelled ones", async () => {
    const { requestId } = await newOrder(100000, "lifecycle");
    const a = ok(await record("p1", requestId, "INV-A", 60000, "fin05-life-a-invoice-key-001"), 201);
    const b = ok(await record("p1", requestId, "INV-B", 40000, "fin05-life-b-invoice-key-001"), 201);
    await receive(requestId, "life");
    assert.equal((await read(requestId)).remainingCents, 0);

    ok(await as("supt1")("POST", `${F}/${a.financialControlId}/decision`, { approve: true }));
    assert.deepEqual({ invoiced: (await read(requestId)).invoicedCents, remaining: (await read(requestId)).remainingCents },
      { invoiced: 100000, remaining: 0 }, "an approved invoice still counts against the order");
    ok(await as("vp1")("POST", `${F}/${a.financialControlId}/execution`,
      { externalReference: "PAY-FIN05-A", evidence: { paid: true } }));
    assert.deepEqual({ invoiced: (await read(requestId)).invoicedCents, remaining: (await read(requestId)).remainingCents },
      { invoiced: 100000, remaining: 0 }, "an executed invoice still counts against the order");

    ok(await as("supt1")("POST", `${F}/${b.financialControlId}/decision`,
      { approve: false, reason: "Duplicate supplier bill" }));
    assert.deepEqual({ invoiced: (await read(requestId)).invoicedCents, remaining: (await read(requestId)).remainingCents },
      { invoiced: 60000, remaining: 40000 }, "a rejected invoice frees its amount");

    const c = ok(await record("p1", requestId, "INV-C", 30000, "fin05-life-c-invoice-key-001"), 201);
    assert.equal((await read(requestId)).remainingCents, 10000);
    ok(await as("p1")("POST", `${F}/${c.financialControlId}/cancel`, { reason: "Invoice entered in error" }));
    assert.equal((await read(requestId)).remainingCents, 40000, "a cancelled invoice frees its amount");
    ok(await record("p1", requestId, "INV-D", 40000, "fin05-life-d-invoice-key-001"), 201);
    assert.equal((await read(requestId)).remainingCents, 0);
  });

  it("serializes concurrent invoices so they cannot exceed the order", async () => {
    const { requestId } = await newOrder(100000, "race");
    const results = await Promise.all([
      record("p1", requestId, "INV-RACE-1", 60000, "fin05-race-invoice-key-0001"),
      record("p1", requestId, "INV-RACE-2", 60000, "fin05-race-invoice-key-0002")
    ]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409],
      `one invoice wins and the other is refused: ${JSON.stringify(results.map(r => [r.status, r.body]))}`);
    assert.deepEqual({ invoiced: (await read(requestId)).invoicedCents, remaining: (await read(requestId)).remainingCents },
      { invoiced: 60000, remaining: 40000 });
  });

  it("refuses non-purchasing roles, other schools and other districts", async () => {
    const { requestId } = await newOrder(100000, "scope");
    for (const who of ["t1", "pa", "pu"]) {
      assert.equal((await record(who, requestId, `INV-${who}`, 10000, `fin05-scope-${who}-key-0001`)).status, 403,
        `${who} has no purchasing role`);
    }
    assert.equal((await record("p2", requestId, "INV-P2", 10000, "fin05-scope-p2-key-0001")).status, 409,
      "another school cannot see the order");
    assert.equal((await record("supt2", requestId, "INV-S2", 10000, "fin05-scope-s2-key-0001")).status, 409,
      "another district cannot see the order");
    assert.equal((await as("p2")("GET", `${R}/${requestId}/invoices`)).status, 404);

    for (const [userId, role, school, district] of [
      ["a0000000-0000-4000-8000-000000000004", "principal", ID.s2, ID.d1],
      ["a0000000-0000-4000-8000-000000000008", "superintendent", "", ID.d2],
      ["a0000000-0000-4000-8000-000000000005", "teacher", ID.s1, ID.d1],
      ["a0000000-0000-4000-8000-000000000006", "parent", ID.s1, ID.d1],
      ["a0000000-0000-4000-8000-000000000007", "pupil", ID.s1, ID.d1]
    ]) {
      await runtimeAs(district, userId, role, school, async () => {
        await assert.rejects(runtime.query("SELECT eduos_purchase_order_invoice_record($1,$2,$3,$4)",
          [requestId, "INV-SQL-SCOPE", 10000, "fin05-scope-direct-key-001"]), e => e.code === "42501",
        "direct SQL refuses a caller outside the order's scope");
      });
    }
    assert.equal((await read(requestId)).invoicedCents, 0, "nothing was recorded");
  });

  it("forces RLS and refuses raw runtime inserts, updates and deletes", async () => {
    const { requestId, order } = await newOrder(100000, "raw");
    const invoice = ok(await record("p1", requestId, "INV-RAW", 10000, "fin05-raw-invoice-key-0001"), 201);
    const rls = (await admin.query(
      "SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname='purchase_order_invoices' AND relkind='r'")).rows;
    assert.equal(rls.length, 1); assert.equal(rls[0].relrowsecurity, true); assert.equal(rls[0].relforcerowsecurity, true);

    await runtimeAs(ID.d1, P1, "principal", ID.s1, async () => {
      await assert.rejects(runtime.query(`INSERT INTO purchase_order_invoices
        (district_id,purchase_order_id,invoice_number,amount_cents,currency,received_by,financial_control_id)
        VALUES ($1,$2,'INV-RAW-SQL',10000,'USD',$3,$4)`,
      [ID.d1, order.id, P1, invoice.financialControlId]), e => e.code === "42501",
      "the runtime role cannot insert an invoice directly");
    });
    await assert.rejects(runtime.query("UPDATE purchase_order_invoices SET amount_cents=1 WHERE id=$1", [invoice.id]),
      e => e.code === "42501");
    await assert.rejects(runtime.query("DELETE FROM purchase_order_invoices WHERE id=$1", [invoice.id]),
      e => e.code === "42501");
    await assert.rejects(admin.query("UPDATE purchase_order_invoices SET amount_cents=1 WHERE id=$1", [invoice.id]),
      e => e.code === "23514", "the table owner still cannot edit an invoice");
    await assert.rejects(admin.query("DELETE FROM purchase_order_invoices WHERE id=$1", [invoice.id]),
      e => e.code === "23514", "the table owner still cannot delete an invoice");
  });

  it("refuses recording the same person's approval and accepts another finance person", async () => {
    const { requestId } = await newOrder(100000, "sod");
    const invoice = ok(await record("p1", requestId, "INV-SOD", 10000, "fin05-sod-invoice-key-0001"), 201);
    await receive(requestId, "sod");
    assert.equal((await as("p1")("POST", `${F}/${invoice.financialControlId}/decision`, { approve: true })).status, 403,
      "the recorder cannot approve their own vendor payment");
    const approved = ok(await as("supt1")("POST", `${F}/${invoice.financialControlId}/decision`, { approve: true }));
    assert.equal(approved.status, "approved");
    const executed = ok(await as("vp1")("POST", `${F}/${invoice.financialControlId}/execution`,
      { externalReference: "PAY-FIN05-SOD", evidence: { paid: true } }));
    assert.equal(executed.status, "executed");
    assert.equal((await read(requestId)).invoicedCents, 10000, "the executed invoice still counts");

    // The read carries the payment's approver and executor, so the screens can
    // hide a reconcile control the database would refuse.
    const shown = ok(await as("vp1")("GET", `${R}/${requestId}/invoices`)).invoices.find(i => i.id === invoice.id);
    assert.equal(shown.approvedBy, "a0000000-0000-4000-8000-000000000001");
    assert.equal(shown.executedBy, "a0000000-0000-4000-8000-00000000000c");
    assert.equal((await as("p1")("POST", `${F}/${invoice.financialControlId}/reconciliation`,
      { evidence: { reference: "STMT-1" } })).status, 403, "the recorder cannot reconcile the payment");
    assert.equal((await as("supt1")("POST", `${F}/${invoice.financialControlId}/reconciliation`,
      { evidence: { reference: "STMT-1" } })).status, 403, "the approver cannot reconcile the payment");
    const reconciled = ok(await as("supt1b")("POST", `${F}/${invoice.financialControlId}/reconciliation`,
      { evidence: { reference: "STMT-1" } }));
    assert.equal(reconciled.status, "reconciled");
  });
});
