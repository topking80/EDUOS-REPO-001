import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { VEHICLE_INSPECTION_ITEMS } from "../../src/transport-inspections.js";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

describe("TRN-04 substitute driver handoff", { skip: !PG_URL }, () => {
  let db, idp, server, admin, runtime, route, stop, shift, today;
  const driver = randomUUID(), principal = USERS.p1[0], sessions = {};
  const api = name => client(server.base, sessions[name]);
  const list = "/api/transport/substitute-handoffs";
  const create = (name, body = { shiftId: shift }) => api(name)("POST", `/api/transport/routes/${route}/substitute-handoff`, body);
  const end = (name, id, body = {}) => api(name)("POST", `${list}/${id}/end`, body);
  async function sql(role, user, query, args = [], school = ID.s1, district = ID.d1) {
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [district, user, role, school]);
      return (await runtime.query(query, args)).rows;
    } finally { await runtime.query("ROLLBACK"); }
  }
  const manager = (query, args) => sql("principal", principal, query, args);
  const sub = (query, args) => sql("driver", driver, query, args);
  const insert = `INSERT INTO transport_substitute_handoffs
    (district_id,school_id,route_id,shift_id,substitute_user_id,service_date,handed_off_by,notes,status)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`;
  const values = () => [ID.d1, ID.s1, route, shift, driver, today, principal, null, "active"];
  const close = "UPDATE transport_substitute_handoffs SET status=$2,ended_by=$3,ended_at=now() WHERE id=$1 RETURNING id";
  const invisible = async () => {
    for (const table of ["routes", "stops", "rider_assignments", "runs", "checkins", "vehicle_inspections", "substitute_handoffs"])
      assert.deepEqual(await sub(`SELECT id FROM transport_${table}`), [], table);
    assert.deepEqual((await api("driver")("GET", "/api/transport/today")).body.data.routes, []);
    assert.deepEqual((await api("driver")("GET", list)).body.data, []);
  };

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'trn04','Sub Driver','trn04@test.invalid')", [driver, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [driver, ID.d1, ID.s1]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',false)", [USERS.t1[0], ID.d1, ID.s1]);
    // A second staff membership keeps pool eligibility independent of the school's driver check.
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',false)", [driver, ID.d1, ID.s2]);
    await admin.query(`INSERT INTO substitute_pool_members(district_id,user_id,coverage_roles,clearance_verified,created_by)
      VALUES($1,$2,'{bus_driver}',true,$3)`, [ID.d1, driver, principal]);
    today = (await manager("SELECT eduos_school_today($1)::text AS day", [ID.s1]))[0].day;
    shift = (await admin.query(`INSERT INTO coverage_shifts(district_id,school_id,absent_user_id,requested_by,shift_date,
      shift_window,starts_at,ends_at,role_needed,status,substitute_user_id,assigned_by,assigned_at)
      VALUES($1,$2,$3,$4,$5,'full_day',now(),now()+interval '1 hour','bus_driver','assigned',$6,$4,now()) RETURNING id`,
    [ID.d1, ID.s1, USERS.t1[0], principal, today, driver])).rows[0].id;
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "supt1", "supt1b", "supt2", "pa", "pu", "t1"])
      sessions[name] = await login(server.base, idp, name, { email_verified: true });
    sessions.driver = await login(server.base, idp, "trn04", { email: "trn04@test.invalid", email_verified: true });
    for (const name of ["Cover", "Other"]) {
      const r = await api("p1")("POST", "/api/transport/routes", { name, driverUserId: USERS.t1[0], busLabel: "Bus 4", direction: "am", stops: [{ name: "Oak", lat: 40.5, lng: -74.5 }] });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      route ??= r.body.data.id;
    }
    stop = (await manager("SELECT id FROM transport_stops WHERE route_id=$1 ORDER BY seq", [route]))[0].id;
    for (const studentId of [ID.alice, ID.bob])
      assert.equal((await api("p1")("POST", `/api/transport/routes/${route}/riders`, { studentId, stopId: stop })).status, 201);
  });
  after(async () => { await server?.stop(); await runtime?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("refuses forged identities, dates, sensitive notes, wrong schools and ineligible shifts in HTTP and SQL", async () => {
    await invisible();
    for (const name of ["pa", "pu", "t1", "driver"]) assert.equal((await create(name)).status, 403);
    for (const name of ["p2", "supt2"]) assert.equal((await create(name)).status, 404);
    for (const name of ["pa", "pu", "t1"]) assert.equal((await api(name)("GET", list)).status, 403);
    for (const extra of [{ notes: "IEP" }, { notes: "asthma" }, { notes: "detention" }, { notes: "x".repeat(501) },
      { handedOffBy: driver }, { serviceDate: today }, { status: "ended" }, { handedOffAt: today }, { shiftId: "bad" }])
      assert.equal((await create("p1", { shiftId: shift, ...extra })).status, 400);
    for (const [index, value] of [[0, ID.d2], [1, ID.s2], [4, principal], [5, "2000-01-01"], [6, driver], [7, "IEP"], [8, "ended"]])
      await assert.rejects(manager(insert, values().with(index, value)), { code: "42501" });
    await assert.rejects(manager(insert, values().with(7, "x".repeat(501))), { code: "23514" });
    await assert.rejects(manager(insert.replace("notes,status", "notes,status,handed_off_at").replace("$9)", "$9,now()+interval '1 day')"), values()), { code: "42501" });
    for (const [role, user, school] of [["driver", driver], ["parent", USERS.pa[0]], ["principal", USERS.pa[0]], ["principal", USERS.p2[0], ID.s2]])
      await assert.rejects(sql(role, user, insert, values().with(6, user), school), { code: "42501" });
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1 AND role='driver'", [driver]);
    assert.equal((await create("p1")).status, 400);
    await assert.rejects(manager(insert, values()), { code: "42501" });
    await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1 AND role='driver'", [driver]);
    for (const [table, column, bad, good] of [
      ["substitute_pool_members", "clearance_verified", false, true], ["users", "status", "disabled", "active"],
      ["coverage_shifts", "role_needed", "teacher", "bus_driver"],
      ["transport_routes", "status", "retired", "active"]
    ]) {
      const update = value => admin.query(`UPDATE ${table} SET ${column}=$1 WHERE ${table === "substitute_pool_members" ? "user_id" : "id"}=$2`,
        [value, table === "coverage_shifts" ? shift : table === "transport_routes" ? route : driver]);
      await update(bad);
      try {
        assert.equal((await create("p1")).status, table === "transport_routes" ? 404 : 400, table);
        await assert.rejects(manager(insert, values()), { code: "42501" });
      } finally { await update(good); }
    }
  });

  it("enforces the service day, manager scope, immutable fields and terminal transitions", async () => {
    await admin.query("UPDATE coverage_shifts SET shift_date=shift_date+1 WHERE id=$1", [shift]);
    const created = await create("supt1");
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const { id } = created.body.data;
    await invisible();
    assert.equal((await create("p1")).status, 409);
    await assert.rejects(manager(insert.replace("$6,", "$6::date+1,"), values()), { code: "23505" });
    for (const [role, user, school, district] of [["principal", USERS.p2[0], ID.s2, ID.d1],
      ["superintendent", USERS.supt2[0], "", ID.d2], ["principal", USERS.pa[0], ID.s1, ID.d1]]) {
      assert.deepEqual(await sql(role, user, "SELECT id FROM transport_substitute_handoffs", [], school, district), []);
      assert.deepEqual(await sql(role, user, close, [id, "revoked", user], school, district), []);
    }
    assert.equal((await api("p1")("GET", list)).body.data.length, 1);
    for (const name of ["p2", "supt2"]) {
      assert.deepEqual((await api(name)("GET", list)).body.data, []);
      assert.equal((await end(name, id)).status, 409);
    }
    for (const body of [{ status: "active" }, { endedAt: today }, { endedBy: driver }]) assert.equal((await end("p1", id, body)).status, 400);
    for (const field of ["district_id", "school_id", "route_id", "shift_id", "substitute_user_id", "service_date", "handed_off_at", "handed_off_by"])
      await assert.rejects(manager(`UPDATE transport_substitute_handoffs SET ${field}=${field}`), { code: "42501" });
    await assert.rejects(manager(close, [id, "ended", driver]), { code: "42501" });
    for (const when of ["NULL", "now()+interval '1 hour'", "handed_off_at-interval '1 second'"])
      await assert.rejects(manager(close.replace("now()", when), [id, "ended", principal]), { code: "23514" });
    assert.equal((await end("p1", id, { status: "revoked" })).status, 200);
    assert.equal((await end("p1", id)).status, 409);
    assert.deepEqual(await manager(close, [id, "ended", principal]), []);
    assert.deepEqual(await manager("UPDATE transport_substitute_handoffs SET status='active',ended_by=NULL,ended_at=NULL WHERE id=$1 RETURNING id", [id]), []);
    await admin.query("UPDATE coverage_shifts SET shift_date=shift_date-1 WHERE id=$1", [shift]);
  });

  it("covers only today's manifest and run, preserves guardian and GPS limits and loses access on close", async () => {
    await admin.query(`INSERT INTO transport_runs(district_id,school_id,route_id,driver_user_id,service_date,status,completed_at)
      VALUES($1,$2,$3,$4,$5::date-1,'completed',now())`, [ID.d1, ID.s1, route, USERS.t1[0], today]);
    const created = await create("p1", { shiftId: shift, notes: "Keys at office" });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const { id } = created.body.data;
    const response = await api("driver")("GET", list);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const own = response.body.data;
    assert.deepEqual(own.map(h => h.id), [id]);
    assert.equal(own[0].notes, "Keys at office");
    assert.ok(!("ended_at" in own[0]));
    assert.deepEqual(await sub("SELECT id,driver_user_id FROM transport_routes"), [{ id: route, driver_user_id: USERS.t1[0] }]);
    assert.deepEqual(await sub("SELECT id FROM transport_runs"), []);
    assert.deepEqual(await sql("driver", driver, "SELECT id FROM transport_substitute_handoffs", [], ID.s2), []);
    assert.deepEqual(await sub(close, [id, "ended", driver]), []);
    assert.deepEqual(await sql("parent", USERS.pa[0], "SELECT student_id FROM transport_rider_assignments"), [{ student_id: ID.alice }]);
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1 AND role='driver'", [driver]);
    assert.deepEqual(await sub("SELECT id FROM transport_rider_assignments"), []);
    await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1 AND role='driver'", [driver]);
    await admin.query("UPDATE substitute_pool_members SET clearance_verified=false WHERE user_id=$1", [driver]);
    await invisible();
    await admin.query("UPDATE substitute_pool_members SET clearance_verified=true WHERE user_id=$1", [driver]);
    assert.deepEqual(await sub("SELECT id FROM students"), []);
    assert.deepEqual(await sub("SELECT DISTINCT route_id FROM transport_stops"), [{ route_id: route }]);
    // db/403: the substitute reads the stop but never its typed location, by SQL or the API.
    await assert.rejects(sub("SELECT lat,lng FROM transport_stops"), e => e.code === "42501");
    assert.deepEqual(await sub("SELECT * FROM eduos_transport_stop_locations($1::uuid[])", [[route]]), []);
    const routes = (await api("driver")("GET", "/api/transport/today")).body.data.routes;
    assert.ok(!/"(lat|lng)"|40\.5|74\.5/.test(JSON.stringify(routes)), "no stop location in the substitute's route read");
    assert.deepEqual(routes.flatMap(r => r.stops.flatMap(s => s.riders.map(x => x.studentId))).sort(), [ID.alice, ID.bob].sort());
    const start = () => api("driver")("POST", "/api/transport/runs", { routeId: route });
    assert.equal((await start()).status, 409);
    const checks = Object.fromEntries(VEHICLE_INSPECTION_ITEMS.map(key => [key, true]));
    assert.equal((await api("driver")("POST", `/api/transport/routes/${route}/inspections`, { inspectionType: "pre_trip", checks })).status, 201);
    const started = await start();
    assert.equal(started.status, 201, JSON.stringify(started.body));
    const path = `/api/transport/runs/${started.body.data.id}`;
    // TRN-ETA: the substitute's run read carries no arrival-notice presets.
    const subRun = (await api("driver")("GET", "/api/transport/today")).body.data.routes.find(r => r.id === route).run;
    assert.equal(subRun.id, started.body.data.id); assert.equal(Object.hasOwn(subRun, "arrivalAlertMinutes"), false);
    assert.equal((await api("driver")("POST", path + "/bus-location", { lat: 1, lng: 2 })).status, 403);
    assert.equal((await api("driver")("PUT", path + "/arrival-alerts", { minutes: [5] })).status, 403);
    assert.deepEqual(await sub("SELECT * FROM eduos_transport_arrival_recipients($1,$2)", [started.body.data.id, stop]), []);
    assert.deepEqual(await sub("SELECT * FROM eduos_transport_arrival_distances($1)", [started.body.data.id]), []);
    await assert.rejects(sub("UPDATE transport_runs SET arrival_alert_minutes='{5}'"), { code: "42501" });
    await assert.rejects(sub(`INSERT INTO transport_bus_positions(run_id,district_id,school_id,route_id,driver_user_id,lat,lng)
      VALUES($1,$2,$3,$4,$5,1,2)`, [started.body.data.id, ID.d1, ID.s1, route, driver]), { code: "42501" });
    assert.equal((await end("p1", id)).status, 409);
    assert.equal((await create("p1")).status, 409);
    await assert.rejects(manager(close, [id, "revoked", principal]), { code: "23514" });
    await assert.rejects(manager(insert, values()), { code: "23514" });
    for (const event of ["boarded", "alighted"]) {
      const r = await api("driver")("POST", path + "/checkins", { event, studentId: ID.alice, stopId: stop });
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    assert.equal((await api("driver")("POST", path + "/complete", {})).status, 200);
    await assert.rejects(sub("UPDATE transport_runs SET status='in_progress',completed_at=NULL"), { code: "23514" });
    assert.deepEqual(await sub("SELECT event FROM transport_checkins ORDER BY recorded_at"), [{ event: "boarded" }, { event: "alighted" }]);
    assert.equal((await end("supt1", id)).status, 200);
    await invisible();
    assert.deepEqual(await sub("UPDATE transport_runs SET status='in_progress',completed_at=NULL RETURNING id"), []);
    assert.deepEqual(await sub("SELECT * FROM eduos_substitute_riders(ARRAY[$1::uuid])", [route]), []);
    assert.equal((await start()).status, 404);
    assert.equal((await api("driver")("POST", path + "/complete", {})).status, 404);
    assert.equal((await admin.query("SELECT 1 FROM audit_events WHERE resource_id=$1 AND resource_type='transport_substitute_handoff'", [id])).rowCount, 2);
  });

  it("revocation and shift cancellation each cut off live coverage", async () => {
    const first = await create("p1");
    assert.equal(first.status, 201);
    assert.equal((await end("p1", first.body.data.id, { status: "revoked" })).status, 200);
    await invisible();
    const second = await create("p1");
    assert.equal(second.status, 201);
    assert.equal((await api("p1")("POST", `/api/substitute-coverage/shifts/${shift}/cancel`, {})).status, 200);
    await invisible();
    assert.equal((await end("p1", second.body.data.id)).status, 200);
    assert.equal((await create("p1")).status, 400);
    await assert.rejects(manager(insert, values()), { code: "42501" });
  });

  it("requires CSRF and isolates the write budget by account", async () => {
    const path = `/api/transport/routes/${route}/substitute-handoff`;
    assert.equal((await fetch(server.base + path, { method: "POST", headers: { cookie: sessions.supt1b.cookie } })).status, 403);
    assert.equal((await fetch(server.base + list + "/" + randomUUID() + "/end", { method: "POST", headers: { cookie: sessions.supt1b.cookie } })).status, 403);
    for (let i = 0; i < 28; i++) assert.equal((await create("supt1b", {})).status, 400);
    assert.equal((await end("supt1b", randomUUID())).status, 429);
    assert.equal((await create("vp1", {})).status, 400);
  });
});
