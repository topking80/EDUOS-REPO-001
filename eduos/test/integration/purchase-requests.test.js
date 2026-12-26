// OPS-07a: purchase requests are immutable records governed by FIN-13.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";
const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("OPS-07a purchasing request foundation", { skip }, () => {
  let db, idp, server, admin, runtime, env, s = {}, request, linkedRequest, suspendedVendorId, quoteId, purchaseOrderId;
  let budgetLine;
  const as = name => client(server.base, s[name]);
  const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.body.data; };
  const B = "/api/purchasing/requests", F = "/api/finance/controls", V = "/api/purchasing/vendors";
  const key = "ops07a-request-key-000001";
  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const who of ["supt1","supt1b","p1","vp1","t1","supt2"]) s[who] = await login(server.base, idp, who);

    // FIN-04 slice 2: a school purchase order needs an encumbered budget line.
    const budget = ok(await as("p1")("POST", "/api/finance/school-budgets",
      { schoolId: ID.s1, fiscalYear: "2025-26" }), 201);
    budgetLine = ok(await as("p1")("POST", `/api/finance/school-budgets/${budget.id}/lines`,
      { lineNo: 1, category: "instruction", description: "OPS-07 purchase orders", amountCents: 1000000 }), 201);
    ok(await as("p1")("POST", `/api/finance/school-budgets/${budget.id}/submit`, {}));
    ok(await as("supt1")("POST", `/api/finance/school-budgets/${budget.id}/decision`, { approve: true }));
  });
  after(async () => { await server?.stop(); await runtime?.end(); await admin?.end(); await idp?.close(); await db?.drop(); });
  const payload = () => ({ schoolId: ID.s1, title: "Classroom science supplies", vendorName: "Northstar Education",
    justification: "Replace consumable materials for the spring science units.", amountCents: 248750,
    currency: "USD", idempotencyKey: key });

  it("creates a purchase request and its FIN-13 action atomically", async () => {
    const created = ok(await as("p1")("POST", B, payload()), 201); request = created.id;
    assert.equal(created.requestedBy, "a0000000-0000-4000-8000-000000000003");
    assert.equal(created.controlStatus, "submitted"); assert.equal(created.amountCents, 248750);
    const control = ok(await as("p1")("GET", `${F}/${created.financialControlId}`));
    assert.equal(control.resourceType, "purchase_request"); assert.equal(control.resourceId, request);
    assert.equal(control.status, "submitted");
    assert.deepEqual(control.terms, { title: payload().title, vendorName: payload().vendorName, justification: payload().justification });
  });

  it("supports safe list/detail reads and exact idempotent retries", async () => {
    const listed = ok(await as("p1")("GET", B)); assert.equal(listed.length, 1); assert.equal(listed[0].id, request);
    assert.equal(ok(await as("p1")("GET", `${B}/${request}`)).id, request);
    // A replay returns the original creation representation and status (201), without creating a second row.
    assert.equal(ok(await as("p1")("POST", B, payload()), 201).id, request);
    assert.equal((await as("p1")("POST", B, { ...payload(), title: "Different purchase" })).status, 409);
    assert.equal((await as("supt1b")("POST", B, payload())).status, 409);
  });

  it("serializes concurrent retries with the same idempotency key", async () => {
    const concurrentPayload = { ...payload(), title: "Concurrent supply request",
      idempotencyKey: "ops07a-concurrent-key-0001" };
    const responses = await Promise.all([
      as("p1")("POST", B, concurrentPayload),
      as("p1")("POST", B, concurrentPayload)
    ]);
    const first = ok(responses[0], 201);
    const second = ok(responses[1], 201);
    assert.equal(first.id, second.id);
    assert.equal(first.financialControlId, second.financialControlId);
  });

  it("links an active same-district vendor into immutable FIN-13 terms", async () => {
    const vendor = ok(await as("p1")("POST", V, { name: "OPS07c Approved Vendor" }), 201);
    const selected = ok(await as("p1")("POST", B, { ...payload(), vendorName: undefined,
      vendorId: vendor.id, idempotencyKey: "ops07c-vendor-link-key-001" }), 201);
    linkedRequest = selected.id;
    assert.equal(selected.vendorId, vendor.id);
    assert.equal(selected.vendorName, "OPS07c Approved Vendor");
    const control = ok(await as("p1")("GET", `${F}/${selected.financialControlId}`));
    assert.equal(control.terms.vendorId, vendor.id);
    assert.equal(ok(await as("p1")("GET", `${B}/${selected.id}`)).vendorId, vendor.id);
    assert.equal(ok(await as("p1")("POST", B, { ...payload(), vendorName: undefined,
      vendorId: vendor.id, idempotencyKey: "ops07c-vendor-link-key-001" }), 201).id, selected.id);
  });

  it("captures one immutable quote whose line items exactly match the selected vendor and request amount", async () => {
    const lineItems = [
      { description: "Science lab kits", quantity: 2, unitPriceCents: 100000 },
      { description: "Consumable materials", quantity: 1, unitPriceCents: 48750 }
    ];
    const captured = ok(await as("p1")("POST", `${B}/${linkedRequest}/quote`, { lineItems }), 201);
    quoteId = captured.id;
    assert.equal(captured.requestId, linkedRequest);
    assert.equal(captured.totalCents, 248750);
    assert.equal(captured.lineItems.reduce((sum, item) => sum + item.lineTotalCents, 0), 248750);
    const read = ok(await as("p1")("GET", `${B}/${linkedRequest}/quote`));
    assert.equal(read.id, quoteId);
    assert.equal(read.vendorId, captured.vendorId);
    assert.equal(read.lineItems.length, 2);
    assert.equal((await as("supt2")("GET", `${B}/${linkedRequest}/quote`)).status, 404);
    assert.equal((await as("p1")("POST", `${B}/${linkedRequest}/purchase-order`,
      { idempotencyKey: "x".repeat(24) })).status, 409);
    assert.equal((await as("p1")("POST", `${B}/${linkedRequest}/quote`, { lineItems })).status, 409);
    assert.equal((await as("p1")("POST", `${B}/${request}/quote`, { lineItems })).status, 409);
    assert.equal((await as("p1")("POST", `${B}/${linkedRequest}/quote`, {
      lineItems: [{ description: "Wrong total", quantity: 1, unitPriceCents: 1 }]
    })).status, 409);
    const { rows } = await admin.query(
      "SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname IN ('purchase_quotes','purchase_quote_line_items') AND relkind='r'");
    assert.equal(rows.length, 2);
    for (const row of rows) { assert.equal(row.relrowsecurity, true); assert.equal(row.relforcerowsecurity, true); }
    await assert.rejects(runtime.query("UPDATE purchase_quotes SET total_cents=1 WHERE id=$1", [quoteId]), e => e.code === "42501");
    await assert.rejects(runtime.query("DELETE FROM purchase_quote_line_items WHERE quote_id=$1", [quoteId]), e => e.code === "42501");
    await assert.rejects(admin.query("UPDATE purchase_quotes SET total_cents=1 WHERE id=$1", [quoteId]), e => e.code === "23514");
    await assert.rejects(admin.query("DELETE FROM purchase_quote_line_items WHERE quote_id=$1", [quoteId]), e => e.code === "23514");
  });

  it("rejects suspended and cross-district vendors", async () => {
    const suspended = ok(await as("p1")("POST", V, { name: "OPS07c Suspended Vendor" }), 201);
    suspendedVendorId = suspended.id;
    ok(await as("p1")("PATCH", `${V}/${suspendedVendorId}/status`, { status: "suspended" }));
    const foreign = ok(await as("supt2")("POST", V, { name: "OPS07c Foreign Vendor" }), 201);
    assert.equal((await as("p1")("POST", B, { ...payload(), vendorName: undefined,
      vendorId: suspendedVendorId, idempotencyKey: "suspended-vendor-request-test" })).status, 400);
    assert.equal((await as("p1")("POST", B, { ...payload(), vendorName: undefined,
      vendorId: foreign.id, idempotencyKey: "foreign-vendor-request-test" })).status, 400);
  });

  it("retains vendor links and denies runtime mutation", async () => {
    const { rows } = await admin.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname='purchase_request_vendor_links' AND relkind='r'");
    assert.equal(rows.length, 1); assert.equal(rows[0].relrowsecurity, true); assert.equal(rows[0].relforcerowsecurity, true);
    await assert.rejects(runtime.query("UPDATE purchase_request_vendor_links SET vendor_id=$2 WHERE request_id=$1", [linkedRequest, suspendedVendorId]), e => e.code === "42501");
    await assert.rejects(runtime.query("DELETE FROM purchase_request_vendor_links WHERE request_id=$1", [linkedRequest]), e => e.code === "42501");
    await assert.rejects(admin.query("UPDATE purchase_request_vendor_links SET vendor_id=$2 WHERE request_id=$1", [linkedRequest, suspendedVendorId]), e => e.code === "23514");
    await assert.rejects(admin.query("DELETE FROM purchase_request_vendor_links WHERE request_id=$1", [linkedRequest]), e => e.code === "23514");
  });

  it("uses three independent FIN-13 actors for approval, execution and reconciliation", async () => {
    const detail = ok(await as("p1")("GET", `${B}/${linkedRequest}`));
    // FIN-04 slice 2: a school purchase order needs its budget line first.
    ok(await as("p1")("POST", `${B}/${linkedRequest}/budget-line`, { budgetLineId: budgetLine.id }), 201);
    const approved = ok(await as("supt1")("POST", `${F}/${detail.financialControlId}/decision`, { approve: true }));
    assert.equal(approved.status, "approved"); assert.equal(approved.initiatedBy, "a0000000-0000-4000-8000-000000000003");
    const orderPayload = { idempotencyKey: "y".repeat(24) };
    const issued = ok(await as("vp1")("POST", `${B}/${linkedRequest}/purchase-order`, orderPayload), 201);
    purchaseOrderId = issued.id;
    assert.match(issued.orderNumber, /^PO-[A-F0-9]{12}$/);
    assert.equal(issued.requestId, linkedRequest);
    assert.equal(issued.quoteId, quoteId);
    assert.equal(issued.totalCents, 248750);
    assert.equal(ok(await as("vp1")("POST", `${B}/${linkedRequest}/purchase-order`, orderPayload), 201).id, purchaseOrderId);
    const orderRead = ok(await as("p1")("GET", `${B}/${linkedRequest}/purchase-order`));
    assert.equal(orderRead.id, purchaseOrderId);
    assert.equal(orderRead.lineItems.length, 2);
    assert.equal((await as("supt2")("GET", `${B}/${linkedRequest}/purchase-order`)).status, 404);
    assert.equal((await as("p1")("POST", `${B}/${linkedRequest}/purchase-order`,
      { idempotencyKey: "z".repeat(24) })).status, 409);
    const executed = ok(await as("vp1")("POST", `${F}/${approved.id}/execution`, { externalReference: "PO-OPS07-001", evidence: { issued: true } }));
    assert.equal(executed.status, "executed");
    const reconciled = ok(await as("supt1b")("POST", `${F}/${approved.id}/reconciliation`, { evidence: { receivingRecord: "RCV-OPS07-001" } }));
    assert.equal(reconciled.status, "reconciled");
    assert.equal(new Set([reconciled.initiatedBy, reconciled.approvedBy, reconciled.reconciledBy]).size, 3);
    assert.equal(ok(await as("vp1")("POST", `${B}/${linkedRequest}/purchase-order`, orderPayload), 201).id, purchaseOrderId);
    assert.equal(ok(await as("p1")("GET", `${B}/${linkedRequest}`)).controlStatus, "reconciled");
  });

  it("retains purchase orders and denies runtime or owner mutation", async () => {
    const { rows } = await admin.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname='purchase_orders' AND relkind='r'");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].relrowsecurity, true);
    assert.equal(rows[0].relforcerowsecurity, true);
    await assert.rejects(runtime.query("UPDATE purchase_orders SET total_cents=1 WHERE id=$1", [purchaseOrderId]), e => e.code === "42501");
    await assert.rejects(runtime.query("DELETE FROM purchase_orders WHERE id=$1", [purchaseOrderId]), e => e.code === "42501");
    await assert.rejects(admin.query("UPDATE purchase_orders SET total_cents=1 WHERE id=$1", [purchaseOrderId]), e => e.code === "23514");
    await assert.rejects(admin.query("DELETE FROM purchase_orders WHERE id=$1", [purchaseOrderId]), e => e.code === "23514");
  });

  it("rejects unauthorized roles and hides requests across district boundaries", async () => {
    assert.equal((await as("t1")("GET", B)).status, 403);
    assert.equal((await as("t1")("POST", B, payload())).status, 403);
    assert.equal(ok(await as("supt2")("GET", B)).length, 0);
    assert.equal((await as("supt2")("GET", `${B}/${request}`)).status, 404);
  });

  it("forces tenant RLS and prevents runtime mutation", async () => {
    const { rows } = await admin.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname='purchase_requests' AND relkind='r'");
    assert.equal(rows.length, 1); assert.equal(rows[0].relrowsecurity, true); assert.equal(rows[0].relforcerowsecurity, true);
    await assert.rejects(runtime.query("UPDATE purchase_requests SET title='tampered' WHERE id=$1", [request]), e => e.code === "42501");
    await assert.rejects(runtime.query("DELETE FROM purchase_requests WHERE id=$1", [request]), e => e.code === "42501");
    await assert.rejects(admin.query("UPDATE purchase_requests SET title='tampered' WHERE id=$1", [request]), e => e.code === "23514");
  });

  it("rejects unknown fields and invalid money values", async () => {
    assert.equal((await as("p1")("POST", B, { ...payload(), requestedBy: "a0000000-0000-4000-8000-000000000001" })).status, 400);
    assert.equal((await as("p1")("POST", B, { ...payload(), amountCents: 0, idempotencyKey: "ops07a-invalid-money-0001" })).status, 400);
  });
});
