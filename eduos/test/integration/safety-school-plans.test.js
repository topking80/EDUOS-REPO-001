// SAFE-10 slices 2 and 3 acceptance: a school's leaders publish emergency response plans as
// versions that are never changed; leaders and the school's teachers read them; families,
// pupils and other schools' staff do not; a plan can't name a student. A version is approved
// only by a leader of its school other than its author, only while it is the newest, and
// once. The rules hold on direct SQL as the runtime role (db/269, db/274).
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("SAFE-10 school emergency plans", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, firstName;
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school, district = ID.d1], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [district, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], P2 = ["principal", USERS.p2[0], ID.s2], T1 = ["teacher", USERS.t1[0], ID.s1], T_S2 = ["teacher", USERS.t1[0], ID.s2], PA = ["parent", USERS.pa[0], ID.s1], PU = ["pupil", USERS.pu[0], ID.s1];
  // A vice principal's session runs as the principal role (authorityRole in src/auth.js).
  const VP1 = ["principal", USERS.vp1[0], ID.s1];
  const code = c => e => e.code === c;
  const INSERT = "INSERT INTO safety_school_plans(district_id,school_id,kind,title,body) VALUES($1,$2,$3,$4,$5) RETURNING version, created_by";
  const publish = (who, extra = {}) => as(who)("POST", "/api/safety/plans", { kind: "lockdown", title: "Lockdown", body: "Lock the door and turn off the lights.", ...extra });

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "supt1", "supt2", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    firstName = (await admin.query("SELECT display_name FROM students WHERE school_id=$1 AND length(split_part(display_name,' ',1))>=3 LIMIT 1", [ID.s1])).rows[0].display_name.split(" ")[0];
  });
  afterEach(async () => { await admin.query("BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM safety_school_plan_approvals; DELETE FROM safety_school_plan_approvals; DELETE FROM safety_school_plans; COMMIT"); });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("leaders publish versions; the plan in force is the latest; leaders and teachers read, families and pupils do not", async () => {
    const v1 = await publish("p1"), v2 = await publish("vp1", { title: "Lockdown, revised", body: "Updated procedure." });
    assert.deepEqual([v1.status, v1.body.data?.version, v2.status, v2.body.data?.version], [201, 1, 201, 2], JSON.stringify([v1.body, v2.body]));
    await publish("p1", { kind: "evacuate", title: "Evacuate", body: "Walk to the field." });
    const inForce = await as("t1")("GET", "/api/safety/plans");
    assert.deepEqual(inForce.body.data.map(p => [p.kind, p.version]), [["evacuate", 1], ["lockdown", 2]]);
    const history = await as("p1")("GET", "/api/safety/plans?kind=lockdown");
    assert.deepEqual(history.body.data.map(p => p.version), [2, 1]);
    const row = (await admin.query("SELECT created_by,school_id FROM safety_school_plans WHERE id=$1", [v1.body.data.id])).rows[0];
    assert.deepEqual([row.created_by, row.school_id], [USERS.p1[0], ID.s1], "the database set who and the school");
    for (const who of ["pa", "pu"]) assert.equal((await as(who)("GET", "/api/safety/plans")).status, 403, who);
    for (const who of ["t1", "pa", "pu"]) assert.equal((await publish(who)).status, 403, `${who} cannot publish`);
    assert.equal((await as("p2")("GET", "/api/safety/plans")).body.data.length, 0, "another school's principal sees none of S1's plans");
    // The superintendent names the school.
    const s = await publish("supt1", { schoolId: ID.s2 });
    assert.equal(s.status, 201, JSON.stringify(s.body));
    assert.equal((await as("p2")("GET", "/api/safety/plans")).body.data.length, 1);
    assert.equal((await as("supt1")("GET", "/api/safety/plans")).status, 400, "the superintendent must name a school");
    const own = await as("p1")("GET", `/api/safety/plans?schoolId=${ID.s2}`);
    assert.ok(own.body.data.length === 2 && own.body.data.every(p => p.schoolId === ID.s1), "a principal's read is always their own school");
    assert.equal((await as("supt1")("GET", `/api/safety/plans?schoolId=${ID.s1}`)).body.data.length, 2);
    const audits = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='safety_plan'")).rows;
    assert.ok(audits.length >= 5 && audits.every(a => !/door|lights|field/.test(String(a.detail ?? ""))), "audit events carry kind, version and counts only");
  });

  it("refuses bad input and a plan that names a student", async () => {
    for (const bad of [{ kind: "fire" }, { title: " " }, { title: "x".repeat(121) }, { body: "" }, { body: "x".repeat(8001) }, { extra: 1 }, { schoolId: ID.s2 }, { kind: undefined }])
      assert.equal((await publish("p1", bad)).status, 400, JSON.stringify(bad));
    assert.equal((await publish("supt1", { schoolId: "not-an-id" })).status, 400);
    assert.equal((await publish("supt1", { schoolId: "51000000-0000-4000-8000-0000000000ff" })).status, 404);
    const named = await publish("p1", { body: `Walk ${firstName} to the office.` });
    assert.deepEqual([named.status, named.body.error], [400, "plan_refused"]);
    assert.equal((await as("p1")("GET", "/api/safety/plans?kind=fire")).status, 400);
    assert.equal(+(await admin.query("SELECT count(*) FROM safety_school_plans")).rows[0].count, 0);
  });

  it("requires an independent leader to approve the current version and reports status", async () => {
    const v1 = await publish("p1");
    const path = `/api/safety/plans/${v1.body.data.id}/approve`;
    assert.equal((await as("p1")("POST", path, {})).status, 403, "author cannot approve their plan");
    assert.equal((await as("vp1")("POST", path, { unexpected: true })).status, 400, "body must be empty");
    const ok = await as("vp1")("POST", path);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.data.approvedBy, USERS.vp1[0]);
    assert.ok(ok.body.data.approvedAt);
    assert.equal((await as("supt1")("POST", path, {})).status, 409, "a plan has one approval");
    const visible = await as("t1")("GET", "/api/safety/plans?kind=lockdown");
    assert.equal(visible.body.data[0].approved, true);
    assert.equal(visible.body.data[0].approvedBy, USERS.vp1[0]);
    assert.ok(visible.body.data[0].approvedAt);
    assert.equal((await as("p2")("POST", path, {})).status, 404, "another school's leader cannot find it");
    assert.equal((await as("supt2")("POST", path, {})).status, 404, "another district's leader cannot find it");
    for (const who of ["t1", "pa", "pu"]) assert.equal((await as(who)("POST", path, {})).status, 403, who);
    const audits = (await admin.query("SELECT detail,resource_id FROM audit_events WHERE resource_type='safety_plan' AND action='approve'")).rows;
    assert.ok(audits.some(a => a.resource_id === v1.body.data.id && a.detail === "count=1"));
  });

  it("refuses approval of superseded plans in the API and for runtime SQL", async () => {
    const old = await publish("p1");
    await publish("vp1", { title: "Updated lockdown", body: "Use the revised procedure." });
    const path = `/api/safety/plans/${old.body.data.id}/approve`;
    assert.equal((await as("supt1")("POST", path, {})).status, 409);
    const insert = "INSERT INTO safety_school_plan_approvals(district_id,school_id,plan_id) VALUES($1,$2,$3)";
    await assert.rejects(() => asRole(VP1, insert, [ID.d1, ID.s1, old.body.data.id]), code("42501"));
  });

  it("the runtime role can do no more than the API (direct SQL)", async () => {
    const ins = (who, over = []) => asRole(who, INSERT, [ID.d1, ID.s1, "shelter", "Shelter", "Stay inside.", ...over]);
    for (const who of [T1, PA, PU, P2]) await assert.rejects(() => ins(who), code("42501"));
    const ok = await ins(P1);
    assert.deepEqual([ok.rows[0].version, ok.rows[0].created_by], [1, USERS.p1[0]]);
    await assert.rejects(() => asRole(P1, "INSERT INTO safety_school_plans(district_id,school_id,kind,title,body,version,created_by) VALUES($1,$2,'hold','t','b',9,$3)", [ID.d1, ID.s1, USERS.pa[0]]), code("42501"), "version and who aren't granted columns");
    await assert.rejects(() => asRole(P1, INSERT, [ID.d1, ID.s1, "hold", "Hold", `Keep ${firstName} in class.`]), code("23514"), "names a student");
    await assert.rejects(() => asRole(P1, INSERT, [ID.d1, ID.s1, "fire", "t", "b"]), code("23514"), "unknown kind");
    const id = (await admin.query("INSERT INTO safety_school_plans(district_id,school_id,kind,version,title,body,created_by) VALUES($1,$2,'hold',1,'Hold','Stay.',$3) RETURNING id", [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    const approvalInsert = "INSERT INTO safety_school_plan_approvals(district_id,school_id,plan_id) VALUES($1,$2,$3)";
    await assert.rejects(() => asRole(T1, approvalInsert, [ID.d1, ID.s1, id]), code("42501"), "teachers cannot approve");
    await assert.rejects(() => asRole(PA, approvalInsert, [ID.d1, ID.s1, id]), e => ["42501", "23503"].includes(e.code), "parents cannot approve");
    await assert.rejects(() => asRole(PU, approvalInsert, [ID.d1, ID.s1, id]), e => ["42501", "23503"].includes(e.code), "pupils cannot approve");
    await assert.rejects(() => asRole(P2, approvalInsert, [ID.d1, ID.s2, id]), e => ["42501", "23503"].includes(e.code), "other school cannot approve");
    await assert.rejects(() => asRole(["superintendent", USERS.supt2[0], null, ID.d2], approvalInsert, [ID.d2, ID.sd2, id]), e => ["42501", "23503"].includes(e.code), "other district cannot approve");
    await assert.rejects(() => asRole(P1, approvalInsert, [ID.d1, ID.s1, id]), code("42501"), "author cannot approve directly");
    const approved = await asRole(VP1, `${approvalInsert} RETURNING approved_by,approved_at`, [ID.d1, ID.s1, id]);
    assert.deepEqual([approved.rows[0].approved_by, approved.rows[0].approved_at instanceof Date], [USERS.vp1[0], true]);
    // asRole rolls back, so keep one approval for the checks that follow.
    await admin.query("INSERT INTO safety_school_plan_approvals(district_id,school_id,plan_id,approved_by) VALUES($1,$2,$3,$4)", [ID.d1, ID.s1, id, USERS.vp1[0]]);
    await assert.rejects(() => asRole(["superintendent", USERS.supt1[0], null], approvalInsert, [ID.d1, ID.s1, id]), code("23505"), "approval is unique");
    await assert.rejects(() => asRole(VP1, "INSERT INTO safety_school_plan_approvals(district_id,school_id,plan_id,approved_by) VALUES($1,$2,$3,$4)", [ID.d1, ID.s1, id, USERS.p2[0]]), code("42501"), "approver isn't a granted column");
    assert.equal((await asRole(T1, "SELECT 1 FROM safety_school_plan_approvals")).rowCount, 1, "a teacher of the school reads approvals");
    for (const who of [T_S2, P2, PA, PU]) assert.equal((await asRole(who, "SELECT 1 FROM safety_school_plan_approvals")).rowCount, 0, `${who[0]} reads no approvals`);
    await assert.rejects(() => asRole(P1, "UPDATE safety_school_plan_approvals SET school_id=$2 WHERE plan_id=$1", [id, ID.s2]), code("42501"));
    await assert.rejects(() => asRole(P1, "DELETE FROM safety_school_plan_approvals WHERE plan_id=$1", [id]), code("42501"));
    await assert.rejects(() => admin.query("UPDATE safety_school_plan_approvals SET school_id=$2 WHERE plan_id=$1", [id, ID.s2]), /append-only/);
    await assert.rejects(() => asRole(P1, "UPDATE safety_school_plans SET body='changed' WHERE id=$1", [id]), code("42501"));
    await assert.rejects(() => asRole(P1, "DELETE FROM safety_school_plans WHERE id=$1", [id]), code("42501"));
    await assert.rejects(() => admin.query("UPDATE safety_school_plans SET body='changed' WHERE id=$1", [id]), /append-only/, "even the owner path is append-only");
    assert.equal((await asRole(T1, "SELECT 1 FROM safety_school_plans")).rowCount, 1, "a teacher of the school reads it");
    for (const who of [T_S2, P2, PA, PU]) assert.equal((await asRole(who, "SELECT 1 FROM safety_school_plans")).rowCount, 0, who[0]);
    const supPlan = (await admin.query("INSERT INTO safety_school_plans(district_id,school_id,kind,version,title,body,created_by) VALUES($1,$2,'shelter',1,'Shelter','Stay inside.',$3) RETURNING id", [ID.d1, ID.s1, USERS.supt1[0]])).rows[0].id;
    await assert.rejects(() => asRole(["superintendent", USERS.supt1[0], null], approvalInsert, [ID.d1, ID.s1, supPlan]), code("42501"), "the superintendent cannot approve their own plan");
    assert.equal((await asRole(P1, approvalInsert, [ID.d1, ID.s1, supPlan])).rowCount, 1, "the school's principal approves the superintendent's plan");
  });
});
