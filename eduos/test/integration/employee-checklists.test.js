// OPS-03 acceptance: staff onboarding and offboarding checklists. The people who
// review a staff account open a checklist with the kind's fixed items, tick each
// once, and close it when all are done. The two access items must agree with the
// account; other schools, roles and oneself are refused, in the API and (db/262)
// on direct SQL as the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const IT = "a0000000-0000-4000-8000-0000000007a1";
const T2 = "a0000000-0000-4000-8000-0000000007a2"; // teacher at school 2

describe("OPS-03 employee checklists", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {};
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school, membershipRole], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),
        set_config('app.school_id',$4,true),set_config('app.membership_role',$5,true)`, [ID.d1, user, role, school ?? "", membershipRole ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], T1 = ["teacher", USERS.t1[0], ID.s1];
  const open = (who, userId, kind) => as(who)("POST", "/api/employee-checklists", { userId, kind });
  const tick = (who, id, key) => as(who)("POST", `/api/employee-checklists/${id}/items/${key}/done`, {});
  const close = (who, id) => as(who)("POST", `/api/employee-checklists/${id}/close`, {});
  const ON = ["identity_verified", "background_check_on_file", "role_and_school_confirmed", "access_granted", "training_assigned", "equipment_issued"];
  const OFF = ["duties_reassigned", "equipment_returned", "records_reviewed", "access_removed"];
  let onId, offId;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, school, role] of [[IT, "check-it", null, "it_admin"], [T2, "check-t2", ID.s2, "teacher"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,$3,$4,$5,'active')", [id, idp.issuer, sub, `Staff ${sub}`, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [id, ID.d1, school, role]);
    }
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "pa", "supt1", "vp1"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    sessions.it = await login(server.base, idp, "check-it", { email_verified: true, email: "check-it@test.invalid" });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("opens a checklist with the kind's fixed items, for an account the caller manages", async () => {
    const made = await open("p1", USERS.t1[0], "onboarding");
    assert.equal(made.status, 201, JSON.stringify(made.body));
    onId = made.body.data.id;
    assert.deepEqual(made.body.data.items.map(i => i.key), ON);
    assert.equal((await open("p1", USERS.t1[0], "onboarding")).body.error, "checklist_exists", "one open checklist per kind");
    assert.equal((await open("p1", USERS.p1[0], "offboarding")).body.error, "checklist_refused", "never for oneself");
    assert.equal((await open("p1", T2, "onboarding")).body.error, "checklist_refused", "another school's staff");
    assert.equal((await open("p2", USERS.t1[0], "onboarding")).body.error, "checklist_refused", "another school's principal");
    assert.equal((await open("p1", USERS.pa[0], "onboarding")).body.error, "checklist_refused", "a family account");
    assert.equal((await open("p1", USERS.supt1[0], "onboarding")).body.error, "checklist_refused", "district leadership");
    assert.equal((await open("vp1", USERS.t1[0], "offboarding")).body.error, "checklist_refused", "a vice principal does not review accounts");
    assert.equal((await open("it", USERS.supt1[0], "onboarding")).body.error, "checklist_refused", "the IT administrator, below district leadership only");
    assert.equal((await open("it", T2, "onboarding")).status, 201, "the district reaches any school's staff");
    for (const who of ["t1", "pa"]) assert.equal((await open(who, USERS.t1[0], "offboarding")).status, 403, who);
    for (const bad of [{}, { userId: USERS.t1[0] }, { userId: "x", kind: "onboarding" }, { userId: USERS.t1[0], kind: "firing" }, { userId: USERS.t1[0], kind: "offboarding", x: 1 }])
      assert.equal((await as("p1")("POST", "/api/employee-checklists", bad)).status, 400, JSON.stringify(bad));
    const off = await open("p1", USERS.t1[0], "offboarding");
    assert.equal(off.status, 201); offId = off.body.data.id;
    assert.deepEqual(off.body.data.items.map(i => i.key), OFF);
  });

  it("ticks each item once; the two access items must agree with the account", async () => {
    assert.equal((await tick("p1", onId, "identity_verified")).status, 200);
    assert.equal((await tick("p1", onId, "identity_verified")).status, 404, "once");
    assert.equal((await tick("p1", onId, "no_such_item")).status, 404);
    assert.equal((await tick("p1", onId, "Bad Key")).status, 400);
    assert.equal((await as("p1")("POST", `/api/employee-checklists/${onId}/items/identity_verified/done`, { x: 1 })).status, 400);
    for (const who of ["t1", "pa"]) assert.equal((await tick(who, onId, "background_check_on_file")).status, 403, who);
    assert.equal((await tick("p2", onId, "background_check_on_file")).status, 404, "another school cannot see it");
    const done = (await admin.query("SELECT done_by FROM employee_checklist_items WHERE checklist_id=$1 AND item_key='identity_verified'", [onId])).rows[0].done_by;
    assert.equal(done, USERS.p1[0], "who comes from the session");
    // Access items against the real account.
    assert.equal((await tick("p1", offId, "access_removed")).body.error, "checklist_refused", "still has access");
    assert.equal((await close("p1", onId)).body.error, "checklist_refused", "items left");
    for (const k of ON.filter(k => k !== "identity_verified")) assert.equal((await tick("p1", onId, k)).status, 200, k);
    assert.equal((await close("p2", onId)).status, 404);
    assert.equal((await close("t1", onId)).status, 403);
    assert.equal((await close("p1", onId)).status, 200);
    assert.equal((await close("p1", onId)).status, 404, "once");
    for (const k of OFF.filter(k => k !== "access_removed")) assert.equal((await tick("p1", offId, k)).status, 200, k);
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [USERS.t1[0]]);
    assert.equal((await tick("p1", offId, "access_removed")).status, 200, "the account has no access now");
    assert.equal((await close("p1", offId)).status, 200);
    // "access granted" cannot be ticked for an account with no access.
    await admin.query("UPDATE employee_checklists SET closed_at=NULL, closed_by=NULL WHERE id=$1", [onId]);
    await admin.query("UPDATE employee_checklist_items SET done_at=NULL, done_by=NULL WHERE checklist_id=$1 AND item_key='access_granted'", [onId]);
    assert.equal((await tick("p1", onId, "access_granted")).body.error, "checklist_refused", "no active access");
    await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1", [USERS.t1[0]]);
  });

  it("is read by the district and the school's principal only; direct SQL agrees; the log holds ids and counts", async () => {
    const list = async who => (await as(who)("GET", "/api/employee-checklists")).body.data;
    assert.deepEqual((await list("p1")).map(l => l.userId).sort(), [USERS.t1[0], USERS.t1[0]]);
    assert.deepEqual((await list("p2")).map(l => l.userId), [T2], "another school sees only its own staff's");
    assert.ok((await list("supt1")).some(l => l.userId === T2), "the district sees every school");
    assert.equal((await as("p1")("GET", "/api/employee-checklists?open=true")).body.data.length, 1, "only the reopened one is open");
    assert.equal((await as("p1")("GET", `/api/employee-checklists?userId=${T2}`)).body.data.length, 0, "not another school's");
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("GET", "/api/employee-checklists")).status, 403, who);
    assert.equal((await as("p1")("GET", "/api/employee-checklists?x=1")).status, 400);
    assert.equal((await asRole(T1, "SELECT 1 FROM employee_checklists")).rowCount, 0);
    assert.equal((await asRole(T1, "SELECT 1 FROM employee_checklist_items")).rowCount, 0);
    assert.equal((await asRole(["principal", USERS.p2[0], ID.s2], "SELECT 1 FROM employee_checklists WHERE user_id=$1", [USERS.t1[0]])).rowCount, 0, "another school's principal");
    assert.equal((await asRole(P1, "SELECT 1 FROM employee_checklists")).rowCount, 2);
    await assert.rejects(asRole(P1, "DELETE FROM employee_checklists"), e => e.code === "42501");
    await assert.rejects(asRole(P1, "UPDATE employee_checklist_items SET done_by=$1", [USERS.t1[0]]), e => e.code === "42501", "who is never set by the caller");
    await assert.rejects(asRole(P1, "INSERT INTO employee_checklists(district_id,user_id,kind,opened_by) VALUES($1,$2,'onboarding',$3)", [ID.d1, T2, USERS.p1[0]]), e => e.code === "23514", "another school's staff, direct");
    await assert.rejects(asRole(T1, "INSERT INTO employee_checklists(district_id,user_id,kind,opened_by) VALUES($1,$2,'onboarding',$3)", [ID.d1, USERS.t1[0], USERS.t1[0]]), e => e.code === "23514" || e.code === "42501", "a teacher opens none");
    await assert.rejects(asRole(P1, "UPDATE employee_checklists SET closed_at=now() WHERE kind='onboarding' AND closed_at IS NULL"), e => e.code === "23514", "items left, direct");
    assert.equal((await list("vp1")).length, 0, "a vice principal reads none");
    // Direct SQL: the guards hold without the API.
    await assert.rejects(asRole(P1, "UPDATE employee_checklists SET closed_at=now() WHERE id=$1", [offId]), e => e.code === "23514", "a closed checklist stays closed");
    await assert.rejects(asRole(P1, "UPDATE employee_checklist_items SET done_at=now() WHERE checklist_id=$1 AND item_key='identity_verified'", [onId]), e => e.code === "23514", "an item is ticked once");
    await assert.rejects(asRole(P1, "INSERT INTO employee_checklist_items(district_id,checklist_id,item_key) VALUES($1,$2,'made_up')", [ID.d1, onId]), e => e.code === "23514", "only the kind's items");
    // A person who is also a parent: family access does not count as staff access.
    const tp = (await open("supt1", USERS.tp[0], "offboarding")).body.data.id;
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1 AND role='teacher'", [USERS.tp[0]]);
    assert.equal((await tick("supt1", tp, "access_removed")).status, 200, "the parent membership is not staff access");
    const logged = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='employee_checklist'")).rows;
    assert.ok(logged.length > 5 && logged.every(l => l.detail === null || /^(kind=\w+;items=\d+|count=\d+|item=\w+)$/.test(l.detail)), JSON.stringify(logged));
  });
});
