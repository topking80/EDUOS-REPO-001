// TRN-07 acceptance on real PostgreSQL: only a route's assigned driver records
// today's inspection of that route's bus; managers read; nobody edits; an
// out-of-service pre-trip blocks the run; and the database (db/199, db/232)
// refuses the same things when the runtime role writes directly.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";
import { VEHICLE_INSPECTION_ITEMS } from "../../src/transport-inspections.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DRV_A = "a0000000-0000-4000-8000-0000000007a1"; // S1, assigned
const DRV_B = "a0000000-0000-4000-8000-0000000007b1"; // S1, not assigned
const DRV_C = "a0000000-0000-4000-8000-0000000007c1"; // S2
const PASS = Object.fromEntries(VEHICLE_INSPECTION_ITEMS.map(k => [k, true]));
const BRAKES = { ...PASS, brakes: false };

describe("TRN-07 vehicle inspections", { skip }, () => {
  let db, idp, server, admin, appDb, sessions = {}, route, oosRoute, today;
  const as = name => client(server.base, sessions[name]);
  const inspect = (name, routeId, body) => as(name)("POST", `/api/transport/routes/${routeId}/inspections`, body);
  const list = (name, routeId) => as(name)("GET", `/api/transport/routes/${routeId}/inspections`);
  const asRole = async (role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.membership_role',$3,true)", [ID.d1, user, role, school]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const asA = (sql, params) => asRole("driver", DRV_A, ID.s1, sql, params);
  const code = c => e => [c].flat().includes(e.code);
  const insertSql = `INSERT INTO transport_vehicle_inspections(district_id,school_id,route_id,run_id,driver_user_id,bus_label,service_date,inspection_type,result,checks,created_at)
    VALUES($1,$2,$3,$4,$5,$6,$7::date,$8,'pass',$9::jsonb,$10::timestamptz) RETURNING service_date::text, created_at > now() - interval '1 minute' AS fresh`;
  const row = ({ routeId = route, runId = null, driver = DRV_A, bus = "Bus 7", date = today, type = "pre_trip", createdAt = new Date().toISOString() } = {}) =>
    [insertSql, [ID.d1, ID.s1, routeId, runId, driver, bus, date, type, JSON.stringify(PASS), createdAt]];
  const shift = days => new Date(Date.parse(`${today}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, school] of [[DRV_A, "trn07-a", ID.s1], [DRV_B, "trn07-b", ID.s1], [DRV_C, "trn07-c", ID.s2]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$4,$5)", [id, idp.issuer, sub, `Driver ${sub}`, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [id, ID.d1, school]);
    }
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "vp1", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    for (const sub of ["trn07-a", "trn07-b", "trn07-c"]) sessions[sub] = await login(server.base, idp, sub, { email: `${sub}@test.invalid`, email_verified: true });
    const mk = async (name, bus) => {
      const r = await as("p1")("POST", "/api/transport/routes", { name, busLabel: bus, direction: "am", driverUserId: DRV_A, stops: [{ name: "Oak Stop" }] });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return r.body.data.id;
    };
    route = await mk("TRN-07 route", "Bus 7");
    oosRoute = await mk("TRN-07 out of service", "Bus 8");
    today = (await asA("SELECT eduos_school_today($1)::text AS d", [ID.s1])).rows[0].d;
  });
  afterEach(async () => {
    // Superuser fixture cleanup: replica mode skips the append-only trigger, which the runtime role cannot.
    await admin.query("BEGIN; SET LOCAL session_replication_role = replica; DELETE FROM transport_vehicle_inspections; DELETE FROM transport_runs; COMMIT");
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the assigned driver records today's check of the route's bus; managers read it", async () => {
    const r = await inspect("trn07-a", route, { inspectionType: "pre_trip", checks: PASS });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual([r.body.data.result, r.body.data.bus_label, String(r.body.data.service_date).slice(0, 10)], ["pass", "Bus 7", today]);
    for (const name of ["trn07-a", "p1", "vp1", "supt1"]) {
      const g = await list(name, route);
      assert.deepEqual([g.status, g.body.data?.length], [200, 1], name);
    }
    const audits = (await admin.query("SELECT detail FROM audit_events WHERE resource_type IN ('transport_vehicle_inspection','transport_vehicle_inspections')")).rows;
    assert.ok(audits.length >= 2 && audits.every(a => !/Driver|trn07/.test(a.detail ?? "")), "IDs and counts only");
  });

  it("nobody else records or reads: other drivers, roles, schools, districts, no CSRF", async () => {
    for (const name of ["trn07-b", "trn07-c"]) {
      const r = await inspect(name, route, { inspectionType: "pre_trip", checks: PASS });
      assert.deepEqual([r.status, r.body.error], [404, "route_not_assigned"], name);
    }
    for (const name of ["p1", "supt1", "t1", "pa", "pu"]) assert.ok([403, 404].includes((await inspect(name, route, { inspectionType: "pre_trip", checks: PASS })).status), name);
    const noCsrf = await fetch(`${server.base}/api/transport/routes/${route}/inspections`, { method: "POST", headers: { cookie: sessions["trn07-a"].cookie, "content-type": "application/json" }, body: JSON.stringify({ inspectionType: "pre_trip", checks: PASS }) });
    assert.equal(noCsrf.status, 403);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM transport_vehicle_inspections")).rows[0].n, 0);
    // 403 where the role may see the route, 404 where row security hides it; never data.
    for (const name of ["trn07-b", "t1", "pa", "pu"]) { const g = await list(name, route); assert.ok([403, 404].includes(g.status) && !g.body.data, `${name} ${g.status}`); }
    for (const name of ["trn07-c", "p2", "supt2"]) assert.equal((await list(name, route)).status, 404, name);
  });

  it("the checklist, notes, location and post-trip rules are enforced", async () => {
    const { [VEHICLE_INSPECTION_ITEMS[0]]: _drop, ...missing } = PASS;
    for (const body of [
      { inspectionType: "pre_trip", checks: missing },
      { inspectionType: "pre_trip", checks: { ...PASS, horn: "yes" } },
      { inspectionType: "pre_trip", checks: { ...PASS, extra: true } },
      { inspectionType: "pre_trip", checks: BRAKES },
      { inspectionType: "pre_trip", checks: PASS, notes: "x".repeat(501) },
      { inspectionType: "mid_trip", checks: PASS },
      { inspectionType: "pre_trip", checks: PASS, runId: ID.s1 },
      { inspectionType: "post_trip", checks: PASS },
    ]) assert.deepEqual((await inspect("trn07-a", route, body)).body.error, "invalid_vehicle_inspection", JSON.stringify(body).slice(0, 80));
    assert.deepEqual((await inspect("trn07-a", route, { inspectionType: "pre_trip", checks: PASS, gps: "1,2" })).body.error, "location_not_accepted");

    assert.equal((await inspect("trn07-a", route, { inspectionType: "pre_trip", checks: { ...PASS, cleanliness: false }, notes: "Mud on floor" })).body.data.result, "needs_attention");
    const started = await as("trn07-a")("POST", "/api/transport/runs", { routeId: route });
    assert.equal(started.status, 201, JSON.stringify(started.body));
    const runId = started.body.data.id;
    const early = await inspect("trn07-a", route, { inspectionType: "post_trip", runId, checks: PASS });
    assert.deepEqual([early.status, early.body.error], [409, "run_must_be_completed_for_post_trip_inspection"]);
    assert.equal((await as("trn07-a")("POST", `/api/transport/runs/${runId}/complete`, {})).status, 200);
    assert.equal((await inspect("trn07-a", route, { inspectionType: "post_trip", runId, checks: PASS })).status, 201);
  });

  it("an out-of-service pre-trip blocks today's run, and a later pass doesn't lift it", async () => {
    const none = await as("trn07-a")("POST", "/api/transport/runs", { routeId: oosRoute });
    assert.deepEqual([none.status, none.body.error], [409, "pre_trip_inspection_required"]);
    assert.equal((await inspect("trn07-a", oosRoute, { inspectionType: "pre_trip", checks: BRAKES, notes: "Brakes soft" })).body.data.result, "out_of_service");
    assert.equal((await inspect("trn07-a", oosRoute, { inspectionType: "pre_trip", checks: PASS })).status, 201);
    const blocked = await as("trn07-a")("POST", "/api/transport/runs", { routeId: oosRoute });
    assert.deepEqual([blocked.status, blocked.body.error], [409, "vehicle_out_of_service"]);
    // The database gate (db/199) holds the same rule for a direct INSERT.
    await assert.rejects(asA("INSERT INTO transport_runs(district_id,school_id,route_id,driver_user_id,service_date) VALUES($1,$2,$3,$4,$5::date)",
      [ID.d1, ID.s1, oosRoute, DRV_A, today]), code("42501"));
  });

  it("direct SQL as the runtime role: today only, the route's bus, server clock, append-only", async () => {
    const ok = await asA(...row({ createdAt: "2020-01-01T00:00:00Z" }));
    assert.deepEqual([ok.rowCount, ok.rows[0].service_date, ok.rows[0].fresh], [1, today, true], "valid row; created_at is the server's");
    await assert.rejects(asA(...row({ date: shift(1) })), code("23514"), "a pre-trip for tomorrow");
    await assert.rejects(asA(...row({ date: shift(-1) })), code("23514"), "a backdated pre-trip");
    await assert.rejects(asA(...row({ bus: "Bus 99" })), code("23514"), "another bus label");
    await assert.rejects(asRole("driver", DRV_B, ID.s1, ...row({ driver: DRV_B })), code(["42501", "23514"]), "a driver not on the route");
    await assert.rejects(asRole("driver", DRV_B, ID.s1, ...row()), code(["42501", "23514"]), "as another driver");
    await assert.rejects(asRole("principal", USERS.p1[0], ID.s1, ...row({ driver: USERS.p1[0] })), code(["42501", "23514"]), "a principal");

    assert.equal((await inspect("trn07-a", route, { inspectionType: "pre_trip", checks: PASS })).status, 201);
    const id = (await admin.query("SELECT id FROM transport_vehicle_inspections")).rows[0].id;
    await assert.rejects(asA("UPDATE transport_vehicle_inspections SET result='out_of_service' WHERE id=$1", [id]), code("42501"));
    await assert.rejects(asA("DELETE FROM transport_vehicle_inspections WHERE id=$1", [id]), code("42501"));
    await assert.rejects(asRole("principal", USERS.p1[0], ID.s1, "DELETE FROM transport_vehicle_inspections WHERE id=$1", [id]), code("42501"));

    const started = await as("trn07-a")("POST", "/api/transport/runs", { routeId: route });
    assert.deepEqual([started.status, started.body.data.status], [201, "in_progress"]);
    const runId = started.body.data.id;
    await assert.rejects(asA(...row({ runId, type: "post_trip" })), code("42501"), "a post-trip before the run is completed");
  });
});
