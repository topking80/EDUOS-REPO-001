// TRN-02 acceptance: a transport manager assigns, reassigns or clears a route's
// driver; nobody else can, and the database (db/229) refuses the same things
// as the API when the runtime role writes directly.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DRIVER_A = "a0000000-0000-4000-8000-0000000002a1";
const DRIVER_B = "a0000000-0000-4000-8000-0000000002a2";
const DRIVER_S2 = "a0000000-0000-4000-8000-0000000002a3";
const DRIVER_OFF = "a0000000-0000-4000-8000-0000000002a4"; // driver membership disabled
const DRIVER_GONE = "a0000000-0000-4000-8000-0000000002a5"; // account disabled

describe("TRN-02 route driver assignment", { skip }, () => {
  let db, idp, server, admin, appDb, sessions = {}, routes = [], n = 0;
  const as = name => client(server.base, sessions[name]);
  const put = (name, routeId, body) => as(name)("PUT", `/api/transport/routes/${routeId}/driver`, body);
  const newRoute = async (driverUserId = DRIVER_A) => {
    const r = await as("p1")("POST", "/api/transport/routes", { name: `TRN-02 route ${++n}`, busLabel: "Bus 2", direction: "am", driverUserId, stops: [{ name: "Elm Stop" }] });
    assert.equal(r.status, 201, JSON.stringify(r.body)); routes.push(r.body.data.id); return r.body.data.id;
  };
  const driverOf = async id => (await admin.query("SELECT driver_user_id FROM transport_routes WHERE id=$1", [id])).rows[0].driver_user_id;
  const audits = async id => (await admin.query("SELECT actor_user_id, detail FROM audit_events WHERE action='assign_driver' AND resource_id=$1 ORDER BY occurred_at", [id])).rows;
  // The school's local date, asked in the tenant's context: without one, eduos_school_today() answers in UTC.
  const schoolToday = async () => (await asP1("SELECT eduos_school_today($1)::text AS d", [ID.s1])).rows[0].d;
  const startRun = async id => admin.query("INSERT INTO transport_runs(district_id,school_id,route_id,driver_user_id,service_date) VALUES($1,$2,$3,$4,$5) RETURNING id", [ID.d1, ID.s1, id, DRIVER_A, await schoolToday()]);
  // Direct SQL as the runtime role with a principal's (or other) context, rolled back.
  const asRole = async (role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const asP1 = (sql, params) => asRole("principal", USERS.p1[0], ID.s1, sql, params);
  const refused = code => e => e.code === code;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, school, memberStatus, userStatus] of [[DRIVER_A, "trn02-a", ID.s1, "active", "active"], [DRIVER_B, "trn02-b", ID.s1, "active", "active"],
      [DRIVER_S2, "trn02-s2", ID.s2, "active", "active"], [DRIVER_OFF, "trn02-off", ID.s1, "disabled", "active"], [DRIVER_GONE, "trn02-gone", ID.s1, "active", "disabled"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,$3,$4,$5,$6)", [id, idp.issuer, sub, `Driver ${sub}`, `${sub}@test.invalid`, userStatus]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default,status) VALUES($1,$2,$3,'driver',true,$4)", [id, ID.d1, school, memberStatus]);
    }
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "vp1", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    sessions.driver = await login(server.base, idp, "trn02-a", { email: "trn02-a@test.invalid", email_verified: true });
  });
  // Each test makes its own routes; retire them and drop their runs so nothing carries over.
  afterEach(async () => {
    await admin.query("DELETE FROM transport_runs WHERE route_id = ANY($1::uuid[])", [routes]);
    await admin.query("UPDATE transport_routes SET status='retired' WHERE id = ANY($1::uuid[])", [routes]);
    routes = [];
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the principal reassigns and clears the driver; audits carry IDs only; repeating is a no-op", async () => {
    const id = await newRoute();
    const moved = await put("p1", id, { driverUserId: DRIVER_B });
    assert.deepEqual([moved.status, moved.body.data], [200, { id, driverUserId: DRIVER_B, changed: true }]);
    assert.equal(await driverOf(id), DRIVER_B);
    const listed = (await as("p1")("GET", "/api/transport/routes")).body.data.find(r => r.id === id);
    assert.equal(listed.driver_user_id, DRIVER_B);
    for (const same of [DRIVER_B, DRIVER_B.toUpperCase()]) {
      const again = await put("p1", id, { driverUserId: same });
      assert.deepEqual([again.status, again.body.data.changed], [200, false], same);
    }
    const cleared = await put("p1", id, { driverUserId: null });
    assert.deepEqual([cleared.status, cleared.body.data], [200, { id, driverUserId: null, changed: true }]);
    assert.equal(await driverOf(id), null);
    const rows = await audits(id);
    assert.deepEqual(rows.map(r => r.detail), [`from=${DRIVER_A};to=${DRIVER_B}`, `from=${DRIVER_B};to=none`]);
    assert.ok(rows.every(r => r.actor_user_id === USERS.p1[0] && !/Driver|trn02/.test(r.detail)));
  });

  it("the superintendent, and a vice principal (who acts with the principal's permissions), can reassign too", async () => {
    const id = await newRoute();
    assert.equal((await put("supt1", id, { driverUserId: DRIVER_B })).status, 200);
    assert.equal(await driverOf(id), DRIVER_B);
    assert.equal((await put("vp1", id, { driverUserId: DRIVER_A })).status, 200);
    assert.equal(await driverOf(id), DRIVER_A);
  });

  it("nobody else can: other roles, another school's principal, another district, no CSRF", async () => {
    const id = await newRoute();
    for (const name of ["t1", "pa", "pu", "driver"]) assert.equal((await put(name, id, { driverUserId: DRIVER_B })).status, 403, name);
    for (const name of ["p2", "supt2"]) {
      const r = await put(name, id, { driverUserId: DRIVER_B });
      assert.deepEqual([r.status, r.body.error], [404, "route_not_found"], name);
    }
    const noCsrf = await fetch(`${server.base}/api/transport/routes/${id}/driver`, { method: "PUT", headers: { cookie: sessions.p1.cookie, "content-type": "application/json" }, body: JSON.stringify({ driverUserId: DRIVER_B }) });
    assert.equal(noCsrf.status, 403);
    assert.equal(await driverOf(id), DRIVER_A);
    assert.deepEqual(await audits(id), []);
  });

  it("rejects bad input and drivers who aren't active drivers at the route's school, with 400 not 500", async () => {
    const id = await newRoute();
    for (const body of [{}, { driverUserId: "not-a-uuid" }, { driverUserId: 7 }, { driverUserId: "" }]) {
      const r = await put("p1", id, body);
      assert.deepEqual([r.status, r.body.error], [400, "invalid_driver"], JSON.stringify(body));
    }
    assert.equal((await put("p1", "nope", { driverUserId: DRIVER_B })).status, 400);
    for (const who of [DRIVER_S2, DRIVER_OFF, DRIVER_GONE, USERS.t1[0], USERS.pa[0]]) {
      const r = await put("p1", id, { driverUserId: who });
      assert.deepEqual([r.status, r.body.error], [400, "driver_not_in_school"], who);
    }
    // Route creation uses the same check, so a disabled account can't be assigned there either.
    const created = await as("p1")("POST", "/api/transport/routes", { name: "TRN-02 gone", busLabel: "Bus", direction: "pm", driverUserId: DRIVER_GONE, stops: [{ name: "Stop" }] });
    assert.deepEqual([created.status, created.body.error], [400, "driver_not_in_school"]);
    assert.equal(await driverOf(id), DRIVER_A);
  });

  it("a retired route can't be reassigned", async () => {
    const id = await newRoute();
    await admin.query("UPDATE transport_routes SET status='retired' WHERE id=$1", [id]);
    const r = await put("p1", id, { driverUserId: DRIVER_B });
    assert.deepEqual([r.status, r.body.error], [404, "route_not_found"]);
    await assert.rejects(asP1("UPDATE transport_routes SET driver_user_id=$2 WHERE id=$1", [id, DRIVER_B]), refused("23514"));
  });

  it("not while today's run is in progress; once it's completed, yes", async () => {
    const id = await newRoute();
    const runId = (await startRun(id)).rows[0].id;
    const blocked = await put("p1", id, { driverUserId: DRIVER_B });
    assert.deepEqual([blocked.status, blocked.body.error], [409, "run_in_progress"]);
    assert.equal((await put("p1", id, { driverUserId: null })).status, 409);
    await assert.rejects(asP1("UPDATE transport_routes SET driver_user_id=$2 WHERE id=$1", [id, DRIVER_B]), refused("23514"));
    assert.equal(await driverOf(id), DRIVER_A);
    await admin.query("UPDATE transport_runs SET status='completed', completed_at=now() WHERE id=$1", [runId]);
    assert.equal((await put("p1", id, { driverUserId: DRIVER_B })).status, 200);
    // An in-progress run left over from an earlier day doesn't block today's reassignment.
    await admin.query("UPDATE transport_runs SET status='in_progress', completed_at=NULL, service_date=service_date-1 WHERE id=$1", [runId]);
    assert.equal((await put("p1", id, { driverUserId: DRIVER_A })).status, 200);
  });

  it("direct SQL as the runtime role: the guard mirrors the API", async () => {
    const id = await newRoute();
    // The principal: eligible drivers only, on insert and update.
    assert.equal((await asP1("UPDATE transport_routes SET driver_user_id=$2 WHERE id=$1", [id, DRIVER_B])).rowCount, 1);
    for (const who of [DRIVER_S2, DRIVER_OFF, DRIVER_GONE, USERS.t1[0]])
      await assert.rejects(asP1("UPDATE transport_routes SET driver_user_id=$2 WHERE id=$1", [id, who]), refused("23514"), who);
    await assert.rejects(asP1(`INSERT INTO transport_routes(district_id,school_id,name,bus_label,direction,driver_user_id,created_by)
      VALUES($1,$2,'TRN-02 direct','Bus','pm',$3,$4)`, [ID.d1, ID.s1, DRIVER_S2, USERS.p1[0]]), refused("23514"));
    // A route's school and direction are never updatable (name, bus label and status are, under TRN-01's guard), and nothing is deletable.
    await assert.rejects(asP1("UPDATE transport_routes SET direction='pm' WHERE id=$1", [id]), refused("42501"));
    await assert.rejects(asP1("UPDATE transport_routes SET school_id=$2 WHERE id=$1", [id, ID.s2]), refused("42501"));
    await assert.rejects(asP1("DELETE FROM transport_routes WHERE id=$1", [id]), refused("42501"));
    // Other roles and another school's principal see no row to update.
    for (const [role, user, school] of [["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER_A, ID.s1], ["parent", USERS.pa[0], ID.s1], ["principal", USERS.p2[0], ID.s2]])
      assert.equal((await asRole(role, user, school, "UPDATE transport_routes SET driver_user_id=$2 WHERE id=$1", [id, DRIVER_B])).rowCount, 0, role);
    // The eligibility check answers only a manager of that school.
    const eligible = (role, user, school) => asRole(role, user, school, "SELECT eduos_transport_driver_eligible($1,$2,$3) AS ok", [ID.d1, ID.s1, DRIVER_A]).then(r => r.rows[0].ok);
    assert.equal(await eligible("principal", USERS.p1[0], ID.s1), true);
    assert.equal(await eligible("teacher", USERS.t1[0], ID.s1), false);
    assert.equal(await eligible("principal", USERS.p2[0], ID.s2), false);
    assert.equal(await eligible("chief_of_staff", USERS.supt1[0], null), false);
    assert.equal(await driverOf(id), DRIVER_A, "every direct write above was rolled back");
  });
});
