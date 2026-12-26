// FIN-13b: three-person financial control, verified against PostgreSQL as the
// non-owner runtime role and through the authenticated API.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
describe("FIN-13 financial separation of duties", { skip }, () => {
  let db, idp, server, admin, runtime, env, s = {}, action;
  const as = name => client(server.base, s[name]);
  const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.body.data; };
  const B = "/api/finance/controls";
  const key = "test-idempotency-0000000001";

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
    for (const who of ["supt1","supt1b","p1","vp1","t1","supt2"]) s[who] = await login(server.base, idp, who);
  });
  after(async () => {
    await server?.stop(); await runtime?.end(); await admin?.end(); await idp?.close(); await db?.drop();
  });

  it("forces RLS and gives the runtime role no direct write path", async () => {
    const { rows } = await admin.query(
      "SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname=ANY($1) AND relkind='r'",
      [["financial_control_actions","financial_control_events"]]);
    assert.equal(rows.length, 2);
    for (const t of rows) { assert.equal(t.relrowsecurity, true); assert.equal(t.relforcerowsecurity, true); }
    await assert.rejects(runtime.query("INSERT INTO financial_control_events(district_id,action_id,actor_user_id,event_type) VALUES ($1,$2,$3,'submitted')",
      [ID.d1, ID.draft, "a0000000-0000-4000-8000-000000000001"]), e => e.code === "42501");
    await assert.rejects(runtime.query("UPDATE financial_control_actions SET status='approved'"), e => e.code === "42501");
    await assert.rejects(runtime.query("DELETE FROM financial_control_events"), e => e.code === "42501");
  });

  it("requires three distinct people, persists the lifecycle, and makes retries idempotent", async () => {
    const payload = { schoolId: ID.s1, actionType: "purchasing", resourceType: "purchase_request", resourceId: ID.draft,
      amountCents: 12500, currency: "USD", terms: { vendor: "Stationery Co", itemCount: 12 }, idempotencyKey: key };
    const submitted = ok(await as("supt1")("POST", B, payload), 201);
    action = submitted.id;
    assert.equal(submitted.status, "submitted");
    assert.equal(submitted.initiatedBy, "a0000000-0000-4000-8000-000000000001");
    const retry = ok(await as("supt1")("POST", B, payload), 201);
    assert.equal(retry.id, action, "same initiator and exact terms receive the original action");

    assert.equal((await as("supt1")("POST", `${B}/${action}/decision`, { approve: true })).status, 403,
      "initiator cannot approve their own request");
    assert.equal((await as("t1")("POST", `${B}/${action}/decision`, { approve: true })).status, 403,
      "a teacher has no financial-control permission");
    assert.equal((await as("supt1")("POST", `${B}/${action}/execution`, { externalReference: "PO-1001", evidence: {} })).status, 409,
      "unapproved actions cannot execute");

    const approved = ok(await as("p1")("POST", `${B}/${action}/decision`, { approve: true, reason: "Within approved purchasing authority" }));
    assert.equal(approved.status, "approved");
    assert.equal(approved.approvedBy, "a0000000-0000-4000-8000-000000000003");

    // An identical execution callback is idempotent; it must not append another event.
    const executed = ok(await as("supt1")("POST", `${B}/${action}/execution`, { externalReference: "PO-1001", evidence: { provider: "district-purchasing" } }));
    assert.equal(executed.status, "executed");
    assert.equal(ok(await as("supt1")("POST", `${B}/${action}/execution`, { externalReference: "PO-1001", evidence: { provider: "district-purchasing" } })).id, action);

    assert.equal((await as("supt1")("POST", `${B}/${action}/reconciliation`, { evidence: { receipt: "receipt-1001" } })).status, 403,
      "initiator cannot reconcile");
    assert.equal((await as("p1")("POST", `${B}/${action}/reconciliation`, { evidence: { receipt: "receipt-1001" } })).status, 403,
      "approver cannot reconcile");
    const reconciled = ok(await as("vp1")("POST", `${B}/${action}/reconciliation`, { evidence: { receipt: "receipt-1001", matched: true }, note: "Matched to receiving record" }));
    assert.equal(reconciled.status, "reconciled");
    assert.equal(reconciled.reconciledBy, "a0000000-0000-4000-8000-00000000000c");

    const detail = ok(await as("supt1")("GET", `${B}/${action}`));
    assert.deepEqual(detail.events.map(e => e.type), ["submitted","approved","executed","reconciled"]);
    assert.equal(new Set([detail.initiatedBy,detail.approvedBy,detail.reconciledBy]).size, 3);
  });

  it("records rejection and cancellation as terminal, non-executable states", async () => {
    const base = { schoolId: ID.s1, actionType: "purchasing", resourceType: "purchase_request", resourceId: ID.draft,
      amountCents: 250, currency: "USD", terms: { terminalCase: true } };
    const rejected = ok(await as("supt1")("POST", B, { ...base, idempotencyKey: "test-rejected-case-00000005" }), 201);
    assert.equal(ok(await as("p1")("POST", `${B}/${rejected.id}/decision`, { approve: false, reason: "Outside approved budget" })).status, "rejected");
    assert.equal((await as("p1")("POST", `${B}/${rejected.id}/decision`, { approve: true })).status, 409);
    assert.equal((await as("supt1")("POST", `${B}/${rejected.id}/execution`, { externalReference: "PO-REJECTED", evidence: {} })).status, 409);

    const cancelled = ok(await as("supt1")("POST", B, { ...base, idempotencyKey: "test-cancelled-case-0000006" }), 201);
    assert.equal((await as("p1")("POST", `${B}/${cancelled.id}/cancel`, { reason: "Not required" })).status, 403,
      "only the initiator can cancel a submitted action");
    assert.equal(ok(await as("supt1")("POST", `${B}/${cancelled.id}/cancel`, { reason: "Request withdrawn" })).status, "cancelled");
    assert.equal((await as("p1")("POST", `${B}/${cancelled.id}/decision`, { approve: true })).status, 409);
  });

  it("enforces tenant and school scope at the database boundary", async () => {
    assert.equal((await as("supt2")("GET", `${B}/${action}`)).status, 404, "another district cannot read the action");
    const otherSchool = await as("p1")("GET", B);
    assert.ok(otherSchool.status === 200);
    const p2 = await as("vp1")("POST", B, { schoolId: ID.s2, actionType: "purchasing", resourceType: "purchase_request",
      resourceId: ID.draft, amountCents: 100, currency: "USD", terms: {}, idempotencyKey: "test-scope-key-000000000002" });
    assert.equal(p2.status, 403, "a school-scoped vice principal cannot submit for another school");
  });

  it("enforces actor separation in direct SQL calls as the runtime role", async () => {
    const pending = ok(await as("supt1")("POST", B, { schoolId: ID.s1, actionType: "purchasing", resourceType: "purchase_request",
      resourceId: ID.draft, amountCents: 100, currency: "USD", terms: { directSql: true }, idempotencyKey: "test-direct-sql-0000000004" }), 201);
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','superintendent',true),set_config('app.school_id','',true),set_config('app.membership_role','superintendent',true)",
        [ID.d1,"a0000000-0000-4000-8000-000000000001"]);
      await assert.rejects(runtime.query("SELECT * FROM eduos_financial_control_decide($1,true,'self')",[pending.id]), e => e.code === "42501");
    } finally { await runtime.query("ROLLBACK"); }
    await assert.rejects(admin.query("UPDATE financial_control_actions SET status='approved',approved_by=initiated_by,decided_at=now() WHERE id=$1",[pending.id]),
      e => e.code === "23514", "the database trigger independently rejects a forged self-approval even for the table owner");
    await assert.rejects(admin.query("UPDATE financial_control_actions SET initiated_by=approved_by WHERE id=$1",[action]),
      e => e.code === "23514", "the database trigger protects immutable actor attribution");
  });

  it("does not accept forged actor IDs or unknown request properties", async () => {
    const bad = await as("supt1")("POST", B, { schoolId: ID.s1, actionType: "purchasing", resourceType: "purchase_request",
      resourceId: ID.draft, amountCents: 100, currency: "USD", terms: {}, idempotencyKey: "test-forgery-key-000000000003", initiatedBy: "a0000000-0000-4000-8000-000000000003" });
    assert.equal(bad.status, 400);
    const conflict = await as("supt1b")("POST", B, { schoolId: ID.s1, actionType: "purchasing", resourceType: "purchase_request",
      resourceId: ID.draft, amountCents: 12500, currency: "USD", terms: { vendor: "Stationery Co", itemCount: 12 }, idempotencyKey: key });
    assert.equal(conflict.status, 409, "another initiator cannot reuse an idempotency key");
  });
});
