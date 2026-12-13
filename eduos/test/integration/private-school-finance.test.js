// HSP-05: private school tuition and finance against real PostgreSQL, as the
// non-owner runtime role: providers, accounts, invoices with approved aid,
// payments and receipts, refunds, reconciliation, separation of duties,
// guardian visibility and isolation.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const TABLES = ["ps_payment_providers", "ps_billing_accounts", "ps_billing_account_learners", "ps_invoices", "ps_invoice_lines", "ps_payments", "ps_refunds", "ps_reconciliations"];
const today = () => new Date().toISOString().slice(0, 10);
const YEAR = new Date().getUTCFullYear();

describe("HSP-05 private school tuition and finance", { skip }, () => {
  let db, idp, server, admin, env, s = {}, ids = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const B = "/api/private-school/billing";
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

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["pa", "pb", "t1", "p1", "supt1", "supt1b"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    const r = ok(await as("pa")("POST", "/api/private-school/schools", { legalName: "Hillside Academy, Inc.", displayName: "Hillside Academy", campusName: "Main Campus", timeZone: "UTC" }), 201);
    ids.school = r.schoolId; ids.main = r.campusId; ids.admin = r.membershipId;
    await switchTo("pa", r.membershipId);
    assert.equal((await run(["src/private-school-verify.js", "--school", ids.school, "--ref", "Registry", "--by", "Trust"], { ...env, DATABASE_URL: db.ownerUrl })).code, 0);
    ids.ava = ok(await as("pa")("POST", "/api/private-school/learners", { displayName: "Ava Lin", campusId: ids.main, gradeLevel: "4" }), 201).id;
    ids.ben = ok(await as("pa")("POST", "/api/private-school/learners", { displayName: "Ben Lin", campusId: ids.main, gradeLevel: "2" }), 201).id;
    ids.finance = await join("pa", { email: USERS.supt1[2], role: "finance" }, "supt1");
    await join("pa", { email: USERS.t1[2], role: "teacher", campusId: ids.main }, "t1");
    await join("pa", { email: USERS.p1[2], role: "registrar" }, "p1");
    ids.payer = await join("pa", { email: USERS.pb[2], role: "guardian", learnerIds: [ids.ava, ids.ben] }, "pb");
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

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
    ok(await as("pa")("POST", `${B}/providers/${p.id}/approve`, {}));
    ids.provider = p.id;
    const own = ok(await as("pa")("POST", `${B}/providers`, { provider: "manual", label: "Office checks" }), 201);
    assert.equal((await as("pa")("POST", `${B}/providers/${own.id}/approve`, {})).body.error, "approve_someone_elses_proposal");
  });

  it("an invoice with tuition, a fee and aid: aid needs a school admin's approval before it's issued", async () => {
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
    ok(await as("pa")("POST", `${B}/invoice-lines/${aid.id}/approve`, {}));
    assert.deepEqual(ok(await as("pb")("GET", `${B}/mine`))[0].invoices, [], "drafts aren't shown to the family");
    const issued = ok(await as("supt1")("POST", `${B}/invoices/${inv.id}/issue`, {}));
    assert.equal(issued.number, `INV-${YEAR}-0001`); assert.equal(issued.status, "issued");
    assert.equal((await as("supt1")("POST", `${B}/invoices/${inv.id}/lines`, { kind: "fee", description: "Late fee", amountCents: 100 })).body.error, "invoice_not_draft", "issued invoices don't change");
    // The school admin's own aid line can't be approved by themself.
    const d = ok(await as("pa")("POST", `${B}/invoices`, { accountId: ids.account, title: "Spring", lines: [{ kind: "tuition", description: "Spring", amountCents: 1000 }, { kind: "discount", description: "Early", amountCents: -100 }] }), 201);
    assert.equal((await as("pa")("POST", `${B}/invoice-lines/${d.lines.find(l => l.kind === "discount").id}/approve`, {})).body.error, "approve_someone_elses_line");
  });

  it("payments get receipts and can't exceed the balance; the family sees the invoice, payments and balance", async () => {
    assert.equal((await as("supt1")("POST", `${B}/invoices/${ids.invoice}/payments`, { amountCents: 2000000, method: "check", reference: "1001", receivedOn: today() })).body.error, "more_than_the_balance");
    const p1 = ok(await as("supt1")("POST", `${B}/invoices/${ids.invoice}/payments`, { amountCents: 500000, method: "check", reference: "Check 1001", receivedOn: today() }), 201);
    assert.equal(p1.receiptNumber, `RCT-${YEAR}-0001`); assert.equal(p1.balanceCents, 655000);
    const p2 = ok(await as("supt1")("POST", `${B}/invoices/${ids.invoice}/payments`, { amountCents: 100000, method: "provider", providerId: ids.provider, reference: "sq_txn_88", receivedOn: today() }), 201);
    ids.payment = p2.id;
    assert.equal((await as("supt1")("POST", `${B}/invoices/${ids.invoice}/payments`, { amountCents: 100, method: "provider", receivedOn: today() })).status, 400, "a provider payment names its provider");
    const mine = ok(await as("pb")("GET", `${B}/mine`));
    assert.equal(mine[0].balanceCents, 555000);
    assert.deepEqual(mine[0].invoices[0].payments.map(p => p.receiptNumber), [`RCT-${YEAR}-0001`, `RCT-${YEAR}-0002`]);
    const rc = ok(await as("pb")("GET", `${B}/payments/${ids.payment}/receipt`));
    assert.deepEqual([rc.receiptNumber, rc.amountCents, rc.invoiceNumber], [`RCT-${YEAR}-0002`, 100000, `INV-${YEAR}-0001`]);
    assert.match(rc.statement, /keeps no card or bank details/);
    const { rows } = await admin.query("SELECT column_name FROM information_schema.columns WHERE table_name IN ('ps_payments','ps_payment_providers') AND column_name ~ '(card|pan|cvv|routing|account_number|secret)'");
    assert.deepEqual(rows, [], "no card or bank columns exist");
    await assert.rejects(admin.query("UPDATE ps_payments SET amount_cents=1"), /append-only/);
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
    assert.deepEqual(ok(await as("supt1b")("GET", `${B}/invoices`)), []);
    assert.equal((await as("supt1b")("GET", `${B}/invoices/${ids.invoice}`)).status, 404);
    assert.equal((await as("supt1b")("GET", `${B}/payments/${ids.payment}/receipt`)).status, 404);
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role','superintendent',true)", [ID.d1, USERS.supt1[0]]);
      for (const t of TABLES) assert.equal((await app.query(`SELECT ${t === "ps_refunds" ? "id" : "*"} FROM ${t}`)).rowCount, 0, `a district sees no ${t}`);
      await app.query("ROLLBACK");
      await assert.rejects(app.query("SELECT * FROM ps_invoice_counters"), /permission denied/);
      await assert.rejects(app.query("DELETE FROM ps_payments"), /permission denied/);
    } finally { await app.end(); }
  });
  const requestRefund = async (who = "supt1") => ok(await as(who)("POST", `${B}/payments/${ids.payment}/refunds`,
    { amountCents: 100, reason: "Duplicate charge" }), 201).id;
  const decide = (id, approve) => as("pa")("POST", `${B}/refunds/${id}/decide`, { approve });
  const reconcile = (who, id, body = { payoutReference: "Cheque 123" }) => as(who)("POST", `${B}/refunds/${id}/reconcile`, body);
  const error = (res, status, code) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.body.error, code);
  };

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

});
