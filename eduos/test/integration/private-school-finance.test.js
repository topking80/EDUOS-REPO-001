// HSP-05: private school tuition and finance against real PostgreSQL, as the
// non-owner runtime role: providers, accounts, invoices with approved aid,
// payments and receipts, refunds, reconciliation, separation of duties,
// guardian visibility and isolation.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const TABLES = ["ps_payment_providers", "ps_billing_accounts", "ps_billing_account_learners", "ps_invoices", "ps_invoice_lines", "ps_payments", "ps_refunds", "ps_reconciliations"];
const today = () => new Date().toISOString().slice(0, 10);
const invalidVerificationReferences = ["4111-1111-1111-1111", "DOC-4111111111111111", "sk_live_example", "password=example"];
const YEAR = new Date().getUTCFullYear();

describe("HSP-05 private school tuition and finance", { skip }, () => {
  let db, idp, server, admin, env, s = {}, ids = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const B = "/api/private-school/billing";
  const verify = (who, path, body = { reference: "DOC-321" }) => as(who)("POST", `${B}/${path}/verify`, body);
  const error = (res, status, code) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.body.error, code);
  };
  const switchTo = async (name, membershipId) => {
    const r = await fetch(`${server.base}/api/session/context`, { method: "POST", headers: { "content-type": "application/json", cookie: s[name].cookie, "x-csrf-token": s[name].csrf },
      body: JSON.stringify({ kind: "private_school", membershipId }) });
    const j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
    s[name] = { cookie: r.headers.getSetCookie().map(c => c.split(";")[0]).find(c => !c.endsWith("=")), csrf: j.csrfToken };
  };
  const join = async (by, body, who) => {
    const t = ok(await as(by)("POST", "/api/private-school/invitations", body), 201).token;
    const r = ok(await as(who)("POST", "/api/private-school/invitations/accept", { token: t }));
    await switchTo(who, r.membershipId);
    return r.membershipId;
  };

  const migration = "319_fin13c_private_school_aid_provider_verification.sql";
  const legacy = { school: randomUUID(), membership: randomUUID(), account: randomUUID(), invoice: randomUUID(), draft: randomUUID(), line: randomUUID(), infiniteLine: randomUUID(), provider: randomUUID(), infiniteProvider: randomUUID(), members: {} };
  async function seedLegacy() {
    const { school, membership, account, invoice } = legacy;
    const creator = USERS.supt1[0], approver = USERS.pa[0];
    await admin.query("INSERT INTO tenants(id,kind) VALUES ($1,'private_school')", [school]);
    await admin.query("INSERT INTO private_schools(id,legal_name,display_name,created_by) VALUES ($1,'Legacy School','Legacy School',$2)", [school, approver]);
    await admin.query("INSERT INTO private_school_memberships(id,school_id,user_id,role,added_by) VALUES ($1,$2,$3,'guardian',$4)", [membership, school, USERS.pb[0], approver]);
    await admin.query("INSERT INTO ps_billing_accounts(id,school_id,payer_membership_id,name,created_by) VALUES ($1,$2,$3,'Legacy family',$4)", [account, school, membership, creator]);
    await admin.query(`INSERT INTO ps_invoices(id,school_id,account_id,title,status,issued_at,number,total_cents,created_by)
      VALUES ($1,$2,$3,'Legacy tuition','issued',now(),'INV-LEGACY',900,$4)`, [invoice, school, account, creator]);
    await admin.query(`INSERT INTO ps_invoice_lines(school_id,invoice_id,kind,description,amount_cents,created_by,approved_by,approved_at)
      VALUES ($1,$2,'aid','Legacy aid',-100,$3,$4,now())`, [school, invoice, creator, approver]);
    await admin.query(`INSERT INTO ps_payment_providers(school_id,provider,label,status,proposed_by,approved_by,approved_at)
      VALUES ($1,'square','Legacy provider','approved',$2,$3,now())`, [school, creator, approver]);
    for (const [who, role] of [["pa", "school_admin"], ["supt1", "finance"], ["supt2", "finance"]]) {
      legacy.members[who] = randomUUID();
      await admin.query("INSERT INTO private_school_memberships(id,school_id,user_id,role,added_by) VALUES ($1,$2,$3,$4,$5)",
        [legacy.members[who], school, USERS[who][0], role, approver]);
    }
    await admin.query("INSERT INTO ps_invoices(id,school_id,account_id,title,created_by) VALUES ($1,$2,$3,'Legacy draft',$4)", [legacy.draft, school, account, creator]);
    await admin.query(`INSERT INTO ps_invoice_lines(id,school_id,invoice_id,kind,description,amount_cents,created_by,approved_by)
      VALUES ($1,$2,$3,'aid','Legacy aid missing timestamp',-100,$4,$5)`, [legacy.line, school, legacy.draft, creator, approver]);
    await admin.query(`INSERT INTO ps_invoice_lines(id,school_id,invoice_id,kind,description,amount_cents,created_by,approved_by,approved_at)
      VALUES ($1,$2,$3,'aid','Legacy aid with infinite timestamp',-100,$4,$5,'infinity')`, [legacy.infiniteLine, school, legacy.draft, creator, approver]);
    await admin.query(`INSERT INTO ps_payment_providers(id,school_id,provider,label,status,proposed_by,approved_by)
      VALUES ($1,$2,'square','Legacy provider missing timestamp','approved',$3,$4)`, [legacy.provider, school, creator, approver]);
    await admin.query(`INSERT INTO ps_payment_providers(id,school_id,provider,label,status,proposed_by,approved_by,approved_at)
      VALUES ($1,$2,'square','Legacy provider with infinite timestamp','approved',$3,$4,'infinity')`,
      [legacy.infiniteProvider, school, creator, approver]);
  }

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    admin = new pg.Client(db.adminUrl); await admin.connect();
    // Hold back 319 until the fixture contains approvals made under 318.
    await admin.query("CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    await admin.query("ALTER TABLE schema_migrations OWNER TO " + db.names.owner);
    await admin.query("INSERT INTO schema_migrations(name) VALUES ($1)", [migration]);
    const migrate = async extra => {
      const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl, ...extra });
      assert.equal(m.code, 0, m.out);
    };
    await migrate({ MIGRATE_APPLY_GRANTS: "false" });
    await seed(db.adminUrl, idp.issuer);
    await seedLegacy();
    // Replace the column grants a private school already had before 319.
    await admin.query(`GRANT UPDATE (approved_by, approved_at) ON ps_invoice_lines TO ${db.names.app};
      GRANT UPDATE (status, approved_by, approved_at) ON ps_payment_providers TO ${db.names.app};
      GRANT INSERT ON ps_invoice_lines, ps_payment_providers TO ${db.names.app};
      GRANT UPDATE (status, number, issued_by, issued_at, voided_by, voided_at, void_reason) ON ps_invoices TO ${db.names.app};
      GRANT INSERT (receipt_number) ON ps_payments TO ${db.names.app};
      GRANT EXECUTE ON FUNCTION eduos_ps_next_number(text) TO ${db.names.app}`);
    await admin.query("DELETE FROM schema_migrations WHERE name=$1", [migration]);
    await migrate();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["pa", "pb", "t1", "p1", "supt1", "supt1b", "supt2"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    const r = ok(await as("pa")("POST", "/api/private-school/schools", { legalName: "Hillside Academy, Inc.", displayName: "Hillside Academy", campusName: "Main Campus", timeZone: "UTC" }), 201);
    ids.school = r.schoolId; ids.main = r.campusId; ids.admin = r.membershipId;
    await switchTo("pa", r.membershipId);
    assert.equal((await run(["src/private-school-verify.js", "--school", ids.school, "--ref", "Registry", "--by", "Trust"], { ...env, DATABASE_URL: db.ownerUrl })).code, 0);
    ids.ava = ok(await as("pa")("POST", "/api/private-school/learners", { displayName: "Ava Lin", campusId: ids.main, gradeLevel: "4" }), 201).id;
    ids.ben = ok(await as("pa")("POST", "/api/private-school/learners", { displayName: "Ben Lin", campusId: ids.main, gradeLevel: "2" }), 201).id;
    ids.verifier = await join("pa", { email: USERS.supt2[2], role: "finance" }, "supt2");
    ids.finance = await join("pa", { email: USERS.supt1[2], role: "finance" }, "supt1");
    await join("pa", { email: USERS.t1[2], role: "teacher", campusId: ids.main }, "t1");
    ids.registrar = await join("pa", { email: USERS.p1[2], role: "registrar" }, "p1");
    ids.payer = await join("pa", { email: USERS.pb[2], role: "guardian", learnerIds: [ids.ava, ids.ben] }, "pb");
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("preserves an issued invoice and approved provider from migration 318", async () => {
    const { rows: [line] } = await admin.query(`SELECT i.status, l.approved_by, l.verified_by, l.verified_at, l.verification_reference
      FROM ps_invoices i JOIN ps_invoice_lines l ON l.invoice_id=i.id WHERE i.id=$1`, [legacy.invoice]);
    const { rows: [provider] } = await admin.query(`SELECT status, approved_by, verified_by, verified_at, verification_reference
      FROM ps_payment_providers WHERE school_id=$1 AND label='Legacy provider'`, [legacy.school]);
    const approval = { approved_by: USERS.pa[0], verified_by: null, verified_at: null, verification_reference: null };
    assert.deepEqual(line, { status: "issued", ...approval });
    assert.deepEqual(provider, { status: "approved", ...approval });
    assert.equal((await admin.query("UPDATE ps_invoices SET status=status WHERE id=$1", [legacy.invoice])).rowCount, 1);
    await admin.query("BEGIN");
    try {
      await admin.query("UPDATE ps_payment_providers SET status='disabled' WHERE school_id=$1 AND label='Legacy provider'", [legacy.school]);
      await assert.rejects(admin.query(`UPDATE ps_payment_providers SET status='approved', verified_by=$2, verification_reference='Legacy proof'
        WHERE school_id=$1`, [legacy.school, USERS.supt2[0]]), { code: "23514" });
    } finally {
      await admin.query("ROLLBACK");
    }
  });

  it("reports missing legacy approval times and preserves evidence during recovery", async () => {
    const migrated = await run(["src/private-school-verify.js", "--school", legacy.school, "--ref", "Registry", "--by", "Trust"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    const app = new pg.Client(db.appUrl);
    await app.connect();
    try {
      for (const who of Object.keys(legacy.members)) await switchTo(who, legacy.members[who]);
      for (const [kind, path, table, id, hint, approvalTime = null] of [
        ["line", "invoice-lines", "ps_invoice_lines", legacy.line, "Void this draft invoice"],
        ["line", "invoice-lines", "ps_invoice_lines", legacy.infiniteLine, "Void this draft invoice", "infinity"],
        ["provider", "providers", "ps_payment_providers", legacy.provider, "Create a replacement provider"],
      ]) {
        const code = `legacy_${kind}_approval_missing_timestamp`;
        const res = await verify("supt2", `${path}/${id}`);
        error(res, 409, code);
        assert.ok(res.body.hint.startsWith(hint));
        await app.query("BEGIN");
        await app.query("SELECT set_config('app.private_school_id',$1,true), set_config('app.ps_membership_id',$2,true), set_config('app.user_id',$3,true)",
          [legacy.school, legacy.members.supt2, USERS.supt2[0]]);
        const result = await app.query(`SELECT eduos_ps_${kind}_transition($1,'verify','DOC-321') AS error`, [id]);
        assert.equal(result.rows[0].error, code);
        await app.query("ROLLBACK");
        await assert.rejects(admin.query(`UPDATE ${table} SET verified_by=$2, verification_reference='DOC-321' WHERE id=$1`,
          [id, USERS.supt2[0]]), { code: "23514", constraint: code });
        const { rows: [stored] } = await admin.query(`SELECT approved_at::text, verified_by FROM ${table} WHERE id=$1`, [id]);
        assert.deepEqual(stored, { approved_at: approvalTime, verified_by: null });
      }
      ok(await as("supt1")("POST", `${B}/invoices/${legacy.draft}/void`, { reason: "Invalid approval timestamp" }));
      const { rows: [voided] } = await admin.query("SELECT status, voided_by, voided_at >= created_at AS server_time FROM ps_invoices WHERE id=$1", [legacy.draft]);
      assert.deepEqual(voided, { status: "void", voided_by: USERS.supt1[0], server_time: true });
      const draft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: legacy.account, title: "Replacement draft",
        lines: [{ kind: "tuition", description: "Tuition", amountCents: 1000 }, { kind: "aid", description: "Aid", amountCents: -100 }] }), 201);
      const line = draft.lines.find(l => l.kind === "aid");
      ok(await as("pa")("POST", `${B}/invoice-lines/${line.id}/approve`, {}));
      ok(await verify("supt2", `invoice-lines/${line.id}`));
      assert.equal(ok(await as("supt1")("POST", `${B}/invoices/${draft.id}/issue`, {})).status, "issued");
      const { rows: [issued] } = await admin.query("SELECT issued_by, issued_at >= created_at AS server_time FROM ps_invoices WHERE id=$1", [draft.id]);
      assert.deepEqual(issued, { issued_by: USERS.supt1[0], server_time: true });
      const provider = ok(await as("supt1")("POST", `${B}/providers`, { provider: "square", label: "Replacement provider" }), 201);
      ok(await as("pa")("POST", `${B}/providers/${provider.id}/approve`, {}));
      assert.equal(ok(await verify("supt2", `providers/${provider.id}`)).verified, true);
      ok(await as("pa")("POST", `${B}/providers/${legacy.provider}/disable`, {}));
      error(await verify("supt2", `providers/${legacy.infiniteProvider}`), 409, "legacy_provider_approval_missing_timestamp");
      await assert.rejects(admin.query(`UPDATE ps_payment_providers SET verified_by=$2, verification_reference='DOC-321' WHERE id=$1`,
        [legacy.infiniteProvider, USERS.supt2[0]]), { code: "23514", constraint: "legacy_provider_approval_missing_timestamp" });
      ok(await as("pa")("POST", `${B}/providers/${legacy.infiniteProvider}/disable`, {}));
      const { rows: [disabled] } = await admin.query(`SELECT status, approved_by, approved_at::text, verified_by
        FROM ps_payment_providers WHERE id=$1`, [legacy.infiniteProvider]);
      assert.deepEqual(disabled, { status: "disabled", approved_by: USERS.pa[0], approved_at: "infinity", verified_by: null });
    } finally {
      await app.end();
      for (const [who, member] of [["pa", ids.admin], ["supt1", ids.finance], ["supt2", ids.verifier]]) await switchTo(who, member);
    }
  });

  it("billing tables have forced RLS; only finance and the school admin reach billing", async () => {
    const { rows } = await admin.query("SELECT relname, relforcerowsecurity FROM pg_class WHERE relname = ANY($1) AND relkind='r'", [TABLES]);
    assert.equal(rows.length, TABLES.length); for (const r of rows) assert.ok(r.relforcerowsecurity, r.relname);
    for (const who of ["t1", "p1", "pb"]) assert.equal((await as(who)("GET", `${B}/invoices`)).body.error, "finance_only", who);
    assert.deepEqual(ok(await as("supt1")("GET", `${B}/learners`)).map(l => Object.keys(l).sort()), [["displayName", "enrolled", "id"], ["displayName", "enrolled", "id"]], "names only");
    assert.deepEqual(ok(await as("supt1")("GET", "/api/private-school/learners")), [], "finance still holds no learner records");
  });

  it("a provider is approved by a school admin other than whoever proposed it", async () => {
    const p = ok(await as("supt1")("POST", `${B}/providers`, { provider: "square", label: "Square (front office)", accountReference: "sq-merchant-4471" }), 201);
    assert.equal((await as("supt1")("POST", `${B}/providers/${p.id}/approve`, {})).body.error, "school_admin_only");
    const path = `providers/${p.id}`;
    error(await verify("supt2", path), 409, "not_approved");
    ok(await as("pa")("POST", `${B}/${path}/approve`, {}));
    for (const who of ["supt1", "pa"]) error(await verify(who, path), 409, "verify_your_own_approval");
    ids.provider = p.id;
    assert.equal(ok(await as("supt2")("GET", `${B}/providers`)).find(x => x.id === p.id).verified, false);
    ids.disabled = ok(await as("supt1")("POST", `${B}/providers`, { provider: "other", label: "Inactive" }), 201).id;
    ok(await as("pa")("POST", `${B}/providers/${ids.disabled}/disable`, {}));
    error(await verify("supt2", `providers/${ids.disabled}`), 409, "provider_disabled");
    const own = ok(await as("pa")("POST", `${B}/providers`, { provider: "manual", label: "Office checks" }), 201);
    assert.equal((await as("pa")("POST", `${B}/providers/${own.id}/approve`, {})).body.error, "approve_someone_elses_proposal");
    assert.equal(ok(await as("pa")("POST", `${B}/providers/${own.id}/disable`, {})).status, "disabled");
  });

  it("an invoice with tuition, a fee and aid: aid needs a school admin's approval and independent verification before it's issued", async () => {
    ids.account = ok(await as("supt1")("POST", `${B}/accounts`, { name: "Lin family", payerMembershipId: ids.payer, learnerIds: [ids.ava, ids.ben] }), 201).id;
    assert.equal((await as("supt1")("POST", `${B}/accounts`, { name: "Teacher", payerMembershipId: (await as("pa")("GET", "/api/private-school/members")).body.data.members.find(m => m.role === "teacher").id })).body.error,
      "payer_must_be_a_guardian");
    const inv = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "Fall tuition", dueOn: "2027-09-01", lines: [
      { kind: "tuition", description: "Fall tuition", learnerId: ids.ava, amountCents: 600000 }, { kind: "tuition", description: "Fall tuition", learnerId: ids.ben, amountCents: 600000 },
      { kind: "fee", description: "Activity fee", amountCents: 15000 }, { kind: "aid", description: "Sibling discount", learnerId: ids.ben, amountCents: -60000 }] }), 201);
    ids.invoice = inv.id;
    assert.equal(inv.totalCents, 1155000);
    assert.equal((await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "x", lines: [{ kind: "aid", description: "x", amountCents: 500 }] })).status, 400, "aid reduces the bill");
    assert.equal((await as("supt1")("POST", `${B}/invoices/${inv.id}/issue`, {})).body.error, "aid_needs_approval");
    const aid = inv.lines.find(l => l.kind === "aid");
    assert.equal((await as("supt1")("POST", `${B}/invoice-lines/${aid.id}/approve`, {})).body.error, "school_admin_only");
    const path = `invoice-lines/${aid.id}`;
    ids.aid = aid.id;
    error(await verify("supt2", path), 409, "not_approved");
    ok(await as("pa")("POST", `${B}/${path}/approve`, {}));
    error(await as("supt1")("POST", `${B}/invoices/${inv.id}/issue`, {}), 409, "aid_needs_verification");
    for (const who of ["supt1", "pa"]) error(await verify(who, path), 409, "verify_your_own_approval");
    for (const who of ["pb", "t1"]) error(await verify(who, path), 403, "finance_only");
    error(await verify("supt2", "invoice-lines/bad"), 400, "invalid_id");
    for (const reference of [undefined, null, 123, " ab ", "😀😀", "abc\0", "x".repeat(121), ...invalidVerificationReferences]) {
      error(await verify("supt2", path, { reference }), 400, "invalid_verification_reference");
    }
    ok(await verify("supt2", path, { reference: "DOC-123", verifiedBy: USERS.pa[0], verifiedAt: "2000-01-01" }));
    error(await verify("supt2", path), 409, "already_verified");
    assert.deepEqual(ok(await as("pb")("GET", `${B}/mine`))[0].invoices, [], "drafts aren't shown to the family");
    const issued = ok(await as("supt1")("POST", `${B}/invoices/${inv.id}/issue`, {}));
    const verified = issued.lines.find(l => l.id === ids.aid);
    assert.equal(verified.verified, true);
    assert.equal(verified.needsVerification, false);
    error(await verify("supt2", path), 409, "invoice_not_draft");
    error(await verify("supt2", `invoice-lines/${inv.lines.find(l => l.kind === "fee").id}`), 400, "only_aid_and_discounts_need_approval");
    assert.equal(issued.number, `INV-${YEAR}-0001`); assert.equal(issued.status, "issued");
    assert.equal((await as("supt1")("POST", `${B}/invoices/${inv.id}/lines`, { kind: "fee", description: "Late fee", amountCents: 100 })).body.error, "invoice_not_draft", "issued invoices don't change");
    // The school admin's own aid line can't be approved by themself.
    const d = ok(await as("pa")("POST", `${B}/invoices`, { accountId: ids.account, title: "Spring", lines: [{ kind: "tuition", description: "Spring", amountCents: 1000 }, { kind: "discount", description: "Early", amountCents: -100 }] }), 201);
    assert.equal((await as("pa")("POST", `${B}/invoice-lines/${d.lines.find(l => l.kind === "discount").id}/approve`, {})).body.error, "approve_someone_elses_line");
  });

  it("payments get receipts and can't exceed the balance; the family sees the invoice, payments and balance", async () => {
    assert.equal((await as("supt1")("POST", `${B}/invoices/${ids.invoice}/payments`, { amountCents: 2000000, method: "check", reference: "1001", receivedOn: today() })).body.error, "more_than_the_balance");
    const p1 = ok(await as("supt1")("POST", `${B}/invoices/${ids.invoice}/payments`, { amountCents: 500000, method: "check", providerId: null, reference: "Check 1001", receivedOn: today() }), 201);
    assert.equal(p1.receiptNumber, `RCT-${YEAR}-0001`); assert.equal(p1.balanceCents, 655000);
    const pay = () => as("supt1")("POST", `${B}/invoices/${ids.invoice}/payments`,
      { amountCents: 100000, method: "provider", providerId: ids.provider, reference: "sq_txn_88", receivedOn: today() });
    const path = `providers/${ids.provider}`;
    error(await pay(), 409, "provider_not_verified");
    for (const who of ["pb", "t1"]) error(await verify(who, path), 403, "finance_only");
    error(await verify("supt2", "providers/bad"), 400, "invalid_id");
    for (const reference of [undefined, "ab", "x".repeat(121), ...invalidVerificationReferences]) {
      error(await verify("supt2", path, { reference }), 400, "invalid_verification_reference");
    }
    ok(await verify("supt2", path, { reference: "TKT-123", verifiedBy: USERS.pa[0], status: "disabled" }));
    error(await verify("supt2", path), 409, "already_verified");
    assert.equal(ok(await as("supt2")("GET", `${B}/providers`)).find(x => x.id === ids.provider).verified, true);
    const p2 = ok(await pay(), 201);
    ids.payment = p2.id;
    const mine = ok(await as("pb")("GET", `${B}/mine`));
    assert.equal(mine[0].balanceCents, 555000);
    const account = ok(await as("pb")("GET", `${B}/accounts/${ids.account}`));
    const invoice = ok(await as("pb")("GET", `${B}/invoices/${ids.invoice}`));
    for (const view of [mine[0].invoices[0], account.invoices[0], invoice]) {
      assert.deepEqual(Object.keys(view.lines.find(l => l.id === ids.aid)).sort(),
        ["amountCents", "approved", "description", "id", "kind", "learner", "learnerId", "needsApproval"]);
    }
    const financeAccount = ok(await as("supt1")("GET", `${B}/accounts/${ids.account}`));
    assert.equal(financeAccount.invoices.find(i => i.id === ids.invoice).lines.find(l => l.id === ids.aid).verified, true);
    assert.deepEqual(mine[0].invoices[0].payments.map(p => p.receiptNumber), [`RCT-${YEAR}-0001`, `RCT-${YEAR}-0002`]);
    const rc = ok(await as("pb")("GET", `${B}/payments/${ids.payment}/receipt`));
    assert.deepEqual([rc.receiptNumber, rc.amountCents, rc.invoiceNumber], [`RCT-${YEAR}-0002`, 100000, `INV-${YEAR}-0001`]);
    assert.match(rc.statement, /keeps no card or bank details/);
    const { rows } = await admin.query("SELECT column_name FROM information_schema.columns WHERE table_name IN ('ps_payments','ps_payment_providers') AND column_name ~ '(card|pan|cvv|routing|account_number|secret)'");
    assert.deepEqual(rows, [], "no card or bank columns exist");
    await assert.rejects(admin.query("UPDATE ps_payments SET amount_cents=1"), /append-only/);
  });

  it("validates provider IDs against the payment method", async () => {
    for (const body of [
      { method: "cash", providerId: "bad" },
      { method: "cash", providerId: ids.provider },
      { method: "provider", providerId: "bad" },
      { method: "provider" },
    ]) {
      error(await as("supt1")("POST", `${B}/invoices/${ids.invoice}/payments`,
        { amountCents: 100, receivedOn: today(), ...body }), 400, "invalid_payment");
    }
  });

  it("refunds: requested by finance, decided by a school admin; reconciliation prepared by one and signed off by another", async () => {
    assert.equal((await as("supt1")("POST", `${B}/payments/${ids.payment}/refunds`, { amountCents: 200000, reason: "Overpaid" })).body.error, "more_than_the_payment");
    const r = ok(await as("supt1")("POST", `${B}/payments/${ids.payment}/refunds`, { amountCents: 25000, reason: "Withdrew from the activity" }), 201);
    assert.equal((await as("supt1")("POST", `${B}/refunds/${r.id}/decide`, { approve: true })).body.error, "school_admin_only");
    ids.approved = r.id;
    const rec0 = ok(await as("supt1")("POST", `${B}/reconciliations`, { from: today(), to: today() }), 201);
    assert.equal((await as("pa")("POST", `${B}/reconciliations/${rec0.id}/sign-off`, {})).body.error, "refunds_awaiting_a_decision");
    ok(await as("pa")("POST", `${B}/refunds/${r.id}/decide`, { approve: true }));
    assert.equal((await as("pa")("POST", `${B}/reconciliations/${rec0.id}/sign-off`, {})).body.error, "totals_changed_since_prepared", "the approved refund changed the totals");
    const rec = ok(await as("supt1")("POST", `${B}/reconciliations`, { from: today(), to: today(), note: "Day close" }), 201);
    assert.deepEqual([rec.totals.invoicedCents, rec.totals.receivedCents, rec.totals.refundedCents, rec.totals.netCents, rec.totals.byMethod],
      [1155000, 600000, 25000, 575000, { check: 500000, provider: 100000 }]);
    ok(await as("pa")("POST", `${B}/reconciliations/${rec.id}/sign-off`, {}));
    const own = ok(await as("pa")("POST", `${B}/reconciliations`, { from: today(), to: today() }), 201);
    assert.equal((await as("pa")("POST", `${B}/reconciliations/${own.id}/sign-off`, {})).body.error, "sign_off_someone_elses_reconciliation");
    assert.equal(ok(await as("pb")("GET", `${B}/mine`))[0].balanceCents, 580000, "the refund is back on the balance");
    assert.equal((await as("supt1")("POST", `${B}/invoices/${ids.invoice}/void`, { reason: "Wrong family" })).body.error, "refund_payments_first");
    const { rows } = await admin.query("SELECT action FROM private_school_audit_events WHERE school_id=$1 AND resource_type LIKE 'ps_%' ORDER BY id", [ids.school]);
    for (const a of ["propose", "approve", "create", "issue", "record_payment", "request_refund", "approve_refund", "prepare", "sign_off"]) assert.ok(rows.some(r => r.action === a), a);
  });

  it("another school and a district reach none of it, as the runtime role too", async () => {
    const r = ok(await as("supt1b")("POST", "/api/private-school/schools", { legalName: "Other Prep LLC", displayName: "Other Prep", campusName: "Campus" }), 201);
    await switchTo("supt1b", r.membershipId);
    ids.other = r.schoolId; ids.otherAdmin = r.membershipId;
    const { rows: [learner] } = await admin.query(`INSERT INTO private_school_learners
      (school_id,campus_id,display_name,enrolled_on,created_by)
      VALUES ($1,$2,'Other Learner',current_date,$3) RETURNING id`, [r.schoolId, r.campusId, USERS.supt1b[0]]);
    ids.otherLearner = learner.id;
    assert.deepEqual(ok(await as("supt1b")("GET", `${B}/invoices`)), []);
    assert.equal((await as("supt1b")("GET", `${B}/invoices/${ids.invoice}`)).status, 404);
    assert.equal((await as("supt1b")("GET", `${B}/payments/${ids.payment}/receipt`)).status, 404);
    error(await verify("supt1b", `invoice-lines/${ids.aid}`), 404, "line_not_found");
    error(await verify("supt1b", `providers/${ids.provider}`), 404, "provider_not_found");
    error(await as("supt1b")("POST", `${B}/invoices/${ids.invoice}/issue`, {}), 404, "invoice_not_found");
    error(await as("supt1b")("POST", `${B}/invoices/${ids.invoice}/void`, { reason: "Wrong school" }), 404, "invoice_not_found");
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role','superintendent',true)", [ID.d1, USERS.supt1[0]]);
      for (const t of TABLES) {
        const column = t === "ps_payment_providers" ? "id" : "school_id";
        assert.equal((await app.query(`SELECT ${column} FROM ${t}`)).rowCount, 0, `a district sees no ${t}`);
      }
      await app.query("ROLLBACK");
      await assert.rejects(app.query("SELECT * FROM ps_invoice_counters"), /permission denied/);
      await assert.rejects(app.query("DELETE FROM ps_payments"), /permission denied/);
    } finally { await app.end(); }
  });
  const requestRefund = async (who = "supt1") => ok(await as(who)("POST", `${B}/payments/${ids.payment}/refunds`,
    { amountCents: 100, reason: "Duplicate charge" }), 201).id;
  const decide = (id, approve) => as("pa")("POST", `${B}/refunds/${id}/decide`, { approve });
  const reconcile = (who, id, body = { payoutReference: "Cheque 123" }) => as(who)("POST", `${B}/refunds/${id}/reconcile`, body);


  it("requires three active people and keeps payout evidence out of family reads and audit details", async () => {
    s.p2 = await login(server.base, idp, "p2", { email_verified: true });
    ids.reconciler = await join("pa", { email: USERS.p2[2], role: "finance" }, "p2");
    const id = ids.approved;
    const { rows: [prior] } = await admin.query("SELECT reconciled_by, reconciled_at, payout_reference FROM ps_refunds WHERE id=$1", [id]);
    assert.deepEqual(prior, { reconciled_by: null, reconciled_at: null, payout_reference: null });
    error(await reconcile("supt1", id), 409, "reconcile_someone_elses_refund");
    error(await reconcile("pa", id), 409, "reconcile_someone_elses_refund");
    for (const who of ["pb", "t1"]) error(await reconcile(who, id), 403, "finance_only");
    error(await reconcile("supt1b", id), 404, "refund_not_found");
    error(await reconcile("p2", "bad"), 400, "invalid_id");
    for (const payoutReference of [undefined, null, 123, "  ab  ", "😀😀", "abc\0", "a".repeat(121)]) {
      error(await reconcile("p2", id, { payoutReference }), 400, "invalid_payout_reference");
    }

    const rejected = await requestRefund();
    error(await reconcile("p2", rejected), 409, "not_approved");
    ok(await decide(rejected, false));
    error(await reconcile("p2", rejected), 409, "not_approved");
    const self = await requestRefund("pa");
    error(await decide(self, true), 409, "decide_someone_elses_request");

    const report = () => as("pa")("GET", `${B}/reconciliation?from=${today()}&to=${today()}`).then(r => ok(r));
    const before = await report();
    const confirmed = ok(await reconcile("p2", id, { payoutReference: "  Cheque 123  ", reconciledBy: USERS.pa[0], status: "rejected" }));
    assert.deepEqual(confirmed, { id, status: "approved", reconciled: true });
    assert.deepEqual(await report(), before);
    error(await reconcile("p2", id), 409, "already_reconciled");
    const { rows: [stored] } = await admin.query("SELECT * FROM ps_refunds WHERE id=$1", [id]);
    assert.deepEqual([stored.requested_by, stored.decided_by, stored.reconciled_by, stored.payout_reference],
      [USERS.supt1[0], USERS.pa[0], USERS.p2[0], "Cheque 123"]);
    assert.ok(stored.requested_at <= stored.decided_at && stored.decided_at <= stored.reconciled_at);
    const refund = ok(await as("pb")("GET", `${B}/mine`))[0].invoices[0].refunds.find(r => r.id === id);
    assert.deepEqual(Object.keys(refund).sort(), ["amountCents", "id", "paymentId", "reason", "reconciled", "status"]);
    assert.equal(refund.reconciled, true);
    const { rows } = await admin.query("SELECT actor_user_id, detail FROM private_school_audit_events WHERE action='reconcile_refund' AND resource_id=$1", [id]);
    assert.deepEqual(rows, [{ actor_user_id: USERS.p2[0], detail: null }]);
  });

  it("serializes refund decisions and payout confirmations", async () => {
    const id = await requestRefund();
    const race = async (first, second) => {
      await admin.query("BEGIN");
      let pending;
      try {
        await admin.query("SELECT id FROM ps_refunds WHERE id=$1 FOR UPDATE", [id]);
        pending = Promise.all([first(), second()]);
        const deadline = Date.now() + 10_000;
        let waiting;
        do {
          await admin.query("SELECT pg_stat_clear_snapshot()");
          const { rows: [activity] } = await admin.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%ps_refunds%'`);
          waiting = activity.waiting;
          if (waiting === 2) break;
          await delay(20);
        } while (Date.now() < deadline);
        assert.equal(waiting, 2, "both requests reached the locked refund");
      } finally {
        await admin.query("ROLLBACK");
      }
      return pending;
    };
    const decisions = await race(() => decide(id, true), () => decide(id, true));
    const [winner, loser] = decisions.sort((a, b) => a.status - b.status);
    assert.deepEqual(ok(winner), { id, status: "approved" });
    error(loser, 409, "already_decided");
    const payouts = await race(
      () => reconcile("p2", id, { payoutReference: "Cheque 456" }),
      () => reconcile("p2", id, { payoutReference: "Cheque 789" }),
    );
    const [paid, duplicate] = payouts.sort((a, b) => a.status - b.status);
    ok(paid);
    error(duplicate, 409, "already_reconciled");
    const { rows } = await admin.query("SELECT action FROM private_school_audit_events WHERE resource_id=$1 ORDER BY id", [id]);
    assert.deepEqual(rows.map(r => r.action), ["request_refund", "approve_refund", "reconcile_refund"]);
  });

  it("requires a session and CSRF and limits requests per account", async () => {
    const url = `${server.base}${B}/refunds/${ids.approved}/reconcile`;
    assert.equal((await fetch(url, { method: "POST" })).status, 401);
    const remaining = async who => {
      s[who] = await login(server.base, idp, who, { email_verified: true });
      ids[who] = await join("pa", { email: USERS[who][2], role: "finance" }, who);
      const res = await fetch(url, { method: "POST", headers: { cookie: s[who].cookie } });
      assert.equal(res.status, 403);
      return res.headers.get("ratelimit-remaining");
    };
    assert.equal(await remaining("tp"), "119");
    assert.equal(await remaining("vp1"), "119");
  });

  it("waits for membership revocation or demotion before changing a refund", async () => {
    const payable = await requestRefund();
    ok(await decide(payable, true));
    const tpAdmin = await join("pa", { email: USERS.tp[2], role: "school_admin" }, "tp");
    const nextAdmin = await join("pa", { email: USERS.supt1b[2], role: "school_admin" }, "supt1b");
    for (const [who, membership, id, action, change] of [
      ["vp1", ids.vp1, payable, "reconcile", "status='revoked', revoked_at=now()"],
      ["tp", tpAdmin, await requestRefund(), "decide", "status='revoked', revoked_at=now()"],
      ["supt1b", nextAdmin, await requestRefund(), "decide", "role='registrar'"],
    ]) {
      let pending, response;
      let waiting = false;
      await admin.query("BEGIN");
      try {
        await admin.query(`UPDATE private_school_memberships SET ${change} WHERE id=$1`, [membership]);
        pending = as(who)("POST", `${B}/refunds/${id}/${action}`, { approve: true, payoutReference: "Cheque 555" })
          .then(result => { response = result; return result; });
        const deadline = Date.now() + 5_000;
        while (!response && Date.now() < deadline) {
          await admin.query("SELECT pg_stat_clear_snapshot()");
          const { rows: [activity] } = await admin.query(`SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
              AND wait_event_type='Lock' AND query LIKE '%eduos_ps_lock_refund_membership()%'
          ) AS waiting`);
          if (activity.waiting) {
            await admin.query("SELECT id FROM ps_refunds WHERE id=$1 FOR UPDATE NOWAIT", [id]);
            waiting = true;
            break;
          }
          await delay(20);
        }
      } finally {
        await admin.query("COMMIT");
      }
      error(await pending, 403, "not_allowed");
      assert.ok(waiting, "the request waited for the membership change");
      const { rows: [refund] } = await admin.query("SELECT status, reconciled_at FROM ps_refunds WHERE id=$1", [id]);
      assert.deepEqual(refund, { status: action === "decide" ? "requested" : "approved", reconciled_at: null });
      const auditAction = action === "decide" ? "approve_refund" : "reconcile_refund";
      assert.equal((await admin.query("SELECT id FROM private_school_audit_events WHERE resource_id=$1 AND action=$2", [id, auditAction])).rowCount, 0);
    }
    await switchTo("supt1b", ids.otherAdmin);
  });

  it("rejects a zero-row update before writing any refund audit event", async () => {
    const requested = await requestRefund();
    const approved = await requestRefund();
    ok(await decide(approved, true));
    await admin.query(`CREATE FUNCTION skip_test_refund_update() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RETURN NULL; END $$;
      CREATE TRIGGER zz_skip_test_refund_update BEFORE UPDATE ON ps_refunds
      FOR EACH ROW EXECUTE FUNCTION skip_test_refund_update()`);
    try {
      error(await decide(requested, true), 403, "not_allowed");
      error(await reconcile("p2", approved), 403, "not_allowed");
      assert.equal((await admin.query(`SELECT id FROM private_school_audit_events
        WHERE (resource_id=$1 AND action='approve_refund') OR (resource_id=$2 AND action='reconcile_refund')`, [requested, approved])).rowCount, 0);
    } finally {
      await admin.query("DROP TRIGGER zz_skip_test_refund_update ON ps_refunds; DROP FUNCTION skip_test_refund_update()");
    }
  });

  it("enforces refund transitions, actor attribution and school scope in SQL", async () => {
    const requested = await requestRefund();
    const own = await requestRefund("pa");
    const dual = await requestRefund("supt1");
    const dualAdmin = await join("pa", { email: USERS.supt1[2], role: "school_admin" }, "supt1");
    error(await as("supt1")("POST", `${B}/refunds/${dual}/decide`, { approve: true }), 409, "decide_someone_elses_request");
    const approved = await requestRefund();
    ok(await decide(approved, true));
    const rejected = await requestRefund();
    ok(await decide(rejected, false));
    const app = new pg.Client(db.appUrl);
    const owner = new pg.Client(db.ownerUrl);
    await app.connect();
    await owner.connect();
    const sql = async (who, membership, query, args, school = ids.school, role = "") => {
      await app.query("BEGIN");
      try {
        await app.query("SELECT set_config('app.private_school_id',$1,true), set_config('app.ps_membership_id',$2,true), set_config('app.user_id',$3,true), set_config('app.role',$4,true)", [school, membership, USERS[who][0], role]);
        return await app.query(query, args);
      } finally { await app.query("ROLLBACK"); }
    };
    const decision = "UPDATE ps_refunds SET status='approved', decided_by=$2, decided_at=now() WHERE id=$1";
    const payout = "UPDATE ps_refunds SET reconciled_by=$2, reconciled_at=now(), payout_reference='Cheque 321' WHERE id=$1";
    const withCode = code => ({ code });
    try {
      await assert.rejects(sql("pa", ids.admin, decision, [own, USERS.pa[0]]), withCode("23514"));
      await assert.rejects(sql("pa", ids.admin, decision, [requested, USERS.p2[0]]), withCode("42501"));
      await assert.rejects(sql("p2", ids.reconciler, decision, [requested, USERS.p2[0]]), withCode("42501"));
      await assert.rejects(sql("supt1", dualAdmin, decision, [dual, USERS.supt1[0]]), withCode("23514"));
      ok(await decide(dual, true));
      error(await reconcile("supt1", dual), 409, "reconcile_someone_elses_refund");
      for (const membership of [dualAdmin, ids.finance]) {
        await assert.rejects(sql("supt1", membership, payout, [dual, USERS.supt1[0]]), withCode("23514"));
      }
      await switchTo("supt1", ids.finance);

      const readEvidence = "SELECT * FROM eduos_ps_refund_payout($1)";
      for (const field of ["payout_reference", "reconciled_by"]) {
        await assert.rejects(sql("pb", ids.payer, `SELECT ${field} FROM ps_refunds WHERE id=$1`, [ids.approved]), withCode("42501"));
      }
      assert.equal((await sql("pb", ids.payer, readEvidence, [ids.approved])).rowCount, 0);
      assert.equal((await sql("supt1b", ids.otherAdmin, readEvidence, [ids.approved], ids.other)).rowCount, 0);
      assert.equal((await sql("p2", ids.reconciler, readEvidence, [ids.approved], ids.school, "chief_of_staff")).rowCount, 0);
      assert.deepEqual((await sql("p2", ids.reconciler, readEvidence, [ids.approved])).rows,
        [{ reconciled_by: USERS.p2[0], payout_reference: "Cheque 123" }]);

      for (const time of ["now() + interval '1 day'", "requested_at"]) {
        await assert.rejects(sql("pa", ids.admin, decision.replace("now()", time), [requested, USERS.pa[0]]), /invalid refund decision time/);
      }
      for (const time of ["now() + interval '1 day'", "decided_at"]) {
        await assert.rejects(sql("p2", ids.reconciler, payout.replace("now()", time), [approved, USERS.p2[0]]), /invalid refund payout time/);
      }
      for (const time of ["NULL", "'infinity'", "requested_at - interval '1 second'"]) {
        const invalidDecision = decision.replace("now()", time);
        await assert.rejects(sql("pa", ids.admin, invalidDecision, [requested, USERS.pa[0]]), withCode("23514"));
        await assert.rejects(owner.query(invalidDecision, [requested, USERS.pa[0]]), withCode("23514"));
      }
      for (const [who, membership] of [["supt1", ids.finance], ["pa", ids.admin]]) {
        await assert.rejects(sql(who, membership, payout, [approved, USERS[who][0]]), withCode("23514"));
      }
      await assert.rejects(sql("p2", ids.reconciler, payout, [approved, USERS.p1[0]]), withCode("42501"));
      for (const id of [requested, rejected, ids.approved]) {
        await assert.rejects(sql("p2", ids.reconciler, payout, [id, USERS.p2[0]]), withCode("23514"));
      }
      await assert.rejects(sql("pa", ids.admin, "UPDATE ps_refunds SET status='rejected' WHERE id=$1", [approved]), withCode("23514"));
      await assert.rejects(sql("pa", ids.admin, "UPDATE ps_refunds SET decided_by=$2 WHERE id=$1", [approved, USERS.p2[0]]), withCode("23514"));
      for (const field of ["amount_cents=1", "requested_by=decided_by"]) {
        await assert.rejects(sql("pa", ids.admin, `UPDATE ps_refunds SET ${field} WHERE id=$1`, [approved]), withCode("42501"));
      }
      const forgedRequest = "INSERT INTO ps_refunds(school_id,payment_id,amount_cents,reason,requested_by,decided_at) SELECT school_id,payment_id,1,'Duplicate',$2,$3 FROM ps_refunds WHERE id=$1";
      await assert.rejects(sql("p2", ids.reconciler, forgedRequest, [requested, USERS.supt1[0], null]), withCode("42501"));
      await assert.rejects(sql("p2", ids.reconciler, forgedRequest, [requested, USERS.p2[0], new Date()]), withCode("42501"));
      await assert.rejects(sql("pb", ids.payer, forgedRequest, [approved, USERS.pb[0], null]), withCode("42501"));
      await assert.rejects(sql("p2", ids.reconciler, forgedRequest.replace("requested_by,decided_at)", "requested_by,decided_at,decided_by,status)")
        .replace("$2,$3 FROM", "$2,$3,decided_by,'approved' FROM"), [approved, USERS.p2[0], null]), withCode("42501"));
      assert.equal((await sql("pb", ids.payer, "SELECT id FROM ps_refunds WHERE id=$1 FOR UPDATE", [approved])).rowCount, 0);
      assert.equal((await sql("supt1b", ids.otherAdmin, payout, [approved, USERS.supt1b[0]], ids.other)).rowCount, 0);
      await assert.rejects(sql("pa", ids.admin, "DELETE FROM ps_refunds WHERE id=$1", [approved]), withCode("42501"));

      for (const field of ["id=gen_random_uuid()", "school_id=gen_random_uuid()", "payment_id=gen_random_uuid()",
        "amount_cents=1", "reason='Changed'", "requested_by=decided_by", "requested_at=requested_at - interval '1 second'"]) {
        await assert.rejects(owner.query(payout.replace(" SET ", ` SET ${field}, `), [approved, USERS.p2[0]]), /refund request is immutable/);
      }
      for (const field of ["decided_by=requested_by", "decided_at=decided_at - interval '1 second'"]) {
        await assert.rejects(owner.query(payout.replace(" SET ", ` SET ${field}, `), [approved, USERS.p2[0]]), /invalid refund transition/);
      }
      await assert.rejects(owner.query(decision.replace("now()", "decided_at"), [approved, USERS.pa[0]]), /invalid refund transition/);
      await assert.rejects(owner.query(decision.replace("status='approved', decided_by=$2", "decided_by=$2"), [requested, USERS.pa[0]]), /invalid refund transition/);
      await assert.rejects(owner.query(decision.replace("status='approved'", "status='approved', reconciled_by=requested_by"), [requested, USERS.pa[0]]), /invalid refund transition/);
      await assert.rejects(owner.query(payout.replace(" SET ", " SET status='rejected', "), [approved, USERS.p2[0]]), /invalid refund transition/);
      await assert.rejects(owner.query("UPDATE ps_refunds SET payout_reference='Different cheque' WHERE id=$1", [ids.approved]), /invalid refund transition/);
      await assert.rejects(owner.query("UPDATE ps_refunds SET status='approved' WHERE id=$1", [approved]), /invalid refund transition/);
      await assert.rejects(owner.query(payout.replace(" SET ", " SET status='approved', "), [rejected, USERS.p2[0]]), /invalid refund transition/);
      await assert.rejects(owner.query("DELETE FROM ps_refunds WHERE id=$1", [approved]), /refunds are retained/);
      await assert.rejects(owner.query("UPDATE ps_refunds SET status='rejected' WHERE id=$1", [approved]), /invalid refund transition/);

      for (const [original, value, constraint] of [
        ["now()", "NULL", "ps_refund_payout_fields"],
        ["'Cheque 321'", "NULL", "ps_refund_payout_fields"],
        ["'Cheque 321'", "'ab'", "ps_refund_payout_reference"],
        ["'Cheque 321'", "repeat('a',121)", "ps_refund_payout_reference"],
        ["'Cheque 321'", "repeat(' ',120) || 'abc'", "ps_refund_payout_reference"],
        ["now()", "decided_at - interval '1 second'", "ps_refund_payout_time"],
        ["now()", "'infinity'", "ps_refund_payout_time"],
      ]) {
        await assert.rejects(owner.query(payout.replace(original, value), [approved, USERS.p2[0]]), { code: "23514", constraint });
      }
      for (const [status, decidedAt, constraint] of [
        ["rejected", "decided_at", "ps_refund_payout_approved"],
        ["approved", "NULL", "ps_refund_payout_time"],
        ["approved", "'-infinity'", "ps_refund_payout_time"],
      ]) {
        await assert.rejects(owner.query(`INSERT INTO ps_refunds
          (school_id,payment_id,amount_cents,reason,requested_by,status,decided_by,decided_at,reconciled_by,reconciled_at,payout_reference)
          SELECT school_id,payment_id,amount_cents,reason,requested_by,$3,decided_by,${decidedAt},$2,clock_timestamp(),'Cheque 321'
          FROM ps_refunds WHERE id=$1`, [approved, USERS.p2[0], status]), { code: "23514", constraint });
      }

      await owner.query("BEGIN");
      try {
        assert.equal((await owner.query(payout, [approved, USERS.p2[0]])).rowCount, 1);
      } finally { await owner.query("ROLLBACK"); }

      await admin.query("UPDATE private_school_memberships SET status='revoked', revoked_at=now() WHERE id=$1", [ids.reconciler]);
      assert.equal((await reconcile("p2", approved)).status, 401);
      assert.equal((await sql("p2", ids.reconciler, payout, [approved, USERS.p2[0]])).rowCount, 0);
    } finally {
      await app.end();
      await owner.end();
    }
  });

  const targets = async () => {
    const invoice = ok(await as("supt1")("POST", `${B}/invoices`, {
      accountId: ids.account, title: "Verification", lines: [
        { kind: "tuition", description: "Tuition", amountCents: 1000 },
        { kind: "discount", description: "Discount", amountCents: -100 },
      ],
    }), 201);
    const line = invoice.lines.find(l => l.kind === "discount");
    const provider = ok(await as("supt1")("POST", `${B}/providers`, { provider: "other", label: "Test provider" }), 201);
    return [
      { id: line.id, table: "ps_invoice_lines", path: `invoice-lines/${line.id}`, invoice: invoice.id, duplicate: "already_approved" },
      { id: provider.id, table: "ps_payment_providers", path: `providers/${provider.id}`, duplicate: "not_proposed", provider: true },
    ];
  };
  const approveTarget = (who, target) => as(who)("POST", `${B}/${target.path}/approve`, {});
  const waitForLocks = async (query, count) => {
    const deadline = Date.now() + 5000;
    do {
      await admin.query("SELECT pg_stat_clear_snapshot()");
      const { rows: [r] } = await admin.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE $1`, [`%${query}%`]);
      if (r.waiting === count) return;
      await delay(20);
    } while (Date.now() < deadline);
    assert.fail(`Expected ${count} blocked queries matching ${query}`);
  };

  it("serializes approvals and verifications and rejects zero-row writes on both targets", async () => {
    await admin.query("CREATE FUNCTION skip_test_verification_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$");
    try {
      for (const t of await targets()) {
        const race = async (action, who, conflict) => {
          let pending;
          await admin.query("BEGIN");
          try {
            await admin.query(`SELECT id FROM ${t.table} WHERE id=$1 FOR UPDATE`, [t.id]);
            pending = Promise.all([action(who, t), action(who, t)]);
            await waitForLocks(t.provider ? "SELECT eduos_ps_provider_transition" : "SELECT eduos_ps_line_transition", 2);
          } finally {
            await admin.query("ROLLBACK");
          }
          const [winner, loser] = (await pending).sort((a, b) => a.status - b.status);
          ok(winner);
          error(loser, 409, conflict);
        };
        const noUpdate = async (action, table = t.table) => {
          await admin.query(`CREATE TRIGGER zz_skip_test_verification_update BEFORE UPDATE ON ${table}
            FOR EACH ROW EXECUTE FUNCTION skip_test_verification_update()`);
          try { error(await action(), 403, "not_allowed"); }
          finally { await admin.query(`DROP TRIGGER zz_skip_test_verification_update ON ${table}`); }
        };
        await noUpdate(() => approveTarget("pa", t));
        await race(approveTarget, "pa", t.duplicate);
        const verifyTarget = (who, target) => verify(who, target.path);
        await noUpdate(() => verifyTarget("supt2", t));
        await race(verifyTarget, "supt2", "already_verified");
        if (t.provider) {
          const disable = () => as("pa")("POST", `${B}/${t.path}/disable`, {});
          await noUpdate(disable);
          ok(await disable());
          error(await verifyTarget("supt2", t), 409, "provider_disabled");
          error(await approveTarget("pa", t), 409, "provider_disabled");
        } else {
          await noUpdate(() => as("supt1")("POST", `${B}/invoices/${t.invoice}/issue`, {}), "ps_invoices");
          const voidInvoice = () => as("supt1")("POST", `${B}/invoices/${t.invoice}/void`, { reason: "Wrong account" });
          await noUpdate(voidInvoice, "ps_invoices");
          const count = await admin.query("SELECT id FROM private_school_audit_events WHERE resource_id=$1 AND action='void'", [t.invoice]);
          assert.equal(count.rowCount, 0);
          await admin.query("BEGIN");
          let attempts;
          try {
            await admin.query("SELECT id FROM ps_invoices WHERE id=$1 FOR UPDATE", [t.invoice]);
            attempts = Promise.all([voidInvoice(), voidInvoice()]);
            await waitForLocks("SELECT eduos_ps_invoice_transition", 2);
          } finally { await admin.query("COMMIT"); }
          const [winner, loser] = (await attempts).sort((a, b) => a.status - b.status);
          ok(winner);
          error(loser, 409, "already_void");
          assert.equal((await admin.query("SELECT id FROM private_school_audit_events WHERE resource_id=$1 AND action='void'", [t.invoice])).rowCount, 1);
        }
        const { rows } = await admin.query("SELECT action, detail FROM private_school_audit_events WHERE resource_id=$1 ORDER BY id", [t.id]);
        assert.equal(rows.filter(r => r.action === "approve").length, 1);
        assert.deepEqual(rows.filter(r => r.action === "verify"), [{ action: "verify", detail: null }]);
        assert.equal(rows.filter(r => r.action === "disable").length, t.provider ? 1 : 0);
      }
    } finally {
      await admin.query("DROP FUNCTION skip_test_verification_update()");
    }
  });

  it("requires sessions and CSRF and limits both verification routes per account", async () => {
    s.p2s = await login(server.base, idp, "p2s", { email_verified: true });
    await join("pa", { email: USERS.p2s[2], role: "finance" }, "p2s");
    s.pu = await login(server.base, idp, "pu", { email_verified: true });
    await join("pa", { email: USERS.pu[2], role: "finance" }, "pu");
    for (const [who, path] of [["p2s", `invoice-lines/${ids.aid}`], ["pu", `providers/${ids.provider}`]]) {
      const url = `${server.base}${B}/${path}/verify`;
      assert.equal((await fetch(url, { method: "POST" })).status, 401);
      const res = await fetch(url, { method: "POST", headers: { cookie: s[who].cookie } });
      assert.equal(res.status, 403);
      assert.equal(res.headers.get("ratelimit-remaining"), "119");
    }
  });

  it("locks membership before approvals, verifications, invoice issue and provider payment", async () => {
    const whileRevoking = async (who, role, act, table, id) => {
      s[who] = await login(server.base, idp, who, { email_verified: true });
      const membership = await join("pa", { email: USERS[who][2], role }, who);
      let pending;
      await admin.query("BEGIN");
      try {
        await admin.query("UPDATE private_school_memberships SET status='revoked', revoked_at=now() WHERE id=$1", [membership]);
        pending = act();
        await waitForLocks(table === "ps_invoices" ? "SELECT eduos_ps_invoice_transition" : "eduos_ps_lock_refund_membership()", 1);
        await admin.query(`SELECT id FROM ${table} WHERE id=$1 FOR UPDATE NOWAIT`, [id]);
      } finally {
        await admin.query("COMMIT");
      }
      error(await pending, 403, "not_allowed");
    };
    const pair = await targets();
    for (const t of pair) {
      await whileRevoking("tp", "school_admin", () => approveTarget("tp", t), t.table, t.id);
      const { rows: [before] } = await admin.query(`SELECT approved_by, verified_at FROM ${t.table} WHERE id=$1`, [t.id]);
      assert.deepEqual(before, { approved_by: null, verified_at: null });
      ok(await approveTarget("pa", t));
      await whileRevoking("vp1", "finance", () => verify("vp1", t.path), t.table, t.id);
      const { rows: [after] } = await admin.query(`SELECT approved_by, verified_at FROM ${t.table} WHERE id=$1`, [t.id]);
      assert.deepEqual(after, { approved_by: USERS.pa[0], verified_at: null });
    }
    const [{ invoice }] = pair;
    await whileRevoking("vp1", "finance", () => as("vp1")("POST", `${B}/invoices/${invoice}/issue`, {}), "ps_invoices", invoice);
    await whileRevoking("vp1", "finance", () => as("vp1")("POST", `${B}/invoices/${ids.invoice}/payments`,
      { amountCents: 100, method: "provider", providerId: ids.provider, receivedOn: today() }), "ps_payment_providers", ids.provider);
  });

  it("runtime transitions wait for membership revocation before locking a target", async () => {
    const app = new pg.Client(db.appUrl);
    await app.connect();
    try {
      for (const t of await targets()) {
        ok(await approveTarget("pa", t));
        s.vp1 = await login(server.base, idp, "vp1", { email_verified: true });
        const membership = await join("pa", { email: USERS.vp1[2], role: "finance" }, "vp1");
        await app.query("BEGIN");
        await app.query("SELECT set_config('app.private_school_id',$1,true), set_config('app.ps_membership_id',$2,true), set_config('app.user_id',$3,true)",
          [ids.school, membership, USERS.vp1[0]]);
        await admin.query("BEGIN");
        let pending;
        try {
          await admin.query("UPDATE private_school_memberships SET status='revoked', revoked_at=now() WHERE id=$1", [membership]);
          const fn = t.provider ? "eduos_ps_provider_transition" : "eduos_ps_line_transition";
          pending = app.query(`SELECT ${fn}($1,'verify','TKT-321') AS error`, [t.id]);
          await waitForLocks(`SELECT ${fn}`, 1);
          await admin.query(`SELECT id FROM ${t.table} WHERE id=$1 FOR UPDATE NOWAIT`, [t.id]);
        } finally {
          await admin.query("COMMIT");
        }
        assert.equal((await pending).rows[0].error, "not_allowed");
        await app.query("COMMIT");
        assert.equal((await admin.query(`SELECT verified_at FROM ${t.table} WHERE id=$1`, [t.id])).rows[0].verified_at, null);
      }
    } finally { await app.end(); }
  });

  it("enforces independent attribution, server timestamps and money movement in SQL", async () => {
    const app = new pg.Client(db.appUrl);
    const owner = new pg.Client(db.ownerUrl);
    await app.connect();
    await owner.connect();
    const sql = async (who, membership, query, args, school = ids.school, beforeQuery) => {
      await app.query("BEGIN");
      try {
        await app.query("SELECT set_config('app.private_school_id',$1,true), set_config('app.ps_membership_id',$2,true), set_config('app.user_id',$3,true)",
          [school, membership, USERS[who][0]]);
        await beforeQuery?.();
        return await app.query(query, args);
      } finally { await app.query("ROLLBACK"); }
    };
    const invalid = { code: "23514" }, denied = { code: "42501" };
    try {
      const pair = await targets();
      // The existing refund SQL test already created this user's second membership.
      const { rows: [dual] } = await admin.query("SELECT id FROM private_school_memberships WHERE school_id=$1 AND user_id=$2 AND role='school_admin'",
        [ids.school, USERS.supt1[0]]);
      const [line, provider] = pair;
      const issue = `UPDATE ps_invoices SET status='issued', number='INV-TEST', issued_at='2000-01-01' WHERE id=$1`;
      const issueTransition = "SELECT eduos_ps_invoice_transition($1,'issue',NULL) AS error";
      const { rows: [lineGrants] } = await sql("supt1", ids.finance, `SELECT
        has_column_privilege('ps_invoice_lines','created_by','INSERT') AS can_set_creator,
        has_column_privilege('ps_invoice_lines','approved_by','INSERT') AS can_set_approver`);
      assert.deepEqual(lineGrants, { can_set_creator: true, can_set_approver: false });
      const { rows: [providerGrants] } = await sql("supt1", ids.finance, `SELECT
        has_column_privilege('ps_payment_providers','proposed_by','INSERT') AS can_set_proposer,
        has_column_privilege('ps_payment_providers','approved_by','INSERT') AS can_set_approver`);
      assert.deepEqual(providerGrants, { can_set_proposer: true, can_set_approver: false });
      const pay = `INSERT INTO ps_payments(school_id, invoice_id, amount_cents, method, provider_id, received_on, recorded_by)
        VALUES ($1,$2,100,'provider',$3,current_date,$4)`;
      for (const t of pair) {
        const update = `UPDATE ${t.table} SET verified_by=$2, verified_at='2000-01-01', verification_reference='DOC-321' WHERE id=$1`;
        const decision = `UPDATE ${t.table} SET ${t.provider ? "status='approved', " : ""}approved_by=$2, approved_at='2000-01-01' WHERE id=$1`;
        const origin = t.provider ? "proposed_by" : "created_by";
        const fields = t.provider ? "school_id, provider, label" : "school_id, invoice_id, kind, description, amount_cents";
        const cloneFields = t.provider ? "$3, provider, label" : fields;
        const clone = `INSERT INTO ${t.table}(${fields}, ${origin}) SELECT ${cloneFields}, $2 FROM ${t.table} WHERE id=$1`;
        const cloneArgs = [t.id, USERS.pa[0], ...(t.provider ? [ids.school] : [])];
        await assert.rejects(sql("supt2", ids.verifier, clone, cloneArgs), denied);
        const addApproval = `INSERT INTO ${t.table}(${fields}, ${origin}, approved_by, approved_at${t.provider ? ", status" : ""})
          SELECT ${fields}, $2, $3, now()${t.provider ? ", 'approved'" : ""} FROM ${t.table} WHERE id=$1`;
        await assert.rejects(owner.query(addApproval, [t.id, USERS.supt1[0], USERS.pa[0]]), invalid);
        const combined = update.replace(" SET ", ` SET ${t.provider ? "status='approved', " : ""}approved_by=$3, `);
        await assert.rejects(owner.query(combined, [t.id, USERS.supt2[0], USERS.pa[0]]), invalid);
        await assert.rejects(sql("pa", ids.admin, addApproval, [t.id, USERS.supt1[0], USERS.pa[0]]), denied);
        await assert.rejects(sql("supt2", ids.verifier, update, [t.id, USERS.supt2[0]]), denied);
        await assert.rejects(sql("pa", ids.admin, decision, [t.id, USERS.pa[0]]), denied);
        const transition = `SELECT ${t.provider ? "eduos_ps_provider_transition" : "eduos_ps_line_transition"}($1,$2,$3) AS error`;
        const call = async (who, member, action, ref = null, school = ids.school) =>
          (await sql(who, member, transition, [t.id, action, ref], school)).rows[0].error;
        assert.equal(await call("supt2", ids.verifier, "approve"), "not_allowed");
        assert.equal(await call("supt1", dual.id, "approve"), t.provider ? "approve_someone_elses_proposal" : "approve_someone_elses_line");
        assert.equal(await call("pb", ids.payer, "verify", "DOC-321"), "not_allowed");
        const sort = t.provider ? "provider" : "line";
        assert.equal(await call("supt1b", ids.otherAdmin, "verify", "DOC-321", ids.other), `${sort}_not_found`);
        assert.equal(await call("supt2", ids.verifier, "verify", "DOC-321"), "not_approved");
        await owner.query("BEGIN");
        try {
          const approval = await owner.query(decision + " RETURNING approved_at > now() AS server_time", [t.id, USERS.pa[0]]);
          assert.equal(approval.rows[0].server_time, true);
        } finally { await owner.query("ROLLBACK"); }
        const verified = await sql("supt2", ids.verifier, transition, [t.id, "verify", "DOC-321"], ids.school, async () => {
          // This runtime transaction started before approval. Evidence must use the time of the write.
          ok(await approveTarget("pa", t));
        });
        assert.equal(verified.rows[0].error, null);
        await switchTo("supt1", dual.id);
        error(await verify("supt1", t.path), 409, "verify_your_own_approval");
        await switchTo("supt1", ids.finance);
        for (const [who, member] of [["supt1", dual.id], ["supt1", ids.finance], ["pa", ids.admin]]) {
          assert.equal(await call(who, member, "verify", "DOC-321"), "verify_your_own_approval");
        }
        for (const ref of ["ab", null, ...invalidVerificationReferences]) {
          await assert.rejects(call("supt2", ids.verifier, "verify", ref), invalid);
        }
        await assert.rejects(owner.query(update.replace(" SET ", " SET approved_at=now(), "), [t.id, USERS.supt2[0]]), invalid);
        await assert.rejects(owner.query(update.replace(" SET ", ` SET ${t.provider ? "label" : "description"}='Changed', `), [t.id, USERS.supt2[0]]), invalid);
      }
      for (const [query, args] of [[issue, [line.invoice]], [pay, [ids.school, ids.invoice, provider.id, USERS.supt1[0]]]]) {
        await assert.rejects(sql("supt1", ids.finance, query, args), query === issue ? denied : invalid);
        await assert.rejects(owner.query(query, args), invalid);
      }
      assert.equal((await sql("pb", ids.payer, "SELECT id FROM ps_invoice_lines WHERE id=$1", [ids.aid])).rowCount, 1);
      await assert.rejects(sql("pb", ids.payer, "SELECT id FROM ps_invoice_lines WHERE id=$1 FOR UPDATE", [ids.aid]), denied);
      for (const field of ["verified_by", "verification_reference"]) {
        await assert.rejects(sql("pb", ids.payer, `SELECT ${field} FROM ps_invoice_lines WHERE id=$1`, [ids.aid]), denied);
        await assert.rejects(sql("supt1", ids.finance, `SELECT ${field} FROM ps_payment_providers WHERE id=$1`, [ids.provider]), denied);
      }
      assert.equal((await sql("pb", ids.payer, "SELECT id FROM ps_payment_providers WHERE id=$1", [ids.provider])).rowCount, 0);
      for (const [table, id, reference] of [[line.table, ids.aid, "DOC-123"], [provider.table, ids.provider, "TKT-123"]]) {
        const { rows: [stored] } = await owner.query(`SELECT verified_by, verification_reference, verified_at >= approved_at AS chronological FROM ${table} WHERE id=$1`, [id]);
        assert.deepEqual(stored, { verified_by: USERS.supt2[0], verification_reference: reference, chronological: true });
        const providerRow = table === provider.table;
        const type = providerRow ? "provider" : "line";
        const copy = `test_${type}_constraints`;
        await owner.query(`CREATE TEMP TABLE ${copy} (LIKE ${table} INCLUDING CONSTRAINTS)`);
        await owner.query(`INSERT INTO ${copy} SELECT * FROM ${table} WHERE id=$1`, [id]);
        // Check the constraints independently of the transition guard.
        for (const [set, constraint] of [
          ["verified_at=NULL", "fields"],
          ["verification_reference=NULL", "fields"],
          [providerRow ? "approved_by=NULL, status='disabled'" : "approved_by=NULL", "approved"],
          ...(providerRow ? [] : [["kind='credit'", "approved"]]),
          [`verified_by=${providerRow ? "proposed_by" : "created_by"}`, "independent"],
          ["verified_by=approved_by", "independent"],
          ["verification_reference='ab'", "reference"],
          ["verification_reference=repeat('a',121)", "reference"],
          ["verified_at='infinity'", "time"],
          ["approved_at='-infinity'", "time"],
          ["verified_at=approved_at - interval '1 second'", "time"],
        ]) {
          await assert.rejects(owner.query(`UPDATE ${copy} SET ${set}`), { ...invalid, constraint: `ps_${type}_verification_${constraint}` });
        }
        await assert.rejects(owner.query(`UPDATE ${table} SET verification_reference='Rewritten' WHERE id=$1`, [id]), invalid);
      }
      await assert.rejects(owner.query(`UPDATE ps_invoices SET status='draft', issued_at=NULL, number=NULL, total_cents=NULL WHERE id=$1`, [ids.invoice]), invalid);
      await assert.rejects(owner.query("DELETE FROM ps_invoice_lines WHERE id=$1", [ids.aid]), invalid);
      const { rows: [tuition] } = await owner.query("SELECT id FROM ps_invoice_lines WHERE invoice_id=$1 AND kind='tuition'", [line.invoice]);
      await assert.rejects(owner.query("UPDATE ps_invoice_lines SET approved_by=$2 WHERE id=$1", [tuition.id, USERS.pa[0]]), invalid);
      await assert.rejects(sql("supt1", ids.finance, "DELETE FROM ps_invoice_lines WHERE id=$1", [line.id]), denied);
      const verifierAdmin = await join("pa", { email: USERS.p2s[2], role: "school_admin" }, "p2s");
      ok(await verify("p2s", line.path));
      await assert.rejects(sql("p2s", verifierAdmin, "UPDATE ps_invoice_lines SET verified_by=$2, verification_reference='Rewritten' WHERE id=$1",
        [line.id, USERS.p2s[0]]), denied);
      error(await as("supt1")("DELETE", `${B}/invoices/${line.invoice}/lines/${line.id}`), 404, "line_not_found");
      await assert.rejects(sql("supt1", ids.finance, "DELETE FROM ps_invoice_lines WHERE id=$1", [line.id]), denied);
      await assert.rejects(owner.query("DELETE FROM ps_invoice_lines WHERE id=$1", [line.id]), invalid);
      await assert.rejects(sql("supt1", ids.finance, "DELETE FROM ps_invoice_lines WHERE id=$1", [line.id], ids.school,
        () => app.query("SET LOCAL eduos.retention_purge = 'on'")), denied);
      await assert.rejects(sql("supt1", ids.finance, "DELETE FROM ps_invoice_lines WHERE id=$1", [tuition.id]), denied);
      ok(await as("supt1")("DELETE", `${B}/invoices/${line.invoice}/lines/${tuition.id}`));
      assert.equal((await owner.query("SELECT id FROM ps_invoice_lines WHERE id=$1", [tuition.id])).rowCount, 0);
      error(await as("supt1")("POST", `${B}/providers/${provider.id}/disable`, {}), 403, "school_admin_only");
      await assert.rejects(sql("supt1", dual.id, "UPDATE ps_payment_providers SET status='disabled' WHERE id=$1", [provider.id]), denied);
      await assert.rejects(sql("supt2", ids.verifier, "UPDATE ps_payment_providers SET status='disabled' WHERE id=$1", [provider.id]), denied);
      await assert.rejects(owner.query(`UPDATE ps_payment_providers SET status='disabled', verified_by=$2, verification_reference='DOC-321' WHERE id=$1`,
        [provider.id, USERS.supt2[0]]), invalid);
      ok(await verify("p2s", provider.path));
      await assert.rejects(owner.query("UPDATE ps_payment_providers SET status='disabled', verification_reference='Rewritten' WHERE id=$1", [provider.id]), invalid);
      ok(await as("pa")("POST", `${B}/providers/${provider.id}/disable`, {}));
      await assert.rejects(owner.query("UPDATE ps_payment_providers SET status='disabled' WHERE id=$1", [provider.id]), invalid);
      await assert.rejects(owner.query("DELETE FROM ps_payment_providers WHERE id=$1", [provider.id]), invalid);
      await assert.rejects(sql("pa", ids.admin, "UPDATE ps_payment_providers SET status='approved' WHERE id=$1", [provider.id]), denied);

      const forged = `INSERT INTO ps_invoices(school_id,account_id,title,status,number,issued_at,total_cents,created_by)
        VALUES ($1,$2,'Forged invoice','issued','INV-FORGED',now(),1,$3)`;
      await assert.rejects(sql("supt1", ids.finance, forged, [ids.school, ids.account, USERS.supt1[0]]), denied);
      await assert.rejects(owner.query(forged, [ids.school, ids.account, USERS.supt1[0]]), invalid);
      await assert.rejects(owner.query("UPDATE ps_invoices SET total_cents=1 WHERE id=$1", [legacy.invoice]), invalid);
      await assert.rejects(sql("supt1", ids.finance, "UPDATE ps_invoices SET title='Forged' WHERE id=$1", [ids.invoice]), denied);
      await assert.rejects(owner.query("UPDATE ps_invoices SET title='Forged' WHERE id=$1", [ids.invoice]), invalid);
      await assert.rejects(sql("supt1", ids.finance, "UPDATE ps_invoices SET number='INV-FORGED' WHERE id=$1", [ids.invoice]), denied);
      await assert.rejects(sql("supt1", ids.finance, "UPDATE ps_invoices SET id=id WHERE id=$1", [ids.invoice]), denied);
      const payable = await targets();
      const draft = payable[0].invoice;
      const paymentArgs = [ids.school, draft, ids.provider, USERS.supt1[0]];
      await assert.rejects(sql("supt1", ids.finance, pay, paymentArgs), { ...invalid, constraint: "ps_payment_invoice_issued" });
      await assert.rejects(owner.query(pay, paymentArgs), { ...invalid, constraint: "ps_payment_invoice_issued" });
      ok(await approveTarget("pa", payable[0]));
      ok(await verify("supt2", payable[0].path));
      assert.equal((await sql("pb", ids.payer, issueTransition, [draft])).rows[0].error, "not_allowed");
      assert.equal((await sql("supt1b", ids.otherAdmin, issueTransition, [draft], ids.other)).rows[0].error, "invoice_not_found");
      await assert.rejects(owner.query(issue, [draft]), { ...invalid, message: "invoice issue requires an actor" });
      assert.equal((await sql("supt1", ids.finance, issueTransition, [draft])).rows[0].error, null);
      await assert.rejects(sql("supt1", ids.finance, issue.replace(" SET", " SET issued_by=$2,"), [draft, USERS.pa[0]]), denied);
      await assert.rejects(sql("supt1", ids.finance,
        "UPDATE ps_invoices SET status='void', voided_by=$2, voided_at='2000-01-01' WHERE id=$1", [draft, USERS.pa[0]]), denied);
      for (const kind of ["invoice", "receipt"]) {
        await assert.rejects(sql("supt1", ids.finance, "SELECT eduos_ps_next_number($1)", [kind]), denied);
      }
      await assert.rejects(sql("supt1", ids.finance, `INSERT INTO ps_payments(school_id,invoice_id,amount_cents,method,received_on,recorded_by,receipt_number)
        VALUES ($1,$2,100,'check',current_date,$3,'RCT-FORGED')`, [ids.school, ids.invoice, USERS.supt1[0]]), denied);
      await assert.rejects(owner.query("UPDATE ps_invoices SET status='void', voided_at=now(), total_cents=1 WHERE id=$1", [draft]), invalid);
      const voidInvoice = "UPDATE ps_invoices SET status='void', voided_at='2000-01-01', void_reason='Test cancellation' WHERE id=$1";
      await assert.rejects(owner.query(voidInvoice, [draft]), { ...invalid, message: "invoice void requires an actor and reason" });
      await assert.rejects(owner.query(voidInvoice.replace("void_reason='Test cancellation'", "voided_by=$2"), [draft, USERS.pa[0]]),
        { ...invalid, message: "invoice void requires an actor and reason" });
      ok(await as("supt1")("POST", `${B}/invoices/${draft}/void`, { reason: "Test cancellation" }));
      await assert.rejects(sql("supt1", ids.finance, pay, paymentArgs), { ...invalid, constraint: "ps_payment_invoice_issued" });
      await assert.rejects(owner.query(pay, paymentArgs), { ...invalid, constraint: "ps_payment_invoice_issued" });
    } finally { await app.end(); await owner.end(); }
  });

  it("stamps attributed owner invoice transitions with server time and derives the total", async () => {
    const [line] = await targets();
    ok(await approveTarget("pa", line));
    ok(await verify("supt2", line.path));
    const owner = new pg.Client(db.ownerUrl);
    await owner.connect();
    try {
      const args = [line.invoice, USERS.pa[0]];
      await assert.rejects(owner.query("UPDATE ps_invoices SET voided_by=$2, void_reason='Staged reason' WHERE id=$1", args),
        { code: "23514" });
      const { rows: [issued] } = await owner.query(`UPDATE ps_invoices
        SET status='issued', number='INV-OWNER', issued_at='2000-01-01', issued_by=$2, total_cents=1 WHERE id=$1
        RETURNING issued_by, issued_at >= created_at AS server_time, total_cents`, args);
      assert.deepEqual(issued, { issued_by: USERS.pa[0], server_time: true, total_cents: "900" });
      const { rows: [voided] } = await owner.query(`UPDATE ps_invoices
        SET status='void', voided_at='2000-01-01', voided_by=$2, void_reason='Test cancellation' WHERE id=$1
        RETURNING voided_by, voided_at >= issued_at AS server_time, void_reason`, args);
      assert.deepEqual(voided, { voided_by: USERS.pa[0], server_time: true, void_reason: "Test cancellation" });
    } finally { await owner.end(); }
  });

  it("rejects invalid runtime payment dates before locking the invoice", async () => {
    const app = new pg.Client(db.appUrl);
    await app.connect();
    await admin.query("UPDATE private_schools SET time_zone='Etc/GMT+12' WHERE id=$1", [ids.school]);
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT id FROM ps_invoices WHERE id=$1 FOR UPDATE", [ids.invoice]);
      for (const date of ["infinity", "-infinity", "tomorrow"]) {
        await useFinance(app);
        try {
          // Session time is always at least one calendar day ahead of the school.
          await app.query("SET LOCAL TIME ZONE 'Pacific/Kiritimati'");
          await app.query("SET LOCAL lock_timeout = '300ms'");
          await assert.rejects(app.query(`INSERT INTO ps_payments(school_id,invoice_id,amount_cents,method,received_on,recorded_by)
            VALUES ($1,$2,100,'check',CASE WHEN $4='tomorrow' THEN (statement_timestamp() AT TIME ZONE 'Etc/GMT+12')::date + 1 ELSE $4::date END,$3)`,
          [ids.school, ids.invoice, USERS.supt1[0], date]), { code: "23514", constraint: "ps_payment_received_on" });
        } finally { await app.query("ROLLBACK"); }
      }
    } finally {
      await admin.query("ROLLBACK");
      await admin.query("UPDATE private_schools SET time_zone='UTC' WHERE id=$1", [ids.school]);
      await app.end();
    }
  });

  it("serializes invoice issue with line changes and provider payments with disabling", async () => {
    const draft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "Issue race",
      lines: [{ kind: "tuition", description: "Tuition", amountCents: 1000 }] }), 201);
    let pending;
    await admin.query("BEGIN");
    try {
      await admin.query(`SET LOCAL ROLE ${db.names.owner}`);
      await admin.query(`INSERT INTO ps_invoice_lines(school_id,invoice_id,kind,description,amount_cents,created_by)
        VALUES ($1,$2,'aid','New aid',-100,$3)`, [ids.school, draft.id, USERS.supt1[0]]);
      await admin.query("RESET ROLE");
      pending = as("supt1")("POST", `${B}/invoices/${draft.id}/issue`, {});
      await waitForLocks("SELECT eduos_ps_invoice_transition", 1);
    } finally {
      await admin.query("COMMIT");
    }
    error(await pending, 409, "aid_needs_approval");

    const [line] = await targets();
    ok(await approveTarget("pa", line));
    await admin.query("BEGIN");
    try {
      await admin.query("UPDATE ps_invoices SET status='void', voided_at=now(), voided_by=$2, void_reason='Test cancellation' WHERE id=$1", [line.invoice, USERS.pa[0]]);
      pending = verify("supt2", line.path);
      await waitForLocks("SELECT eduos_ps_line_transition", 1);
    } finally {
      await admin.query("COMMIT");
    }
    error(await pending, 409, "invoice_not_draft");

    const owner = new pg.Client(db.ownerUrl);
    await owner.connect();
    try {
      await admin.query("BEGIN");
      let payment;
      try {
        await admin.query("UPDATE ps_payment_providers SET status='disabled' WHERE id=$1", [ids.provider]);
        pending = as("supt1")("POST", `${B}/invoices/${ids.invoice}/payments`,
          { amountCents: 100, method: "provider", providerId: ids.provider, receivedOn: today() });
        await waitForLocks("INSERT INTO ps_payments", 1);
        payment = owner.query(`INSERT INTO ps_payments(school_id,invoice_id,amount_cents,method,provider_id,received_on,receipt_number,recorded_by)
          VALUES ($1,$2,100,'provider',$3,current_date,'RCT-RACE',$4)`, [ids.school, ids.invoice, ids.provider, USERS.supt1[0]])
          .then(() => null, e => e);
        await waitForLocks("INSERT INTO ps_payments", 2);
      } finally {
        await admin.query("COMMIT");
      }
      error(await pending, 409, "provider_not_approved");
      assert.equal((await payment)?.code, "23514");
    } finally { await owner.end(); }
  });

  it("returns 409 when a line is added while its draft invoice is being issued", async () => {
    const draft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "Add-line race",
      lines: [{ kind: "tuition", description: "Tuition", amountCents: 1000 }] }), 201);
    let pending;
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT id FROM ps_invoices WHERE id=$1 FOR UPDATE", [draft.id]);
      pending = as("supt1")("POST", `${B}/invoices/${draft.id}/lines`, { kind: "fee", description: "Late fee", amountCents: 100 });
      await waitForLocks("INSERT INTO ps_invoice_lines", 1);
      await admin.query("UPDATE ps_invoices SET status='issued', number='INV-ADDRACE', issued_by=$2 WHERE id=$1", [draft.id, USERS.supt1[0]]);
    } finally {
      await admin.query("COMMIT");
    }
    error(await pending, 409, "invoice_not_draft");
    const { rows: [invoice] } = await admin.query("SELECT status, number FROM ps_invoices WHERE id=$1", [draft.id]);
    assert.deepEqual(invoice, { status: "issued", number: "INV-ADDRACE" });
    assert.equal((await admin.query("SELECT id FROM ps_invoice_lines WHERE invoice_id=$1 AND description='Late fee'", [draft.id])).rowCount, 0);
  });

  it("rejects a runtime SQL payment waiting behind a concurrent invoice void", async () => {
    const draft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "Void race",
      lines: [{ kind: "tuition", description: "Tuition", amountCents: 1000 }] }), 201);
    ok(await as("supt1")("POST", `${B}/invoices/${draft.id}/issue`, {}));
    const app = new pg.Client(db.appUrl);
    await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.private_school_id',$1,true), set_config('app.ps_membership_id',$2,true), set_config('app.user_id',$3,true)",
        [ids.school, ids.finance, USERS.supt1[0]]);
      await admin.query("BEGIN");
      let pending;
      try {
        await admin.query("UPDATE ps_invoices SET status='void', voided_at=now(), voided_by=$2, void_reason='Test cancellation' WHERE id=$1", [draft.id, USERS.pa[0]]);
        pending = app.query(`INSERT INTO ps_payments(school_id,invoice_id,amount_cents,method,received_on,recorded_by)
          VALUES ($1,$2,100,'check',current_date,$3) /* void race */`, [ids.school, draft.id, USERS.supt1[0]])
          .then(() => null, e => e);
        await waitForLocks("void race", 1);
      } finally { await admin.query("COMMIT"); }
      assert.equal((await pending)?.constraint, "ps_payment_invoice_issued");
      await app.query("ROLLBACK");
      assert.equal((await admin.query("SELECT id FROM ps_payments WHERE invoice_id=$1", [draft.id])).rowCount, 0);
    } finally { await app.end(); }
  });

  async function useFinance(client, { membership = ids.finance, who = "supt1", isolation = "READ COMMITTED" } = {}) {
    await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
    await client.query("SELECT set_config('app.private_school_id',$1,true), set_config('app.ps_membership_id',$2,true), set_config('app.user_id',$3,true)",
      [ids.school, membership, USERS[who][0]]);
  }

  it("rejects forged invoice creators and closed accounts in runtime SQL", async () => {
    const insert = `INSERT INTO ps_invoices(school_id,account_id,title,created_by)
      VALUES ($1,$2,'Draft',$3)`;
    const closed = ok(await as("supt1")("POST", `${B}/accounts`, { name: "Closed account", payerMembershipId: ids.payer }), 201);
    await admin.query("UPDATE ps_billing_accounts SET status='closed' WHERE id=$1", [closed.id]);
    const client = new pg.Client(db.appUrl);
    await client.connect();
    try {
      for (const [account, creator] of [[ids.account, USERS.pa[0]], [closed.id, USERS.supt1[0]]]) {
        await useFinance(client);
        await assert.rejects(client.query(insert, [ids.school, account, creator]), { code: "42501" });
        await client.query("ROLLBACK");
      }
    } finally { await client.end(); }
  });

  it("requires a fresh snapshot to issue after a concurrent runtime line insert", async () => {
    const draft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "Snapshot race",
      lines: [{ kind: "tuition", description: "Tuition", amountCents: 1000 }] }), 201);
    const writer = new pg.Client(db.appUrl), issuer = new pg.Client(db.appUrl);
    const issue = "SELECT eduos_ps_invoice_transition($1,'issue',NULL) AS error";
    await Promise.all([writer.connect(), issuer.connect()]);
    try {
      await useFinance(issuer, { isolation: "REPEATABLE READ" });
      await useFinance(writer);
      await writer.query(`INSERT INTO ps_invoice_lines(school_id,invoice_id,kind,description,amount_cents,created_by)
        VALUES ($1,$2,'aid','New aid',-100,$3)`, [ids.school, draft.id, USERS.supt1[0]]);
      const attempt = issuer.query(issue, [draft.id]).then(() => null, e => e.code);
      await waitForLocks(issue, 1);
      await writer.query("COMMIT");
      assert.equal(await attempt, "40001");
      await issuer.query("ROLLBACK");
      await useFinance(issuer, { isolation: "REPEATABLE READ" });
      assert.equal((await issuer.query(issue, [draft.id])).rows[0].error, "aid_needs_approval");
      await issuer.query("COMMIT");
      assert.equal((await admin.query("SELECT status FROM ps_invoices WHERE id=$1", [draft.id])).rows[0].status, "draft");
    } finally { await Promise.all([writer.end(), issuer.end()]); }
  });

  it("rejects runtime edits to a second draft before taking its lock", async () => {
    const drafts = [];
    for (const title of ["First edit", "Second edit"]) {
      drafts.push(ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title,
        lines: [{ kind: "tuition", description: "Initial tuition", amountCents: 1000 },
          { kind: "fee", description: "Initial fee", amountCents: 100 }] }), 201));
    }
    const first = new pg.Client(db.appUrl), second = new pg.Client(db.appUrl);
    const insert = `INSERT INTO ps_invoice_lines(school_id,invoice_id,kind,description,amount_cents,created_by)
      VALUES ($1,$2,'tuition','Probe',100,$3)`;
    const args = draft => [ids.school, draft.id, USERS.supt1[0]];
    await Promise.all([first.connect(), second.connect()]);
    try {
      for (const [client, draft] of [[first, drafts[0]], [second, drafts[1]]]) {
        await useFinance(client);
        await client.query("SET LOCAL lock_timeout = '500ms'");
        await client.query(insert, args(draft));
        await client.query(insert, args(draft));
      }
      await Promise.all([
        assert.rejects(first.query(insert, args(drafts[1])), { code: "25000", message: "edit one draft invoice per transaction" }),
        assert.rejects(second.query(insert, args(drafts[0])), { code: "25000", message: "edit one draft invoice per transaction" }),
      ]);
    } finally { await Promise.all([first.end(), second.end()]); }
  });

  it("locks and rechecks membership before locking a draft line for removal", async () => {
    const draft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "Removal race",
      lines: [{ kind: "tuition", description: "Tuition", amountCents: 1000 }] }), 201);
    const otherDraft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "Other draft" }), 201);
    const line = draft.lines[0].id;
    const app = new pg.Client(db.appUrl);
    const remove = "SELECT eduos_ps_remove_invoice_line($1,$2) AS error";
    const args = [draft.id, line];
    s.vp1 = await login(server.base, idp, "vp1", { email_verified: true });
    const membership = await join("pa", { email: USERS.vp1[2], role: "finance" }, "vp1");
    const probe = new pg.Client(db.ownerUrl);
    await Promise.all([app.connect(), probe.connect()]);
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.private_school_id',$1,true), set_config('app.ps_membership_id',$2,true), set_config('app.user_id',$3,true)",
        [ids.other, ids.otherAdmin, USERS.supt1b[0]]);
      await app.query("SET LOCAL lock_timeout = '500ms'");
      await admin.query("BEGIN");
      try {
        await admin.query("SELECT id FROM ps_invoice_lines WHERE id=$1 FOR UPDATE", [line]);
        assert.equal((await app.query(remove, args)).rows[0].error, "line_not_found");
      } finally { await admin.query("ROLLBACK"); }
      await app.query("ROLLBACK");
      await useFinance(app, { who: "vp1", membership });
      await app.query("SET LOCAL lock_timeout = '500ms'");
      await admin.query("BEGIN");
      try {
        await admin.query("SELECT id FROM ps_invoices WHERE id=$1 FOR NO KEY UPDATE", [otherDraft.id]);
        const wrongInvoice = await app.query(remove, [otherDraft.id, line]);
        assert.equal(wrongInvoice.rows[0].error, "line_not_found");
      } finally { await Promise.all([admin.query("ROLLBACK"), app.query("ROLLBACK")]); }
      await useFinance(app, { who: "vp1", membership });
      await admin.query("BEGIN");
      let pending;
      try {
        await admin.query("UPDATE private_school_memberships SET status='revoked', revoked_at=now() WHERE id=$1", [membership]);
        pending = app.query(remove, args).then(result => result.rows[0].error, error => error.code);
        await waitForLocks(remove, 1);
        await probe.query("SELECT id FROM ps_invoice_lines WHERE id=$1 FOR UPDATE NOWAIT", [line]);
      } finally { await admin.query("COMMIT"); }
      assert.equal(await pending, "not_allowed");
      assert.equal((await admin.query("SELECT id FROM ps_invoice_lines WHERE id=$1", [line])).rowCount, 1);
    } finally { await Promise.all([app.end(), probe.end()]); }
  });

  it("rejects a second runtime lifecycle operation before taking its target lock", async () => {
    const drafts = [];
    for (const title of ["First draft", "Second draft"]) {
      drafts.push(ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title,
        lines: [{ kind: "tuition", description: "Tuition", amountCents: 1000 }] }), 201));
    }
    const insert = `INSERT INTO ps_invoice_lines(school_id,invoice_id,kind,description,amount_cents,created_by)
      VALUES ($1,$2,'tuition','Probe',100,$3)`;
    const remove = "SELECT eduos_ps_remove_invoice_line($1,$2) AS error";
    const draftWrites = [
      [insert, [ids.school, drafts[1].id, USERS.supt1[0]]],
      [remove, [drafts[1].id, drafts[1].lines[0].id]],
    ];
    const first = new pg.Client(db.appUrl), second = new pg.Client(db.appUrl);
    const issue = "SELECT eduos_ps_invoice_transition($1,'issue',NULL) AS error";
    await Promise.all([first.connect(), second.connect()]);
    try {
      await useFinance(first);
      await useFinance(second);
      assert.equal((await first.query(issue, [drafts[0].id])).rows[0].error, null);
      const pending = second.query(issue, [drafts[1].id]).then(result => result.rows[0].error, e => e.code);
      try {
        await waitForLocks(issue, 1);
        await first.query("SET LOCAL lock_timeout = '300ms'");
        for (const [query, args] of [
          ...draftWrites,
          ["SELECT eduos_ps_line_transition($1,'verify','DOC-123')", [ids.aid]],
          ["SELECT eduos_ps_provider_transition($1,'verify','DOC-123')", [ids.provider]],
          [`INSERT INTO ps_payments(school_id,invoice_id,amount_cents,method,received_on,recorded_by)
            VALUES ($1,$2,100,'check',current_date,$3)`, [ids.school, drafts[1].id, USERS.supt1[0]]],
        ]) {
          await first.query("SAVEPOINT lifecycle");
          await assert.rejects(first.query(query, args), { code: "25000" });
          await first.query("ROLLBACK TO SAVEPOINT lifecycle");
          await first.query("RELEASE SAVEPOINT lifecycle");
        }
        await assert.rejects(first.query(issue, [drafts[1].id]), { code: "25000" });
        await first.query("ROLLBACK");
        assert.equal(await pending, null);
        await second.query("ROLLBACK");
        await useFinance(second);
        assert.equal((await second.query(issue, [drafts[0].id])).rows[0].error, null);
        for (const [query, args] of draftWrites) {
          await useFinance(first);
          await first.query("SET LOCAL lock_timeout = '300ms'");
          assert.equal((await first.query(query, args)).rows[0]?.error ?? null, null);
          await assert.rejects(first.query(issue, [drafts[0].id]), { code: "25000" });
          await first.query("ROLLBACK");
        }
        await second.query("COMMIT");
      } finally {
        await first.query("ROLLBACK");
        await pending;
      }
    } finally { await Promise.all([first.end(), second.end()]); }
  });

  it("rejects forged or cross-school line inserts and foreign provider payments before locking the target", async () => {
    const [line] = await targets();
    const app = new pg.Client(db.appUrl);
    await app.connect();
    const insertLine = `INSERT INTO ps_invoice_lines(school_id,invoice_id,kind,description,amount_cents,created_by)
      VALUES ($1,$2,'tuition','Probe',100,$3)`;
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT id FROM ps_invoices WHERE id=$1 FOR UPDATE", [line.invoice]);
      await admin.query("SELECT id FROM ps_payment_providers WHERE id=$1 FOR UPDATE", [legacy.provider]);
      const probe = async (query, args, expected) => {
        await useFinance(app);
        try {
          await app.query("SET LOCAL lock_timeout = '300ms'");
          await assert.rejects(app.query(query, args), expected);
        } finally { await app.query("ROLLBACK"); }
      };
      await probe(insertLine, [ids.school, line.invoice, USERS.pa[0]], { code: "42501" });
      await probe(insertLine, [legacy.school, line.invoice, USERS.supt1[0]], { code: "42501" });
      await probe(`INSERT INTO ps_payments(school_id,invoice_id,amount_cents,method,provider_id,received_on,recorded_by)
        VALUES ($1,$2,100,'provider',$3,current_date,$4)`, [ids.school, ids.invoice, legacy.provider, USERS.supt1[0]],
      { code: "23514", constraint: "ps_payment_provider_approved" });
      const owner = new pg.Client(db.ownerUrl);
      await owner.connect();
      try {
        await owner.query("SET lock_timeout = '300ms'");
        await assert.rejects(owner.query(insertLine, [legacy.school, line.invoice, USERS.supt1[0]]),
          { code: "23514", message: "invoice is not draft" });
      } finally { await owner.end(); }
    } finally { await admin.query("ROLLBACK"); await app.end(); }
  });

  it("rejects a foreign-school learner before waiting on a locked local draft", async () => {
    const draft = ok(await as("supt1")("POST", `${B}/invoices`, {
      accountId: ids.account, title: "Foreign learner race",
      lines: [{ kind: "tuition", description: "Tuition", amountCents: 1000 }],
    }), 201);
    const app = new pg.Client(db.appUrl);
    await app.connect();
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT id FROM ps_invoices WHERE id=$1 FOR UPDATE", [draft.id]);
      await useFinance(app);
      await app.query("SET LOCAL lock_timeout = '2s'");
      await assert.rejects(app.query(`INSERT INTO ps_invoice_lines(school_id,invoice_id,kind,description,amount_cents,created_by,learner_id)
        VALUES ($1,$2,'tuition','Probe',100,$3,$4)`, [ids.school, draft.id, USERS.supt1[0], ids.otherLearner]),
      { code: "23503", constraint: "ps_invoice_lines_school_id_learner_id_fkey" });
    } finally {
      await app.query("ROLLBACK");
      await admin.query("ROLLBACK");
      await app.end();
    }
  });

  it("serializes runtime payments against the same balance at both isolation levels", async () => {
    for (const isolation of ["READ COMMITTED", "REPEATABLE READ"]) {
      // An owner receipt bypasses the counter, isolating the invoice lock at repeatable read.
      const ownerReceipt = isolation === "REPEATABLE READ";
      const a = new pg.Client(ownerReceipt ? db.ownerUrl : db.appUrl);
      const b = new pg.Client(db.appUrl);
      await Promise.all([a.connect(), b.connect()]);
      try {
        const draft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "Overpayment race",
          lines: [{ kind: "tuition", description: "Tuition", amountCents: 1000 }] }), 201);
        ok(await as("supt1")("POST", `${B}/invoices/${draft.id}/issue`, {}));
        if (ownerReceipt) await a.query("BEGIN");
        else await useFinance(a);
        await useFinance(b, { isolation });
        const pay = `INSERT INTO ps_payments(school_id,invoice_id,amount_cents,method,received_on,recorded_by)
          VALUES ($1,$2,600,'check',current_date,$3) RETURNING receipt_number /* balance race */`;
        const args = [ids.school, draft.id, USERS.supt1[0]];
        if (ownerReceipt) {
          await a.query(`INSERT INTO ps_payments(school_id,invoice_id,amount_cents,method,received_on,recorded_by,receipt_number)
            VALUES ($1,$2,600,'check',current_date,$3,'RCT-SNAPSHOT')`, args);
        } else {
          assert.match((await a.query(pay, args)).rows[0].receipt_number, /^RCT-\d{4}-\d{4}$/);
        }
        const pending = b.query(pay, args).then(() => null, e => e);
        try { await waitForLocks("balance race", 1); }
        finally { await a.query("COMMIT"); }
        const failure = await pending;
        assert.equal(failure?.code, ownerReceipt ? "40001" : "23514");
        if (!ownerReceipt) assert.equal(failure.constraint, "ps_payment_balance");
        assert.equal((await admin.query("SELECT count(*)::int AS n FROM ps_payments WHERE invoice_id=$1", [draft.id])).rows[0].n, 1);
      } finally { await Promise.all([a.end(), b.end()]); }
    }
  });

  it("rechecks membership for direct invoice issue and void before taking the invoice lock", async () => {
    const app = new pg.Client(db.appUrl);
    await app.connect();
    try {
      for (const action of ["issue", "void"]) {
        const [{ invoice }] = await targets();
        s.vp1 = await login(server.base, idp, "vp1", { email_verified: true });
        const grant = await join("pa", { email: USERS.vp1[2], role: "finance" }, "vp1");
        await useFinance(app, { membership: grant, who: "vp1" });
        await admin.query("BEGIN");
        let pending;
        try {
          await admin.query("UPDATE private_school_memberships SET status='revoked', revoked_at=now() WHERE id=$1", [grant]);
          pending = app.query("SELECT eduos_ps_invoice_transition($1,$2,'Test cancellation') AS error", [invoice, action]);
          await waitForLocks("SELECT eduos_ps_invoice_transition", 1);
          await admin.query("SELECT id FROM ps_invoices WHERE id=$1 FOR UPDATE NOWAIT", [invoice]);
        } finally { await admin.query("COMMIT"); }
        assert.equal((await pending).rows[0].error, "not_allowed");
        await app.query("COMMIT");
      }
    } finally { await app.end(); }
  });

  it("rejects self-approval and self-verification while the target rows are held", async () => {
    const { rows: [dual] } = await admin.query(`SELECT id FROM private_school_memberships
      WHERE school_id=$1 AND user_id=$2 AND role='school_admin'`, [ids.school, USERS.supt1[0]]);
    const app = new pg.Client(db.appUrl);
    await app.connect();
    try {
      for (const t of await targets()) {
        const query = `SELECT eduos_ps_${t.provider ? "provider" : "line"}_transition($1,$2,$3) AS error`;
        const deniedWhileLocked = async (action, who, membership, expected) => {
          await admin.query("BEGIN");
          try {
            if (t.invoice) await admin.query("SELECT id FROM ps_invoices WHERE id=$1 FOR NO KEY UPDATE", [t.invoice]);
            await admin.query(`SELECT id FROM ${t.table} WHERE id=$1 FOR UPDATE`, [t.id]);
            await useFinance(app, { who, membership });
            await app.query("SET LOCAL lock_timeout = '500ms'");
            const result = await app.query(query, [t.id, action, action === "verify" ? "DOC-123" : null]);
            assert.equal(result.rows[0].error, expected);
          } finally { await Promise.all([admin.query("ROLLBACK"), app.query("ROLLBACK")]); }
        };
        await deniedWhileLocked("approve", "supt1", dual.id,
          t.provider ? "approve_someone_elses_proposal" : "approve_someone_elses_line");
        ok(await approveTarget("pa", t));
        await deniedWhileLocked("verify", "supt1", dual.id, "verify_your_own_approval");
        await deniedWhileLocked("verify", "pa", ids.admin, "verify_your_own_approval");

        const [line, provider] = await targets();
        const unapproved = t.provider ? provider : line;
        await useFinance(app, { who: "pa", membership: ids.admin });
        await admin.query("BEGIN");
        let pending;
        try {
          const status = t.provider ? "status='approved', " : "";
          await admin.query(`UPDATE ${t.table} SET ${status}approved_by=$2 WHERE id=$1`, [unapproved.id, USERS.pa[0]]);
          pending = app.query(query, [unapproved.id, "verify", "DOC-123"]);
          await waitForLocks(query, 1);
        } finally {
          await admin.query("COMMIT");
          try { if (pending) assert.equal((await pending).rows[0].error, "verify_your_own_approval"); }
          finally { await app.query("ROLLBACK"); }
        }
      }
    } finally { await app.end(); }
  });

  it("locks the invoice before learner purge and draft line writes", async () => {
    const app = new pg.Client(db.appUrl);
    await app.connect();
    try {
      for (const action of ["approve", "verify", "remove"]) {
        const learner = ok(await as("pa")("POST", "/api/private-school/learners", {
          displayName: "Purge Race", campusId: ids.main, gradeLevel: "2",
        }), 201).id;
        const draft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "Purge race",
          lines: [{ kind: "tuition", description: "Tuition", learnerId: learner, amountCents: 1000 },
            { kind: "aid", description: "Aid", learnerId: learner, amountCents: -100 }],
        }), 201);
        const line = draft.lines.find(l => l.kind === "aid").id;
        if (action === "verify") ok(await approveTarget("pa", { path: `invoice-lines/${line}` }));
        const adminContext = { who: "pa", membership: ids.admin };
        const purge = "SELECT eduos_purge_ps_learner($1) AS counts";
        const lockInvoice = (id = draft.id) =>
          admin.query("SELECT id FROM ps_invoices WHERE id=$1 FOR NO KEY UPDATE", [id]);
        const lockLines = async () => {
          const rows = await admin.query("SELECT id FROM ps_invoice_lines WHERE invoice_id=$1 FOR UPDATE NOWAIT", [draft.id]);
          assert.equal(rows.rowCount, 2);
        };
        let expectedLines = 2;
        if (action === "approve") {
          const second = ok(await as("supt1")("POST", `${B}/invoices`, {
            accountId: ids.account, title: "Second purge draft",
            lines: [{ kind: "tuition", description: "Tuition", learnerId: learner, amountCents: 1000 }],
          }), 201);
          expectedLines += 1;
          const [firstInvoice, secondInvoice] = [draft.id, second.id].sort();
          await useFinance(app, adminContext);
          await admin.query("BEGIN");
          let pending;
          try {
            await lockInvoice(firstInvoice);
            pending = app.query(purge, [learner]);
            await waitForLocks(purge, 1);
            await admin.query("SELECT id FROM ps_invoices WHERE id=$1 FOR NO KEY UPDATE NOWAIT", [secondInvoice]);
            await lockLines();
          } finally {
            await admin.query("ROLLBACK");
            try { if (pending) assert.equal((await pending).rows[0].counts.ps_invoice_lines, expectedLines); }
            finally { await app.query("ROLLBACK"); }
          }
        }
        const write = action === "remove" ? "SELECT eduos_ps_remove_invoice_line($1,$2) AS error"
          : "SELECT eduos_ps_line_transition($1,$2,$3) AS error";
        const args = action === "remove" ? [draft.id, line] : [line, action, action === "verify" ? "DOC-123" : null];
        await useFinance(app, action === "approve" ? adminContext : { who: "supt2", membership: ids.verifier });
        await admin.query("BEGIN");
        let pending;
        try {
          await lockInvoice();
          pending = app.query(write, args);
          await waitForLocks(write, 1);
          await lockLines();
          await admin.query("SELECT set_config('app.private_school_id',$1,true), set_config('app.ps_membership_id',$2,true), set_config('app.user_id',$3,true)",
            [ids.school, ids.admin, USERS.pa[0]]);
          assert.equal((await admin.query(purge, [learner])).rows[0].counts.ps_invoice_lines, expectedLines);
        } finally {
          await admin.query("COMMIT");
          try { if (pending) assert.equal((await pending).rows[0].error, "line_not_found"); }
          finally { await app.query("ROLLBACK"); }
        }
      }
    } finally { await app.end(); }
  });

  for (const purgeFirst of [false, true]) {
    it(purgeFirst ? "rejects a draft edit after learner purge before locking the other draft"
      : "rejects learner purge after a draft edit before locking the other draft", async () => {
      const targets = [];
      for (const title of ["First draft", "Second draft"]) {
        const learner = ok(await as("pa")("POST", "/api/private-school/learners", {
          displayName: title, campusId: ids.main, gradeLevel: "2",
        }), 201).id;
        const draft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title,
          lines: [{ kind: "tuition", description: "Tuition", learnerId: learner, amountCents: 1000 }],
        }), 201);
        targets.push({ learner, invoice: draft.id });
      }
      const apps = targets.map(() => new pg.Client(db.appUrl));
      const purge = (app, target) => app.query("SELECT eduos_purge_ps_learner($1) AS counts", [target.learner]);
      const edit = (app, target) => app.query(`INSERT INTO ps_invoice_lines(school_id,invoice_id,kind,description,amount_cents,created_by)
        VALUES ($1,$2,'fee','Draft fee',100,$3)`, [ids.school, target.invoice, USERS.pa[0]]);
      try {
        for (const app of apps) {
          await app.connect();
          await useFinance(app, { who: "pa", membership: ids.admin });
          await app.query("SET LOCAL lock_timeout = '500ms'");
        }
        for (const [i, app] of apps.entries()) {
          if (purgeFirst) assert.equal((await purge(app, targets[i])).rows[0].counts.ps_invoice_lines, 1);
          else assert.equal((await edit(app, targets[i])).rowCount, 1);
        }
        await Promise.all(apps.map((app, i) =>
          assert.rejects((purgeFirst ? edit : purge)(app, targets[1 - i]), { code: "25000" })));
      } finally { await Promise.all(apps.map(app => app.end())); }
    });
  }

  it("rechecks learner purge membership while the target invoice is held", async () => {
    const learner = ok(await as("pa")("POST", "/api/private-school/learners", {
      displayName: "Revoked Purge", campusId: ids.main, gradeLevel: "2",
    }), 201).id;
    const draft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "Revoked purge",
      lines: [{ kind: "tuition", description: "Tuition", learnerId: learner, amountCents: 1000 }],
    }), 201);
    const app = new pg.Client(db.appUrl);
    const revoker = new pg.Client(db.adminUrl);
    const query = "SELECT eduos_purge_ps_learner($1)";
    await Promise.all([app.connect(), revoker.connect()]);
    try {
      await useFinance(app, { who: "p1", membership: ids.registrar });
      await app.query("SET LOCAL statement_timeout = '10s'");
      await admin.query("BEGIN");
      await revoker.query("BEGIN");
      let pending;
      try {
        await admin.query("SELECT id FROM ps_invoices WHERE id=$1 FOR NO KEY UPDATE", [draft.id]);
        await revoker.query("UPDATE private_school_memberships SET status='revoked', revoked_at=now() WHERE id=$1", [ids.registrar]);
        pending = app.query(query, [learner]).catch(error => error);
        await waitForLocks(query, 1);
        await revoker.query("COMMIT");
        assert.equal((await pending).code, "42501");
      } finally {
        await admin.query("ROLLBACK");
        await revoker.query("ROLLBACK");
        await pending;
        await app.query("ROLLBACK");
        await admin.query("UPDATE private_school_memberships SET status='active', revoked_at=NULL WHERE id=$1", [ids.registrar]);
      }
      assert.equal((await admin.query("SELECT id FROM private_school_learners WHERE id=$1", [learner])).rowCount, 1);
      assert.equal((await admin.query("SELECT id FROM ps_invoice_lines WHERE invoice_id=$1", [draft.id])).rowCount, 1);
    } finally { await Promise.all([app.end(), revoker.end()]); }
  });

  it("preserves the authorized learner purge for issued invoice lines", async () => {
    const body = { confirmName: "Ben Lin", reason: "Synthetic records deletion request" };
    const url = `/api/private-school/learners/${ids.ben}/records-delete`;
    const draft = ok(await as("supt1")("POST", `${B}/invoices`, { accountId: ids.account, title: "Purge draft",
      lines: [{ kind: "tuition", description: "Tuition", amountCents: 1000 },
        { kind: "fee", description: "Learner fee", learnerId: ids.ben, amountCents: 200 }] }), 201);
    assert.equal((await as("supt1")("POST", url, body)).status, 403);
    const issuer = new pg.Client(db.appUrl);
    await issuer.connect();
    try {
      await useFinance(issuer, { isolation: "REPEATABLE READ" });
      assert.equal(ok(await as("p1")("POST", url, body)).counts.ps_invoice_lines, 3);
      await assert.rejects(issuer.query("SELECT eduos_ps_invoice_transition($1,'issue',NULL)", [draft.id]), { code: "40001" });
    } finally { await issuer.end(); }
    assert.equal((await admin.query("SELECT id FROM ps_invoice_lines WHERE id=$1", [ids.aid])).rowCount, 0);
    assert.equal(ok(await as("supt1")("GET", `${B}/invoices/${ids.invoice}`)).totalCents, 1155000);
    assert.equal(ok(await as("supt1")("POST", `${B}/invoices/${draft.id}/issue`, {})).totalCents, 1000);
  });

});
