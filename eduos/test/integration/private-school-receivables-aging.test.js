import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

describe("FIN-05 private-school receivables aging", { skip: !PG_URL }, () => {
  let db, idp, server, admin;
  const s = {}, school = randomUUID(), other = randomUUID(), account = randomUUID(), finance = randomUUID();
  const path = "/api/private-school/billing/receivables/aging", label = '=HYPERLINK("test","family")';
  const get = (who, query = "") => client(server.base, s[who])("GET", path + query);
  const report = async (date, who = "supt1") => {
    const r = await get(who, date ? "?asOf=" + date : "");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.data;
  };
  const switchTo = async (name, membershipId) => {
    const r = await fetch(`${server.base}/api/session/context`, { method: "POST", headers: { "content-type": "application/json", cookie: s[name].cookie, "x-csrf-token": s[name].csrf },
      body: JSON.stringify({ kind: "private_school", membershipId }) });
    const j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
    s[name] = { cookie: r.headers.getSetCookie().map(c => c.split(";")[0]).find(c => !c.endsWith("=")), csrf: j.csrfToken };
  };
  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const who of ["pa", "pb", "supt1", "supt2", "t1", "p1", "supt1b", "p2"]) {
      s[who] = await login(server.base, idp, who, { email_verified: true });
    }
    const creator = USERS.pa[0], second = randomUUID(), bulk = randomUUID();
    for (const id of [school, other]) {
      await admin.query("INSERT INTO tenants(id,kind) VALUES ($1,'private_school')", [id]);
      await admin.query(`INSERT INTO private_schools(id,legal_name,display_name,created_by,time_zone,status,verified_at,verification_ref)
        VALUES ($1,'Test Academy','Test Academy',$2,'Pacific/Honolulu','active',now(),'Registry')`, [id, creator]);
      const campus = randomUUID(), payer = randomUUID();
      await admin.query("INSERT INTO private_school_campuses(id,school_id,name,created_by) VALUES ($1,$2,'Main',$3)", [campus,id,creator]);
      const members = id === school ? [["pa","school_admin"],["supt1","finance",finance],["t1","teacher"],["p2","registrar"]]
        : [["supt2","finance"]];
      for (const [who, role, mid = randomUUID()] of [...members, ["pb","guardian",payer]]) {
        await admin.query(`INSERT INTO private_school_memberships(id,school_id,user_id,role,added_by,campus_id)
          VALUES ($1,$2,$3,$4,$5,$6)`, [mid,id,USERS[who][0],role,creator,role === "teacher" ? campus : null]);
        if (id === school || who === "supt2") await switchTo(who, mid);
      }
      await admin.query(`INSERT INTO ps_billing_accounts(id,school_id,payer_membership_id,name,created_by)
        VALUES ($1,$2,$3,$4,$5)`, [id === school ? account : second,id,payer,id === school ? label : "Other",creator]);
    }
    await admin.query(`INSERT INTO ps_billing_accounts(id,school_id,payer_membership_id,name,created_by)
      SELECT $1,school_id,payer_membership_id,name,created_by FROM ps_billing_accounts WHERE id=$2`, [bulk, account]);
    // Pin issue and void timestamps around Honolulu midnight in the disposable database.
    await admin.query("BEGIN");
    await admin.query("ALTER TABLE ps_invoices DISABLE TRIGGER ps_issue_guard");
    await admin.query(`INSERT INTO ps_invoices(school_id,account_id,title,created_by,status,number,total_cents,issued_at,due_on)
      SELECT $1,$2,'Tuition',$3,'issued','AGE-'||n,100,'2024-04-01 09:59Z',date '2024-03-31'-n
      FROM unnest(ARRAY[-1,0,30,31,60,61,90,91]) n`, [school,account,creator]);
    await admin.query(`INSERT INTO ps_invoices(school_id,account_id,title,created_by,status,number,total_cents,issued_at,voided_at)
      VALUES ($1,$2,'Tuition',$3,'issued','PAY',100,'2024-04-01 10:00Z',null),
        ($1,$2,'Tuition',$3,'void','VOID',100,'2024-04-01 10:00Z','2024-04-03 09:59Z'),
        ($1,$2,'Draft',$3,'draft',null,null,null,null),
        ($4,$5,'Other',$3,'issued','OTHER',999,'2024-01-01',null)`, [school,account,creator,other,second]);
    await admin.query(`INSERT INTO ps_invoices(school_id,account_id,title,created_by,status,number,total_cents,issued_at)
      SELECT $1,$2,'Tuition',$3,'issued','BULK-'||n,1,'2024-05-02' FROM generate_series(1,201) n`, [school,bulk,creator]);
    await admin.query("ALTER TABLE ps_invoices ENABLE TRIGGER ps_issue_guard");
    await admin.query("COMMIT");
    await admin.query(`INSERT INTO ps_payments(school_id,invoice_id,amount_cents,method,received_on,receipt_number,recorded_by)
      SELECT school_id,id,n,'cash',d,'RCT-'||n,$1 FROM ps_invoices CROSS JOIN
        (VALUES (40,date '2024-04-01'),(60,date '2024-04-02')) v(n,d) WHERE number='PAY'`, [creator]);
    await admin.query(`INSERT INTO ps_refunds(school_id,payment_id,amount_cents,reason,status,requested_by,decided_by,decided_at)
      SELECT school_id,id,10,'Test',state,$1,CASE WHEN state <> 'requested' THEN $2::uuid END,
        CASE WHEN state <> 'requested' THEN timestamptz '2024-04-04 09:59Z' END
      FROM ps_payments CROSS JOIN unnest(ARRAY['requested','rejected','approved']) state WHERE receipt_number='RCT-60'`,
    [USERS.supt1[0],creator]);
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("uses local issue dates and every due-date boundary, including future dues", async () => {
    const r = await report("2024-03-31", "pa");
    assert.equal(r.invoicesTruncated, false);
    assert.deepEqual(r.invoices.map(i => [i.ageDays,i.bucket]), [[91,"over90"],[90,"days61To90"],[61,"days61To90"],
      [60,"days31To60"],[31,"days31To60"],[30,"current"],[0,"current"],[-1,"current"]]);
    assert.ok(r.invoices.every(i => i.issuedOn === "2024-03-31" && i.agedFrom === "due_on" && i.dueOn));
    assert.deepEqual(r.totals, { USD: { currentCents: 300, days31To60Cents: 200, days61To90Cents: 200,
      over90Cents: 100, invoiceCount: 8, totalCents: 800 } });
    assert.deepEqual(r.accounts, [{ accountId: account, accountName: label, totals: r.totals }]);
  });

  it("reconstructs partial payment, settlement, void and approved refund by local day", async () => {
    const first = await report("2024-04-01");
    assert.equal(first.invoices.length, 10);
    assert.ok(first.invoices.some(i => i.invoiceNumber === "VOID"));
    const pay = first.invoices.find(i => i.invoiceNumber === "PAY");
    assert.deepEqual(pay, { invoiceId: pay.invoiceId, invoiceNumber: "PAY", accountId: account, accountName: label,
      issuedOn: "2024-04-01", totalCents: 100, paidCents: 40, refundedCents: 0, balanceCents: 60,
      currency: "USD", ageDays: 0, bucket: "current", agedFrom: "issued" });
    assert.deepEqual((await report("2024-04-02")).invoices.map(i => i.invoiceNumber).sort(),
      (await report("2024-03-31")).invoices.map(i => i.invoiceNumber).sort());
    const reopened = (await report("2024-04-03")).invoices.find(i => i.invoiceNumber === "PAY");
    assert.deepEqual(reopened, { ...pay, ageDays: 2, paidCents: 100, refundedCents: 10, balanceCents: 10 });
  });

  it("defaults to school today and rejects malformed or impossible dates", async () => {
    assert.equal((await report()).asOf, (await admin.query("SELECT (now() AT TIME ZONE 'Pacific/Honolulu')::date::text AS day")).rows[0].day);
    for (const date of ["", "0000-01-01", "2024-2-01", "2023-02-29", "2024-04-31", "2024-01-01&asOf=2024-01-02"]) {
      assert.equal((await get("pa", "?asOf=" + date)).status, 400);
    }
    assert.equal((await get("pa", ".csv?asOf=no")).status, 400);
  });

  it("refuses guardian, teacher, registrar, district superintendent and principal on both routes", async () => {
    for (const who of ["pb","t1","p2","supt1b","p1"]) {
      for (const ext of ["",".csv"]) assert.equal((await get(who, ext)).status, 403, who);
    }
  });

  it("isolates schools through the API and runtime SQL", async () => {
    const r = await report("2024-06-01", "supt2");
    assert.deepEqual(r.invoices.map(i => i.invoiceNumber), ["OTHER"]);
    const app = new pg.Client(db.appUrl);
    await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.private_school_id',$1,true), set_config('app.ps_membership_id',$2,true), set_config('app.user_id',$3,true)",
        [school,finance,USERS.supt1[0]]);
      assert.deepEqual((await app.query("SELECT DISTINCT school_id FROM ps_invoices")).rows, [{ school_id: school }]);
    } finally { await app.end(); }
  });

  it("caps only JSON details, escapes CSV and audits only the date, counts and totals", async () => {
    const r = await report("2024-06-01");
    assert.equal(r.invoices.length, 200);
    assert.equal(r.invoicesTruncated, true);
    assert.equal(r.totals.USD.invoiceCount, 210);
    assert.equal(r.totals.USD.totalCents, 1011);
    assert.equal(r.accounts.length, 2);
    assert.equal(r.accounts.find(a => a.accountId === account).totals.USD.totalCents, 810);
    assert.equal(r.accounts.find(a => a.accountId !== account).totals.USD.invoiceCount, 201);
    const csv = await get("supt1", ".csv?asOf=2024-06-01");
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type"), /^text\/csv/);
    assert.equal(csv.headers.get("cache-control"), "no-store");
    assert.equal(csv.headers.get("content-disposition"), 'attachment; filename="ar-aging-2024-06-01.csv"');
    const lines = csv.body.trimEnd().split("\r\n");
    assert.equal(lines.length, 211);
    assert.equal(lines[0], "invoiceId,invoiceNumber,accountId,accountName,issuedOn,dueOn,totalCents,paidCents,refundedCents,balanceCents,currency,ageDays,bucket,agedFrom,asOf");
    assert.ok(lines.slice(1).every(l => l.includes(`"'=HYPERLINK(""test"",""family"")"`) && l.endsWith(",2024-06-01")));
    const events = await admin.query(`SELECT action,detail FROM private_school_audit_events WHERE school_id=$1
      AND resource_type='receivables_aging' AND detail LIKE 'as_of=2024-06-01%' ORDER BY action`, [school]);
    assert.deepEqual(events.rows, ["export","read"].map(action => ({ action,
      detail: "as_of=2024-06-01;invoice_count=210;account_count=2;totals=USD:1011" })));
  });
});
