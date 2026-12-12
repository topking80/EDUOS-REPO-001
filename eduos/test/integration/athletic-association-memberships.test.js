import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const path = "/api/athletics/association-memberships";
const evidence = { approvalEvidence: "Board minutes 42" };
const reason = { reason: "School ended its affiliation" };
const table = "school_association_memberships";
const approveSql = `UPDATE ${table} SET status='active', approved_by=$2, approval_evidence=$3 WHERE id=$1`;
const withdrawSql = `UPDATE ${table} SET status='withdrawn', withdrawn_by=$2, withdraw_reason=$3 WHERE id=$1`;

describe("ATH-03 school association memberships", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, request, id;
  const sessions = {};
  const as = name => client(server.base, sessions[name]);
  const post = (name, body = request) => as(name)("POST", path, body);
  const get = (name, school = ID.s1) => as(name)("GET", `${path}?schoolId=${school}`);
  const approve = (name, id, body = evidence) => as(name)("POST", `${path}/${id}/approve`, body);
  const withdraw = (name, id, body = reason) => as(name)("POST", `${path}/${id}/withdraw`, body);
  const uid = name => USERS[name][0];

  async function sql(name, text, params, { role, isolation = "READ COMMITTED" } = {}) {
    const [district, school, defaultRole] = USERS[name][3][0];
    await runtime.query(`BEGIN ISOLATION LEVEL ${isolation}`);
    try {
      return await inContext(district, school, role || defaultRole, name, text, params);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  async function create(body = request, name = "vp1") {
    const r = await post(name, body);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data;
  }

  async function inContext(district, school, role, name, text, params) {
    await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true),
      set_config('app.role',$3,true), set_config('app.user_id',$4,true)`,
    [ID[district], school ? ID[school] : "", role, uid(name)]);
    return runtime.query(text, params);
  }

  function insert(name, { school = ID.s1, by = uid(name), status = "requested",
    scope = request.activityScope, district = ID.d1 } = {}) {
    return sql(name, `INSERT INTO ${table}
      (district_id,school_id,association_ref,association_name,activity_scope,effective_from,effective_to,requested_by,status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [district, school, request.associationRef, request.associationName, scope, request.effectiveFrom, request.effectiveTo, by, status]);
  }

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
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["vp1", "p1", "p2", "t1", "pa", "pu", "supt1", "supt2"]) {
      sessions[name] = await login(server.base, idp, name, { email_verified: true });
      assert.equal(sessions[name].status, 303);
    }
    for (const [principal, school, director] of [["p1", ID.s1, "vp1"], ["p2", ID.s2, "p2"]]) {
      const r = await as(principal)("POST", `/api/schools/${school}/athletic-directors`, { userId: uid(director) });
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    const sport = await as("p1")("POST", "/api/activities", { kind: "sport", title: "Basketball", status: "published" });
    assert.equal(sport.status, 201, JSON.stringify(sport.body));
    request = { schoolId: ID.s1, associationRef: "us-tx-uil", associationName: "University Interscholastic League",
      activityScope: [sport.body.data.id], effectiveFrom: "2020-01-01", effectiveTo: "2099-06-30", membershipClass: null };
  });

  after(async () => {
    await server?.stop();
    await runtime?.end();
    await admin?.end();
    await idp?.close();
    await db?.drop();
  });

  it("validates and authorizes requests, recording only IDs in the audit", async () => {
    for (const [name, status] of [["p1", 403], ["t1", 403], ["pa", 403], ["pu", 403], ["p2", 404], ["supt2", 404]]) {
      assert.equal((await post(name)).status, status, name);
      await assert.rejects(insert(name), { code: "42501" });
    }
    assert.equal((await post("vp1", { ...request, effectiveTo: "2019-01-01" })).status, 400);
    assert.equal((await post("vp1", { ...request, activityScope: [randomUUID()] })).status, 400);
    await assert.rejects(insert("vp1", { scope: [randomUUID()] }), { code: "23514", constraint: "membership_activity_scope" });
    await assert.rejects(insert("vp1", { district: ID.d2, scope: [] }), { code: "42501" });
    await assert.rejects(insert("vp1", { by: uid("p1") }), { code: "42501" });
    await assert.rejects(insert("vp1", { status: "active" }), { code: "42501" });
    const csrf = await fetch(server.base + path, { method: "POST", headers: { cookie: sessions.vp1.cookie,
      "content-type": "application/json" }, body: JSON.stringify(request) });
    assert.equal(csrf.status, 403);
    const m = await create();
    id = m.id;
    assert.equal(m.status, "requested");
    assert.equal(m.requestedBy, uid("vp1"));
    assert.equal(m.effectiveTo, request.effectiveTo);
    assert.ok(!Object.hasOwn(m, "membershipClass"));
    const audited = await admin.query("SELECT action,detail FROM audit_events WHERE resource_id=$1", [id]);
    assert.deepEqual(audited.rows, [{ action: "request", detail: null }]);
  });

  it("lists history only to the director, school principal and district superintendent", async () => {
    for (const name of ["vp1", "p1", "supt1"]) {
      const r = await get(name);
      assert.equal(r.status, 200, name);
      assert.deepEqual(r.body.data.map(row => row.id), [id]);
    }
    for (const [name, status] of [["t1", 403], ["pa", 403], ["pu", 403], ["p2", 404], ["supt2", 404]]) {
      assert.equal((await get(name)).status, status, name);
      assert.equal((await sql(name, `SELECT id FROM ${table} WHERE id=$1`, [id])).rowCount, 0, name);
    }
  });

  it("restricts approval and withdrawal to authorized actors and records lifecycle evidence", async () => {
    for (const [name, approveStatus, withdrawStatus] of [
      ["vp1", 403, null], ["p1", 403, 403], ["t1", 404, 404], ["pa", 404, 404],
      ["pu", 404, 404], ["p2", 404, 404], ["supt2", 404, 404],
    ]) {
      assert.equal((await approve(name, id)).status, approveStatus, name);
      if (withdrawStatus) assert.equal((await withdraw(name, id)).status, withdrawStatus, name);
      const params = [id, uid(name), evidence.approvalEvidence];
      if (name === "vp1") await assert.rejects(sql(name, approveSql, params), { code: "42501" });
      else assert.equal((await sql(name, approveSql, params)).rowCount, 0, name);
      if (withdrawStatus) assert.equal((await sql(name, withdrawSql, [id, uid(name), reason.reason])).rowCount, 0, name);
    }
    await assert.rejects(sql("vp1", approveSql, [id, uid("vp1"), evidence.approvalEvidence],
      { role: "superintendent" }), { code: "23514" });
    await assert.rejects(sql("supt1", approveSql, [id, uid("p1"), evidence.approvalEvidence]), { code: "42501" });
    for (const invalidEvidence of [null, "\t \n"]) {
      await assert.rejects(sql("supt1", approveSql, [id, uid("supt1"), invalidEvidence]), { code: "23514" });
    }
    await assert.rejects(sql("vp1", approveSql.replace(" WHERE", ", withdrawn_by=$4 WHERE"),
      [id, uid("p1"), evidence.approvalEvidence, uid("vp1")]), { code: "42501" });
    await assert.rejects(sql("vp1", `UPDATE ${table} SET status='requested' WHERE id=$1`, [id]),
      { code: "23514", message: "invalid membership transition" });
    assert.equal((await approve("supt1", id, {})).status, 400);
    assert.equal((await approve("supt1", id, { approvalEvidence: "🏀X" })).status, 400);
    assert.equal((await approve("supt1", id, { ...evidence, status: "active" })).status, 400);
    const r = await approve("supt1", id);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.status, "active");
    assert.equal(r.body.data.approvalEvidence, evidence.approvalEvidence);
    assert.equal(r.body.data.approvedBy, uid("supt1"));
    assert.equal((await approve("supt1", id)).status, 409);
    assert.equal((await withdraw("vp1", id, {})).status, 400);
    await assert.rejects(sql("vp1", withdrawSql, [id, uid("p1"), reason.reason]), { code: "42501" });
    await assert.rejects(sql("supt1", withdrawSql, [id, uid("p1"), reason.reason]), { code: "42501" });
    for (const invalidReason of [null, "\t \n"]) {
      await assert.rejects(sql("vp1", withdrawSql, [id, uid("vp1"), invalidReason]), { code: "23514" });
    }
    const withdrawn = await withdraw("vp1", id);
    assert.equal(withdrawn.status, 200, JSON.stringify(withdrawn.body));
    assert.equal(withdrawn.body.data.status, "withdrawn");
    assert.equal(withdrawn.body.data.withdrawReason, reason.reason);
    assert.equal(withdrawn.body.data.approvalEvidence, evidence.approvalEvidence);
    assert.equal((await get("p1")).body.data[0].status, "withdrawn");
    await assert.rejects(sql("supt1", withdrawSql, [id, uid("supt1"), reason.reason]), { code: "23514" });
    await assert.rejects(sql("supt1", `DELETE FROM ${table} WHERE id=$1`, [id]), { code: "42501" });
  });

  it("refuses expired approval in the API and in SQL", async () => {
    const expired = await create({ ...request, effectiveTo: "2020-06-30" });
    const r = await approve("supt1", expired.id);
    assert.equal(r.status, 400);
    assert.equal(r.body.error, "membership_expired");
    await assert.rejects(sql("supt1", approveSql, [expired.id, uid("supt1"), evidence.approvalEvidence]),
      { code: "23514", constraint: "membership_expired" });
    const withdrawn = await withdraw("supt1", expired.id);
    assert.equal(withdrawn.status, 200);
    assert.ok(!Object.hasOwn(withdrawn.body.data, "approvedAt"));
    const { rows: [{ today }] } = await admin.query("SELECT current_date::text AS today");
    const endingToday = await create({ ...request, associationRef: "us-fl-fhsaa", effectiveFrom: today, effectiveTo: today });
    assert.equal((await approve("supt1", endingToday.id)).status, 200);
  });

  it("keeps original terms and approval immutable", async () => {
    const m = await create({ ...request, associationRef: "us-ca-cif" });
    await assert.rejects(sql("supt1", `UPDATE ${table} SET effective_to='2100-01-01' WHERE id=$1`, [m.id]), { code: "42501" });
    // Exercise the trigger independently of the narrower runtime column grant.
    try {
      await admin.query(`GRANT UPDATE (effective_to) ON ${table} TO "${db.names.app}"`);
      await assert.rejects(sql("supt1", approveSql.replace(" WHERE", ", effective_to='2100-01-01' WHERE"),
        [m.id, uid("supt1"), evidence.approvalEvidence]), { code: "23514" });
    } finally {
      await admin.query(`REVOKE UPDATE (effective_to) ON ${table} FROM "${db.names.app}"`);
    }
    assert.equal((await approve("supt1", m.id)).status, 200);
    await assert.rejects(sql("supt1", withdrawSql.replace(" WHERE", ", approval_evidence='Edited minutes' WHERE"),
      [m.id, uid("supt1"), reason.reason]), { code: "23514" });
    await assert.rejects(sql("supt1", approveSql, [m.id, uid("supt1"), "Edited minutes"]), { code: "23514" });
  });

  it("serializes overlapping approvals and allows disjoint scopes or dates", async () => {
    const a = await create();
    const b = await create({ ...request, effectiveFrom: request.effectiveTo, effectiveTo: "2100-06-30" });
    await assert.rejects(sql("supt1", approveSql, [a.id, uid("supt1"), evidence.approvalEvidence],
      { isolation: "REPEATABLE READ" }), { code: "25000" });
    await runtime.query("BEGIN");
    let second, waiting = false;
    try {
      const first = await inContext("d1", null, "superintendent", "supt1", approveSql,
        [a.id, uid("supt1"), evidence.approvalEvidence]);
      assert.equal(first.rowCount, 1);
      let finished = false;
      second = approve("supt1", b.id).finally(() => { finished = true; });
      for (let attempt = 0; attempt < 250 && !finished; attempt++) {
        const { rows: [lock] } = await admin.query(`SELECT EXISTS (
          SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted
            AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
        ) AS waiting`);
        waiting = lock.waiting;
        if (waiting) break;
        await setTimeout(20);
      }
      await runtime.query("COMMIT");
    } catch (error) {
      await runtime.query("ROLLBACK");
      throw error;
    }
    const overlap = await second;
    assert.ok(waiting, "the second approval waits for the first transaction");
    assert.equal(overlap.status, 409, JSON.stringify(overlap.body));
    assert.equal(overlap.body.error, "membership_overlap");
    await assert.rejects(sql("supt1", approveSql, [b.id, uid("supt1"), evidence.approvalEvidence]), { code: "23P01" });
    const next = await create({ ...request, effectiveFrom: "2101-01-01", effectiveTo: "2101-06-30" });
    assert.equal((await approve("supt1", next.id)).status, 200);
    const between = await create({ ...request, effectiveFrom: "2100-01-01", effectiveTo: "2100-06-30" });
    assert.equal((await approve("supt1", between.id)).status, 200);
    const touching = await create({ ...request, effectiveFrom: "2100-07-01", effectiveTo: next.effectiveFrom });
    assert.equal((await approve("supt1", touching.id)).status, 409);
    const otherSport = await as("p1")("POST", "/api/activities", { kind: "sport", title: "Soccer", status: "published" });
    assert.equal(otherSport.status, 201);
    const disjoint = await create({ ...request, activityScope: [otherSport.body.data.id] });
    assert.equal((await approve("supt1", disjoint.id)).status, 200);

    // The prior membership keeps its school even if the district reassigns the team.
    await admin.query("UPDATE school_activities SET school_id=$1 WHERE id=$2", [ID.s2, request.activityScope[0]]);
    try {
      const differentSchool = await create({ ...request, schoolId: ID.s2 }, "p2");
      assert.equal((await approve("supt1", differentSchool.id)).status, 200);
    } finally {
      await admin.query("UPDATE school_activities SET school_id=$1 WHERE id=$2", [ID.s1, request.activityScope[0]]);
    }
  });

  it("refuses the requester even after switching to superintendent", async () => {
    const pending = await create();
    const { rows: [membership] } = await admin.query(`INSERT INTO memberships (user_id,district_id,role,is_default)
      VALUES ($1,$2,'superintendent',false) RETURNING id`, [uid("vp1"), ID.d1]);
    const switched = await as("vp1")("POST", "/api/session/membership", { membershipId: membership.id });
    assert.equal(switched.status, 200, JSON.stringify(switched.body));
    sessions.vp1 = { cookie: switched.headers.getSetCookie()[0].split(";")[0], csrf: switched.body.csrfToken };
    const r = await approve("vp1", pending.id);
    assert.equal(r.status, 403);
    assert.equal((await get("vp1")).status, 200);
    const notes = await admin.query(`SELECT DISTINCT action, detail FROM audit_events
      WHERE resource_type='school_association_membership' ORDER BY action`);
    assert.deepEqual(notes.rows, ["approve", "request", "withdraw"].map(action => ({ action, detail: null })));
  });
});
