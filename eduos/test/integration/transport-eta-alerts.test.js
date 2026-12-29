// TRN-ETA verifies driver presets, stop-scoped guardian alerts and tenant boundaries.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to PostgreSQL to run";
const DRIVER = "a0000000-0000-4000-8000-0000000000e3";
const DRIVER2 = "a0000000-0000-4000-8000-0000000000e5";
const OTHER_GUARDIAN = "a0000000-0000-4000-8000-0000000000e6";
const ROUTE_B_GUARDIAN = "a0000000-0000-4000-8000-0000000000e8";
const STUDENT = "b0000000-0000-4000-8000-0000000000e1";
const ROUTE_B_STUDENT = "b0000000-0000-4000-8000-0000000000e2";
const REDIRECT = "org.eduos.app:/oauth2redirect";
const pkce = () => { const verifier = crypto.randomBytes(48).toString("base64url"); return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") }; };

describe("TRN-ETA arrival alerts", { skip }, () => {
  let db, idp, server, admin, appDb, s = {}, driverApi, driver2Api, route, routeB, runId, runBId, stop1, stop2;
  const as = n => client(server.base, s[n]);
  const bearer = (token, csrf) => async (method, path, body, includeCsrf = true) => {
    const headers = { authorization: `Bearer ${token}` };
    if (includeCsrf) headers["x-csrf-token"] = csrf;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${server.base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  async function native(subject) {
    const { verifier, challenge } = pkce();
    const start = await fetch(`${server.base}/auth/login?${new URLSearchParams({ next: "native", app_challenge: challenge, app_redirect: REDIRECT })}`, { redirect: "manual" });
    const auth = new URL(start.headers.get("location")), code = crypto.randomBytes(12).toString("hex");
    idp.codes.set(code, { sub: subject, nonce: auth.searchParams.get("nonce"), email: `${subject}@test.invalid`, email_verified: true });
    const cookie = start.headers.getSetCookie().map(c => c.split(";")[0]).find(c => c.startsWith("eduos_oidc_state_"));
    const callback = await fetch(`${server.base}/auth/callback?code=${code}&state=${encodeURIComponent(auth.searchParams.get("state"))}`, { redirect: "manual", headers: { cookie } });
    const handoff = new URL(callback.headers.get("location")).searchParams.get("code");
    return (await (await fetch(`${server.base}/auth/native/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: handoff, code_verifier: verifier }) })).json());
  }
  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, NATIVE_APP_REDIRECT_URIS: REDIRECT });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, role] of [[DRIVER, "eta-driver", "driver"], [DRIVER2, "eta-driver-2", "driver"], [OTHER_GUARDIAN, "eta-guardian", "parent"], [ROUTE_B_GUARDIAN, "eta-route-b-guardian", "parent"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$4,$5)", [id, idp.issuer, sub, sub, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [id, ID.d1, ID.s1, role]);
    }
    await admin.query("INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level) VALUES($1,$2,$3,'ETA-STUDENT','Eta Student','4')", [STUDENT, ID.d1, ID.s1]);
    await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES($1,$2,$3,'guardian')", [ID.d1, OTHER_GUARDIAN, STUDENT]);
    await admin.query("INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level) VALUES($1,$2,$3,'ETA-B-STUDENT','Route B Student','4')", [ROUTE_B_STUDENT, ID.d1, ID.s1]);
    await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES($1,$2,$3,'guardian')", [ID.d1, ROUTE_B_GUARDIAN, ROUTE_B_STUDENT]);
    appDb = new pg.Client(db.appUrl); await appDb.connect(); server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["p1", "p2", "pa", "pb", "t1", "supt1", "supt2"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    for (const [sub, set] of [["eta-driver", "driverApi"], ["eta-driver-2", "driver2Api"]]) {
      const token = await native(sub); assert.ok(token.sessionToken && token.csrfToken); if (set === "driverApi") driverApi = bearer(token.sessionToken, token.csrfToken); else driver2Api = bearer(token.sessionToken, token.csrfToken);
    }
    s.guardian2 = await login(server.base, idp, "eta-guardian", { email: "eta-guardian@test.invalid", email_verified: true });
    s.routeBGuardian = await login(server.base, idp, "eta-route-b-guardian", { email: "eta-route-b-guardian@test.invalid", email_verified: true });
    const created = await as("p1")("POST", "/api/transport/routes", { name: "ETA route", busLabel: "Bus ETA", direction: "am", driverUserId: DRIVER,
      stops: [{ name: "S1", lat: 40, lng: -75 }, { name: "S2", lat: 40.2, lng: -75 }, { name: "School", isSchool: true }] });
    assert.equal(created.status, 201, JSON.stringify(created.body)); route = created.body.data;
    const routeCreated = await as("p1")("GET", "/api/transport/routes");
    const stops = routeCreated.body.data.find(x => x.id === route.id).stops; stop1 = stops[0].id; stop2 = stops[1].id;
    for (const studentId of [ID.alice, ID.bob, STUDENT]) assert.equal((await as("p1")("POST", `/api/transport/routes/${route.id}/riders`, { studentId, stopId: studentId === ID.bob ? stop2 : stop1 })).status, 201);
    const createdB = await as("p1")("POST", "/api/transport/routes", { name: "ETA other", busLabel: "Other bus", direction: "pm", driverUserId: DRIVER2, stops: [{ name: "B stop", lat: 40, lng: -75 }] });
    assert.equal(createdB.status, 201); routeB = createdB.body.data;
    const routeBStops = (await as("p1")("GET", "/api/transport/routes")).body.data.find(x => x.id === routeB.id).stops;
    assert.equal((await as("p1")("POST", `/api/transport/routes/${routeB.id}/riders`, { studentId: ROUTE_B_STUDENT, stopId: routeBStops[0].id })).status, 201);
    const { VEHICLE_INSPECTION_ITEMS } = await import("../../src/transport-inspections.js");
    const checks = Object.fromEntries(VEHICLE_INSPECTION_ITEMS.map(k => [k, true]));
    assert.equal((await driverApi("POST", `/api/transport/routes/${route.id}/inspections`, { inspectionType: "pre_trip", checks })).status, 201);
    assert.equal((await driver2Api("POST", `/api/transport/routes/${routeB.id}/inspections`, { inspectionType: "pre_trip", checks })).status, 201);
    const started = await driverApi("POST", "/api/transport/runs", { routeId: route.id }); assert.equal(started.status, 201); runId = started.body.data.id;
    const startedB = await driver2Api("POST", "/api/transport/runs", { routeId: routeB.id }); assert.equal(startedB.status, 201); runBId = startedB.body.data.id;
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("fires once per stop and preset for only opted-in guardians at that stop", async () => {
    const pref = "/api/transport/arrival-alerts/preference";
    const prefWrite = await as("guardian2")("PUT", pref, { enabled: false }); assert.equal(prefWrite.status, 200);
    const preferences = await admin.query("SELECT user_id,transport_arrival_alerts_enabled FROM user_preferences WHERE district_id=$1 AND transport_arrival_alerts_enabled=false", [ID.d1]);
    assert.deepEqual(preferences.rows, [{ user_id: OTHER_GUARDIAN, transport_arrival_alerts_enabled: false }]);
    const todayRun = async (api, id) => (await api("GET", "/api/transport/today")).body.data.routes.find(r => r.run?.id === id)?.run;
    assert.deepEqual((await todayRun(driverApi, runId)).arrivalAlertMinutes, []);
    const set = await driverApi("PUT", `/api/transport/runs/${runId}/arrival-alerts`, { minutes: [15, 10] });
    assert.equal(set.status, 200); assert.deepEqual(set.body, { data: { minutes: [10, 15] } });
    // The driver's own run read shows the presets; a school leader and the superintendent see the run without them.
    assert.deepEqual((await todayRun(driverApi, runId)).arrivalAlertMinutes, [10, 15]);
    for (const leader of ["p1", "supt1"]) {
      const seen = await todayRun(as(leader), runId);
      assert.ok(seen, leader); assert.equal(Object.hasOwn(seen, "arrivalAlertMinutes"), false, leader);
    }
    assert.deepEqual((await admin.query("SELECT arrival_alert_minutes FROM transport_runs WHERE id=$1", [runId])).rows[0].arrival_alert_minutes, [10, 15]);
    const path = `/api/transport/runs/${runId}/bus-location`;
    const post = await driverApi("POST", path, { lat: 39.946, lng: -75 }); assert.equal(post.status, 200, `${JSON.stringify(post.body)} ${server.log()}`); assert.equal(post.body.data.alertsSent, 1);
    const counts = await admin.query("SELECT stop_id,minutes FROM transport_arrival_alerts WHERE run_id=$1", [runId]);
    assert.deepEqual(counts.rows.map(x => [x.stop_id, Number(x.minutes)]), [[stop1, 15]]);
    const notificationRows = async user => (await admin.query("SELECT title,kind,channel FROM notification_outbox WHERE recipient_user_id=$1 AND ref_type='transport_run' AND ref_id=$2", [user, runId])).rows;
    const pa = await notificationRows(USERS.pa[0]); assert.equal(pa.length, 1); assert.equal(pa[0].kind, "transport"); assert.equal(pa[0].channel, "in_app");
    assert.match(pa[0].title, /Bus ETA/); assert.match(pa[0].title, /S1/); assert.doesNotMatch(pa[0].title, /Alice|Bob|Eta Student/);
    assert.equal((await notificationRows(USERS.pb[0])).length, 0); assert.equal((await notificationRows(OTHER_GUARDIAN)).length, 0);
    assert.equal((await notificationRows(ROUTE_B_GUARDIAN)).length, 0);
    const allAlertText = await admin.query("SELECT title,body FROM notification_outbox WHERE ref_type='transport_run' AND ref_id=$1", [runId]);
    assert.ok(allAlertText.rows.every(x => !/Alice|Bob|Eta Student/.test(`${x.title} ${x.body || ""}`)));
    for (let i=0;i<2;i++) { const repeated = await driverApi("POST", path, { lat: 39.946, lng: -75 }); assert.equal(repeated.status, 200); assert.equal(repeated.body.data.alertsSent, 0); }
    const concurrent = await Promise.all([driverApi("POST", path, { lat: 39.946, lng: -75 }), driverApi("POST", path, { lat: 39.946, lng: -75 })]);
    assert.ok(concurrent.every(x => x.status === 200 && x.body.data.alertsSent === 0));
    assert.equal(Number((await admin.query("SELECT count(*) FROM transport_arrival_alerts WHERE run_id=$1 AND stop_id=$2 AND minutes=15", [runId, stop1])).rows[0].count), 1);
    assert.equal((await notificationRows(USERS.pa[0])).length, 1);
    const closer = await driverApi("POST", path, { lat: 39.973, lng: -75 }); assert.equal(closer.status, 200); assert.equal(closer.body.data.alertsSent, 1);
    const closerRepeat = await driverApi("POST", path, { lat: 39.973, lng: -75 }); assert.equal(closerRepeat.status, 200); assert.equal(closerRepeat.body.data.alertsSent, 0);
    assert.equal(Number((await admin.query("SELECT count(*) FROM transport_arrival_alerts WHERE run_id=$1 AND stop_id=$2 AND minutes=10", [runId, stop1])).rows[0].count), 1);
    assert.equal((await notificationRows(USERS.pa[0])).length, 2);
    const audits = (await admin.query("SELECT detail FROM audit_events WHERE action='notify' AND resource_type='transport_arrival_alerts' AND resource_id=$1", [runId])).rows;
    assert.ok(audits.length); // Check with the route's random UUID taken out: one with a group starting "75" matched "-75" (about 1 run in 128).
    assert.ok(audits.every(x => /route=.*;stops=/.test(x.detail) && !/40\.|39\.9|-75|Alice|Bob/.test(x.detail.replace(`route=${route.id}`, "route="))));

    const routeBSet = await driver2Api("PUT", `/api/transport/runs/${runBId}/arrival-alerts`, { minutes: [15, 10] }); assert.equal(routeBSet.status, 200);
    const routeBPost = await driver2Api("POST", `/api/transport/runs/${runBId}/bus-location`, { lat: 39.99, lng: -75 }); assert.equal(routeBPost.status, 200);
    assert.equal(Number((await admin.query("SELECT count(*) FROM transport_arrival_alerts WHERE run_id=$1", [runBId])).rows[0].count), 2);
    const routeBNotices = await admin.query("SELECT title FROM notification_outbox WHERE recipient_user_id=$1 AND ref_type='transport_run' AND ref_id=$2 AND channel='in_app'", [ROUTE_B_GUARDIAN, runBId]);
    assert.equal(routeBNotices.rowCount, 1); assert.match(routeBNotices.rows[0].title, /10 minutes/);
    assert.equal((await as("t1")("PUT", `/api/transport/runs/${runId}/arrival-alerts`, { minutes: [] })).status, 403);
    assert.equal((await as("p1")("PUT", `/api/transport/runs/${runId}/arrival-alerts`, { minutes: [] })).status, 403);
    assert.equal((await as("supt2")("PUT", `/api/transport/runs/${runId}/arrival-alerts`, { minutes: [] })).status, 403);
  });

  it("APP-02: a guardian the custody choice keeps from a child gets no bus notice about them", async () => {
    // Alice's guardian, restricted, with the district extending restrictions to the parent app.
    assert.equal((await as("p1")("POST", `/api/students/${ID.alice}/custody-restrictions`, { userId: USERS.pa[0], kind: "court_order", basis: "Court order on file, case 77" })).status, 201);
    assert.equal((await as("supt1")("PUT", "/api/custody-scope", { level: "district", parentApp: true, safetyAlerts: false })).status, 200);
    const created = await as("p1")("POST", "/api/transport/routes", { name: "ETA custody", busLabel: "Bus Custody", direction: "pm", driverUserId: DRIVER,
      stops: [{ name: "Home stop", lat: 40, lng: -75 }, { name: "School", isSchool: true }] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const custodyRoute = created.body.data.id;
    const [stop] = (await as("p1")("GET", "/api/transport/routes")).body.data.find(x => x.id === custodyRoute).stops;
    assert.equal((await as("p1")("POST", `/api/transport/routes/${custodyRoute}/riders`, { studentId: ID.alice, stopId: stop.id })).status, 201);
    const { VEHICLE_INSPECTION_ITEMS } = await import("../../src/transport-inspections.js");
    const checks = Object.fromEntries(VEHICLE_INSPECTION_ITEMS.map(k => [k, true]));
    assert.equal((await driverApi("POST", `/api/transport/routes/${custodyRoute}/inspections`, { inspectionType: "pre_trip", checks })).status, 201);
    const started = await driverApi("POST", "/api/transport/runs", { routeId: custodyRoute }); assert.equal(started.status, 201, JSON.stringify(started.body));
    const custodyRun = started.body.data.id;
    const since = new Date();
    try {
      assert.equal((await driverApi("PUT", `/api/transport/runs/${custodyRun}/arrival-alerts`, { minutes: [10] })).status, 200);
      assert.equal((await driverApi("POST", `/api/transport/runs/${custodyRun}/bus-location`, { lat: 39.99, lng: -75 })).status, 200);
      const boarded = await driverApi("POST", `/api/transport/runs/${custodyRun}/checkins`, { studentId: ID.alice, stopId: stop.id, event: "boarded" });
      assert.equal(boarded.status, 201, JSON.stringify(boarded.body));
      const got = await admin.query("SELECT title FROM notification_outbox WHERE recipient_user_id=$1 AND kind='transport' AND created_at>=$2", [USERS.pa[0], since]);
      assert.deepEqual(got.rows, []);
      const other = await admin.query("SELECT title FROM notification_outbox WHERE recipient_user_id=$1 AND kind='transport' AND channel='in_app' AND created_at>=$2", [USERS.tp[0], since]);
      assert.equal(other.rows.length, 2, "the other parent still gets the arrival alert and the boarding notice");
    } finally {
      await admin.query("UPDATE transport_runs SET status='completed',completed_at=now() WHERE id=$1", [custodyRun]);
      await as("supt1")("PUT", "/api/custody-scope", { level: "district", parentApp: false, safetyAlerts: false });
    }
  });

  it("validates writes, protects preferences and enforces runtime role boundaries", async () => {
    const path = `/api/transport/runs/${runId}/arrival-alerts`;
    for (const body of [{ minutes: [0] }, { minutes: [31] }, { minutes: [10,10] }, { minutes: [1,2,3,4] }, { minutes: ["10"] }, { minutes: [10.5] }, {}, { minutes: [], extra: true }]) {
      const r = await driverApi("PUT", path, body); assert.deepEqual([r.status, r.body.error], [400, "invalid_arrival_alerts"]);
    }
    const noCsrf = await driverApi("PUT", path, { minutes: [] }, false); assert.equal(noCsrf.status, 403);
    const other = await driver2Api("PUT", path, { minutes: [] }); assert.deepEqual([other.status, other.body.error], [403, "not_your_run"]);
    assert.equal((await as("pa")("PUT", path, { minutes: [] })).status, 403);
    const pref = "/api/transport/arrival-alerts/preference";
    const defaultPref = await as("pa")("GET", pref); assert.deepEqual(defaultPref.body, { data: { enabled: true } }); assert.equal(defaultPref.status, 200);
    const noPreferenceCsrf = await fetch(`${server.base}${pref}`, { method: "PUT", headers: { cookie: s.pa.cookie, "content-type": "application/json" }, body: JSON.stringify({ enabled: false }) });
    assert.equal(noPreferenceCsrf.status, 403);
    for (const body of [{ enabled: true, extra: 1 }, { enabled: "false" }]) assert.equal((await as("pa")("PUT", pref, body)).body.error, "invalid_arrival_alert_preference");
    assert.equal((await as("t1")("GET", pref)).status, 403); assert.equal((await as("p1")("GET", pref)).status, 403);
    assert.equal((await as("t1")("PUT", pref, { enabled: false })).status, 403);
    const invalidRoute = await as("p1")("POST", "/api/transport/routes", { name: "Invalid coordinates", busLabel: "Bus", direction: "pm", stops: [{ name: "bad", lat: 40 }] });
    assert.deepEqual([invalidRoute.status, invalidRoute.body.error], [400, "invalid_route"]);
    await admin.query("UPDATE transport_routes SET driver_user_id=$2 WHERE id=$1", [route.id, DRIVER2]);
    const reassigned = await driverApi("PUT", path, { minutes: [] }); assert.deepEqual([reassigned.status, reassigned.body.error], [403, "not_your_run"]);
    // The route's new driver sees the first driver's open run, but not its presets; the first driver no longer sees the route.
    const newDriverRoutes = (await driver2Api("GET", "/api/transport/today")).body.data.routes;
    const takenOver = newDriverRoutes.find(r => r.id === route.id)?.run;
    assert.equal(takenOver?.id, runId); assert.equal(Object.hasOwn(takenOver, "arrivalAlertMinutes"), false);
    assert.deepEqual(newDriverRoutes.find(r => r.id === routeB.id).run.arrivalAlertMinutes, [10, 15]);
    assert.equal((await driverApi("GET", "/api/transport/today")).body.data.routes.some(r => r.id === route.id), false);
    await admin.query("UPDATE transport_routes SET driver_user_id=$2 WHERE id=$1", [route.id, DRIVER]);
    const sql = await (await import("node:fs/promises")).readFile(new URL("../../db/216_transport_eta_alerts.sql", import.meta.url), "utf8");
    assert.ok(!sql.includes("eduos_app")); assert.match(sql, /ENABLE ROW LEVEL SECURITY/); assert.match(sql, /FORCE ROW LEVEL SECURITY/);
    assert.equal((sql.match(/REVOKE ALL ON FUNCTION .* FROM PUBLIC/g) || []).length, 2); assert.equal((sql.match(/SET search_path = public, pg_temp/g) || []).length, 2); assert.doesNotMatch(sql, /^\s*student_id\s+uuid/im);
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','parent',true),set_config('app.school_id',$3,true)", [ID.d1, USERS.pa[0], ID.s1]);
      assert.equal((await appDb.query("SELECT * FROM transport_arrival_alerts WHERE run_id=$1", [runId])).rowCount, 0);
      await appDb.query("SAVEPOINT reject_delete");
      await assert.rejects(appDb.query("DELETE FROM transport_arrival_alerts WHERE run_id=$1", [runId]), e => e.code === "42501");
      await appDb.query("ROLLBACK TO SAVEPOINT reject_delete");
      assert.equal((await appDb.query("SELECT * FROM eduos_transport_arrival_recipients($1,$2)", [runId, stop1])).rowCount, 0);
    } finally { await appDb.query("ROLLBACK"); }
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','driver',true),set_config('app.school_id',$3,true)", [ID.d1, DRIVER, ID.s1]);
      await appDb.query("SAVEPOINT reject_alert_update");
      await assert.rejects(appDb.query("UPDATE transport_arrival_alerts SET minutes=1 WHERE run_id=$1", [runId]), e => e.code === "42501");
      await appDb.query("ROLLBACK TO SAVEPOINT reject_alert_update");
      await appDb.query("SAVEPOINT reject_driver_delete");
      await assert.rejects(appDb.query("DELETE FROM transport_arrival_alerts WHERE run_id=$1", [runId]), e => e.code === "42501");
      await appDb.query("ROLLBACK TO SAVEPOINT reject_driver_delete");
      await appDb.query("SAVEPOINT reject_unconfigured_preset");
      await assert.rejects(appDb.query(`INSERT INTO transport_arrival_alerts(run_id,district_id,school_id,route_id,stop_id,minutes)
        VALUES($1,$2,$3,$4,$5,2)`, [runId, ID.d1, ID.s1, route.id, stop1]), e => e.code === "42501");
      await appDb.query("ROLLBACK TO SAVEPOINT reject_unconfigured_preset");
    } finally { await appDb.query("ROLLBACK"); }
    for (const [district, role, user, school] of [
      [ID.d1, "driver", DRIVER2, ID.s1],
      [ID.d1, "chief_of_staff", "a0000000-0000-4000-8000-000000000001", ID.s1],
      [ID.d1, "teacher", USERS.t1[0], ID.s1], [ID.d1, "parent", USERS.pb[0], ID.s1], [ID.d2, "superintendent", USERS.supt2[0], ID.sd2]
    ]) {
      await appDb.query("BEGIN");
      try {
        await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [district, user, role, school]);
        assert.equal((await appDb.query("SELECT * FROM transport_arrival_alerts WHERE run_id=$1", [runId])).rowCount, 0, role);
        if (role === "parent" || role === "driver") assert.equal((await appDb.query("SELECT * FROM eduos_transport_arrival_recipients($1,$2)", [runId, stop1])).rowCount, 0);
        if (role === "driver") {
          await appDb.query("SAVEPOINT reject_other_driver_insert");
          await assert.rejects(appDb.query(`INSERT INTO transport_arrival_alerts(run_id,district_id,school_id,route_id,stop_id,minutes)
            VALUES($1,$2,$3,$4,$5,2)`, [runId, ID.d1, ID.s1, route.id, stop1]), e => e.code === "42501");
          await appDb.query("ROLLBACK TO SAVEPOINT reject_other_driver_insert");
        }
        await appDb.query("ROLLBACK");
      } catch (e) { await appDb.query("ROLLBACK"); throw e; }
    }
  });

  it("rejects location on check-ins and inspections and retention removes completed-run alerts", async () => {
    const { VEHICLE_INSPECTION_ITEMS } = await import("../../src/transport-inspections.js");
    const checks = Object.fromEntries(VEHICLE_INSPECTION_ITEMS.map(k => [k, true]));
    const inspection = await driverApi("POST", `/api/transport/routes/${route.id}/inspections`, { inspectionType: "pre_trip", checks, lat: 40, lng: -75 });
    assert.deepEqual([inspection.status, inspection.body.error], [400, "location_not_accepted"]);
    const checkin = await driverApi("POST", `/api/transport/runs/${runId}/checkins`, { studentId: ID.alice, stopId: stop1, event: "boarded", lat: 40, lng: -75 });
    assert.deepEqual([checkin.status, checkin.body.error], [400, "location_not_accepted"]);
    await admin.query("UPDATE transport_runs SET status='completed',completed_at=now() WHERE id=$1", [runId]);
    const completed = await driverApi("PUT", `/api/transport/runs/${runId}/arrival-alerts`, { minutes: [] }); assert.deepEqual([completed.status, completed.body.error], [409, "run_not_in_progress"]);
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);
      const before = await admin.query(`SELECT count(*) FROM transport_arrival_alerts a JOIN transport_runs x ON x.id=a.run_id
        WHERE a.district_id=$1 AND x.status<>'in_progress'`, [ID.d1]);
      const count = await admin.query("SELECT eduos_retention_feature_transport_eta('{}'::jsonb) AS result");
      assert.equal(count.rows[0].result.transport_arrival_alerts, Number(before.rows[0].count));
      assert.equal(Number((await admin.query("SELECT count(*) FROM transport_arrival_alerts WHERE run_id=$1", [runId])).rows[0].count), 0);
      await admin.query("COMMIT");
    } catch (e) { await admin.query("ROLLBACK"); throw e; }
  });
  it("db/403: a stop located later by PATCH fires a notice; only the run's driver gets distances, never coordinates", async () => {
    const created = await as("p1")("POST", "/api/transport/routes", { name: "ETA located later", busLabel: "Bus Late", direction: "am", driverUserId: DRIVER,
      stops: [{ name: "Late stop" }, { name: "School", isSchool: true }] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const lateRoute = created.body.data.id;
    const [late] = (await as("p1")("GET", "/api/transport/routes")).body.data.find(x => x.id === lateRoute).stops;
    assert.deepEqual([late.lat, late.lng], [null, null]);
    assert.equal((await as("p1")("POST", `/api/transport/routes/${lateRoute}/riders`, { studentId: ID.alice, stopId: late.id })).status, 201);
    assert.equal((await as("p1")("PATCH", `/api/transport/routes/${lateRoute}/stops/${late.id}`, { lat: 40, lng: -75 })).status, 200);
    const { VEHICLE_INSPECTION_ITEMS } = await import("../../src/transport-inspections.js");
    const checks = Object.fromEntries(VEHICLE_INSPECTION_ITEMS.map(k => [k, true]));
    assert.equal((await driverApi("POST", `/api/transport/routes/${lateRoute}/inspections`, { inspectionType: "pre_trip", checks })).status, 201);
    const started = await driverApi("POST", "/api/transport/runs", { routeId: lateRoute }); assert.equal(started.status, 201, JSON.stringify(started.body));
    const lateRun = started.body.data.id;
    try {
      assert.equal((await driverApi("PUT", `/api/transport/runs/${lateRun}/arrival-alerts`, { minutes: [10] })).status, 200);
      const post = await driverApi("POST", `/api/transport/runs/${lateRun}/bus-location`, { lat: 39.99, lng: -75 });
      assert.deepEqual([post.status, post.body.data?.alertsSent], [200, 1], JSON.stringify(post.body));
      const notices = (await admin.query("SELECT title FROM notification_outbox WHERE recipient_user_id=$1 AND ref_type='transport_run' AND ref_id=$2 AND channel='in_app'", [USERS.pa[0], lateRun])).rows;
      assert.equal(notices.length, 1); assert.match(notices[0].title, /Bus Late is about \d+ minutes from Late stop/);
      const distances = async (district, role, user, school) => {
        await appDb.query("BEGIN");
        try {
          await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [district, user, role, school ?? ""]);
          return (await appDb.query("SELECT * FROM eduos_transport_arrival_distances($1)", [lateRun])).rows;
        } finally { await appDb.query("ROLLBACK"); }
      };
      const own = await distances(ID.d1, "driver", DRIVER, ID.s1);
      assert.deepEqual(own.map(x => Object.keys(x).sort()), [["metres", "stop_id", "stop_name"]], "a distance, never a stop's coordinates");
      assert.equal(own[0].stop_id, late.id); assert.ok(Math.abs(own[0].metres - 1112) < 5, String(own[0].metres));
      for (const [district, role, user, school] of [[ID.d1, "driver", DRIVER2, ID.s1], [ID.d1, "driver", DRIVER, ID.s2], [ID.d1, "principal", USERS.p1[0], ID.s1],
        [ID.d1, "superintendent", USERS.supt1[0], null], [ID.d1, "teacher", USERS.t1[0], ID.s1], [ID.d1, "parent", USERS.pa[0], ID.s1], [ID.d2, "driver", DRIVER, ID.sd2]])
        assert.deepEqual(await distances(district, role, user, school), [], `${role} ${user} ${school}`);
    } finally {
      await admin.query("UPDATE transport_runs SET status='completed',completed_at=now() WHERE id=$1", [lateRun]);
    }
    assert.deepEqual(await (async () => {
      await appDb.query("BEGIN");
      try {
        await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','driver',true),set_config('app.school_id',$3,true)", [ID.d1, DRIVER, ID.s1]);
        return (await appDb.query("SELECT * FROM eduos_transport_arrival_distances($1)", [lateRun])).rows;
      } finally { await appDb.query("ROLLBACK"); }
    })(), [], "nothing once the run is completed");
  });
});
