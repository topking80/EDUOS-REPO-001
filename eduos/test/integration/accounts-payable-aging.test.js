// FIN-05 slice 2: the open accounts-payable aging report and its CSV export.
// Verified through the authenticated API as the non-owner runtime role: a
// superintendent sees every school, a principal sees only their own, and
// non-finance callers are refused before any data is read.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
describe("FIN-05 accounts-payable aging", { skip }, () => {
  let db, idp, server, admin, env, s = {}, vendorA, vendorB, orderA, orderB;
  const AS_OF = "2026-12-31";
  const R = "/api/purchasing/requests", F = "/api/finance/controls", V = "/api/purchasing/vendors",
    B = "/api/finance/school-budgets", A = "/api/finance/accounts-payable/aging";
  const as = name => client(server.base, s[name]);
  const key = tag => `fin05-aging-${tag}-${randomUUID()}`;
  const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.body.data; };
  const day = offset => {
    const d = new Date(`${AS_OF}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - offset);
    return d.toISOString();
  };
  const record = (who, requestId, invoiceNumber, amountCents, tag) =>
    as(who)("POST", `${R}/${requestId}/invoices`, { invoiceNumber, amountCents, idempotencyKey: key(tag) });

  const newOrder = async (who, schoolId, budgetLineId, vendorId, amountCents, tag) => {
    const request = ok(await as(who)("POST", R, { schoolId, title: `FIN-05 aging ${tag}`,
      vendorId, justification: "Approved consumables for the accounts-payable aging fixture.",
      amountCents, currency: "USD", idempotencyKey: key(`${tag}-request`) }), 201);
    ok(await as(who)("POST", `${R}/${request.id}/budget-line`, { budgetLineId }), 201);
    ok(await as(who)("POST", `${R}/${request.id}/quote`,
      { lineItems: [{ description: "Goods", quantity: 1, unitPriceCents: amountCents }] }), 201);
    ok(await as("supt1")("POST", `${F}/${request.financialControlId}/decision`, { approve: true }));
    const order = ok(await as(who)("POST", `${R}/${request.id}/purchase-order`,
      { idempotencyKey: key(`${tag}-order`) }), 201);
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
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const who of ["supt1", "supt1b", "p1", "p2", "vp1", "t1", "pa", "pu", "supt2"]) {
      s[who] = await login(server.base, idp, who);
    }
    // A teacher in another district, for the cross-district refusal.
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,'t2','Teacher D2','t2@d2.test')",
      ["a0000000-0000-4000-8000-00000000002d", idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,'teacher',true)",
      ["a0000000-0000-4000-8000-00000000002d", ID.d2, ID.sd2]);
    s.t2 = await login(server.base, idp, "t2", { email: "t2@d2.test", email_verified: true });

    vendorA = ok(await as("p1")("POST", V, { name: "Aging Vendor A" }), 201);
    vendorB = ok(await as("p1")("POST", V, { name: 'Aging, "Quoted" Vendor B' }), 201);

    const b1 = ok(await as("p1")("POST", B, { schoolId: ID.s1, fiscalYear: "2025-26" }), 201);
    const l1 = ok(await as("p1")("POST", `${B}/${b1.id}/lines`,
      { lineNo: 1, category: "instruction", description: "FIN-05 aging S1", amountCents: 1000000 }), 201);
    ok(await as("p1")("POST", `${B}/${b1.id}/submit`, {}));
    ok(await as("supt1")("POST", `${B}/${b1.id}/decision`, { approve: true }));
    const b2 = ok(await as("p2")("POST", B, { schoolId: ID.s2, fiscalYear: "2025-26" }), 201);
    const l2 = ok(await as("p2")("POST", `${B}/${b2.id}/lines`,
      { lineNo: 1, category: "instruction", description: "FIN-05 aging S2", amountCents: 1000000 }), 201);
    ok(await as("p2")("POST", `${B}/${b2.id}/submit`, {}));
    ok(await as("supt1")("POST", `${B}/${b2.id}/decision`, { approve: true }));

    orderA = await newOrder("p1", ID.s1, l1.id, vendorA.id, 100000, "s1");
    orderB = await newOrder("p2", ID.s2, l2.id, vendorB.id, 100000, "s2");

    // Six open invoices on the four bucket boundaries.
    const at = new Map();
    for (const [number, offset, key] of [["BUCKET-30", 30, "b30"], ["BUCKET-31", 31, "b31"],
      ["BUCKET-60", 60, "b60"], ["BUCKET-61", 61, "b61"], ["BUCKET-90", 90, "b90"], ["BUCKET-91", 91, "b91"]]) {
      const invoice = ok(await record("p1", orderA.requestId, number, 1000, `${key}-invoice`), 201);
      at.set(invoice.id, day(offset));
    }
    // Status lifecycle: submitted and approved stay open; the other four do not.
    const status = async (who, number, offset, amount, key) => {
      const invoice = ok(await record("p1", orderA.requestId, number, amount, `${key}-invoice`), 201);
      at.set(invoice.id, day(offset));
      return invoice;
    };
    await status("p1", "=SUM(A1:A2)", 10, 500, "submitted");
    const approved = await status("p1", "STATUS-APPROVED", 20, 700, "approved");
    ok(await as("supt1")("POST", `${F}/${approved.financialControlId}/decision`, { approve: true }));
    const executed = await status("p1", "STATUS-EXECUTED", 40, 900, "executed");
    ok(await as("supt1")("POST", `${F}/${executed.financialControlId}/decision`, { approve: true }));
    ok(await as("vp1")("POST", `${F}/${executed.financialControlId}/execution`,
      { externalReference: "AP-AGING-EXEC-1", evidence: { reference: "AP-AGING-EXEC-1" } }));
    const reconciled = await status("p1", "STATUS-RECONCILED", 50, 1100, "reconciled");
    ok(await as("supt1")("POST", `${F}/${reconciled.financialControlId}/decision`, { approve: true }));
    ok(await as("vp1")("POST", `${F}/${reconciled.financialControlId}/execution`,
      { externalReference: "AP-AGING-EXEC-2", evidence: { reference: "AP-AGING-EXEC-2" } }));
    ok(await as("supt1b")("POST", `${F}/${reconciled.financialControlId}/reconciliation`,
      { evidence: { reference: "AP-AGING-REC-1" }, note: "Matched the bank statement." }));
    const rejected = await status("p1", "STATUS-REJECTED", 5, 1300, "rejected");
    ok(await as("supt1")("POST", `${F}/${rejected.financialControlId}/decision`,
      { approve: false, reason: "Duplicate invoice." }));
    const cancelled = await status("p1", "STATUS-CANCELLED", 6, 1500, "cancelled");
    ok(await as("p1")("POST", `${F}/${cancelled.financialControlId}/cancel`, { reason: "No longer needed." }));
    // The S2 invoice has a different school and vendor, plus a comma and quotes.
    const other = ok(await record("p2", orderB.requestId, "S2-OPEN", 2000, "s2-invoice"), 201);
    at.set(other.id, day(15));

    // The invoice guard stamps received_at on insert and refuses updates. Move
    // the fixture rows to fixed dates under the admin connection with trigger
    // firing off, so the report sees exact ages instead of today.
    await admin.query("BEGIN");
    try {
      await admin.query("SET LOCAL session_replication_role = replica");
      for (const [id, receivedAt] of at) {
        await admin.query("UPDATE purchase_order_invoices SET received_at=$2 WHERE id=$1", [id, receivedAt]);
      }
      await admin.query("COMMIT");
    } catch (e) {
      await admin.query("ROLLBACK");
      throw e;
    }
  });
  after(async () => {
    await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop();
  });

  it("buckets open invoices at the 30/31, 60/61 and 90/91 day boundaries", async () => {
    const report = ok(await as("supt1")("GET", `${A}?asOf=${AS_OF}`));
    const byNumber = new Map(report.invoices.map(i => [i.invoiceNumber, i]));
    for (const [number, ageDays, bucket] of [["BUCKET-30", 30, "current"], ["BUCKET-31", 31, "days31To60"],
      ["BUCKET-60", 60, "days31To60"], ["BUCKET-61", 61, "days61To90"],
      ["BUCKET-90", 90, "days61To90"], ["BUCKET-91", 91, "over90"]]) {
      assert.equal(byNumber.get(number)?.ageDays, ageDays, number);
      assert.equal(byNumber.get(number)?.bucket, bucket, number);
    }
    const today = ok(await as("supt1")("GET", A));
    assert.match(today.asOf, /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, "asOf defaults to the district's today");
  });

  it("keeps submitted and approved invoices open and drops the settled, rejected and cancelled ones", async () => {
    const report = ok(await as("supt1")("GET", `${A}?asOf=${AS_OF}`));
    const numbers = new Set(report.invoices.map(i => i.invoiceNumber));
    for (const number of ["=SUM(A1:A2)", "STATUS-APPROVED", "S2-OPEN"]) assert.ok(numbers.has(number), number);
    for (const number of ["STATUS-EXECUTED", "STATUS-RECONCILED", "STATUS-REJECTED", "STATUS-CANCELLED"]) {
      assert.equal(numbers.has(number), false, number);
    }
    assert.equal(report.invoices.find(i => i.invoiceNumber === "=SUM(A1:A2)").paymentStatus, "submitted");
    assert.equal(report.invoices.find(i => i.invoiceNumber === "STATUS-APPROVED").paymentStatus, "approved");
  });

  it("totals each bucket per vendor, per school and across the district", async () => {
    const report = ok(await as("supt1")("GET", `${A}?asOf=${AS_OF}`));
    assert.deepEqual(report.totals, { currentCents: 4200, days31To60Cents: 2000,
      days61To90Cents: 2000, over90Cents: 1000, totalCents: 9200, invoiceCount: 9 });
    assert.deepEqual(report.vendors.map(v => ({ vendorId: v.vendorId, vendorName: v.vendorName,
      currentCents: v.currentCents, days31To60Cents: v.days31To60Cents, days61To90Cents: v.days61To90Cents,
      over90Cents: v.over90Cents, totalCents: v.totalCents, invoiceCount: v.invoiceCount })), [
      { vendorId: vendorA.id, vendorName: "Aging Vendor A", currentCents: 2200, days31To60Cents: 2000,
        days61To90Cents: 2000, over90Cents: 1000, totalCents: 7200, invoiceCount: 8 },
      { vendorId: vendorB.id, vendorName: 'Aging, "Quoted" Vendor B', currentCents: 2000, days31To60Cents: 0,
        days61To90Cents: 0, over90Cents: 0, totalCents: 2000, invoiceCount: 1 }
    ]);
    assert.deepEqual(report.schools.map(s => ({ schoolId: s.schoolId, schoolName: s.schoolName,
      currentCents: s.currentCents, days31To60Cents: s.days31To60Cents, days61To90Cents: s.days61To90Cents,
      over90Cents: s.over90Cents, totalCents: s.totalCents, invoiceCount: s.invoiceCount })), [
      { schoolId: ID.s1, schoolName: "S1", currentCents: 2200, days31To60Cents: 2000,
        days61To90Cents: 2000, over90Cents: 1000, totalCents: 7200, invoiceCount: 8 },
      { schoolId: ID.s2, schoolName: "S2", currentCents: 2000, days31To60Cents: 0,
        days61To90Cents: 0, over90Cents: 0, totalCents: 2000, invoiceCount: 1 }
    ]);
  });

  it("scopes a principal to their school and the superintendent to the district", async () => {
    const p1Report = ok(await as("p1")("GET", `${A}?asOf=${AS_OF}`));
    assert.deepEqual(p1Report.schools.map(s => s.schoolName), ["S1"]);
    assert.equal(p1Report.invoices.some(i => i.schoolName === "S2"), false);
    assert.equal(p1Report.totals.totalCents, 7200);
    const p2Report = ok(await as("p2")("GET", `${A}?asOf=${AS_OF}`));
    assert.deepEqual(p2Report.schools.map(s => s.schoolName), ["S2"]);
    assert.equal(p2Report.totals.totalCents, 2000);
    assert.deepEqual(ok(await as("supt1")("GET", `${A}?asOf=${AS_OF}`)).schools.map(s => s.schoolName), ["S1", "S2"]);
  });

  it("refuses non-finance callers before any data is read and rejects a bad asOf", async () => {
    for (const who of ["t1", "pa", "pu", "t2"]) {
      const r = await as(who)("GET", `${A}?asOf=${AS_OF}`);
      assert.equal(r.status, 403, `${who}: ${JSON.stringify(r.body)}`);
    }
    const other = ok(await as("supt2")("GET", `${A}?asOf=${AS_OF}`));
    assert.deepEqual(other, { asOf: AS_OF, totals: { currentCents: 0, days31To60Cents: 0, days61To90Cents: 0,
      over90Cents: 0, totalCents: 0, invoiceCount: 0 }, vendors: [], schools: [], invoices: [] });
    for (const query of ["?asOf=2026-13-01", "?asOf=2026-02-30", "?asOf=not-a-date", "?asOf=", `?asOf=${AS_OF}&asOf=${AS_OF}`]) {
      const r = await as("supt1")("GET", `${A}${query}`);
      assert.equal(r.status, 400, `${query}: ${JSON.stringify(r.body)}`);
    }
  });

  it("exports the same open-invoice list as CSV with escaped and neutralized cells", async () => {
    const res = await as("supt1")("GET", `${A}.csv?asOf=${AS_OF}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /^text\/csv; charset=utf-8$/);
    assert.equal(res.headers.get("content-disposition"), `attachment; filename="ap-aging-${AS_OF}.csv"`);
    const lines = res.body.trimEnd().split("\r\n");
    assert.equal(lines[0], "invoiceId,invoiceNumber,purchaseOrderNumber,vendorName,schoolName,amountCents,currency,receivedAt,ageDays,bucket,paymentStatus");
    assert.equal(lines.length, 10, "header plus nine open invoices");
    const formula = lines.find(line => line.includes("=SUM(A1:A2)"));
    assert.match(formula, /'=SUM\(A1:A2\)/, "a leading = is neutralized");
    assert.equal(formula.includes(",=SUM"), false, "the invoice number is not a bare formula");
    const quoted = lines.find(line => line.includes("Quoted"));
    assert.ok(quoted.includes('"Aging, ""Quoted"" Vendor B"'), "commas and quotes are escaped");
    const audit = await admin.query("SELECT action, detail FROM audit_events WHERE resource_type='accounts_payable_aging'");
    assert.ok(audit.rows.some(r => r.action === "read" && r.detail.includes(`as_of=${AS_OF}`)));
    assert.ok(audit.rows.some(r => r.action === "export" && r.detail.includes(`as_of=${AS_OF}`)));
  });
});
