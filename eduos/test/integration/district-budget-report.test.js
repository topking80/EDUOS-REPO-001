// OPS-15 slice 1: the district-wide school budget and purchasing rollup for one
// fiscal year. Read only, money and school totals, no learner rows. Verified as
// the non-owner runtime role through the authenticated API: only a district-wide
// superintendent may read it, only their own district appears, and rejected or
// cancelled purchases and invoices free their amount.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
describe("OPS-15 district budget report", { skip }, () => {
  let db, idp, server, admin, env, s = {}, vendor, lines = {}, requests = {};
  const FY = "2025-26";
  const S3 = "53000000-0000-4000-8000-000000000004";
  const SUPT2B = "a0000000-0000-4000-8000-00000000002b";
  const SCOPED = "a0000000-0000-4000-8000-00000000002c";
  const RPT = "/api/finance/district-budget-report";
  const B = "/api/finance/school-budgets", R = "/api/purchasing/requests",
    F = "/api/finance/controls", V = "/api/purchasing/vendors";
  const as = name => client(server.base, s[name]);
  const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.body.data; };
  const report = async (who, query = `fiscalYear=${FY}`) => ok(await as(who)("GET", `${RPT}?${query}`));
  const addLine = async (who, budgetId, lineNo, amountCents) =>
    ok(await as(who)("POST", `${B}/${budgetId}/lines`, { lineNo, category: "instruction",
      description: `OPS-15 line ${lineNo}`, amountCents }), 201);
  const newRequest = async (who, schoolId, amountCents, key) => ok(await as(who)("POST", R,
    { schoolId, title: `OPS-15 rollup ${key}`, vendorId: vendor.id,
      justification: "Approved purchase for the district rollup fixture.",
      amountCents, currency: "USD", idempotencyKey: key }), 201);
  const link = (who, requestId, budgetLineId) =>
    as(who)("POST", `${R}/${requestId}/budget-line`, { budgetLineId });
  const approve = (who, controlId) =>
    as(who)("POST", `${F}/${controlId}/decision`, { approve: true });
  const school = (schoolId, schoolName, budgetedCents, committedCents, invoicedCents, draft, submitted, approved, returned) =>
    ({ schoolId, schoolName, budgetedCents, committedCents, invoicedCents,
      remainingCents: budgetedCents - committedCents,
      budgetStatusCounts: { draft, submitted, approved, returned } });

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();

    // A third school in D1, a second district-wide superintendent in D2, and a
    // superintendent whose membership carries a school: none of them may read
    // the district rollup of somebody else's district or of a school alone.
    await admin.query("INSERT INTO schools(id,district_id,name) VALUES ($1,$2,'S3')", [S3, ID.d1]);
    await admin.query(`INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email)
      VALUES ($1,$2,'supt2b','Supt Two B','supt2b@d2.test'),($3,$2,'suptscoped','Scoped Supt','suptscoped@d1.test')`,
    [SUPT2B, idp.issuer, SCOPED]);
    await admin.query(`INSERT INTO memberships(user_id,district_id,school_id,role,is_default)
      VALUES ($1,$2,NULL,'superintendent',true),($3,$4,$5,'superintendent',true)`,
    [SUPT2B, ID.d2, SCOPED, ID.d1, ID.s1]);

    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const who of ["supt1", "p1", "p2", "vp1", "t1", "pa", "pu", "supt2"])
      s[who] = await login(server.base, idp, who, { email_verified: true });
    s.supt2b = await login(server.base, idp, "supt2b", { email: "supt2b@d2.test", email_verified: true });
    s.scoped = await login(server.base, idp, "suptscoped", { email: "suptscoped@d1.test", email_verified: true });

    // S1: an approved 150000 budget. S2: an approved 50000 budget. S3: a draft
    // budget that contributes nothing. D2: an approved 77000 budget.
    const s1 = ok(await as("p1")("POST", B, { schoolId: ID.s1, fiscalYear: FY }), 201);
    lines.s1a = await addLine("p1", s1.id, 1, 100000);
    lines.s1b = await addLine("p1", s1.id, 2, 50000);
    ok(await as("p1")("POST", `${B}/${s1.id}/submit`, {}));
    ok(await as("supt1")("POST", `${B}/${s1.id}/decision`, { approve: true }));

    const s2 = ok(await as("p2")("POST", B, { schoolId: ID.s2, fiscalYear: FY }), 201);
    lines.s2 = await addLine("p2", s2.id, 1, 50000);
    ok(await as("p2")("POST", `${B}/${s2.id}/submit`, {}));
    ok(await as("supt1")("POST", `${B}/${s2.id}/decision`, { approve: true }));

    const s3 = ok(await as("supt1")("POST", B, { schoolId: S3, fiscalYear: FY }), 201);
    await addLine("supt1", s3.id, 1, 999999);

    const d2 = ok(await as("supt2")("POST", B, { schoolId: ID.sd2, fiscalYear: FY }), 201);
    await addLine("supt2", d2.id, 1, 77000);
    ok(await as("supt2")("POST", `${B}/${d2.id}/submit`, {}));
    ok(await as("supt2b")("POST", `${B}/${d2.id}/decision`, { approve: true }));

    vendor = ok(await as("p1")("POST", V, { name: "OPS-15 Rollup Vendor" }), 201);

    // S1 line 1: 30000 and 12000 stay committed, 20000 is rejected and 10000 is
    // cancelled, so the line counts 42000 of its 100000.
    requests.a = await newRequest("p1", ID.s1, 30000, "ops15-req-a-key-00000001");
    ok(await link("p1", requests.a.id, lines.s1a.id), 201);
    ok(await approve("supt1", requests.a.financialControlId));
    requests.b = await newRequest("p1", ID.s1, 12000, "ops15-req-b-key-00000001");
    ok(await link("p1", requests.b.id, lines.s1a.id), 201);
    ok(await approve("supt1", requests.b.financialControlId));
    requests.c = await newRequest("p1", ID.s1, 20000, "ops15-req-c-key-00000001");
    ok(await link("p1", requests.c.id, lines.s1a.id), 201);
    ok(await as("supt1")("POST", `${F}/${requests.c.financialControlId}/decision`,
      { approve: false, reason: "Not in this year's plan" }));
    requests.d = await newRequest("p1", ID.s1, 10000, "ops15-req-d-key-00000001");
    ok(await link("p1", requests.d.id, lines.s1a.id), 201);
    ok(await as("p1")("POST", `${F}/${requests.d.financialControlId}/cancel`,
      { reason: "Entered against the wrong line" }));

    // S1 line 2: 30000 ordered, invoiced twice, one invoice rejected.
    requests.e = await newRequest("p1", ID.s1, 30000, "ops15-req-e-key-00000001");
    ok(await link("p1", requests.e.id, lines.s1b.id), 201);
    ok(await as("p1")("POST", `${R}/${requests.e.id}/quote`,
      { lineItems: [{ description: "Rollup goods", quantity: 1, unitPriceCents: 30000 }] }), 201);
    ok(await approve("supt1", requests.e.financialControlId));
    const order = ok(await as("p1")("POST", `${R}/${requests.e.id}/purchase-order`,
      { idempotencyKey: "ops15-order-e-key-00001" }), 201);
    assert.equal(order.totalCents, 30000);
    const invA = ok(await as("p1")("POST", `${R}/${requests.e.id}/invoices`,
      { invoiceNumber: "INV-A", amountCents: 20000, idempotencyKey: "ops15-inv-a-key-00000001" }), 201);
    ok(await as("p1")("POST", `${R}/${requests.e.id}/invoices`,
      { invoiceNumber: "INV-B", amountCents: 5000, idempotencyKey: "ops15-inv-b-key-00000001" }), 201);
    ok(await as("supt1")("POST", `${F}/${invA.financialControlId}/decision`,
      { approve: false, reason: "Supplier billed the wrong amount" }));

    // S2: 15000 committed against its approved line, no order and no invoice.
    requests.f = await newRequest("p2", ID.s2, 15000, "ops15-req-f-key-00000001");
    ok(await link("p2", requests.f.id, lines.s2.id), 201);
    ok(await approve("supt1", requests.f.financialControlId));
  });
  after(async () => {
    await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop();
  });

  it("rolls up budgeted, committed and invoiced cents per school and for the district", async () => {
    const data = await report("supt1");
    assert.deepEqual(Object.keys(data), ["fiscalYear", "schools", "districtTotal"], "money and school totals only");
    assert.equal(data.fiscalYear, FY);
    assert.deepEqual(data.schools.map(school => school.schoolName), ["S1", "S2", "S3"], "schools are ordered by name");
    assert.deepEqual(data.schools, [
      school(ID.s1, "S1", 150000, 72000, 5000, 0, 0, 1, 0),
      school(ID.s2, "S2", 50000, 15000, 0, 0, 0, 1, 0),
      school(S3, "S3", 0, 0, 0, 1, 0, 0, 0)
    ], "rejected and cancelled purchases and a rejected invoice are excluded");
    assert.deepEqual(data.districtTotal,
      { budgetedCents: 200000, committedCents: 87000, invoicedCents: 5000, remainingCents: 113000 });
    for (const entry of data.schools) assert.deepEqual(Object.keys(entry),
      ["schoolId", "schoolName", "budgetedCents", "committedCents", "invoicedCents", "remainingCents", "budgetStatusCounts"]);

    const { rows } = await admin.query("SELECT action, resource_type, detail FROM audit_events WHERE action = 'read' AND resource_type = 'district_budget_report'");
    assert.equal(rows.length >= 1, true, "the read is audited");
    assert.equal(rows[0].detail, `fiscal_year=${FY}`);
  });

  it("refuses principals, teachers, families and a school-scoped superintendent", async () => {
    for (const who of ["p1", "p2", "vp1", "t1", "pa", "pu", "scoped"]) {
      const r = await as(who)("GET", `${RPT}?fiscalYear=${FY}`);
      assert.equal(r.status, 403, `${who}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error, "district_budget_report_role_required");
    }
    assert.equal((await as("supt1")("GET", RPT)).status, 400, "the session is checked before the query");
  });

  it("answers each district with its own schools only", async () => {
    const d2 = await report("supt2b");
    assert.deepEqual(d2.schools, [school(ID.sd2, "D2-S", 77000, 0, 0, 0, 0, 1, 0)]);
    assert.deepEqual(d2.districtTotal,
      { budgetedCents: 77000, committedCents: 0, invoicedCents: 0, remainingCents: 77000 });

    const d1 = await report("supt1");
    assert.equal(d1.schools.some(entry => entry.schoolName === "D2-S"), false, "another district never appears");
    assert.equal(d1.districtTotal.budgetedCents, 200000, "the D2 budget is not added to D1");
    assert.equal((await report("supt2")).schools.length, 1, "supt2 sees the same single school");
  });

  it("requires one valid fiscal year before any data is read", async () => {
    for (const query of ["", "fiscalYear=", "fiscalYear=2026-99", "fiscalYear=2026-28",
      "fiscalYear=2025", "fiscalYear=abc", "fiscalYear=2025-26&fiscalYear=2025-26"]) {
      const r = await as("supt1")("GET", `${RPT}?${query}`);
      assert.equal(r.status, 400, `${query}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error, "invalid_district_budget_report_query");
    }
    assert.equal((await as("p1")("GET", `${RPT}?fiscalYear=not-a-year`)).status, 403,
      "the role is checked before the fiscal year");
  });
});
