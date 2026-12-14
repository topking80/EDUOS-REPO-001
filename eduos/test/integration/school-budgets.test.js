// FIN-02: per-school fiscal-year budgets, verified against PostgreSQL as the
// non-owner runtime role and through the authenticated API.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
describe("FIN-02 school budgets", { skip }, () => {
  let db, idp, server, admin, runtime, env, s = {}, mature;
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
  const B = "/api/finance/school-budgets";
  const line = (amountCents = 1000, lineNo = 1, extra = {}) => ({
    lineNo, category: "instruction", description: "Classroom supplies", amountCents, ...extra
  });
  const create = async (who, fiscalYear, schoolId = ID.s1) =>
    ok(await as(who)("POST", B, { schoolId, fiscalYear }), 201);
  const add = (who, budgetId, body) => as(who)("POST", `${B}/${budgetId}/lines`, body);
  const submit = (who, budgetId) => as(who)("POST", `${B}/${budgetId}/submit`, {});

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
    for (const who of ["supt1", "supt1b", "p1", "p2", "vp1", "t1", "pa", "pu", "supt2"]) s[who] = await login(server.base, idp, who);
  });
  after(async () => {
    await server?.stop(); await runtime?.end(); await admin?.end(); await idp?.close(); await db?.drop();
  });

  it("drafts, edits and submits lines, then a district finance approver locks the budget", async () => {
    const budget = await create("p1", "2025-26");
    assert.equal(budget.status, "draft");
    assert.equal(budget.preparedBy, USERS.p1[0]);
    assert.equal(budget.totalCents, 0);
    assert.equal(budget.lineCount, 0);

    const first = ok(await add("p1", budget.id, line(150000, 1)), 201);
    await add("p1", budget.id, line(250000, 2));
    let detail = ok(await as("p1")("GET", `${B}/${budget.id}`));
    assert.equal(detail.totalCents, 400000);
    assert.equal(detail.lineCount, 2);

    const updated = ok(await as("p1")("PATCH", `${B}/${budget.id}/lines/${first.id}`,
      { category: "instruction", description: "Classroom supplies and books", amountCents: 175000 }));
    assert.equal(updated.amountCents, 175000);
    const second = detail.lines.find(l => l.lineNo === 2);
    ok(await as("p1")("DELETE", `${B}/${budget.id}/lines/${second.id}`));
    detail = ok(await as("p1")("GET", `${B}/${budget.id}`));
    assert.equal(detail.totalCents, 175000);
    assert.equal(detail.lineCount, 1);

    const submitted = ok(await submit("p1", budget.id));
    assert.equal(submitted.status, "submitted");
    assert.equal(submitted.submittedBy, USERS.p1[0]);

    assert.equal((await as("p1")("POST", `${B}/${budget.id}/decision`, { approve: true })).status, 403,
      "a school principal is not district finance");
    assert.equal((await as("p1")("GET", `${B}/${budget.id}`)).body.data.status, "submitted");

    const approved = ok(await as("supt1")("POST", `${B}/${budget.id}/decision`, { approve: true }));
    assert.equal(approved.status, "approved");
    assert.equal(approved.decidedBy, USERS.supt1[0]);

    mature = budget.id;
    assert.equal((await add("p1", budget.id, line(100, 3))).status, 409, "approved budgets take no new lines");
    assert.equal((await as("p1")("PATCH", `${B}/${budget.id}/lines/${first.id}`,
      { category: "instruction", description: "Changed", amountCents: 1 })).status, 409,
    "approved budget lines are immutable");
    assert.equal((await as("p1")("DELETE", `${B}/${budget.id}/lines/${first.id}`)).status, 409);
  });

  it("lets a vice principal prepare and submit but not approve", async () => {
    const budget = await create("vp1", "2032-33");
    assert.equal(budget.preparedBy, USERS.vp1[0]);
    const l = ok(await add("vp1", budget.id, line(1200, 1)), 201);
    assert.equal(l.createdBy, USERS.vp1[0]);
    const submitted = ok(await submit("vp1", budget.id));
    assert.equal(submitted.status, "submitted");
    assert.equal(submitted.submittedBy, USERS.vp1[0]);
    assert.equal((await as("vp1")("POST", `${B}/${budget.id}/decision`, { approve: true })).status, 403,
      "a vice principal cannot approve a budget");
    assert.equal((await as("vp1")("GET", `${B}/${budget.id}`)).body.data.status, "submitted");
  });

  it("refuses other-school, parent, pupil and other-district callers", async () => {
    const budget = await create("p1", "2026-27");
    await add("p1", budget.id, line(1000, 1));
    await submit("p1", budget.id);

    assert.equal((await as("p2")("GET", `${B}/${budget.id}`)).status, 404, "another school cannot read the budget");
    assert.equal((await as("p2")("POST", B, { schoolId: ID.s1, fiscalYear: "2033-34" })).status, 403,
      "another school cannot create a budget for this school");
    assert.equal((await add("p2", budget.id, line(100, 2))).status, 403);
    for (const who of ["t1", "pa", "pu"]) {
      assert.equal((await as(who)("GET", `${B}/${budget.id}`)).status, 403, `${who} has no school budget role`);
      assert.equal((await as(who)("GET", B)).status, 403, `${who} cannot list school budgets`);
    }
    assert.equal((await as("supt2")("GET", `${B}/${budget.id}`)).status, 404, "another district cannot read the budget");
    assert.equal((await as("supt2")("POST", B, { schoolId: ID.s1, fiscalYear: "2033-34" })).status, 403,
      "another district cannot create a budget for this school");

    const own = await create("p2", "2026-27", ID.s2);
    assert.equal(own.schoolId, ID.s2);
    const listed = ok(await as("p2")("GET", B));
    assert.ok(listed.length >= 1);
    assert.ok(listed.every(b => b.schoolId === ID.s2), "a principal lists only their own school's budgets");
    const d2 = await create("supt2", "2026-27", ID.sd2);
    assert.equal(d2.schoolId, ID.sd2, "district finance can prepare within its own district");
  });

  it("enforces separation of duties in the API and direct SQL", async () => {
    const budget = await create("supt1", "2027-28");
    await add("supt1", budget.id, line(5000, 1));
    await submit("supt1", budget.id);
    assert.equal((await as("supt1")("POST", `${B}/${budget.id}/decision`, { approve: true })).status, 403,
      "the preparer and submitter cannot approve their own budget");
    const approved = ok(await as("supt1b")("POST", `${B}/${budget.id}/decision`, { approve: true }));
    assert.equal(approved.decidedBy, USERS.supt1b[0]);

    const pending = await create("supt1", "2028-29");
    await add("supt1", pending.id, line(7000, 1));
    await submit("supt1", pending.id);
    await runtimeAs(ID.d1, USERS.supt1[0], "superintendent", "", async () => {
      await assert.rejects(runtime.query("SELECT * FROM eduos_school_budget_decide($1,true,'self')", [pending.id]),
        e => e.code === "42501", "direct SQL refuses a self-approval");
    });
    await runtimeAs(ID.d1, USERS.supt1[0], "superintendent", "", async () => {
      await assert.rejects(runtime.query("SELECT * FROM eduos_school_budget_decide($1,false,'return')", [pending.id]),
        e => e.code === "42501", "direct SQL refuses a self-return");
    });
    await assert.rejects(admin.query("UPDATE school_budgets SET status='approved',decided_by=prepared_by,decided_at=now() WHERE id=$1", [pending.id]),
      e => e.code === "23514", "the database trigger rejects a forged self-approval even for the table owner");
    await assert.rejects(admin.query("UPDATE school_budgets SET prepared_by=submitted_by WHERE id=$1", [pending.id]),
      e => e.code === "23514", "the database trigger protects immutable attribution");
    await assert.rejects(admin.query("UPDATE school_budgets SET status='approved',decided_by=$2,decided_at=now(),school_id=$3 WHERE id=$1",
      [pending.id, USERS.supt1b[0], ID.s2]),
    e => e.code === "23514", "the database trigger protects immutable school attribution even during a valid transition");
  });

  it("returns a budget, lets the school revise it, and refuses wrong-state transitions", async () => {
    const draft = await create("p1", "2029-30");
    assert.equal((await as("supt1")("POST", `${B}/${draft.id}/decision`, { approve: true })).status, 409,
      "a draft cannot be approved before it is submitted");
    const l = ok(await add("p1", draft.id, line(22000, 1)), 201);
    await assert.rejects(admin.query("UPDATE school_budget_lines SET line_no=99 WHERE id=$1", [l.id]),
      e => e.code === "23514", "the line trigger protects immutable line identity");
    await submit("p1", draft.id);
    assert.equal((await add("p1", draft.id, line(100, 2))).status, 409, "submitted budgets take no new lines");
    assert.equal((await submit("p1", draft.id)).status, 409, "a submitted budget cannot be submitted twice");

    const returned = ok(await as("supt1")("POST", `${B}/${draft.id}/decision`, { approve: false, reason: "Add transport" }));
    assert.equal(returned.status, "returned");
    assert.equal(returned.decisionReason, "Add transport");
    const edited = ok(await as("p1")("PATCH", `${B}/${draft.id}/lines/${l.id}`,
      { category: "transport", description: "Route service", amountCents: 24000 }));
    assert.equal(edited.amountCents, 24000);

    const resubmitted = ok(await submit("p1", draft.id));
    assert.equal(resubmitted.status, "submitted");
    assert.equal(resubmitted.decidedBy, undefined, "resubmission clears the prior decision");
    const approved = ok(await as("supt1b")("POST", `${B}/${draft.id}/decision`, { approve: true }));
    assert.equal(approved.status, "approved");
    assert.equal((await as("supt1")("POST", `${B}/${draft.id}/decision`, { approve: true })).status, 409,
      "an approved budget is terminal");
    assert.equal((await submit("p1", draft.id)).status, 409);
  });

  it("keeps forced RLS and blocks direct SQL reads and writes as the runtime role", async () => {
    const tables = (await admin.query(
      "SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname=ANY($1) AND relkind='r'",
      [["school_budgets", "school_budget_lines"]])).rows;
    assert.equal(tables.length, 2);
    for (const t of tables) { assert.equal(t.relrowsecurity, true); assert.equal(t.relforcerowsecurity, true); }

    await assert.rejects(runtime.query("INSERT INTO school_budgets(district_id,school_id,fiscal_year,prepared_by) VALUES($1,$2,'2034-35',$3)",
      [ID.d1, ID.s1, USERS.p1[0]]), e => e.code === "42501");
    await assert.rejects(runtime.query("INSERT INTO school_budget_lines(district_id,budget_id,line_no,category,description,amount_cents,created_by) VALUES($1,$2,9,'x','y',1,$3)",
      [ID.d1, mature, USERS.p1[0]]), e => e.code === "42501");
    await assert.rejects(runtime.query("UPDATE school_budgets SET status='approved'"), e => e.code === "42501");
    await assert.rejects(runtime.query("DELETE FROM school_budget_lines"), e => e.code === "42501");

    await runtimeAs(ID.d2, USERS.supt2[0], "superintendent", "", async () => {
      const seen = await runtime.query("SELECT id FROM school_budgets WHERE id=$1", [mature]);
      assert.equal(seen.rowCount, 0, "another district sees no rows");
    });
    await runtimeAs(ID.d1, USERS.pa[0], "parent", ID.s1, async () => {
      assert.equal((await runtime.query("SELECT id FROM school_budgets WHERE id=$1", [mature])).rowCount, 0,
        "a parent sees no budget rows");
      assert.equal((await runtime.query("SELECT id FROM school_budget_lines WHERE budget_id=$1", [mature])).rowCount, 0,
        "a parent sees no budget lines");
    });
    await runtimeAs(ID.d1, USERS.p1[0], "principal", ID.s1, async () => {
      await assert.rejects(runtime.query("SELECT * FROM eduos_school_budget_add_line($1,4,'extra','Late line',100)", [mature]),
        e => e.code === "23514", "the guarded write refuses an approved budget");
    });
    await runtimeAs(ID.d1, USERS.p1[0], "principal", ID.s1, async () => {
      await assert.rejects(runtime.query("UPDATE school_budget_lines SET amount_cents=1 WHERE budget_id=$1", [mature]),
        e => e.code === "42501", "the runtime role has no direct line UPDATE");
    });

    await assert.rejects(admin.query("UPDATE school_budget_lines SET amount_cents=1 WHERE budget_id=$1", [mature]),
      e => e.code === "23514", "the line trigger locks an approved budget even for the table owner");
  });

  it("refuses to submit a budget with no lines", async () => {
    const empty = await create("p1", "2031-32");
    assert.equal((await submit("p1", empty.id)).status, 409, "an empty budget cannot be submitted");
  });

  it("validates inputs and makes create idempotent", async () => {
    assert.equal((await as("p1")("POST", B, { schoolId: ID.s1, fiscalYear: "2026-99" })).status, 400);
    assert.equal((await as("p1")("POST", B, { schoolId: ID.s1, fiscalYear: "2026-28" })).status, 400);
    assert.equal((await as("p1")("POST", B, { schoolId: "not-a-uuid", fiscalYear: "2030-31" })).status, 400);
    assert.equal((await as("p1")("POST", B, { schoolId: ID.s1, fiscalYear: "2030-31", preparedBy: USERS.supt1[0] })).status, 400);
    assert.equal((await as("p1")("POST", B, { schoolId: ID.s1 })).status, 400);

    const budget = await create("p1", "2030-31");
    assert.equal((await add("p1", budget.id, line(-1))).status, 400);
    assert.equal((await add("p1", budget.id, line(1000, 1, { approvedBy: USERS.supt1[0] }))).status, 400);
    assert.equal((await add("p1", budget.id, line(1000, 1, { description: " " }))).status, 400);
    assert.equal((await as("p1")("POST", `${B}/${budget.id}/decision`, { approve: "yes" })).status, 403,
      "a principal cannot reach the decision route");

    const again = ok(await as("p1")("POST", B, { schoolId: ID.s1, fiscalYear: "2030-31" }), 200);
    assert.equal(again.id, budget.id, "create is idempotent per school and fiscal year");
    assert.equal(again.status, "draft");
    const creates = await admin.query(
      "SELECT count(*)::int AS n FROM audit_events WHERE action='school_budget_create' AND resource_id=$1", [budget.id]);
    assert.equal(creates.rows[0].n, 1, "a repeated create writes no second create audit");
  });
});
