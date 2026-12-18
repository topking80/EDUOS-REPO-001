import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
describe("FIN-11 grant awards", { skip }, () => {
  let db, idp, server, runtime, env, s = {};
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
  const B = "/api/finance/grants";
  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const who of ["supt1", "supt1b", "p1", "p2", "vp1", "t1", "pa", "pu", "supt2"]) s[who] = await login(server.base, idp, who);
  });
  after(async () => {
    await server?.stop(); await runtime?.end(); await idp?.close(); await db?.drop();
  });
  const draft = (grantCode, schoolId) => ({ grantCode, schoolId, title: "Library", grantorName: "Foundation",
    fiscalYear: "2025-26", awardedCents: 1000, startsOn: "2025-07-01", endsOn: "2026-06-30" });
  const spend = amountCents => ({ amountCents, purpose: "Books", category: "Materials" });
  const sql = (who, query, params) => {
    const [district, school, role] = USERS[who][3][0];
    return runtimeAs(ID[district], USERS[who][0], role, ID[school] || "", () => runtime.query(query, params));
  };
  const insert = "INSERT INTO grant_expenditures(grant_id,amount_cents,purpose,category) VALUES ($1,$2,'Books','Materials')";
  const activate = "UPDATE grant_awards SET status='active' WHERE id=$1";

  it("restricts draft insertion and makes grant codes unique within a district", async () => {
    const create = `INSERT INTO grant_awards(school_id,grant_code,title,grantor_name,fiscal_year,
      awarded_cents,starts_on,ends_on) VALUES ($1,'SQL','Books','Friends','2025-26',1,'2025-07-01','2026-06-30')`;
    for (const who of ["vp1", "p2", "pa", "pu", "t1"]) {
      await assert.rejects(sql(who, create, [ID.s1]), { code: "42501" });
    }
    await assert.rejects(sql("p1", create, [null]), { code: "42501" });
    ok(await as("supt1")("POST", B, draft("Unique")), 201);
    assert.equal((await as("supt1")("POST", B, draft("Unique", ID.s1))).status, 409);
    ok(await as("supt2")("POST", B, draft("Unique")), 201);
  });

  it("requires a different district approver, including in SQL", async () => {
    const g = ok(await as("supt1")("POST", B, draft("D")), 201);
    assert.equal(g.status, "draft");
    assert.equal(g.currency, "USD");
    assert.ok(!("schoolId" in g));
    const path = B + "/" + g.id;
    assert.equal((await as("p1")("GET", path)).status, 404);
    assert.equal((await as("supt1")("POST", path + "/activate", {})).status, 403);
    await assert.rejects(sql("supt1", activate, [g.id]), { code: "23514" });
    assert.equal(ok(await as("supt1b")("POST", path + "/activate", {})).approvedBy, USERS.supt1b[0]);
  });

  it("enforces lifecycle and balance under concurrent writes", async () => {
    const g = ok(await as("p1")("POST", B, draft("S", ID.s1)), 201);
    const path = B + "/" + g.id;
    const post = n => as("p1")("POST", path + "/expenditures", spend(n));
    const denied = async n => {
      assert.equal((await post(n)).status, 409);
      await assert.rejects(sql("p1", insert, [g.id, n]), { code: "23514" });
    };
    await denied(1);
    assert.equal((await as("p1")("POST", path + "/activate", {})).status, 403);
    assert.equal((await sql("p1", activate, [g.id])).rowCount, 0);
    ok(await as("supt1")("POST", path + "/activate", {}));
    const results = await Promise.all([post(600), post(600)]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    await denied(401);
    const list = ok(await as("vp1")("GET", B + "?status=active&fiscal_year=2025-26&school_id=" + ID.s1));
    assert.deepEqual(list.map(a => [a.id, a.spentCents, a.remainingCents]), [[g.id, 600, 400]]);
    assert.equal((await as("vp1")("POST", path + "/close", {})).status, 403);
    assert.equal(ok(await as("supt1")("POST", path + "/close", {})).status, "closed");
    await denied(1);
    const detail = ok(await as("p1")("GET", path));
    assert.equal(detail.spentCents, 600);
    assert.deepEqual(detail.expenditures.map(e => e.amountCents), [600]);
  });

  it("isolates both tables and prevents out-of-scope writes", async () => {
    for (const who of ["vp1", "p2", "t1", "pa", "pu"]) {
      assert.equal((await as(who)("POST", B, draft("blocked", ID.s1))).status, 403);
    }
    const g = ok(await as("p1")("POST", B, draft("Private", ID.s1)), 201);
    const path = B + "/" + g.id;
    ok(await as("supt1")("POST", path + "/activate", {}));
    ok(await as("vp1")("POST", path + "/expenditures", spend(1)), 201);
    for (const who of ["p2", "supt2", "t1", "pa", "pu"]) {
      const status = ["p2", "supt2"].includes(who) ? 404 : 403;
      assert.equal((await as(who)("GET", path)).status, status);
      assert.equal((await as(who)("POST", path + "/expenditures", spend(1))).status, status);
      assert.equal((await sql(who, "SELECT * FROM grant_awards WHERE id=$1", [g.id])).rowCount, 0);
      assert.equal((await sql(who, "SELECT * FROM grant_expenditures WHERE grant_id=$1", [g.id])).rowCount, 0);
      await assert.rejects(sql(who, insert, [g.id, 1]), { code: "42501" });
    }
  });

  it("links only FIN-13 actions for the award school", async () => {
    const g = ok(await as("p1")("POST", B, draft("Linked", ID.s1)), 201);
    const path = B + "/" + g.id;
    ok(await as("supt1")("POST", path + "/activate", {}));
    const link = async schoolId => {
      const action = ok(await as("supt1")("POST", "/api/finance/controls", {
        actionType: "purchasing", resourceType: "grant_award", resourceId: g.id, schoolId,
        amountCents: 100, terms: {}, idempotencyKey: "grant-" + schoolId
      }), 201);
      return as("supt1")("POST", path + "/expenditures", { ...spend(100), financialActionId: action.id });
    };
    assert.equal((await link(ID.s2)).status, 403);
    const e = ok(await link(ID.s1), 201);
    assert.ok(e.financialActionId);
    assert.equal(ok(await as("p1")("GET", path)).spentCents, 100);
  });

  it("limits one account independently of a second on the same IP", async () => {
    for (let i = 0; i < 60; i++) await as("p2")("GET", B);
    assert.equal((await as("p2")("GET", B)).status, 429);
    ok(await as("p1")("GET", B));
  });
});
