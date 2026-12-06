// TRN-03 acceptance: only a transport manager puts a learner of the route's
// own school on an active route, at one of its stops, and only revokes; the
// database (db/231) refuses the same things when the runtime role writes directly.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DRIVER = "a0000000-0000-4000-8000-0000000003a1";
const DELETED = "b0000000-0000-4000-8000-0000000003d1";

describe("TRN-03 rider authorization", { skip }, () => {
  let db, idp, server, admin, appDb, sessions = {}, route, stop, otherRoute, otherStop, s2Route, s2Stop, n = 0;
  const as = name => client(server.base, sessions[name]);
  const assign = (name, routeId, body) => as(name)("POST", `/api/transport/routes/${routeId}/riders`, body);
  const revoke = (name, routeId, studentId) => as(name)("DELETE", `/api/transport/routes/${routeId}/riders/${studentId}`);
  const riders = async routeId => (await admin.query("SELECT student_id FROM transport_rider_assignments WHERE route_id=$1 AND revoked_at IS NULL ORDER BY student_id", [routeId])).rows.map(r => r.student_id);
  const newRoute = async (name, school) => {
    const r = await as(name)("POST", "/api/transport/routes", { name: `TRN-03 route ${++n}`, busLabel: "Bus 3", direction: "am", schoolId: school, stops: [{ name: "Oak Stop" }] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const st = (await admin.query("SELECT id FROM transport_stops WHERE route_id=$1", [r.body.data.id])).rows[0].id;
    return [r.body.data.id, st];
  };
  // Direct SQL as the runtime role, always rolled back.
  const asRole = async (role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.membership_role',$3,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const asP1 = (sql, params) => asRole("principal", USERS.p1[0], ID.s1, sql, params);
  const code = c => e => [c].flat().includes(e.code);
  const insertSql = "INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by) VALUES($1,$2,$3,$4,$5,$6)";

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'trn03-driver','Driver Three','trn03-driver@test.invalid')", [DRIVER, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [DRIVER, ID.d1, ID.s1]);
    await admin.query(`INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level,records_deleted_at)
      VALUES($1,$2,$3,'S1-TRN-DEL','Deleted T','3',now())`, [DELETED, ID.d1, ID.s1]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "vp1", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    sessions.driver = await login(server.base, idp, "trn03-driver", { email: "trn03-driver@test.invalid", email_verified: true });
    [route, stop] = await newRoute("p1");
    [otherRoute, otherStop] = await newRoute("p1");
    [s2Route, s2Stop] = await newRoute("p2");
  });
  afterEach(async () => { await admin.query("DELETE FROM transport_rider_assignments"); });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the principal, vice principal and superintendent assign and revoke at the route's school", async () => {
    assert.equal((await assign("p1", route, { studentId: ID.alice, stopId: stop })).status, 201);
    assert.equal((await assign("vp1", route, { studentId: ID.bob, stopId: stop })).status, 201);
    assert.deepEqual((await assign("supt1", route, { studentId: ID.alice, stopId: stop })).body.error, "already_assigned");
    assert.deepEqual(await riders(route), [ID.alice, ID.bob].sort());
    assert.equal((await revoke("supt1", route, ID.alice)).status, 200);
    assert.equal((await revoke("p1", route, ID.bob)).status, 200);
    assert.deepEqual(await riders(route), []);
    const audits = (await admin.query("SELECT action, detail FROM audit_events WHERE resource_type='transport_rider_assignment' ORDER BY occurred_at")).rows;
    assert.ok(audits.every(a => !/Alice|Bob/.test(a.detail ?? "")), "IDs only");
  });

  it("nobody else assigns or revokes: other roles, another school, another district, no CSRF", async () => {
    for (const name of ["t1", "pa", "pu", "driver"]) {
      assert.equal((await assign(name, route, { studentId: ID.alice, stopId: stop })).status, 403, name);
    }
    for (const name of ["p2", "supt2"]) {
      const r = await assign(name, route, { studentId: ID.alice, stopId: stop });
      assert.deepEqual([r.status, r.body.error], [404, "route_not_found"], name);
    }
    const noCsrf = await fetch(`${server.base}/api/transport/routes/${route}/riders`, { method: "POST", headers: { cookie: sessions.p1.cookie, "content-type": "application/json" }, body: JSON.stringify({ studentId: ID.alice, stopId: stop }) });
    assert.equal(noCsrf.status, 403);
    assert.deepEqual(await riders(route), []);
    assert.equal((await assign("p1", route, { studentId: ID.alice, stopId: stop })).status, 201);
    for (const name of ["t1", "pa", "pu", "driver"]) assert.equal((await revoke(name, route, ID.alice)).status, 403, name);
    for (const name of ["p2", "supt2"]) assert.equal((await revoke(name, route, ID.alice)).status, 404, name);
    assert.deepEqual(await riders(route), [ID.alice]);
  });

  it("only the route's own learners, stops and active routes; bad input is 400", async () => {
    const r1 = await assign("p1", route, { studentId: ID.carol, stopId: stop });
    assert.deepEqual([r1.status, r1.body.error], [404, "student_not_in_school"], "another school's learner");
    const r2 = await assign("p1", route, { studentId: DELETED, stopId: stop });
    assert.deepEqual([r2.status, r2.body.error], [404, "student_not_in_school"], "a deleted learner");
    const r3 = await assign("p1", route, { studentId: ID.alice, stopId: otherStop });
    assert.deepEqual([r3.status, r3.body.error], [400, "stop_not_on_route"]);
    const r4 = await assign("supt1", route, { studentId: ID.alice, stopId: s2Stop });
    assert.deepEqual([r4.status, r4.body.error], [400, "stop_not_on_route"]);
    for (const body of [{}, { studentId: ID.alice }, { studentId: "x", stopId: stop }, { studentId: ID.alice, stopId: 3 }])
      assert.deepEqual((await assign("p1", route, body)).body.error, "invalid_rider", JSON.stringify(body));
    await admin.query("UPDATE transport_routes SET status='retired' WHERE id=$1", [otherRoute]);
    assert.equal((await assign("p1", otherRoute, { studentId: ID.alice, stopId: otherStop })).status, 404);
    await admin.query("UPDATE transport_routes SET status='active' WHERE id=$1", [otherRoute]);
    assert.deepEqual(await riders(route), []);
  });

  it("direct SQL as the runtime role: the guard and grants hold the API's rules", async () => {
    const ins = (student, stopId = stop, routeId = route, school = ID.s1, by = USERS.p1[0]) => [insertSql, [ID.d1, school, routeId, stopId, student, by]];
    assert.equal((await asP1(...ins(ID.alice))).rowCount, 1, "the rules allow a valid row");
    await assert.rejects(asP1(...ins(ID.carol)), code("23514"), "another school's learner, labelled with this school");
    await assert.rejects(asP1(...ins(ID.carol, s2Stop, s2Route, ID.s2)), code(["42501", "23514"]), "another school's route");
    await assert.rejects(asP1(...ins(DELETED)), code("23514"), "a deleted learner");
    await assert.rejects(asP1(...ins(ID.alice, otherStop)), code("23514"), "another route's stop");
    await assert.rejects(asP1(...ins(ID.alice, stop, route, ID.s1, USERS.supt1[0])), code("23514"), "someone else as creator");
    await assert.rejects(asP1("INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by,revoked_at,revoked_by) VALUES($1,$2,$3,$4,$5,$6,now(),$6)",
      [ID.d1, ID.s1, route, stop, ID.alice, USERS.p1[0]]), code("23514"), "born revoked");
    await admin.query("UPDATE transport_routes SET status='retired' WHERE id=$1", [otherRoute]);
    await assert.rejects(asP1(...ins(ID.alice, otherStop, otherRoute)), code("23514"), "a retired route");
    await admin.query("UPDATE transport_routes SET status='active' WHERE id=$1", [otherRoute]);
    for (const [role, user, school] of [["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER, ID.s1], ["parent", USERS.pa[0], ID.s1]])
      // The guard runs before the policy, so a caller who can't see the learner stops there.
      await assert.rejects(asRole(role, user, school, ...ins(ID.alice, stop, route, ID.s1, user)), code(["42501", "23514"]), role);

    // An existing assignment: only revoked, by the caller, once; never edited or deleted.
    assert.equal((await assign("p1", route, { studentId: ID.alice, stopId: stop })).status, 201);
    const id = (await admin.query("SELECT id FROM transport_rider_assignments WHERE route_id=$1 AND student_id=$2", [route, ID.alice])).rows[0].id;
    await assert.rejects(asP1("UPDATE transport_rider_assignments SET student_id=$2 WHERE id=$1", [id, ID.bob]), code("42501"));
    await assert.rejects(asP1("UPDATE transport_rider_assignments SET stop_id=$2 WHERE id=$1", [id, otherStop]), code("42501"));
    await assert.rejects(asP1("UPDATE transport_rider_assignments SET revoked_at=now(), revoked_by=$2 WHERE id=$1", [id, USERS.supt1[0]]), code("23514"));
    await assert.rejects(asP1("DELETE FROM transport_rider_assignments WHERE id=$1", [id]), code("42501"));
    for (const [role, user, school] of [["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER, ID.s1], ["principal", USERS.p2[0], ID.s2]])
      assert.equal((await asRole(role, user, school, "UPDATE transport_rider_assignments SET revoked_at=now(), revoked_by=$2 WHERE id=$1", [id, user])).rowCount, 0, role);
    assert.equal((await asP1("UPDATE transport_rider_assignments SET revoked_at=now(), revoked_by=$2 WHERE id=$1", [id, USERS.p1[0]])).rowCount, 1);
    await admin.query("UPDATE transport_rider_assignments SET revoked_at=now(), revoked_by=$2 WHERE id=$1", [id, USERS.p1[0]]);
    await assert.rejects(asP1("UPDATE transport_rider_assignments SET revoked_at=now(), revoked_by=$2 WHERE id=$1", [id, USERS.p1[0]]), code("23514"), "revoked twice");
  });
});
