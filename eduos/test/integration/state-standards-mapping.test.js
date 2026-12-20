import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const sets = "/api/learning/state-standard-sets";
const mappings = "/api/learning/standard-mappings";
const setInput = { state_code: "CA", subject: "Math", title: "State mathematics", version: "2025", adopted_on: "2025-01-01" };
const standardInput = { code: "3.A", grade_level: "3", description: "Explain a fraction." };
const chiefId = "a0000000-0000-4000-8000-00000000002d";
const uid = name => name === "chief" ? chiefId : USERS[name][0];

describe("LRN-02 state standards mapping", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, localStandard, foreignStandard;
  const sessions = {};

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migration = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migration.code, 0, migration.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    runtime = new pg.Client(db.appUrl);
    await admin.connect();
    await runtime.connect();
    async function districtStandard(district) {
      const { rows: [standard] } = await admin.query(`INSERT INTO learning_standards
        (district_id,framework,code,subject,grade_level,description)
        VALUES ($1,'Local','3.A','Math','3','Explain a fraction.') RETURNING id`, [district]);
      return standard.id;
    }
    localStandard = await districtStandard(ID.d1);
    foreignStandard = await districtStandard(ID.d2);
    await admin.query(`INSERT INTO users (id,oidc_issuer,oidc_subject,display_name,email)
      VALUES ($1,$2,'chief','Chief of Staff','chief@d1.test')`, [chiefId, idp.issuer]);
    await admin.query(`INSERT INTO memberships (user_id,district_id,role,is_default)
      VALUES ($1,$2,'chief_of_staff',true)`, [chiefId, ID.d1]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const actor of ["supt1", "supt1b", "supt2", "t1", "p2", "pa", "pu", "chief", "p1", "vp1"]) {
      sessions[actor] = await login(server.base, idp, actor, { email_verified: true, email: actor === "chief" ? "chief@d1.test" : USERS[actor][2] });
      assert.equal(sessions[actor].status, 303);
    }
  });

  after(async () => {
    await runtime?.end();
    await admin?.end();
    await server?.stop();
    await idp?.close();
    await db?.drop();
  });

  async function api(actor, method, path, status, body) {
    const reply = await client(server.base, sessions[actor])(method, path, body);
    assert.equal(reply.status, status, `${actor} ${method} ${path}: ${JSON.stringify(reply.body)}`);
    return reply.body.data;
  }

  async function sql(actor, statement, params, settings = {}) {
    const [district, school, role] = actor === "chief" ? ["d1", null, "chief_of_staff"] : USERS[actor][3][0];
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true),
        set_config('app.role',$3,true), set_config('app.school_id',$4,true)`,
      [settings.district ?? ID[district], uid(actor), settings.role ?? role, school ? ID[school] : ""]);
      return await runtime.query(statement, params);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  it("enforces district scope, state-set and independent-approval lifecycles, and computes coverage", async () => {
    const writeSet = `INSERT INTO state_standard_sets (district_id,state_code,subject,title,version,adopted_on,created_by)
      VALUES ($1,'CA','Math','Direct SQL','SQL',$2,$3)`;
    await api("supt1", "POST", sets, 400, { ...setInput, adopted_on: "9999-01-01" });
    await assert.rejects(sql("supt1", writeSet, [ID.d1, "9999-01-01", uid("supt1")]), { code: "23514" });
    await assert.rejects(sql("supt1", writeSet, [ID.d1, "2025-01-01", uid("supt1b")]), { code: "42501" });
    await assert.rejects(sql("supt1", writeSet, [ID.d2, "2025-01-01", uid("supt1")]), { code: "42501" });
    await assert.rejects(sql("p2", writeSet, [ID.d1, "2025-01-01", uid("p2")]), { code: "42501" });

    const set = await api("supt1", "POST", sets, 201, setInput);
    const setPath = `${sets}/${set.id}`;
    const coverage = `${setPath}/coverage`;
    assert.equal(set.adopted_on, setInput.adopted_on);
    assert.equal(set.status, "draft");
    assert.equal("source_url" in set, false);
    assert.equal("retired_at" in set, false);
    await api("supt1", "POST", sets, 409, setInput);
    await api("supt1", "GET", `${sets}/bad`, 400);
    await api("supt1", "POST", `${setPath}/publish`, 409);
    const publishSql = "UPDATE state_standard_sets SET status = 'published' WHERE id = $1";
    await assert.rejects(sql("supt1", publishSql, [set.id]), { code: "23514" });
    await api("supt1", "GET", coverage, 404);
    const standards = await api("supt1", "POST", `${setPath}/standards`, 201, {
      standards: [standardInput, { ...standardInput, code: "3.B" }]
    });
    const a = standards.find(s => s.code === "3.A");
    const b = standards.find(s => s.code === "3.B");
    const proposal = { learning_standard_id: localStandard, state_standard_id: a.id, relation: "exact" };
    const proposalSql = `INSERT INTO standard_mappings (district_id,learning_standard_id,state_standard_id,relation,proposed_by)
      VALUES ($1,$2,$3,'exact',$4)`;
    const mappingParams = [ID.d1, localStandard, a.id, uid("supt1")];
    await api("supt1", "POST", mappings, 409, proposal);
    await assert.rejects(sql("supt1", proposalSql, mappingParams), { code: "23514" });

    for (const actor of ["pa", "pu", "chief"]) {
      await api(actor, "GET", sets, 403);
      await api(actor, "POST", sets, 403, setInput);
      assert.equal((await sql(actor, "SELECT id FROM state_standard_sets", [])).rowCount, 0);
      await assert.rejects(sql(actor, writeSet, [ID.d1, "2025-01-01", uid(actor)]), { code: "42501" });
    }
    assert.equal((await api("p2", "GET", setPath, 200)).standards.length, 2);
    await api("p2", "POST", `${setPath}/publish`, 403);
    assert.equal((await sql("p2", publishSql, [set.id])).rowCount, 0);
    await assert.rejects(sql("p2", writeSet, [ID.d1, "2025-01-01", uid("p2")], { role: "superintendent" }), { code: "42501" });
    await api("supt2", "GET", setPath, 404);
    assert.deepEqual(await api("supt2", "GET", sets, 200), []);
    assert.equal((await sql("supt1", "SELECT id FROM state_standard_sets", [], { district: ID.d2 })).rowCount, 0);
    const csrf = await fetch(server.base + `${setPath}/publish`, { method: "POST", headers: { cookie: sessions.supt1.cookie } });
    assert.equal(csrf.status, 403);
    assert.equal((await csrf.json()).error, "csrf_validation_failed");
    await api("supt1", "POST", `${setPath}/publish`, 200);
    await api("supt1", "POST", `${setPath}/standards`, 409, { standards: [{ ...standardInput, code: "3.C" }] });
    await assert.rejects(sql("supt1", `INSERT INTO state_standards (district_id,set_id,code,grade_level,description)
      VALUES ($1,$2,'3.C','3','Pending')`, [ID.d1, set.id]), { code: "23514" });
    await assert.rejects(sql("supt1", "UPDATE state_standard_sets SET title = 'Changed' WHERE id = $1", [set.id]), { code: "42501" });
    await assert.rejects(sql("supt1", "DELETE FROM state_standard_sets WHERE id = $1", [set.id]), { code: "42501" });

    await api("supt1", "POST", mappings, 404, { ...proposal, learning_standard_id: foreignStandard });
    await api("supt2", "POST", mappings, 404, { ...proposal, learning_standard_id: foreignStandard });
    await assert.rejects(sql("supt1", proposalSql, [ID.d1, foreignStandard, a.id, uid("supt1")]), { code: "23503" });
    await assert.rejects(sql("supt2", proposalSql, [ID.d2, foreignStandard, a.id, uid("supt2")]), { code: "23514" });
    await assert.rejects(sql("supt1", proposalSql, [ID.d1, localStandard, a.id, uid("supt1b")]), { code: "42501" });
    const mapping = await api("supt1", "POST", mappings, 201, { ...proposal, note: "Synthetic mapping note" });
    const mappingPath = `${mappings}/${mapping.id}`;
    await api("supt1", "POST", mappings, 409, proposal);
    await assert.rejects(sql("supt1", proposalSql, mappingParams), { code: "23505" });

    const approveSql = "UPDATE standard_mappings SET status = 'approved', approved_by = $2 WHERE id = $1";
    await api("supt1", "POST", `${mappingPath}/approve`, 403);
    await assert.rejects(sql("supt1", approveSql, [mapping.id, uid("supt1")]), { code: "23514" });
    await assert.rejects(sql("supt1", approveSql, [mapping.id, uid("supt1b")]), { code: "42501" });
    assert.equal((await sql("t1", approveSql, [mapping.id, uid("t1")])).rowCount, 0);
    assert.equal((await sql("supt2", approveSql, [mapping.id, uid("supt2")])).rowCount, 0);
    assert.equal((await api("t1", "GET", coverage, 200)).covered, 0);

    const approved = await api("supt1b", "POST", `${mappingPath}/approve`, 200);
    assert.equal(approved.approved_by, uid("supt1b"));
    assert.ok(approved.approved_at >= approved.proposed_at);
    await assert.rejects(sql("supt1b", approveSql, [mapping.id, uid("supt1b")]), { code: "23514" });
    await assert.rejects(sql("supt1b", "UPDATE standard_mappings SET note = 'Changed' WHERE id = $1", [mapping.id]), { code: "42501" });
    const pending = await api("supt1", "POST", mappings, 201, { ...proposal, state_standard_id: b.id });
    assert.equal("note" in pending, false);
    assert.equal("approved_at" in pending, false);
    // Readers see every mapping to the set, so a second leader can find the proposal to approve.
    const listed = await api("t1", "GET", `${setPath}/mappings`, 200);
    assert.deepEqual(listed.map(m => [m.id, m.status]), [[mapping.id, "approved"], [pending.id, "proposed"]]);
    await api("supt2", "GET", `${setPath}/mappings`, 404);
    for (const actor of ["pa", "pu", "chief"]) await api(actor, "GET", `${setPath}/mappings`, 403);
    const report = await api("t1", "GET", coverage, 200);
    assert.deepEqual([report.covered, report.uncovered], [1, 1]);
    assert.deepEqual(report.standards.map(s => s.mappings.map(m => m.id)), [[mapping.id], []]);
    assert.equal("retired_at" in report.standards[0].mappings[0], false);
    await api("supt2", "GET", coverage, 404);
    const retired = await api("supt1", "POST", `${mappingPath}/retire`, 200, { retire_reason: "Superseded" });
    assert.equal(retired.approved_by, approved.approved_by);
    assert.ok(retired.retired_at >= approved.approved_at);
    const empty = await api("t1", "GET", coverage, 200);
    assert.deepEqual([empty.covered, empty.uncovered], [0, 2]);
    await api("supt1", "POST", mappings, 201, proposal);

    await api("supt1", "POST", `${setPath}/retire`, 200, { retire_reason: "New version" });
    await api("t1", "GET", coverage, 404);
    await api("supt1", "POST", mappings, 409, proposal);
    await api("supt1b", "POST", `${mappings}/${pending.id}/approve`, 409);
    await assert.rejects(sql("supt1", proposalSql, mappingParams), { code: "23514" });
    await assert.rejects(sql("supt1b", approveSql, [pending.id, uid("supt1b")]), { code: "23514" });
    await api("supt1", "POST", `${mappings}/${pending.id}/retire`, 200, { retire_reason: "Set retired" });

    const { rows: events } = await admin.query(`SELECT resource_id, detail FROM audit_events
      WHERE resource_type IN ('state_standard_set','standard_mapping')`);
    assert.ok(events.length > 0);
    assert.ok(events.every(e => e.resource_id && e.detail === null));
  });

  it("limits requests per account with fresh actors", async () => {
    for (let i = 0; i < 60; i++) await api("p1", "GET", sets, 200);
    await api("p1", "GET", sets, 429);
    await api("vp1", "GET", sets, 200);

    for (let i = 0; i < 30; i++) await api("p1", "POST", sets, 403, setInput);
    await api("p1", "POST", sets, 429, setInput);
    await api("vp1", "POST", sets, 403, setInput);
  });
});
