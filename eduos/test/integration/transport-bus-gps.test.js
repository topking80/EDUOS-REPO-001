// TRN-GPS acceptance: one current bus position per active run, with role and tenant boundaries.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const APP_REDIRECT = "org.eduos.app:/oauth2redirect";
const UID = "a0000000-0000-4000-8000-0000000000e3";
const OTHER_PARENT = "a0000000-0000-4000-8000-0000000000e4";
const UID2 = "a0000000-0000-4000-8000-0000000000e5";
const OTHER_PARENT2 = "a0000000-0000-4000-8000-0000000000e6";
const STUDENT2 = "b0000000-0000-4000-8000-0000000000e1";
const D2_DRIVER = "a0000000-0000-4000-8000-0000000000e7";
const pkce = () => { const verifier = crypto.randomBytes(48).toString("base64url"); return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") }; };

describe("TRN-GPS bus location", { skip }, () => {
  let db, idp, server, admin, appDb, sessions = {}, route, runId, stopId, route2, runId2, route3, runId3, driverApi, driverApi2, d2DriverApi;
  const as = n => client(server.base, sessions[n]);
  const bearer = (token, csrf) => async (method, path, body, includeCsrf = true) => {
    const headers = { authorization: `Bearer ${token}` };
    if (includeCsrf) headers["x-csrf-token"] = csrf;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${server.base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  async function nativeDriver(subject) {
    const { verifier, challenge } = pkce();
    const start = await fetch(`${server.base}/auth/login?${new URLSearchParams({ next: "native", app_challenge: challenge, app_redirect: APP_REDIRECT })}`, { redirect: "manual" });
    const auth = new URL(start.headers.get("location"));
    const code = crypto.randomBytes(12).toString("hex");
    idp.codes.set(code, { sub: subject, nonce: auth.searchParams.get("nonce"), email: `${subject}@test.invalid`, email_verified: true });
    const stateCookie = start.headers.getSetCookie().map(c => c.split(";")[0]).find(c => c.startsWith("eduos_oidc_state_"));
    const callback = await fetch(`${server.base}/auth/callback?code=${code}&state=${encodeURIComponent(auth.searchParams.get("state"))}`, { redirect: "manual", headers: { cookie: stateCookie } });
    const handoff = new URL(callback.headers.get("location")).searchParams.get("code");
    const tokenRes = await fetch(`${server.base}/auth/native/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: handoff, code_verifier: verifier }) });
    return tokenRes.json();
  }
  const asRole = async (district, role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [district, user, role, school ?? ""]);
      return (await appDb.query(sql, params)).rows;
    } finally { await appDb.query("ROLLBACK"); }
  };
  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, NATIVE_APP_REDIRECT_URIS: APP_REDIRECT });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'gps-driver','GPS Driver','gps-driver@test.invalid')", [UID, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [UID, ID.d1, ID.s1]);
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'gps-driver-2','GPS Driver 2','gps-driver-2@test.invalid')", [UID2, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [UID2, ID.d1, ID.s1]);
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'gps-driver-d2','GPS Driver D2','gps-driver-d2@test.invalid')", [D2_DRIVER, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [D2_DRIVER, ID.d2, ID.sd2]);
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'gps-unrelated','Unrelated Parent','gps-unrelated@test.invalid')", [OTHER_PARENT, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'parent',true)", [OTHER_PARENT, ID.d1, ID.s1]);
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'gps-unrelated-2','Unrelated Parent 2','gps-unrelated-2@test.invalid')", [OTHER_PARENT2, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'parent',true)", [OTHER_PARENT2, ID.d1, ID.s1]);
    await admin.query("INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level) VALUES($1,$2,$3,'GPS-STUDENT','GPS Student','4')", [STUDENT2, ID.d1, ID.s1]);
    await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES($1,$2,$3,'guardian')", [ID.d1, OTHER_PARENT2, STUDENT2]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "supt2", "p1", "p2", "vp1", "pa", "pb", "t1", "pu", "tp"]) sessions[n] = await login(server.base, idp, n, { email_verified: true });
    sessions.unrelated = await login(server.base, idp, "gps-unrelated", { email: "gps-unrelated@test.invalid", email_verified: true });
    sessions.unrelated2 = await login(server.base, idp, "gps-unrelated-2", { email: "gps-unrelated-2@test.invalid", email_verified: true });
    const tok = await nativeDriver("gps-driver"); assert.ok(tok.sessionToken && tok.csrfToken); driverApi = bearer(tok.sessionToken, tok.csrfToken);
    const tok2 = await nativeDriver("gps-driver-2"); assert.ok(tok2.sessionToken && tok2.csrfToken); driverApi2 = bearer(tok2.sessionToken, tok2.csrfToken);
    const tokD2 = await nativeDriver("gps-driver-d2"); assert.ok(tokD2.sessionToken && tokD2.csrfToken); d2DriverApi = bearer(tokD2.sessionToken, tokD2.csrfToken);
    sessions.driver = await login(server.base, idp, "gps-driver", { email: "gps-driver@test.invalid", email_verified: true });
    const created = await as("p1")("POST", "/api/transport/routes", { name: "GPS acceptance", busLabel: "Bus GPS", direction: "am", driverUserId: UID, stops: [{ name: "Maple Stop" }] });
    assert.equal(created.status, 201, JSON.stringify(created.body)); route = created.body.data;
    stopId = (await as("p1")("GET", "/api/transport/routes")).body.data.find(r => r.id === route.id).stops[0].id;
    for (const studentId of [ID.alice, ID.bob]) assert.equal((await as("p1")("POST", `/api/transport/routes/${route.id}/riders`, { studentId, stopId })).status, 201);
    // Use the project's canonical checklist so additions to it fail clearly rather than bypass inspection.
    const { VEHICLE_INSPECTION_ITEMS } = await import("../../src/transport-inspections.js");
    const checkBody = Object.fromEntries(VEHICLE_INSPECTION_ITEMS.map(k => [k, true]));
    assert.equal((await driverApi("POST", `/api/transport/routes/${route.id}/inspections`, { inspectionType: "pre_trip", checks: checkBody })).status, 201);
    const started = await driverApi("POST", "/api/transport/runs", { routeId: route.id }); assert.equal(started.status, 201, JSON.stringify(started.body)); runId = started.body.data.id;
    const created2 = await as("p1")("POST", "/api/transport/routes", { name: "GPS second route", busLabel: "Bus GPS 2", direction: "pm", driverUserId: UID2, stops: [{ name: "Cedar Stop" }] });
    assert.equal(created2.status, 201, JSON.stringify(created2.body)); route2 = created2.body.data;
    const stop2 = (await as("p1")("GET", "/api/transport/routes")).body.data.find(r => r.id === route2.id).stops[0].id;
    assert.equal((await as("p1")("POST", `/api/transport/routes/${route2.id}/riders`, { studentId: STUDENT2, stopId: stop2 })).status, 201);
    assert.equal((await driverApi2("POST", `/api/transport/routes/${route2.id}/inspections`, { inspectionType: "pre_trip", checks: checkBody })).status, 201);
    const started2 = await driverApi2("POST", "/api/transport/runs", { routeId: route2.id }); assert.equal(started2.status, 201, JSON.stringify(started2.body)); runId2 = started2.body.data.id;
    const created3 = await as("p1")("POST", "/api/transport/routes", { name: "GPS fresh route", busLabel: "Bus GPS 3", direction: "am", driverUserId: UID, stops: [{ name: "Birch Stop" }] });
    assert.equal(created3.status, 201, JSON.stringify(created3.body)); route3 = created3.body.data;
    assert.equal((await driverApi("POST", `/api/transport/routes/${route3.id}/inspections`, { inspectionType: "pre_trip", checks: checkBody })).status, 201);
    const started3 = await driverApi("POST", "/api/transport/runs", { routeId: route3.id }); assert.equal(started3.status, 201, JSON.stringify(started3.body)); runId3 = started3.body.data.id;
    assert.equal((await driverApi2("POST", "/api/transport/runs/00000000-0000-4000-8000-000000000099/bus-location", { lat: 1, lng: 2 })).status, 404);
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("accepts the assigned phone session, overwrites one row and audits without coordinates", async () => {
    const path = `/api/transport/runs/${runId}/bus-location`;
    assert.equal((await driverApi("POST", path, { lat: 40.1, lng: -73.2, accuracyM: 12 })).status, 200);
    assert.equal((await driverApi("POST", path, { lat: 40.2, lng: -73.3 })).status, 200);
    assert.equal(Number((await admin.query("SELECT count(*) FROM transport_bus_positions WHERE run_id=$1", [runId])).rows[0].count), 1);
    const audits = (await admin.query("SELECT action,detail FROM audit_events WHERE resource_type='transport_bus_position' AND resource_id=$1", [runId])).rows;
    assert.equal(audits.filter(x => x.action === "share_start").length, 1);
    assert.ok(audits.every(x => !String(x.detail).includes("40.2") && !String(x.detail).includes("-73.3")));
    assert.equal((await as("driver")("POST", path, { lat: 40, lng: -73 })).status, 403);
  });
  it("returns only the bus location to the run's driver and authorized school and district leaders, never to a family", async () => {
    const path = `/api/transport/runs/${runId}/bus-location`;
    for (const who of ["supt1", "p1"]) {
      const response = await as(who)("GET", path); assert.equal(response.status, 200, who);
      assert.equal(response.body.data.lat, 40.2); assert.equal(response.body.data.lng, -73.3);
      assert.ok(!JSON.stringify(response.body).includes("Bob")); assert.ok(!JSON.stringify(response.body).includes(ID.bob));
      assert.ok(!JSON.stringify(response.body).includes(ID.alice)); assert.ok(!JSON.stringify(response.body).includes("riders"));
    }
    assert.equal((await driverApi("GET", path)).status, 200);
    // TRN-GPS (owner, 24 December 2026): a guardian whose child rides this run gets only the preset arrival notices.
    for (const who of ["pa", "pb"]) {
      const family = await as(who)("GET", path); assert.deepEqual([family.status, family.body.error], [403, "bus_location_denied"], who);
      assert.ok(!JSON.stringify(family.body).includes("40.2"), who);
    }
    assert.equal((await as("unrelated")("GET", path)).status, 404, "RLS hides a run no linked child rides");
    assert.equal((await as("supt2")("GET", path)).status, 404);
    assert.equal((await as("t1")("GET", path)).status, 403);
    assert.equal((await as("pu")("GET", path)).status, 403);
    assert.equal((await as("tp")("GET", path)).status, 403);
  });
  it("rejects malformed writes, non-drivers, missing CSRF and non-phone sessions", async () => {
    const path = `/api/transport/runs/${runId}/bus-location`;
    for (const body of [{ lat: 91, lng: 0 }, { lat: 0, lng: -181 }, { lat: "1", lng: 0 }, { lat: 0 }, { lat: 0, lng: 0, studentId: ID.alice }]) {
      const r = await driverApi("POST", path, body); assert.deepEqual([r.status, r.body.error], [400, "invalid_bus_location"]);
    }
    const csrf = await driverApi("POST", path, { lat: 0, lng: 0 }, false); assert.deepEqual([csrf.status, csrf.body.error], [403, "csrf_validation_failed"]);
    assert.equal((await as("pa")("POST", path, { lat: 0, lng: 0 })).status, 403);
    const invalidId = await driverApi("POST", "/api/transport/runs/not-a-uuid/bus-location", { lat: 0, lng: 0 });
    assert.deepEqual([invalidId.status, invalidId.body.error], [400, "invalid_bus_location"]);
  });
  it("enforces driver, reader and direct runtime-role boundaries across runs", async () => {
    const firstPath = `/api/transport/runs/${runId}/bus-location`;
    const secondPath = `/api/transport/runs/${runId2}/bus-location`;
    const ownPosition = await driverApi("POST", firstPath, { lat: 40.2, lng: -73.3 }); assert.equal(ownPosition.status, 200);
    const otherDriver = await driverApi2("POST", firstPath, { lat: 1, lng: 1 });
    assert.deepEqual([otherDriver.status, otherDriver.body.error], [403, "not_your_run"]);
    for (const r of await Promise.all([
      as("supt2")("POST", firstPath, { lat: 1, lng: 1 }), as("t1")("POST", firstPath, { lat: 1, lng: 1 }), as("pa")("POST", firstPath, { lat: 1, lng: 1 })
    ])) assert.equal(r.status, 403);
    const crossDriver = await d2DriverApi("POST", firstPath, { lat: 1, lng: 1 });
    assert.deepEqual([crossDriver.status, crossDriver.body.error], [404, "run_not_found"], "another district's driver can't see the run");
    const paSecond = await as("pa")("GET", secondPath); assert.deepEqual([paSecond.status, paSecond.body.error], [404, "run_not_found"]);
    const guardianFirst = await as("unrelated2")("GET", firstPath); assert.deepEqual([guardianFirst.status, guardianFirst.body.error], [404, "run_not_found"]);
    const params = [ID.d1, runId, ID.s1, route.id, UID2, 1, 2];
    await assert.rejects(asRole(ID.d1, "driver", UID2, ID.s1,
      `INSERT INTO transport_bus_positions(run_id,district_id,school_id,route_id,driver_user_id,lat,lng) VALUES($2,$1,$3,$4,$5,$6,$7)`, params), e => e.code === "42501");
    assert.equal((await asRole(ID.d1, "driver", UID2, ID.s1, "UPDATE transport_bus_positions SET lat=0 WHERE run_id=$1 RETURNING run_id", [runId])).length, 0);
    const vp = await as("vp1")("GET", firstPath); assert.equal(vp.status, 200); assert.equal(vp.body.data.lat, 40.2);
    assert.equal((await as("p2")("GET", firstPath)).status, 404, "another school's run is hidden");
  });
  it("rejects a past-day run and hides its position from the assigned driver", async () => {
    const old = await admin.query(`INSERT INTO transport_runs(district_id,school_id,route_id,driver_user_id,service_date,status)
      SELECT district_id,school_id,id,$2,eduos_school_today(school_id)-2,'in_progress' FROM transport_routes WHERE id=$1 RETURNING id`, [route2.id, UID2]);
    const oldId = old.rows[0].id;
    const posted = await driverApi2("POST", `/api/transport/runs/${oldId}/bus-location`, { lat: 1, lng: 1 });
    assert.deepEqual([posted.status, posted.body.error], [409, "run_not_in_progress"]);
    const read = await driverApi2("GET", `/api/transport/runs/${oldId}/bus-location`); assert.equal(read.status, 200); assert.equal(read.body.data, null);
  });
  it("stops taking positions 3 hours after the run started", async () => {
    const path = `/api/transport/runs/${runId2}/bus-location`;
    const before = (await admin.query("SELECT started_at FROM transport_runs WHERE id=$1", [runId2])).rows[0].started_at;
    try {
      await admin.query("UPDATE transport_runs SET started_at=now()-interval '2 hours 59 minutes' WHERE id=$1", [runId2]);
      assert.equal((await driverApi2("POST", path, { lat: 1, lng: 1 })).status, 200, "still inside 3 hours");
      await admin.query("UPDATE transport_runs SET started_at=now()-interval '3 hours 1 minute' WHERE id=$1", [runId2]);
      const late = await driverApi2("POST", path, { lat: 1.001, lng: 1 });
      assert.deepEqual([late.status, late.body.error], [409, "sharing_time_up"]);
      const kept = (await admin.query("SELECT lat FROM transport_bus_positions WHERE run_id=$1", [runId2])).rows[0];
      assert.equal(kept.lat, 1, "the refused position wasn't stored");
      const presets = await driverApi2("PUT", `/api/transport/runs/${runId2}/arrival-alerts`, { minutes: [5] });
      assert.equal(presets.status, 200, "the limit is on positions only, not on the run's presets");
    } finally {
      await admin.query("UPDATE transport_runs SET started_at=$2, arrival_alert_minutes='{}' WHERE id=$1", [runId2, before]);
      await admin.query("DELETE FROM transport_bus_positions WHERE run_id=$1", [runId2]);
    }
  });
  it("restricts direct runtime-role reads and deletes, and clears the fix on completion", async () => {
    for (const [role, user, school, district] of [["parent", USERS.pa[0], ID.s1, ID.d1], ["parent", OTHER_PARENT, ID.s1, ID.d1], ["teacher", USERS.t1[0], ID.s1, ID.d1], ["pupil", USERS.pu[0], ID.s1, ID.d1], ["chief_of_staff", "a0000000-0000-4000-8000-000000000001", ID.s1, ID.d1], ["superintendent", USERS.supt2[0], ID.sd2, ID.d2]])
      assert.equal((await asRole(district, role, user, school, "SELECT run_id FROM transport_bus_positions WHERE run_id=$1", [runId])).length, 0, role);
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','driver',true),set_config('app.school_id',$3,true)", [ID.d1, UID, ID.s1]);
      await assert.rejects(appDb.query("DELETE FROM transport_bus_positions WHERE run_id=$1", [runId]), e => e.code === "42501");
    } finally { await appDb.query("ROLLBACK"); }
    assert.equal((await driverApi("POST", `/api/transport/runs/${runId}/complete`, { confirmRidersOnBoard: true })).status, 200);
    assert.equal(Number((await admin.query("SELECT count(*) FROM transport_bus_positions WHERE run_id=$1", [runId])).rows[0].count), 0);
    assert.equal((await as("p1")("GET", `/api/transport/runs/${runId}/bus-location`)).body.data, null);
    const completed = await driverApi("POST", `/api/transport/runs/${runId}/bus-location`, { lat: 1, lng: 1 });
    assert.deepEqual([completed.status, completed.body.error], [409, "run_not_in_progress"]);
  });
  it("keeps location out of inspection and check-in payloads and verifies migration protections", async () => {
    for (const key of ["lat", "lng"]) {
      const r = await as("driver")("POST", `/api/transport/routes/${route.id}/inspections`, { inspectionType: "pre_trip", checks: {}, [key]: 0 });
      assert.deepEqual([r.status, r.body.error], [400, "location_not_accepted"]);
    }
    const sql = await (await import("node:fs/promises")).readFile(new URL("../../db/215_transport_bus_gps.sql", import.meta.url), "utf8");
    assert.ok(!sql.includes("eduos_app")); assert.match(sql, /ENABLE ROW LEVEL SECURITY/); assert.match(sql, /FORCE ROW LEVEL SECURITY/);
    assert.equal((sql.match(/REVOKE ALL ON FUNCTION .* FROM PUBLIC/g) || []).length, 2); assert.doesNotMatch(sql, /student_id/);
  });
  it("purges stale position rows through district retention", async () => {
    assert.equal((await driverApi("POST", `/api/transport/runs/${runId3}/bus-location`, { lat: 2, lng: 3 })).status, 200);
    await admin.query(`INSERT INTO transport_bus_positions(run_id,district_id,school_id,route_id,driver_user_id,lat,lng,recorded_at)
      VALUES($1,$2,$3,$4,$5,1,2,now()-interval '13 hours')`, [runId2, ID.d1, ID.s1, route2.id, UID2]);
    await admin.query(`INSERT INTO transport_bus_positions(run_id,district_id,school_id,route_id,driver_user_id,lat,lng)
      VALUES($1,$2,$3,$4,$5,4,5)`, [runId, ID.d1, ID.s1, route.id, UID]);
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);
      const counts = (await admin.query("SELECT eduos_retention_feature_transport_gps('{}'::jsonb) AS counts")).rows[0].counts;
      assert.equal(counts.transport_bus_positions, 2);
      assert.equal(Number((await admin.query("SELECT count(*) FROM transport_bus_positions WHERE run_id=$1", [runId2])).rows[0].count), 0);
      assert.equal(Number((await admin.query("SELECT count(*) FROM transport_bus_positions WHERE run_id=$1", [runId])).rows[0].count), 0);
      assert.equal(Number((await admin.query("SELECT count(*) FROM transport_bus_positions WHERE run_id=$1", [runId3])).rows[0].count), 1);
      await admin.query("COMMIT");
    } catch (e) { await admin.query("ROLLBACK"); throw e; }
  });
  it("never shows a guardian the position, before or after their child's rider assignment is revoked", async () => {
    const path = `/api/transport/runs/${runId2}/bus-location`;
    const riding = await as("unrelated2")("GET", path);
    assert.deepEqual([riding.status, riding.body.error], [403, "bus_location_denied"]);
    assert.equal((await as("p1")("DELETE", `/api/transport/routes/${route2.id}/riders/${STUDENT2}`)).status, 200);
    const revoked = await as("unrelated2")("GET", path);
    assert.deepEqual([revoked.status, revoked.body.error], [404, "run_not_found"]);
  });
  it("stops the previous driver once the route is reassigned during an open run", async () => {
    await admin.query("UPDATE transport_routes SET driver_user_id=$1 WHERE id=$2", [UID2, route3.id]);
    const posted = await driverApi("POST", `/api/transport/runs/${runId3}/bus-location`, { lat: 3, lng: 4 });
    assert.deepEqual([posted.status, posted.body.error], [403, "not_your_run"]);
    await assert.rejects(asRole(ID.d1, "driver", UID, ID.s1, "UPDATE transport_bus_positions SET lat=0 WHERE run_id=$1", [runId3]), e => e.code === "42501");
    await admin.query("DELETE FROM transport_bus_positions WHERE run_id=$1", [runId3]);
    await assert.rejects(asRole(ID.d1, "driver", UID, ID.s1,
      "INSERT INTO transport_bus_positions(run_id,district_id,school_id,route_id,driver_user_id,lat,lng) VALUES($1,$2,$3,$4,$5,1,2)", [runId3, ID.d1, ID.s1, route3.id, UID]), e => e.code === "42501");
    // A row can't be labelled with a school other than its run's, even by that run's driver.
    await assert.rejects(asRole(ID.d1, "driver", UID2, ID.s2,
      "INSERT INTO transport_bus_positions(run_id,district_id,school_id,route_id,driver_user_id,lat,lng) VALUES($1,$2,$3,$4,$5,1,2)", [runId2, ID.d1, ID.s2, route2.id, UID2]), e => e.code === "42501");
  });
});
