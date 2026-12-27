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
  let db, idp, server, admin, env, s = {}, vendorA, vendorB, orderA, orderB, lineA;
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

  // The invoice guard stamps received_at on insert and refuses updates, so the
  // fixture rows move to fixed dates under the admin connection with the trigger
  // firing off and the report sees exact ages instead of today.
  const pinReceived = async entries => {
    await admin.query("BEGIN");
    try {
      await admin.query("SET LOCAL session_replication_role = replica");
      for (const [id, receivedAt] of entries) {
        await admin.query("UPDATE purchase_order_invoices SET received_at=$2 WHERE id=$1", [id, receivedAt]);
      }
      await admin.query("COMMIT");
    } catch (e) {
      await admin.query("ROLLBACK");
      throw e;
    }
  };

  const newOrder = async (who, schoolId, budgetLineId, vendorId, amountCents, tag, currency = "USD") => {
    const request = ok(await as(who)("POST", R, { schoolId, title: `FIN-05 aging ${tag}`,
      vendorId, justification: "Approved consumables for the accounts-payable aging fixture.",
      amountCents, currency, idempotencyKey: key(`${tag}-request`) }), 201);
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
    lineA = ok(await as("p1")("POST", `${B}/${b1.id}/lines`,
      { lineNo: 1, category: "instruction", description: "FIN-05 aging S1", amountCents: 1000000 }), 201);
    ok(await as("p1")("POST", `${B}/${b1.id}/submit`, {}));
    ok(await as("supt1")("POST", `${B}/${b1.id}/decision`, { approve: true }));
    const b2 = ok(await as("p2")("POST", B, { schoolId: ID.s2, fiscalYear: "2025-26" }), 201);
    const l2 = ok(await as("p2")("POST", `${B}/${b2.id}/lines`,
      { lineNo: 1, category: "instruction", description: "FIN-05 aging S2", amountCents: 1000000 }), 201);
    ok(await as("p2")("POST", `${B}/${b2.id}/submit`, {}));
    ok(await as("supt1")("POST", `${B}/${b2.id}/decision`, { approve: true }));

    orderA = await newOrder("p1", ID.s1, lineA.id, vendorA.id, 100000, "s1");
    orderB = await newOrder("p2", ID.s2, l2.id, vendorB.id, 100000, "s2");

    // Six open invoices on the four bucket boundaries.
    const at = new Map();
    for (const [number, offset, key] of [["BUCKET-30", 30, "b30"], ["BUCKET-31", 31, "b31"],
      ["BUCKET-60", 60, "b60"], ["BUCKET-61", 61, "b61"], ["BUCKET-90", 90, "b90"], ["BUCKET-91", 91, "b91"]]) {
      const invoice = ok(await record("p1", orderA.requestId, number, 1000, `${key}-invoice`), 201);
      at.set(invoice.id, day(offset));
    }
    // A payment is approved only once its goods are recorded as received.
    ok(await as("p1")("POST", `${R}/${orderA.requestId}/receipts`, { position: 1, quantity: 1, idempotencyKey: key("s1-receipt") }), 201);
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

    // The invoice guard stamps received_at on insert and refuses updates; move
    // the fixture rows to fixed dates so the report sees exact ages.
    await pinReceived(at);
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
    const expectedAsOf = (await admin.query(
      "SELECT to_char(eduos_district_today($1), 'YYYY-MM-DD') AS today", [ID.d1])).rows[0].today;
    assert.equal(today.asOf, expectedAsOf, "asOf defaults to the district's today");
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

  it("totals each bucket per currency, per vendor, per school and across the district", async () => {
    const report = ok(await as("supt1")("GET", `${A}?asOf=${AS_OF}`));
    assert.deepEqual(report.totals, { USD: { currentCents: 4200, days31To60Cents: 2000,
      days61To90Cents: 2000, over90Cents: 1000, totalCents: 9200, invoiceCount: 9 } });
    assert.deepEqual(report.vendors.map(v => ({ vendorId: v.vendorId, vendorName: v.vendorName,
      totals: v.totals })), [
      { vendorId: vendorA.id, vendorName: "Aging Vendor A", totals: { USD: { currentCents: 2200,
        days31To60Cents: 2000, days61To90Cents: 2000, over90Cents: 1000, totalCents: 7200, invoiceCount: 8 } } },
      { vendorId: vendorB.id, vendorName: 'Aging, "Quoted" Vendor B', totals: { USD: { currentCents: 2000,
        days31To60Cents: 0, days61To90Cents: 0, over90Cents: 0, totalCents: 2000, invoiceCount: 1 } } }
    ]);
    assert.deepEqual(report.schools.map(sc => ({ schoolId: sc.schoolId, schoolName: sc.schoolName,
      totals: sc.totals })), [
      { schoolId: ID.s1, schoolName: "S1", totals: { USD: { currentCents: 2200,
        days31To60Cents: 2000, days61To90Cents: 2000, over90Cents: 1000, totalCents: 7200, invoiceCount: 8 } } },
      { schoolId: ID.s2, schoolName: "S2", totals: { USD: { currentCents: 2000,
        days31To60Cents: 0, days61To90Cents: 0, over90Cents: 0, totalCents: 2000, invoiceCount: 1 } } }
    ]);
  });

  it("scopes a principal to their school and the superintendent to the district", async () => {
    const p1Report = ok(await as("p1")("GET", `${A}?asOf=${AS_OF}`));
    assert.deepEqual(p1Report.schools.map(s => s.schoolName), ["S1"]);
    assert.equal(p1Report.invoices.some(i => i.schoolName === "S2"), false);
    assert.equal(p1Report.totals.USD.totalCents, 7200);
    const vp1Report = ok(await as("vp1")("GET", `${A}?asOf=${AS_OF}`));
    assert.deepEqual(vp1Report.schools.map(s => s.schoolName), ["S1"]);
    assert.equal(vp1Report.totals.USD.totalCents, 7200);
    const p2Report = ok(await as("p2")("GET", `${A}?asOf=${AS_OF}`));
    assert.deepEqual(p2Report.schools.map(s => s.schoolName), ["S2"]);
    assert.equal(p2Report.totals.USD.totalCents, 2000);
    assert.deepEqual(ok(await as("supt1")("GET", `${A}?asOf=${AS_OF}`)).schools.map(s => s.schoolName), ["S1", "S2"]);
  });

  it("refuses non-finance callers before any data is read and rejects a bad asOf", async () => {
    for (const who of ["t1", "pa", "pu", "t2"]) {
      const r = await as(who)("GET", `${A}?asOf=${AS_OF}`);
      assert.equal(r.status, 403, `${who}: ${JSON.stringify(r.body)}`);
    }
    const other = ok(await as("supt2")("GET", `${A}?asOf=${AS_OF}`));
    assert.deepEqual(other, { asOf: AS_OF, totals: {}, vendors: [], schools: [], invoices: [],
      invoicesTruncated: false });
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
    assert.equal(lines[0], "invoiceId,invoiceNumber,purchaseOrderNumber,vendorName,schoolName,amountCents,currency,receivedAt,ageDays,bucket,paymentStatus,asOf");
    assert.equal(lines.length, 10, "header plus nine open invoices");
    assert.ok(lines.slice(1).every(line => line.endsWith(`,${AS_OF}`)), "every data row carries the export asOf");
    const formula = lines.find(line => line.includes("=SUM(A1:A2)"));
    assert.match(formula, /'=SUM\(A1:A2\)/, "a leading = is neutralized");
    assert.equal(formula.includes(",=SUM"), false, "the invoice number is not a bare formula");
    const quoted = lines.find(line => line.includes("Quoted"));
    assert.ok(quoted.includes('"Aging, ""Quoted"" Vendor B"'), "commas and quotes are escaped");
    const audit = await admin.query("SELECT action, detail FROM audit_events WHERE resource_type='accounts_payable_aging'");
    assert.ok(audit.rows.some(r => r.action === "read" && r.detail.includes(`as_of=${AS_OF}`)));
    assert.ok(audit.rows.some(r => r.action === "export" && r.detail.includes(`as_of=${AS_OF}`)));
  });

  it("keeps totals, vendor rows and school rows separate for each currency", async () => {
    // db/322 and db/294 let a request carry any [A-Z]{3} currency, so one
    // district can hold USD and EUR invoices at the same time.
    const eur = await newOrder("p1", ID.s1, lineA.id, vendorA.id, 50000, "eur", "EUR");
    const invoice = ok(await record("p1", eur.requestId, "EUR-OPEN", 50000, "eur-invoice"), 201);
    assert.equal(invoice.currency, "EUR");
    await pinReceived(new Map([[invoice.id, day(5)]]));

    const usd = { currentCents: 4200, days31To60Cents: 2000, days61To90Cents: 2000,
      over90Cents: 1000, totalCents: 9200, invoiceCount: 9 };
    const eurTotals = { currentCents: 50000, days31To60Cents: 0, days61To90Cents: 0,
      over90Cents: 0, totalCents: 50000, invoiceCount: 1 };
    const report = ok(await as("supt1")("GET", `${A}?asOf=${AS_OF}`));
    assert.deepEqual(report.totals, { USD: usd, EUR: eurTotals });
    assert.deepEqual(report.vendors.find(v => v.vendorId === vendorA.id).totals,
      { USD: { currentCents: 2200, days31To60Cents: 2000, days61To90Cents: 2000,
        over90Cents: 1000, totalCents: 7200, invoiceCount: 8 }, EUR: eurTotals });
    assert.deepEqual(report.schools.find(sc => sc.schoolId === ID.s1).totals,
      { USD: { currentCents: 2200, days31To60Cents: 2000, days61To90Cents: 2000,
        over90Cents: 1000, totalCents: 7200, invoiceCount: 8 }, EUR: eurTotals });
    assert.deepEqual(report.vendors.find(v => v.vendorId === vendorB.id).totals,
      { USD: { currentCents: 2000, days31To60Cents: 0, days61To90Cents: 0, over90Cents: 0,
        totalCents: 2000, invoiceCount: 1 } });
  });

  it("ages a received invoice on the district's day, not on UTC", async () => {
    const invoice = ok(await record("p1", orderA.requestId, "TZ-BOUNDARY", 400, "tz-invoice"), 201);
    // 02:00Z on 2026-12-01 is 2026-11-30 21:00 in New York: a day older there.
    await pinReceived(new Map([[invoice.id, "2026-12-01T02:00:00Z"]]));
    await admin.query(`INSERT INTO district_place(district_id,location,time_zone)
      VALUES ($1,'Zone Test, US','America/New_York') ON CONFLICT (district_id) DO UPDATE SET time_zone=EXCLUDED.time_zone`,
    [ID.d1]);
    try {
      const zoned = ok(await as("supt1")("GET", `${A}?asOf=${AS_OF}`))
        .invoices.find(i => i.invoiceNumber === "TZ-BOUNDARY");
      assert.deepEqual({ ageDays: zoned.ageDays, bucket: zoned.bucket },
        { ageDays: 31, bucket: "days31To60" }, "the district's own day puts it in the next bucket");
      await admin.query("UPDATE district_place SET time_zone='UTC' WHERE district_id=$1", [ID.d1]);
      const utc = ok(await as("supt1")("GET", `${A}?asOf=${AS_OF}`))
        .invoices.find(i => i.invoiceNumber === "TZ-BOUNDARY");
      assert.deepEqual({ ageDays: utc.ageDays, bucket: utc.bucket },
        { ageDays: 30, bucket: "current" }, "the same instant read as UTC is a day younger");
    } finally {
      await admin.query("DELETE FROM district_place WHERE district_id=$1", [ID.d1]);
    }
  });

  it("leaves out every invoice received after a historical asOf", async () => {
    const report = ok(await as("supt1")("GET", `${A}?asOf=2026-10-15`));
    assert.deepEqual(report.invoices.map(i => i.invoiceNumber).sort(), ["BUCKET-90", "BUCKET-91"]);
    assert.equal(report.invoices.some(i => i.invoiceNumber === "BUCKET-60"), false,
      "BUCKET-60 arrived on 2026-11-01, after the asOf, so it is not aged backwards");
    assert.ok(report.invoices.every(i => i.ageDays >= 0), "no invoice is older than the asOf allows");
    assert.deepEqual(report.totals, { USD: { currentCents: 2000, days31To60Cents: 0,
      days61To90Cents: 0, over90Cents: 0, totalCents: 2000, invoiceCount: 2 } });
  });

  it("exports only a principal's own school and refuses a teacher's CSV", async () => {
    const json = ok(await as("p1")("GET", `${A}?asOf=${AS_OF}`));
    assert.ok(json.invoices.length > 0, "the principal has invoices of their own");
    assert.ok(json.invoices.every(i => i.schoolName === "S1"));
    const res = await as("p1")("GET", `${A}.csv?asOf=${AS_OF}`);
    assert.equal(res.status, 200);
    const lines = res.body.trimEnd().split("\r\n");
    assert.equal(lines.length, json.invoices.length + 1, "one row per open invoice of that school");
    assert.equal(res.body.includes("S2-OPEN"), false, "another school's invoice is not exported");
    assert.equal((await as("t1")("GET", `${A}.csv?asOf=${AS_OF}`)).status, 403);
  });

  it("keeps a second district's invoice out of the first district's report", async () => {
    // A principal in D2, added the way the suite adds its extra actors.
    const p2dId = "a0000000-0000-4000-8000-00000000002e";
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,'p2d','Principal D2','p2d@d2.test')",
      [p2dId, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,'principal',true)",
      [p2dId, ID.d2, ID.sd2]);
    s.p2d = await login(server.base, idp, "p2d", { email: "p2d@d2.test", email_verified: true });

    const vendorD2 = ok(await as("p2d")("POST", V, { name: "Aging Vendor D2" }), 201);
    const budget = ok(await as("p2d")("POST", B, { schoolId: ID.sd2, fiscalYear: "2025-26" }), 201);
    const line = ok(await as("p2d")("POST", `${B}/${budget.id}/lines`,
      { lineNo: 1, category: "instruction", description: "FIN-05 aging D2", amountCents: 1000000 }), 201);
    ok(await as("p2d")("POST", `${B}/${budget.id}/submit`, {}));
    ok(await as("supt2")("POST", `${B}/${budget.id}/decision`, { approve: true }));
    const request = ok(await as("p2d")("POST", R, { schoolId: ID.sd2, title: "FIN-05 aging d2",
      vendorId: vendorD2.id, justification: "Approved consumables for the cross-district aging fixture.",
      amountCents: 30000, currency: "USD", idempotencyKey: key("d2-request") }), 201);
    ok(await as("p2d")("POST", `${R}/${request.id}/budget-line`, { budgetLineId: line.id }), 201);
    ok(await as("p2d")("POST", `${R}/${request.id}/quote`,
      { lineItems: [{ description: "Goods", quantity: 1, unitPriceCents: 30000 }] }), 201);
    ok(await as("supt2")("POST", `${F}/${request.financialControlId}/decision`, { approve: true }));
    ok(await as("p2d")("POST", `${R}/${request.id}/purchase-order`, { idempotencyKey: key("d2-order") }), 201);
    const invoice = ok(await record("p2d", request.id, "D2-OPEN", 30000, "d2-invoice"), 201);
    await pinReceived(new Map([[invoice.id, day(12)]]));

    const d2 = ok(await as("supt2")("GET", `${A}?asOf=${AS_OF}`));
    assert.deepEqual(d2.invoices.map(i => i.invoiceNumber), ["D2-OPEN"]);
    assert.deepEqual(d2.totals, { USD: { currentCents: 30000, days31To60Cents: 0,
      days61To90Cents: 0, over90Cents: 0, totalCents: 30000, invoiceCount: 1 } });
    const d1 = ok(await as("supt1")("GET", `${A}?asOf=${AS_OF}`));
    assert.equal(d1.invoices.some(i => i.invoiceNumber === "D2-OPEN"), false);
    assert.deepEqual(d1.totals, { USD: { currentCents: 4600, days31To60Cents: 2000,
      days61To90Cents: 2000, over90Cents: 1000, totalCents: 9600, invoiceCount: 10 },
      EUR: { currentCents: 50000, days31To60Cents: 0, days61To90Cents: 0, over90Cents: 0,
        totalCents: 50000, invoiceCount: 1 } });
  });

  it("caps the JSON invoice list at 200 but exports every open invoice to CSV", async () => {
    // A dedicated superintendent reads the inflated list, so this fixture never
    // leans on another test's rate-limit budget. Seed 201 more open invoices on
    // the already-issued S1 order in one bulk statement each for the action and
    // its invoice. The guard stays on: the admin session sets the same
    // district/user context the API sets, and each invoice matches its submitted
    // vendor_payment action. Seeded last so earlier exact counts are unaffected.
    const bulkId = "a0000000-0000-4000-8000-00000000002f";
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,'bulk','Bulk Supt','bulk@d1.test')",
      [bulkId, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,NULL,'superintendent',true)",
      [bulkId, ID.d1]);
    s.bulk = await login(server.base, idp, "bulk", { email: "bulk@d1.test", email_verified: true });

    const BULK = 201;
    let bulkRows = [];
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true)",
        [ID.d1, bulkId]);
      await admin.query(`WITH ids AS (SELECT g, gen_random_uuid() AS id FROM generate_series(1,$3) g)
        INSERT INTO financial_control_actions
          (id, district_id, school_id, action_type, resource_type, resource_id, amount_cents,
           currency, terms, idempotency_key, initiated_by)
        SELECT i.id, $1, $2, 'vendor_payment', 'purchase_order_invoice', i.id, 100, 'USD',
          jsonb_build_object('invoiceNumber', 'BULK-' || lpad(i.g::text, 4, '0'),
            'purchaseOrderId', $4::text),
          'fin05-bulk-invoice-' || lpad(i.g::text, 4, '0'), $5
        FROM ids i`, [ID.d1, ID.s1, BULK, orderA.order.id, bulkId]);
      bulkRows = (await admin.query(`INSERT INTO purchase_order_invoices
          (id, district_id, purchase_order_id, invoice_number, amount_cents, currency,
           received_by, received_at, financial_control_id)
        SELECT a.resource_id, a.district_id, $2, a.terms->>'invoiceNumber', a.amount_cents,
          a.currency, a.initiated_by, clock_timestamp(), a.id
        FROM financial_control_actions a
        WHERE a.district_id = $1 AND a.idempotency_key LIKE 'fin05-bulk-invoice-%'
        RETURNING id`, [ID.d1, orderA.order.id])).rows;
      await admin.query("COMMIT");
    } catch (e) {
      await admin.query("ROLLBACK");
      throw e;
    }
    // The guard stamps received_at at insert time, so these 201 rows would fall
    // outside the hardcoded asOf once the wall clock passes it: pin them to a
    // fixed day the way every other fixture row is pinned.
    await pinReceived(bulkRows.map(r => [r.id, day(5)]));

    const report = ok(await as("bulk")("GET", `${A}?asOf=${AS_OF}`));
    const fullCount = Object.values(report.totals).reduce((n, t) => n + t.invoiceCount, 0);
    assert.ok(fullCount > 200, `full open-invoice count is ${fullCount}`);
    assert.ok(report.totals.USD.invoiceCount > 200, "per-currency count covers every invoice");
    assert.equal(report.invoices.length, 200, "the JSON invoice list is capped at 200");
    assert.equal(report.invoicesTruncated, true, "the JSON tells clients the list was capped");

    const res = await as("bulk")("GET", `${A}.csv?asOf=${AS_OF}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.trimEnd().split("\r\n").length - 1, fullCount,
      "the CSV carries every open invoice, not only the capped 200");
  });
});
