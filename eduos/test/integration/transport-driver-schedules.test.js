// TRN-02 (0.5) acceptance: the school proposes a weekly driver outline, the
// district approves or declines it, and either withdraws it. An outline never
// changes the route's driver. Conflicts and other schools, roles and districts
// are refused, and the database (db/239) refuses the same on direct SQL.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DRIVER_A = "a0000000-0000-4000-8000-0000000005a1";
const DRIVER_B = "a0000000-0000-4000-8000-0000000005a2";
const DRIVER_S2 = "a0000000-0000-4000-8000-0000000005a3";
const DRIVER_OFF = "a0000000-0000-4000-8000-0000000005a4"; // driver membership disabled

describe("TRN-02 weekly driver outlines", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, n = 0;
  const as = name => client(server.base, sessions[name]);
  const newRoute = async (direction = "am", driverUserId = DRIVER_B) => {
    const r = await as("p1")("POST", "/api/transport/routes", { name: `Outline route ${++n}`, busLabel: "Bus 5", direction, driverUserId, stops: [{ name: "Oak Stop" }] });
    assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.data.id;
  };
  const propose = (name, routeId, weekday = 1, driverUserId = DRIVER_A) => as(name)("POST", "/api/transport/driver-schedules", { routeId, weekday, driverUserId });
  const decide = (name, id, decision) => as(name)("POST", `/api/transport/driver-schedules/${id}/decision`, { decision });
  const list = (name, q = "") => as(name)("GET", `/api/transport/driver-schedules${q}`);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const driverOf = async id => (await admin.query("SELECT driver_user_id FROM transport_routes WHERE id=$1", [id])).rows[0].driver_user_id;
  // Direct SQL as the runtime role in someone's context, rolled back.
  const asRole = async (role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], P2 = ["principal", USERS.p2[0], ID.s2], SUPT = ["superintendent", USERS.supt1[0], null];
  const refuses = async (who, sql, params, codes) => assert.rejects(asRole(...who, sql, params), e => [codes].flat().includes(e.code), `${who[0]}: ${sql}`);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, school, memberStatus] of [[DRIVER_A, "outline-a", ID.s1, "active"], [DRIVER_B, "outline-b", ID.s1, "active"],
      [DRIVER_S2, "outline-s2", ID.s2, "active"], [DRIVER_OFF, "outline-off", ID.s1, "disabled"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,$3,$4,$5,'active')", [id, idp.issuer, sub, `Driver ${sub}`, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default,status) VALUES($1,$2,$3,'driver',true,$4)", [id, ID.d1, school, memberStatus]);
    }
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    sessions.driverA = await login(server.base, idp, "outline-a", { email: "outline-a@test.invalid", email_verified: true });
    sessions.driverB = await login(server.base, idp, "outline-b", { email: "outline-b@test.invalid", email_verified: true });
  });
  afterEach(async () => {
    await admin.query("DELETE FROM transport_driver_schedules");
    await admin.query("UPDATE transport_routes SET status='retired' WHERE name LIKE 'Outline route %'");
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the school proposes, the district approves, and the route's driver stays as assigned", async () => {
    const route = await newRoute();
    const since = (await admin.query("SELECT clock_timestamp() AS t")).rows[0].t;
    const s = expect(await propose("p1", route), 201);
    assert.deepEqual([s.status, s.direction, s.weekday, s.driver_user_id, s.proposed_by, s.decided_by], ["proposed", "am", 1, DRIVER_A, USERS.p1[0], null]);
    expect(await propose("p1", route, 1, DRIVER_B), 409, "driver_schedule_pending");
    const ok = expect(await decide("supt1", s.id, "approved"), 200);
    assert.deepEqual([ok.status, ok.decided_by], ["approved", USERS.supt1[0]]); assert.ok(ok.decided_at);
    assert.equal(await driverOf(route), DRIVER_B, "an outline is a plan; it never changes the route's driver");

    assert.deepEqual(expect(await list("driverA"), 200).map(x => x.id), [s.id], "the driver sees their own outline");
    assert.deepEqual(expect(await list("driverB"), 200), []);
    assert.equal(expect(await list("p1", `?routeId=${route}&status=approved`), 200).length, 1);

    // A new outline for the same route and weekday replaces the approved one.
    const next = expect(await propose("p1", route, 1, DRIVER_B), 201);
    expect(await decide("supt1", next.id, "approved"), 200);
    const all = expect(await list("supt1"), 200);
    assert.deepEqual(all.map(x => [x.id, x.status]).sort(), [[s.id, "withdrawn"], [next.id, "approved"]].sort());
    expect(await decide("p1", next.id, "withdrawn"), 200);
    expect(await decide("supt1", next.id, "approved"), 409, "invalid_driver_schedule_transition");

    const declined = expect(await propose("p1", route, 2), 201);
    assert.equal(expect(await decide("supt1", declined.id, "declined"), 200).status, "declined");
    expect(await decide("supt1", declined.id, "approved"), 409, "invalid_driver_schedule_transition");

    const audits = (await admin.query("SELECT action, detail FROM audit_events WHERE resource_type='transport_driver_schedule' AND occurred_at >= $1", [since])).rows;
    assert.ok(audits.length >= 6 && audits.every(a => !/Driver|outline|Oak|Bus/.test(a.detail ?? "")), "audits carry IDs only");
  });

  it("a driver is not outlined on two routes in the same part of the same day", async () => {
    const [r1, r2, pm] = [await newRoute(), await newRoute(), await newRoute("pm")];
    const s = expect(await propose("p1", r1, 3), 201);
    expect(await propose("p1", r2, 3), 409, "driver_schedule_conflict");
    expect(await decide("supt1", s.id, "approved"), 200);
    expect(await propose("p1", r2, 3), 409, "driver_schedule_conflict");
    expect(await propose("p1", pm, 3), 201, undefined);
    expect(await propose("p1", r2, 4), 201, undefined);
    // An approval that would clash (a proposal written before the other was approved) is refused too.
    const raced = (await admin.query(`INSERT INTO transport_driver_schedules(district_id,school_id,route_id,weekday,direction,driver_user_id,proposed_by)
      VALUES($1,$2,$3,3,'am',$4,$5) RETURNING id`, [ID.d1, ID.s1, r2, DRIVER_A, USERS.p1[0]])).rows[0].id;
    expect(await decide("supt1", raced, "approved"), 409, "driver_schedule_conflict");
    await refuses(SUPT, "UPDATE transport_driver_schedules SET status='approved', decided_by=$2 WHERE id=$1", [raced, USERS.supt1[0]], "23505");
  });

  it("other roles, schools and districts are refused, and bad input is a 400", async () => {
    const route = await newRoute();
    for (const name of ["supt1", "t1", "pa", "pu", "driverA"]) expect(await propose(name, route), 403, "school_proposes_schedules");
    expect(await propose("p2", route), 404, "route_not_found");
    for (const driver of [DRIVER_S2, DRIVER_OFF, USERS.t1[0]]) expect(await propose("p1", route, 1, driver), 400, "driver_not_in_school");
    for (const weekday of [0, 8, "1", 1.5, null]) expect(await propose("p1", route, weekday), 400, "invalid_driver_schedule");
    expect(await client(server.base, { ...sessions.p1, csrf: "wrong" })("POST", "/api/transport/driver-schedules", { routeId: route, weekday: 1, driverUserId: DRIVER_A }), 403);
    const s = expect(await propose("p1", route), 201);
    for (const name of ["p1", "t1", "pa", "driverA"]) expect(await decide(name, s.id, "approved"), 403, "district_approves_schedules");
    expect(await decide("supt2", s.id, "approved"), 404, "driver_schedule_not_found");
    expect(await decide("p2", s.id, "withdrawn"), 404, "driver_schedule_not_found");
    for (const decision of ["proposed", "maybe", null]) expect(await decide("supt1", s.id, decision), 400, "invalid_driver_schedule_decision");
    for (const name of ["t1", "pa", "pu"]) expect(await list(name), 403, "driver_schedule_forbidden");
    for (const name of ["p2", "supt2"]) assert.deepEqual(expect(await list(name), 200), [], `${name} sees no other school's or district's outlines`);
    expect(await list("p1", "?status=maybe"), 400, "invalid_driver_schedule_query");
  });

  it("direct SQL as the runtime role: the same rules", async () => {
    const route = await newRoute();
    const ins = (by, status = "proposed", driver = DRIVER_A) => [`INSERT INTO transport_driver_schedules(district_id,school_id,route_id,weekday,direction,driver_user_id,proposed_by,status)
      VALUES($1,$2,$3,5,'pm',$4,$5,$6) RETURNING school_id, direction, proposed_at`, [ID.d1, ID.s2, route, driver, by, status]];
    const made = await asRole(...P1, ...ins(USERS.p1[0]));
    assert.deepEqual([made.rows[0].school_id, made.rows[0].direction], [ID.s1, "am"], "the database takes the school and direction from the route");
    await refuses(P1, ...ins(USERS.p1[0], "approved"), "23514");
    await refuses(P1, `INSERT INTO transport_driver_schedules(district_id,school_id,route_id,weekday,direction,driver_user_id,proposed_by,status,decided_by,decided_at)
      VALUES($1,$2,$3,5,'am',$4,$5,'approved',$5,now())`, [ID.d1, ID.s1, route, DRIVER_A, USERS.p1[0]], "23514"); // a school can't approve its own proposal
    await refuses(P1, ...ins(USERS.p2[0]), "23514");
    await refuses(P1, ...ins(USERS.p1[0], "proposed", DRIVER_OFF), "23514");
    await refuses(P2, ...ins(USERS.p2[0]), ["23514", "42501"]);
    await refuses(SUPT, ...ins(USERS.supt1[0]), ["23514", "42501"]);
    for (const [role, user, school] of [["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER_A, ID.s1], ["parent", USERS.pa[0], ID.s1]])
      await refuses([role, user, school], ...ins(user), ["23514", "42501"]);

    const s = expect(await propose("p1", route), 201);
    await refuses(P1, "UPDATE transport_driver_schedules SET status='approved', decided_by=$2 WHERE id=$1", [s.id, USERS.p1[0]], "23514");
    await refuses(SUPT, "UPDATE transport_driver_schedules SET status='approved', decided_by=$2 WHERE id=$1", [s.id, USERS.p1[0]], ["23514", "42501"]);
    assert.equal((await asRole(...SUPT, "UPDATE transport_driver_schedules SET status='approved', decided_by=$2 WHERE id=$1 RETURNING decided_at", [s.id, USERS.supt1[0]])).rowCount, 1);
    for (const col of [`driver_user_id='${DRIVER_B}'`, "weekday=2", "route_id=route_id", "proposed_at=now()"]) await refuses(P1, `UPDATE transport_driver_schedules SET ${col} WHERE id=$1`, [s.id], "42501");
    for (const who of [P2, ["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER_A, ID.s1]])
      assert.equal((await asRole(...who, "UPDATE transport_driver_schedules SET status='withdrawn', decided_by=$2 WHERE id=$1", [s.id, who[1]])).rowCount, 0, who[0]);
    await refuses(P1, "DELETE FROM transport_driver_schedules", [], "42501");
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [DRIVER_A]);
    try { await refuses(SUPT, "UPDATE transport_driver_schedules SET status='approved', decided_by=$2 WHERE id=$1", [s.id, USERS.supt1[0]], "23514"); }
    finally { await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1", [DRIVER_A]); }

    for (const [who, count] of [[P1, 1], [SUPT, 1], [P2, 0], [["driver", DRIVER_A, ID.s1], 1], [["driver", DRIVER_B, ID.s1], 0], [["teacher", USERS.t1[0], ID.s1], 0], [["parent", USERS.pa[0], ID.s1], 0]])
      assert.equal((await asRole(...who, "SELECT id FROM transport_driver_schedules")).rowCount, count, `${who[0]} ${who[1]}`);
  });
});
