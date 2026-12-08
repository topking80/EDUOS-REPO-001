// TRN-01 slice 2 acceptance (owner decision, 7 December): a coverage audit
// before routes and drivers are confirmed. Every route with riders needs an
// eligible assigned driver and an approved outline for the weekday, and every
// stop with riders needs a time. The district can't approve an outline while
// its route has a gap, on the API or on direct SQL (db/277). Gaps that appear
// without any row changing (a driver who leaves) are still found.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DRIVER_A = "a0000000-0000-4000-8000-0000000007a1"; // outlined driver
const DRIVER_B = "a0000000-0000-4000-8000-0000000007a2"; // the route's assigned driver
const DELETED = "b0000000-0000-4000-8000-0000000007d1";

describe("TRN-01 coverage audit before confirming routes and drivers", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, n = 0;
  const as = name => client(server.base, sessions[name]);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  // A route with a timed stop and an untimed one; returns [route, untimed stop, timed stop].
  const newRoute = async (driverUserId = DRIVER_B) => {
    const body = { name: `Coverage route ${++n}`, busLabel: "Bus 7", direction: "am", stops: [{ name: "Oak Stop" }, { name: "Elm Stop", time: "07:10" }] };
    if (driverUserId) body.driverUserId = driverUserId;
    const route = expect(await as("p1")("POST", "/api/transport/routes", body), 201).id;
    const stops = (await admin.query("SELECT id FROM transport_stops WHERE route_id=$1 ORDER BY seq", [route])).rows.map(r => r.id);
    return [route, ...stops];
  };
  const ride = (route, stopId, studentId = ID.alice) => as("p1")("POST", `/api/transport/routes/${route}/riders`, { studentId, stopId });
  const coverage = (name, q = "?weekday=1") => as(name)("GET", `/api/transport/driver-schedules/coverage${q}`);
  const propose = (route, weekday = 1) => as("p1")("POST", "/api/transport/driver-schedules", { routeId: route, weekday, driverUserId: DRIVER_A });
  const decide = (name, id, decision = "approved") => as(name)("POST", `/api/transport/driver-schedules/${id}/decision`, { decision });
  const gapsOf = data => data.gaps.map(g => [g.gap, g.stopId ?? null, g.riders]).sort();
  // Direct SQL as the runtime role, with membership role and tenant context, rolled back.
  const asRole = async ([role, user, school, membership = role], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),
        set_config('app.school_id',$4,true),set_config('app.membership_role',$5,true)`, [ID.d1, user, role, school ?? "", membership]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], VP1 = ["principal", USERS.vp1[0], ID.s1, "vice_principal"], P2 = ["principal", USERS.p2[0], ID.s2];
  const SUPT = ["superintendent", USERS.supt1[0], null];
  const gapsSql = "SELECT route_id, stop_id, gap, riders FROM eduos_transport_coverage_gaps($1, $2::smallint) ORDER BY gap";
  const approveSql = "UPDATE transport_driver_schedules SET status='approved', decided_by=$2 WHERE id=$1";
  const setMembership = (user, status) => admin.query("UPDATE memberships SET status=$2 WHERE user_id=$1", [user, status]);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub] of [[DRIVER_A, "coverage-a"], [DRIVER_B, "coverage-b"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,$3,$4,$5,'active')", [id, idp.issuer, sub, `Driver ${sub}`, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [id, ID.d1, ID.s1]);
    }
    await admin.query(`INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level,records_deleted_at)
      VALUES($1,$2,$3,'S1-COV-DEL','Deleted C','3',now())`, [DELETED, ID.d1, ID.s1]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "vp1", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    sessions.driverA = await login(server.base, idp, "coverage-a", { email: "coverage-a@test.invalid", email_verified: true });
  });
  afterEach(async () => {
    await setMembership(DRIVER_A, "active"); await setMembership(DRIVER_B, "active");
    await admin.query("DELETE FROM transport_driver_schedules");
    await admin.query("DELETE FROM transport_rider_assignments");
    await admin.query("UPDATE transport_routes SET status='retired' WHERE name LIKE 'Coverage route %'");
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("lists every gap, refuses approval while the route has one, and passes once covered", async () => {
    const [route, oak, elm] = await newRoute();
    expect(await ride(route, oak), 201);
    expect(await ride(route, elm, ID.bob), 201);
    const before = expect(await coverage("p1"), 200);
    assert.deepEqual([before.schoolId, before.weekday, before.covered], [ID.s1, 1, false]);
    assert.deepEqual(gapsOf(before), [["no_outline", null, 2], ["stop_without_time", oak, 1]]);
    assert.ok(before.gaps.every(g => g.routeId === route && !/Alice|Bob/.test(JSON.stringify(g))), "counts only, no rider named");
    assert.equal(before.gaps.find(g => g.stopId).stopName, "Oak Stop");
    assert.ok(!("stopId" in before.gaps.find(g => g.gap === "no_outline")), "no null optional keys");

    const s = expect(await propose(route), 201);
    const refused = await decide("supt1", s.id);
    expect(refused, 409, "coverage_gaps");
    assert.deepEqual(refused.body.gaps.map(g => [g.gap, g.stopId]), [["stop_without_time", oak]], "the missing outline being approved is not a gap");
    await assert.rejects(asRole(SUPT, approveSql, [s.id, USERS.supt1[0]]), e => e.code === "23514", "the database refuses the same");

    expect(await as("p1")("PATCH", `/api/transport/routes/${route}/stops/${oak}`, { time: "07:00" }), 200);
    expect(await decide("supt1", s.id), 200);
    const after = expect(await coverage("supt1", `?schoolId=${ID.s1}&weekday=1`), 200);
    assert.deepEqual([after.covered, after.gaps], [true, []]);
    assert.equal(expect(await coverage("p1", "?weekday=2"), 200).gaps[0].gap, "no_outline", "coverage is per weekday");
  });

  it("finds gaps that appear without any row changing, and ignores routes nobody rides", async () => {
    const [route, , elm] = await newRoute();
    const [empty] = await newRoute(null);
    expect(await ride(route, elm), 201);
    expect(await decide("supt1", expect(await propose(route), 201).id), 200);
    assert.equal(expect(await coverage("p1"), 200).covered, true, "a route without riders and without a driver is not a gap");

    await setMembership(DRIVER_A, "disabled");
    assert.deepEqual(gapsOf(expect(await coverage("p1"), 200)), [["no_outline", null, 1]], "the outlined driver left");
    await setMembership(DRIVER_A, "active"); await setMembership(DRIVER_B, "disabled");
    assert.deepEqual(gapsOf(expect(await coverage("p1"), 200)), [["no_driver", null, 1]], "the route's driver left");
    await setMembership(DRIVER_B, "active");

    // A learner whose records were deleted needs no bus, and does not block confirmation.
    await admin.query(`INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by)
      SELECT district_id,school_id,route_id,id,$2,$3 FROM transport_stops WHERE route_id=$1 AND seq=1`, [empty, DELETED, USERS.p1[0]]);
    assert.equal(expect(await coverage("p1"), 200).covered, true);
  });

  it("a route with riders and no driver can't be confirmed", async () => {
    const [route, , elm] = await newRoute(null);
    expect(await ride(route, elm), 201);
    assert.deepEqual(gapsOf(expect(await coverage("vp1"), 200)), [["no_driver", null, 1], ["no_outline", null, 1]]);
    const s = expect(await propose(route, 3), 201);
    assert.deepEqual((await decide("supt1", s.id)).body.gaps.map(g => g.gap), ["no_driver"]);
    expect(await decide("supt1", s.id, "declined"), 200, undefined);
  });

  it("defaults to today's weekday at the school", async () => {
    await admin.query("UPDATE schools SET timezone='Pacific/Kiritimati' WHERE id=$1", [ID.s1]);
    try {
      const today = (await admin.query("SELECT extract(isodow FROM (now() AT TIME ZONE 'Pacific/Kiritimati'))::int AS d")).rows[0].d;
      assert.equal(expect(await coverage("p1", ""), 200).weekday, today);
    } finally { await admin.query("UPDATE schools SET timezone='America/New_York' WHERE id=$1", [ID.s1]); }
  });

  it("other roles, schools and districts are refused, and bad input is a 400", async () => {
    for (const name of ["t1", "pa", "pu", "driverA"]) expect(await coverage(name), 403, "coverage_forbidden");
    expect(await coverage("supt1"), 400, "invalid_coverage_query");
    expect(await coverage("p1", `?schoolId=${ID.s2}`), 400, "invalid_coverage_query");
    for (const weekday of ["0", "8", "x", "1.5"]) expect(await coverage("p1", `?weekday=${weekday}`), 400, "invalid_coverage_query");
    expect(await coverage("supt2", `?schoolId=${ID.s1}`), 404, "school_not_found");
    const [route, , elm] = await newRoute();
    expect(await ride(route, elm), 201);
    assert.deepEqual(expect(await coverage("p2"), 200).gaps, [], "another school's routes are not listed");
  });

  it("direct SQL as the runtime role: only managers run the audit, and it reads only what they can", async () => {
    const [route, oak] = await newRoute();
    expect(await ride(route, oak), 201);
    assert.deepEqual((await asRole(P1, gapsSql, [ID.s1, 1])).rows.map(r => r.gap), ["no_outline", "stop_without_time"]);
    assert.equal((await asRole(VP1, gapsSql, [ID.s1, 1])).rowCount, 2);
    assert.equal((await asRole(SUPT, gapsSql, [ID.s1, 1])).rowCount, 2);
    for (const who of [P2, ["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER_B, ID.s1], ["parent", USERS.pa[0], ID.s1], ["pupil", USERS.pu[0], ID.s1]])
      await assert.rejects(asRole(who, gapsSql, [ID.s1, 1]), e => e.code === "42501", who[0]);
    for (const day of [0, 8]) await assert.rejects(asRole(P1, gapsSql, [ID.s1, day]), e => e.code === "22023");
    // Another district's superintendent counts nothing of this district.
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','superintendent',true),set_config('app.school_id','',true),set_config('app.membership_role','superintendent',true)", [ID.d2, USERS.supt2[0]]);
      assert.equal((await appDb.query(gapsSql, [ID.s1, 1])).rowCount, 0);
    } finally { await appDb.query("ROLLBACK"); }

    const s = expect(await propose(route), 201);
    await assert.rejects(asRole(SUPT, approveSql, [s.id, USERS.supt1[0]]), e => e.code === "23514");
    await admin.query("UPDATE transport_stops SET scheduled_time='07:00' WHERE id=$1", [oak]);
    assert.equal((await asRole(SUPT, approveSql, [s.id, USERS.supt1[0]])).rowCount, 1);
  });
});
