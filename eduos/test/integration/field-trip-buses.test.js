// TRN-GPS follow-up (owner, 26 December 2026, "Link the trip"; db/405): the school's leads put a bus route on a field
// trip. On the trip's date, while it is approved, that route's run takes the bus's position until 1 hour after the trip's
// planned return in the school's time zone, or 3 hours from the run's start if that is later. Every other run, a
// cancelled or planned trip's, or a run on another date keeps the 3 hours. Other roles and schools can't link, on the
// API or on direct SQL as the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const APP_REDIRECT = "org.eduos.app:/oauth2redirect";
const DRIVER = "a0000000-0000-4000-8000-0000000000f1";
const DRIVER2 = "a0000000-0000-4000-8000-0000000000f2";
// The school's zone puts its clock at about noon now, so a return time a little before or after now never crosses
// midnight, and the school's date is the UTC date (the trip guard's "today"). Etc/GMT-N is UTC+N.
const OFFSET = 12 - new Date().getUTCHours();
const ZONE = OFFSET === 0 ? "UTC" : `Etc/GMT${OFFSET > 0 ? "-" : "+"}${Math.abs(OFFSET)}`;
const local = (minutes = 0) => new Date(Date.now() + OFFSET * 3600000 + minutes * 60000);
const TODAY = local().toISOString().slice(0, 10);
const at = minutes => local(minutes).toISOString().slice(11, 16);
const ahead = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const pkce = () => { const verifier = crypto.randomBytes(48).toString("base64url"); return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") }; };

describe("TRN-GPS field trip buses", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, driverApi, driver2Api, route, route2, runId, s2Route;
  const as = n => client(server.base, sessions[n]);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const bearer = (token, csrf) => async (method, path, body) => {
    const headers = { authorization: `Bearer ${token}`, "x-csrf-token": csrf };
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
    const res = await fetch(`${server.base}/auth/native/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: handoff, code_verifier: verifier }) });
    const tok = await res.json(); assert.ok(tok.sessionToken && tok.csrfToken);
    return bearer(tok.sessionToken, tok.csrfToken);
  }
  const asRole = async ([role, user, school, district = ID.d1], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)",
        [district, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], P2 = ["principal", USERS.p2[0], ID.s2], T1 = ["teacher", USERS.t1[0], ID.s1],
    PA = ["parent", USERS.pa[0], ID.s1], DR = ["driver", DRIVER, ID.s1], DR2 = ["driver", DRIVER2, ID.s1], SUPT2 = ["superintendent", USERS.supt2[0], null, ID.d2];
  const trip = async (body = {}, decision = "approve") => {
    const t = expect(await as("p1")("POST", "/api/field-trips", { title: "Lake trip", destination: "Blue Lake", tripDate: TODAY, departsAt: "06:00", returnsAt: at(30), ...body }), 201);
    if (decision) expect(await as("p1")("POST", `/api/field-trips/${t.id}/decision`, { decision }), 200);
    return t;
  };
  const link = (t, routeId = route.id, who = "p1") => as(who)("POST", `/api/field-trips/${t.id}/buses`, { routeId });
  const unlink = (t, routeId = route.id, who = "p1") => as(who)("DELETE", `/api/field-trips/${t.id}/buses/${routeId}`);
  const post = () => driverApi("POST", `/api/transport/runs/${runId}/bus-location`, { lat: 40.1, lng: -73.2 });
  const startedAgo = minutes => admin.query("UPDATE transport_runs SET started_at=now()-make_interval(mins=>$2) WHERE id=$1", [runId, minutes]);
  const returnsAt = (t, minutesFromNow) => admin.query("UPDATE field_trips SET returns_at=$2 WHERE activity_id=$1", [t.id, at(minutesFromNow)]);
  const ownRun = async () => (await driverApi("GET", "/api/transport/today")).body.data.routes.find(r => r.id === route.id).run;
  const clean = async () => {
    await admin.query("DELETE FROM field_trip_buses");
    await admin.query("DELETE FROM field_trips"); await admin.query("DELETE FROM school_activities WHERE kind='field_trip'");
    await admin.query("DELETE FROM transport_bus_positions");
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, NATIVE_APP_REDIRECT_URIS: APP_REDIRECT });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("UPDATE schools SET timezone=$1 WHERE id=$2", [ZONE, ID.s1]);
    for (const [id, sub] of [[DRIVER, "trip-driver"], [DRIVER2, "trip-driver-2"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$3,$4)", [id, idp.issuer, sub, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [id, ID.d1, ID.s1]);
    }
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["p1", "p2", "vp1", "t1", "pa", "supt1", "supt2"]) sessions[n] = await login(server.base, idp, n, { email_verified: true });
    sessions.driver = await login(server.base, idp, "trip-driver", { email: "trip-driver@test.invalid", email_verified: true });
    driverApi = await nativeDriver("trip-driver"); driver2Api = await nativeDriver("trip-driver-2");
    route = expect(await as("p1")("POST", "/api/transport/routes", { name: "Lake bus", busLabel: "Bus 9", direction: "am", driverUserId: DRIVER, stops: [{ name: "Oak Stop" }] }), 201);
    route2 = expect(await as("p1")("POST", "/api/transport/routes", { name: "Hill bus", busLabel: "Bus 11", direction: "pm", driverUserId: DRIVER2, stops: [{ name: "Elm Stop" }] }), 201);
    s2Route = expect(await as("p2")("POST", "/api/transport/routes", { name: "Other school", busLabel: "Bus 30", direction: "am", stops: [{ name: "Pine Stop" }] }), 201);
    const { VEHICLE_INSPECTION_ITEMS } = await import("../../src/transport-inspections.js");
    const checks = Object.fromEntries(VEHICLE_INSPECTION_ITEMS.map(k => [k, true]));
    expect(await driverApi("POST", `/api/transport/routes/${route.id}/inspections`, { inspectionType: "pre_trip", checks }), 201);
    runId = expect(await driverApi("POST", "/api/transport/runs", { routeId: route.id }), 201).id;
    assert.equal((await admin.query("SELECT service_date::text AS d FROM transport_runs WHERE id=$1", [runId])).rows[0].d, TODAY, "the run is on the school's date");
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a lead lists, links and unlinks the school's buses, with audit events and no coordinates", async () => {
    await clean();
    const t = await trip({}, null);
    const list = expect(await as("p1")("GET", `/api/field-trips/${t.id}/buses`), 200);
    assert.deepEqual(list.map(b => [b.route_id, b.linked]).sort(), [[route.id, false], [route2.id, false]].sort(), "only the trip school's active routes");
    expect(await link(t), 201);
    expect(await link(t), 409, "bus_already_linked");
    expect(await link(t, route2.id, "vp1"), 201, null);
    assert.deepEqual((await as("supt1")("GET", `/api/field-trips/${t.id}/buses`)).body.data.filter(b => b.linked).map(b => b.route_id).sort(), [route.id, route2.id].sort());
    expect(await unlink(t, route2.id, "supt1"), 200);
    expect(await unlink(t, route2.id), 404, "bus_not_linked");
    const audits = (await admin.query("SELECT action,detail,actor_role FROM audit_events WHERE resource_type='field_trip_bus' AND resource_id=$1 ORDER BY occurred_at", [t.id])).rows;
    assert.deepEqual(audits.map(a => [a.action, a.actor_role]), [["link", "principal"], ["link", "vice_principal"], ["unlink", "superintendent"]]);
    assert.ok(audits.every(a => /^route=[0-9a-f-]{36}$/.test(a.detail)));
  });

  it("refuses other roles, schools and districts, bad input, missing CSRF, and a trip that is closed", async () => {
    await clean();
    const t = await trip();
    for (const who of ["t1", "pa", "driver"]) {
      expect(await as(who)("GET", `/api/field-trips/${t.id}/buses`), 403, "trip_lead_required");
      expect(await link(t, route.id, who), 403, "trip_lead_required");
      expect(await unlink(t, route.id, who), 403, "trip_lead_required");
    }
    for (const who of ["p2", "supt2"]) {
      expect(await as(who)("GET", `/api/field-trips/${t.id}/buses`), 404, "trip_not_found");
      expect(await link(t, route.id, who), 404, "trip_not_found");
    }
    expect(await link(t, s2Route.id), 404, "route_not_found");
    expect(await as("p1")("POST", `/api/field-trips/${t.id}/buses`, { routeId: "nope" }), 400, "invalid_trip_bus");
    expect(await as("p1")("POST", `/api/field-trips/${t.id}/buses`, { routeId: route.id, extra: 1 }), 400, "invalid_trip_bus");
    expect(await as("p1")("DELETE", `/api/field-trips/${t.id}/buses/nope`), 400, "invalid_trip_bus");
    const noCsrf = await fetch(`${server.base}/api/field-trips/${t.id}/buses`, { method: "POST", headers: { cookie: sessions.p1.cookie, "content-type": "application/json" }, body: JSON.stringify({ routeId: route.id }) });
    assert.equal(noCsrf.status, 403);
    expect(await link(t), 201);
    // Passed (yesterday at the school) or cancelled: no linking or unlinking.
    await admin.query("UPDATE field_trips SET trip_date=$2::date-1 WHERE activity_id=$1", [t.id, TODAY]);
    expect(await link(t, route2.id), 409, "trip_not_open");
    expect(await unlink(t), 409, "trip_not_open");
    await admin.query("UPDATE field_trips SET trip_date=$2 WHERE activity_id=$1", [t.id, TODAY]);
    expect(await as("p1")("POST", `/api/field-trips/${t.id}/decision`, { decision: "cancel" }), 200);
    expect(await link(t, route2.id), 409, "trip_not_open");
    expect(await unlink(t), 409, "trip_not_open");
  });

  it("refuses the same on direct SQL as the runtime role, and lets only leads and the route's own driver read a link", async () => {
    await clean();
    const t = await trip();
    expect(await link(t), 201);
    const ins = "INSERT INTO field_trip_buses(district_id,school_id,activity_id,route_id,linked_by) VALUES($1,$2,$3,$4,$5)";
    for (const who of [T1, PA, DR, P2]) await assert.rejects(asRole(who, ins, [ID.d1, ID.s1, t.id, route2.id, who[1]]), e => e.code === "42501", who[0]);
    await assert.rejects(asRole(P1, ins, [ID.d1, ID.s1, t.id, route2.id, USERS.t1[0]]), e => e.code === "42501", "a lead links only as themselves");
    await assert.rejects(asRole(SUPT2, ins, [ID.d1, ID.s1, t.id, route2.id, USERS.supt2[0]]), e => e.code === "42501", "another district");
    assert.equal((await asRole(P1, ins, [ID.d1, ID.s1, t.id, route2.id, USERS.p1[0]])).rowCount, 1, "the lead's own insert works");
    await assert.rejects(asRole(P1, "UPDATE field_trip_buses SET linked_by=$1", [USERS.p1[0]]), e => e.code === "42501", "never updated");
    for (const who of [T1, PA, DR, DR2, P2, SUPT2]) assert.equal((await asRole(who, "DELETE FROM field_trip_buses WHERE activity_id=$1", [t.id])).rowCount, 0, who[0]);
    for (const who of [T1, PA, DR2, P2, SUPT2]) assert.equal((await asRole(who, "SELECT route_id FROM field_trip_buses")).rowCount, 0, who[0]);
    assert.deepEqual((await asRole(DR, "SELECT route_id FROM field_trip_buses")).rows.map(r => r.route_id), [route.id], "the route's driver reads their own link only");
    assert.equal((await asRole(["chief_of_staff", USERS.supt1[0], ID.s1], "SELECT route_id FROM field_trip_buses")).rowCount, 0);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM field_trip_buses")).rows[0].n, 1, "nothing above changed the link");
  });

  it("a linked approved trip's run shares after 3 hours and stops 1 hour after the trip's planned return", async () => {
    await clean();
    const t = await trip();
    await startedAgo(4 * 60);
    expect(await post(), 409, "sharing_time_up");
    expect(await link(t), 201);
    await returnsAt(t, 30);
    expect(await post(), 200);
    // The phone's end is the trip's return in the school's zone, plus 1 hour.
    const ret = (await admin.query("SELECT to_char(returns_at,'HH24:MI') AS r FROM field_trips WHERE activity_id=$1", [t.id])).rows[0].r;
    const [y, mo, d] = TODAY.split("-").map(Number), [hh, mm] = ret.split(":").map(Number);
    const end = new Date(Date.UTC(y, mo - 1, d, hh, mm) - OFFSET * 3600000 + 3600000).toISOString();
    assert.equal((await ownRun()).sharingEndsAt, end, ZONE);
    await returnsAt(t, -61);
    expect(await post(), 409, "sharing_time_up");
    // The 3 hours from the run's start still count when they end later than the trip.
    await startedAgo(60);
    expect(await post(), 200);
    await startedAgo(4 * 60);
    await returnsAt(t, 30);
    expect(await unlink(t), 200);
    expect(await post(), 409, "sharing_time_up", "unlinked: 3 hours again");
  });

  it("gives no extension to an unlinked run, a cancelled or planned trip, a trip on another date or another route", async () => {
    await clean();
    await startedAgo(3 * 60 + 1);
    expect(await post(), 409, "sharing_time_up");
    const run = await ownRun();
    const started = (await admin.query("SELECT started_at FROM transport_runs WHERE id=$1", [runId])).rows[0].started_at;
    assert.equal(Date.parse(run.sharingEndsAt) - started.getTime(), 3 * 3600000, "an unlinked run's end is 3 hours from its start");

    const cancelled = await trip();
    expect(await link(cancelled), 201);
    expect(await post(), 200, null, "linked and approved");
    expect(await as("p1")("POST", `/api/field-trips/${cancelled.id}/decision`, { decision: "cancel" }), 200);
    expect(await post(), 409, "sharing_time_up");

    const planned = await trip({ title: "Planned" }, null);
    expect(await link(planned), 201);
    expect(await post(), 409, "sharing_time_up");

    const later = await trip({ title: "Later", tripDate: ahead(5) });
    expect(await link(later), 201);
    expect(await post(), 409, "sharing_time_up");

    const other = await trip({ title: "Other bus" });
    expect(await link(other, route2.id), 201);
    expect(await post(), 409, "sharing_time_up");
    assert.equal((await driver2Api("POST", `/api/transport/runs/${runId}/bus-location`, { lat: 1, lng: 1 })).status, 403, "another driver still can't post");
    await startedAgo(0);
  });
});
