// TRN-01 acceptance: a transport manager renames a route, changes its bus label,
// renames a stop or changes its time, or retires the route, with history; not while
// today's run is in progress, never on a retired route, and a route with riders
// still assigned is not retired. Other roles, another school's principal, another
// district and direct SQL as the runtime role (db/265) can do no more than the API.
// db/352: an optional staff comment goes with each change into the history, and
// retiring a route needs one (the reason).
// TRN-ETA: a manager types a stop's latitude and longitude, or clears both; only the stop editors read them back.
// db/403: no session selects a stop's lat/lng directly; the managers' definer returns them, and History says only set, changed or cleared.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DRIVER = "a0000000-0000-4000-8000-0000000003a1";

describe("TRN-01 route editing and retirement", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, n = 0;
  const as = name => client(server.base, sessions[name]);
  const asRole = async (role, user, school, sql, params = [], comment = "") => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.route_change_comment',$5,true)", [ID.d1, user, role, school ?? "", comment]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const asP1 = (sql, params) => asRole("principal", USERS.p1[0], ID.s1, sql, params);
  const refused = code => e => e.code === code;
  const newRoute = async () => {
    const r = await as("p1")("POST", "/api/transport/routes", { name: `TRN-01 route ${++n}`, busLabel: "Bus 1", direction: "am", driverUserId: DRIVER, stops: [{ name: "Elm Stop", time: "07:10" }, { name: "Oak Stop" }] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const stops = (await admin.query("SELECT id,name FROM transport_stops WHERE route_id=$1 ORDER BY seq", [r.body.data.id])).rows;
    return { id: r.body.data.id, name: r.body.data.name, stops };
  };
  const row = async id => (await admin.query("SELECT name,bus_label,status FROM transport_routes WHERE id=$1", [id])).rows[0];
  const history = async (who, id) => (await as(who)("GET", `/api/transport/routes/${id}/history`));
  // The school's local date, asked in the tenant's context: without one, eduos_school_today() answers in UTC.
  const schoolToday = async () => (await asP1("SELECT eduos_school_today($1)::text AS d", [ID.s1])).rows[0].d;
  const startRun = async id => admin.query("INSERT INTO transport_runs(district_id,school_id,route_id,driver_user_id,service_date) VALUES($1,$2,$3,$4,$5) RETURNING id", [ID.d1, ID.s1, id, DRIVER, await schoolToday()]);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,'trn01-d','Driver trn01','trn01-d@test.invalid','active')", [DRIVER, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [DRIVER, ID.d1, ID.s1]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "vp1", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the principal renames a route and changes its bus label; history records who, from and to", async () => {
    const r = await newRoute();
    const done = await as("p1")("PATCH", `/api/transport/routes/${r.id}`, { name: "  Elm Loop  ", busLabel: "Bus 9" });
    assert.deepEqual([done.status, done.body.data], [200, { id: r.id, name: "Elm Loop", busLabel: "Bus 9", changed: true }]);
    assert.deepEqual(await row(r.id), { name: "Elm Loop", bus_label: "Bus 9", status: "active" });
    const same = await as("p1")("PATCH", `/api/transport/routes/${r.id}`, { name: "Elm Loop" });
    assert.deepEqual([same.status, same.body.data.changed], [200, false], "no change, no history");
    assert.equal((await as("vp1")("PATCH", `/api/transport/routes/${r.id}`, { busLabel: "Bus 10" })).status, 200, "a vice principal acts with the principal's permissions");
    assert.equal((await as("supt1")("PATCH", `/api/transport/routes/${r.id}`, { busLabel: "Bus 11" })).status, 200);
    const h = (await history("p1", r.id)).body.data;
    assert.deepEqual(h.map(x => x.kind), ["route_edited", "route_edited", "route_edited"]);
    const first = h[h.length - 1];
    assert.deepEqual(first.changes, { name: { from: r.name, to: "Elm Loop" }, bus_label: { from: "Bus 1", to: "Bus 9" } });
    assert.equal(first.stopId, null);
    assert.match(first.changedBy, /./);
    const logged = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='transport_route' AND action='edit' AND resource_id=$1 ORDER BY occurred_at", [r.id])).rows.map(x => x.detail);
    assert.deepEqual(logged, ["fields=name,bus_label", "fields=bus_label", "fields=bus_label"], "the audit names fields, not values");
  });

  it("refuses bad bodies with 400, a taken name with 409, and everyone who may not", async () => {
    const r = await newRoute(), other = await newRoute();
    for (const body of [{}, { name: "" }, { name: "x".repeat(81) }, { busLabel: "x".repeat(41) }, { name: 5 }, { other: 1 }, { name: "ok", id: r.id }, []]) {
      const x = await as("p1")("PATCH", `/api/transport/routes/${r.id}`, body);
      assert.deepEqual([x.status, x.body.error], [400, "invalid_route"], JSON.stringify(body));
    }
    assert.equal((await as("p1")("PATCH", "/api/transport/routes/nope", { name: "x" })).status, 400);
    const taken = await as("p1")("PATCH", `/api/transport/routes/${r.id}`, { name: other.name });
    assert.deepEqual([taken.status, taken.body.error], [409, "route_name_taken"]);
    for (const name of ["t1", "pa"]) assert.equal((await as(name)("PATCH", `/api/transport/routes/${r.id}`, { name: "Nope" })).status, 403, name);
    for (const name of ["p2", "supt2"]) assert.equal((await as(name)("PATCH", `/api/transport/routes/${r.id}`, { name: "Nope" })).status, 404, name);
    assert.equal((await as("t1")("GET", `/api/transport/routes/${r.id}/history`)).status, 403);
    assert.equal((await as("p2")("GET", `/api/transport/routes/${r.id}/history`)).status, 404);
    assert.equal((await row(r.id)).name, r.name);
  });

  it("edits a stop's name and time, clears the time, and refuses a stop from another route", async () => {
    const r = await newRoute(), other = await newRoute();
    const [elm, oak] = r.stops;
    const url = (route, stop) => `/api/transport/routes/${route}/stops/${stop}`;
    const a = await as("p1")("PATCH", url(r.id, elm.id), { name: "Elm & 3rd", time: "07:25" });
    assert.deepEqual([a.status, a.body.data], [200, { id: elm.id, name: "Elm & 3rd", time: "07:25", lat: null, lng: null, changed: true }]);
    assert.equal((await as("p1")("PATCH", url(r.id, elm.id), { time: "07:25" })).body.data.changed, false);
    assert.equal((await as("p1")("PATCH", url(r.id, oak.id), { time: "07:40" })).status, 200, "a stop with no time gets one");
    const cleared = await as("p1")("PATCH", url(r.id, elm.id), { time: null });
    assert.deepEqual([cleared.status, cleared.body.data.time], [200, null]);
    for (const body of [{}, { time: "7:25" }, { time: "24:00" }, { time: 725 }, { name: "" }, { lat: 1 }]) {
      const x = await as("p1")("PATCH", url(r.id, elm.id), body);
      assert.deepEqual([x.status, x.body.error], [400, "invalid_stop"], JSON.stringify(body));
    }
    assert.equal((await as("p1")("PATCH", url(other.id, elm.id), { name: "Moved" })).body.error, "stop_not_found", "a stop that belongs to another route");
    assert.equal((await as("p2")("PATCH", url(r.id, elm.id), { name: "Nope" })).status, 404);
    assert.equal((await as("t1")("PATCH", url(r.id, elm.id), { name: "Nope" })).status, 403);
    const h = (await history("p1", r.id)).body.data;
    assert.deepEqual(h.map(x => x.kind), ["stop_edited", "stop_edited", "stop_edited"]);
    assert.deepEqual(h[0].changes, { time: { from: "07:25:00", to: null } });
    assert.deepEqual(h[h.length - 1].changes, { name: { from: "Elm Stop", to: "Elm & 3rd" }, time: { from: "07:10:00", to: "07:25:00" } });
    assert.equal(h[0].stopId, elm.id);
  });

  it("not while today's run is in progress, in the API and on direct SQL; once it ends, yes", async () => {
    const r = await newRoute();
    const runId = (await startRun(r.id)).rows[0].id;
    for (const [m, u, b] of [["PATCH", `/api/transport/routes/${r.id}`, { name: "Blocked" }], ["PATCH", `/api/transport/routes/${r.id}/stops/${r.stops[0].id}`, { time: "08:00" }], ["POST", `/api/transport/routes/${r.id}/retire`, { comment: "Season over" }]]) {
      const x = await as("p1")(m, u, b);
      assert.deepEqual([x.status, x.body.error], [409, "run_in_progress"], u);
    }
    await assert.rejects(asP1("UPDATE transport_routes SET name='Blocked' WHERE id=$1", [r.id]), refused("23514"));
    await assert.rejects(asP1("UPDATE transport_stops SET name='Blocked' WHERE id=$1", [r.stops[0].id]), refused("23514"));
    await assert.rejects(asP1("UPDATE transport_routes SET status='retired' WHERE id=$1", [r.id]), refused("23514"));
    assert.deepEqual((await row(r.id)).name, r.name);
    await admin.query("UPDATE transport_runs SET status='completed', completed_at=now() WHERE id=$1", [runId]);
    assert.equal((await as("p1")("PATCH", `/api/transport/routes/${r.id}`, { name: `${r.name} (b)` })).status, 200);
    // An in-progress run left from an earlier day doesn't block today's edit.
    await admin.query("UPDATE transport_runs SET status='in_progress', completed_at=NULL, service_date=service_date-1 WHERE id=$1", [runId]);
    assert.equal((await as("p1")("PATCH", `/api/transport/routes/${r.id}`, { busLabel: "Bus 3" })).status, 200);
  });

  it("retires a route only when no rider is assigned; a retired route stays as it was", async () => {
    const r = await newRoute();
    const assign = await as("p1")("POST", `/api/transport/routes/${r.id}/riders`, { studentId: ID.alice, stopId: r.stops[0].id });
    assert.equal(assign.status, 201, JSON.stringify(assign.body));
    const why = { comment: "Replaced by the Elm Loop route" };
    const blocked = await as("p1")("POST", `/api/transport/routes/${r.id}/retire`, why);
    assert.deepEqual([blocked.status, blocked.body.error], [409, "route_has_riders"]);
    await assert.rejects(asRole("principal", USERS.p1[0], ID.s1, "UPDATE transport_routes SET status='retired' WHERE id=$1", [r.id], "why"), refused("23514"), "direct SQL, too");
    assert.equal((await as("p1")("POST", `/api/transport/routes/${r.id}/retire`, { x: 1 })).status, 400);
    assert.equal((await as("p1")("POST", `/api/transport/routes/${r.id}/retire`, { ...why, x: 1 })).status, 400);
    assert.equal((await as("t1")("POST", `/api/transport/routes/${r.id}/retire`, why)).status, 403);
    assert.equal((await as("p2")("POST", `/api/transport/routes/${r.id}/retire`, why)).status, 404);
    assert.equal((await as("p1")("DELETE", `/api/transport/routes/${r.id}/riders/${ID.alice}`)).status, 200);
    for (const body of [{}, { comment: "" }, { comment: "   " }, { comment: "x".repeat(501) }, { comment: 5 }, { comment: "a\u0007b" }]) {
      const x = await as("p1")("POST", `/api/transport/routes/${r.id}/retire`, body);
      assert.deepEqual([x.status, x.body.error], [400, "retire_reason_required"], JSON.stringify(body));
    }
    await assert.rejects(asP1("UPDATE transport_routes SET status='retired' WHERE id=$1", [r.id]), refused("23514"), "direct SQL without a reason");
    assert.equal((await asRole("principal", USERS.p1[0], ID.s1, "UPDATE transport_routes SET status='retired' WHERE id=$1", [r.id], "why")).rowCount, 1, "direct SQL with one (rolled back)");
    const done = await as("p1")("POST", `/api/transport/routes/${r.id}/retire`, why);
    assert.deepEqual([done.status, done.body.data], [200, { id: r.id, status: "retired" }]);
    assert.equal((await as("p1")("POST", `/api/transport/routes/${r.id}/retire`, why)).status, 404, "once");
    assert.equal((await as("p1")("PATCH", `/api/transport/routes/${r.id}`, { name: "Again" })).status, 404);
    assert.equal((await as("p1")("PATCH", `/api/transport/routes/${r.id}/stops/${r.stops[0].id}`, { name: "Again" })).status, 404);
    await assert.rejects(asP1("UPDATE transport_routes SET name='Again' WHERE id=$1", [r.id]), refused("23514"));
    await assert.rejects(asP1("UPDATE transport_routes SET status='active' WHERE id=$1", [r.id]), refused("23514"), "never reactivated");
    await assert.rejects(asP1("UPDATE transport_stops SET name='Again' WHERE id=$1", [r.stops[0].id]), refused("23514"));
    const h = (await history("p1", r.id)).body.data;
    assert.deepEqual([h[0].kind, h[0].changes, h[0].comment], ["retired", { status: { from: "active", to: "retired" } }, why.comment]);
    const again = await as("p1")("POST", "/api/transport/routes", { name: r.name, busLabel: "Bus 1", direction: "am", stops: [{ name: "Elm Stop" }] });
    assert.equal(again.status, 201, "the retired route's name can be used again");
  });

  it("an optional comment goes with each change; only managers in scope add or read it", async () => {
    const r = await newRoute();
    const [elm, oak] = r.stops;
    const base = `/api/transport/routes/${r.id}`;
    const ok = async (who, m, u, b) => { const x = await as(who)(m, u, b); assert.ok(x.status < 300, `${m} ${u}: ${x.status} ${JSON.stringify(x.body)}`); };
    await ok("p1", "PATCH", base, { name: `${r.name} loop`, comment: "  New subdivision opened  " });
    await ok("p1", "PATCH", base, { busLabel: "Bus 4" });
    await ok("vp1", "PATCH", base, { busLabel: "Bus 5", comment: "Bus 4 in the shop\nback Monday" });
    await ok("supt1", "PATCH", `${base}/stops/${elm.id}`, { time: "07:15", comment: "Bell time moved" });
    await ok("p1", "POST", `${base}/stops`, { name: "Pine Rd", comment: "New housing" });
    await ok("p1", "PUT", `${base}/stops/order`, { stopIds: [oak.id, elm.id, (await admin.query("SELECT id FROM transport_stops WHERE route_id=$1 AND name='Pine Rd'", [r.id])).rows[0].id], comment: "Shorter loop" });
    await ok("p1", "POST", `${base}/stops/${oak.id}/retire`, { comment: "Road closed" });
    await ok("p1", "POST", `${base}/stops/${elm.id}/retire`, {});
    const h = (await history("p1", r.id)).body.data;
    // Oldest first. A reorder writes a row per moved stop (Pine Rd stays third), and retiring a stop writes its own row and
    // one for each stop that moves up, all with the request's comment.
    assert.deepEqual(h.map(x => [x.kind, x.comment]).reverse(), [
      ["route_edited", "New subdivision opened"], ["route_edited", null], ["route_edited", "Bus 4 in the shop\nback Monday"],
      ["stop_edited", "Bell time moved"], ["stop_added", "New housing"],
      ["stops_reordered", "Shorter loop"], ["stops_reordered", "Shorter loop"],
      ["stop_retired", "Road closed"], ["stops_reordered", "Road closed"], ["stops_reordered", "Road closed"],
      ["stop_retired", null], ["stops_reordered", null]]);
    assert.ok(h.some(x => x.kind === "stop_retired" && x.stopId === oak.id && x.comment === "Road closed"));
    assert.equal((await as("supt1")("GET", `${base}/history`)).body.data.filter(x => x.comment).length, h.filter(x => x.comment).length, "the superintendent reads the same comments");
    const audited = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='transport_route' AND action='edit' AND resource_id=$1 ORDER BY occurred_at", [r.id])).rows.map(x => x.detail);
    assert.deepEqual(audited, ["fields=name;comment=1", "fields=bus_label", "fields=bus_label;comment=1"], "the audit says a comment was left, not what it says");

    for (const body of [{ name: "X", comment: "" }, { name: "X", comment: "  " }, { name: "X", comment: "x".repeat(501) }, { name: "X", comment: 5 }, { name: "X", comment: "a\u0000b" }, { name: "X", comment: "tab\there" }, { comment: "only a note" }]) {
      const x = await as("p1")("PATCH", base, body);
      assert.deepEqual([x.status, x.body.error], [400, "invalid_route"], JSON.stringify(body));
    }
    for (const [m, u, b] of [["PATCH", `${base}/stops/${elm.id}`, { comment: "only a note" }], ["POST", `${base}/stops`, { name: "Y", comment: "" }], ["POST", `${base}/stops/${elm.id}/retire`, { comment: "x".repeat(501) }], ["POST", `${base}/stops/${elm.id}/retire`, { note: "x" }]]) {
      const x = await as("p1")(m, u, b);
      assert.deepEqual([x.status, x.body.error], [400, "invalid_stop"], `${u} ${JSON.stringify(b)}`);
    }
    assert.equal((await as("p1")("PUT", `${base}/stops/order`, { stopIds: [], comment: 7 })).body.error, "invalid_stop_order");

    // Who can't edit routes can't leave a comment, and another school or district neither leaves nor reads one.
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("PATCH", base, { name: "Nope", comment: "Nope" })).status, 403, who);
    for (const who of ["p2", "supt2"]) {
      assert.equal((await as(who)("PATCH", base, { name: "Nope", comment: "Nope" })).status, 404, who);
      assert.equal((await as(who)("GET", `${base}/history`)).status, 404, who);
    }
    assert.equal((await as("t1")("GET", `${base}/history`)).status, 403);
    for (const [role, user, school] of [["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER, ID.s1], ["principal", USERS.p2[0], ID.s2]])
      assert.equal((await asRole(role, user, school, "UPDATE transport_routes SET name='Nope' WHERE id=$1", [r.id], "Nope")).rowCount, 0, role);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM transport_route_changes WHERE comment='Nope'")).rows[0].n, 0);
    const commented = (role, user, school) => asRole(role, user, school, "SELECT count(*)::int AS n FROM transport_route_changes WHERE comment IS NOT NULL").then(x => x.rows[0].n);
    assert.equal(await commented("principal", USERS.p2[0], ID.s2), 0, "another school's principal reads no comment");
    assert.equal(await commented("teacher", USERS.t1[0], ID.s1), 0);
    assert.equal(await commented("driver", DRIVER, ID.s1), 0);
    assert.ok(await commented("principal", USERS.p1[0], ID.s1) > 0);
    await assert.rejects(asP1("UPDATE transport_route_changes SET comment='forged'"), refused("42501"), "a comment can't be rewritten");
  });

  it("direct SQL as the runtime role: columns, rows and history are as the API allows", async () => {
    const r = await newRoute();
    assert.equal((await asP1("UPDATE transport_routes SET name='Direct' WHERE id=$1", [r.id])).rowCount, 1);
    for (const col of ["direction='pm'", `school_id='${ID.s2}'`, "driver_user_id=driver_user_id, created_by=created_by"])
      if (!col.startsWith("driver")) await assert.rejects(asP1(`UPDATE transport_routes SET ${col} WHERE id=$1`, [r.id]), refused("42501"), col);
    await assert.rejects(asP1("UPDATE transport_stops SET seq=9 WHERE id=$1", [r.stops[0].id]), refused("42501"), "stops are not moved or reordered");
    await assert.rejects(asP1("UPDATE transport_stops SET route_id=route_id WHERE id=$1", [r.stops[0].id]), refused("42501"));
    await assert.rejects(asP1("DELETE FROM transport_stops WHERE id=$1", [r.stops[0].id]), refused("42501"));
    for (const [role, user, school] of [["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER, ID.s1], ["parent", USERS.pa[0], ID.s1], ["principal", USERS.p2[0], ID.s2]]) {
      assert.equal((await asRole(role, user, school, "UPDATE transport_routes SET name='Nope' WHERE id=$1", [r.id])).rowCount, 0, role);
      assert.equal((await asRole(role, user, school, "UPDATE transport_stops SET name='Nope' WHERE id=$1", [r.stops[0].id])).rowCount, 0, role);
    }
    // The history is the trigger's: read-only to the runtime role, whoever asks.
    const wrote = await asP1("UPDATE transport_routes SET bus_label='Bus 77' WHERE id=$1 RETURNING id", [r.id]);
    assert.equal(wrote.rowCount, 1);
    await assert.rejects(asP1("INSERT INTO transport_route_changes(district_id,school_id,route_id,kind,changes) VALUES($1,$2,$3,'route_edited','{}')", [ID.d1, ID.s1, r.id]), refused("42501"));
    await assert.rejects(asP1("UPDATE transport_route_changes SET changes='{}'"), refused("42501"));
    await assert.rejects(asP1("DELETE FROM transport_route_changes"), refused("42501"));
    const seen = (role, user, school) => asRole(role, user, school, "SELECT count(*)::int AS n FROM transport_route_changes").then(x => x.rows[0].n);
    assert.equal(await seen("teacher", USERS.t1[0], ID.s1), 0);
    assert.equal(await seen("driver", DRIVER, ID.s1), 0);
    assert.equal(await seen("parent", USERS.pa[0], ID.s1), 0);
    assert.equal(await seen("principal", USERS.p2[0], ID.s2), 0, "another school's principal");
    // A forged "who" is not possible: the trigger writes the session's user.
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','principal',true),set_config('app.school_id',$3,true)", [ID.d1, USERS.p1[0], ID.s1]);
      await appDb.query("UPDATE transport_routes SET bus_label='Bus 78' WHERE id=$1", [r.id]);
      const who = (await appDb.query("SELECT changed_by FROM transport_route_changes WHERE route_id=$1 ORDER BY changed_at DESC LIMIT 1", [r.id])).rows[0].changed_by;
      assert.equal(who, USERS.p1[0]);
    } finally { await appDb.query("ROLLBACK"); }
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM transport_route_changes WHERE route_id=$1", [r.id])).rows[0].n, 0, "every direct write above was rolled back, history with it");
  });
  it("TRN-ETA: a manager sets, changes and clears a stop's location; no one else writes or reads it", async () => {
    const r = await newRoute();
    const [elm] = r.stops;
    const url = `/api/transport/routes/${r.id}/stops/${elm.id}`;
    const stored = async () => (await admin.query("SELECT lat,lng FROM transport_stops WHERE id=$1", [elm.id])).rows[0];
    const set = await as("p1")("PATCH", url, { lat: 40.1234567, lng: -74.1234549 });
    assert.deepEqual([set.status, set.body.data], [200, { id: elm.id, name: "Elm Stop", time: "07:10", lat: 40.12346, lng: -74.12345, changed: true }], "rounded to 5 decimals");
    assert.deepEqual(await stored(), { lat: 40.12346, lng: -74.12345 });
    const moved = await as("supt1")("PATCH", url, { lat: 41.5, lng: -73.25, comment: "Across the road" });
    assert.deepEqual([moved.status, moved.body.data.lat, moved.body.data.lng], [200, 41.5, -73.25]);
    assert.equal((await as("p1")("PATCH", url, { lat: 41.5, lng: -73.25 })).body.data.changed, false, "the same location again changes nothing");
    const cleared = await as("p1")("PATCH", url, { lat: null, lng: null });
    assert.deepEqual([cleared.status, cleared.body.data.lat, cleared.body.data.lng], [200, null, null]);
    assert.deepEqual(await stored(), { lat: null, lng: null });
    const named = await as("p1")("PATCH", url, { name: "Elm Stop", time: "07:10", lat: 41.5, lng: -73.25 });
    assert.deepEqual([named.status, named.body.data.changed], [200, true], "a location alongside an unchanged name and time");

    for (const body of [{ lat: 41 }, { lng: -73 }, { lat: 41, lng: null }, { lat: null, lng: -73 }, { lat: 90.1, lng: 0 }, { lat: -90.1, lng: 0 }, { lat: 0, lng: 180.1 }, { lat: 0, lng: -180.1 },
      { lat: "41.5", lng: "-73.25" }, { lat: true, lng: 1 }, { lat: [1], lng: 1 }, { location: "41.5,-73.25" }]) {
      const x = await as("p1")("PATCH", url, body);
      assert.deepEqual([x.status, x.body.error], [400, "invalid_stop"], JSON.stringify(body));
    }
    const driver = await login(server.base, idp, "trn01-d", { email: "trn01-d@test.invalid", email_verified: true });
    const asDriver = client(server.base, driver);
    for (const [who, call] of [["t1", as("t1")], ["pa", as("pa")], ["driver", asDriver]])
      assert.equal((await call("PATCH", url, { lat: 1, lng: 1 })).status, 403, who);
    for (const who of ["p2", "supt2"]) assert.equal((await as(who)("PATCH", url, { lat: 1, lng: 1 })).status, 404, who);
    assert.deepEqual(await stored(), { lat: 41.5, lng: -73.25 }, "the refused writes changed nothing");

    const audited = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='transport_stop' AND action='edit' AND resource_id=$1 ORDER BY occurred_at", [elm.id])).rows.map(x => x.detail);
    assert.deepEqual(audited, ["fields=location", "fields=location;comment=1", "fields=location", "fields=location"], "the audit names the field");
    assert.ok(!audited.some(d => /\d+\.\d/.test(d)), "and never the coordinates");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM transport_route_changes WHERE route_id=$1 AND (changes::text LIKE '%41.5%' OR changes::text LIKE '%73.25%')", [r.id])).rows[0].n, 0, "nor does the route history");

    // Who reads stops: only the managers' route list carries the coordinates.
    assert.equal((await as("p1")("POST", `/api/transport/routes/${r.id}/riders`, { studentId: ID.alice, stopId: elm.id })).status, 201);
    try {
      const managed = (await as("p1")("GET", "/api/transport/routes")).body.data.find(x => x.id === r.id).stops.find(s => s.id === elm.id);
      assert.deepEqual([managed.lat, managed.lng], [41.5, -73.25]);
      const reads = { pa: as("pa"), pu: as("pu"), t1: as("t1"), vp1: as("vp1"), driver: asDriver };
      for (const [who, call] of Object.entries(reads)) {
        const today = await call("GET", "/api/transport/today");
        assert.equal(today.status, 200, who);
        const text = JSON.stringify(today.body);
        assert.ok(!/"(lat|lng)"/.test(text) && !text.includes("41.5") && !text.includes("73.25"), `${who} reads no stop location: ${text.slice(0, 200)}`);
      }
      assert.ok(JSON.stringify((await asDriver("GET", "/api/transport/today")).body).includes("Elm Stop"), "the driver does read the route's stops");
      assert.ok(JSON.stringify((await as("pa")("GET", "/api/transport/today")).body).includes("Elm Stop"), "the parent does read the child's stop");
      for (const who of ["pa", "pu", "t1"]) assert.equal((await as(who)("GET", "/api/transport/routes")).status, 403, who);
      assert.equal((await asDriver("GET", "/api/transport/routes")).status, 403, "driver");

      // Direct SQL as the runtime role: only a manager in scope writes a location, and not while today's run is in progress.
      const write = (role, user, school) => asRole(role, user, school, "UPDATE transport_stops SET lat=1,lng=1 WHERE id=$1", [elm.id]);
      for (const [role, user, school] of [["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER, ID.s1], ["parent", USERS.pa[0], ID.s1], ["pupil", USERS.pu[0], ID.s1], ["principal", USERS.p2[0], ID.s2]])
        assert.equal((await write(role, user, school)).rowCount, 0, role);
      assert.equal((await write("principal", USERS.p1[0], ID.s1)).rowCount, 1, "the principal (rolled back)");
      const runId = (await startRun(r.id)).rows[0].id;
      const busy = await as("p1")("PATCH", url, { lat: 1, lng: 1 });
      assert.deepEqual([busy.status, busy.body.error], [409, "run_in_progress"]);
      await assert.rejects(write("principal", USERS.p1[0], ID.s1), refused("42501"), "direct SQL while the run is in progress");
      await admin.query("UPDATE transport_runs SET status='completed', completed_at=now() WHERE id=$1", [runId]);
      assert.deepEqual(await stored(), { lat: 41.5, lng: -73.25 });
    } finally {
      await as("p1")("DELETE", `/api/transport/routes/${r.id}/riders/${ID.alice}`);
    }
  });
  it("TRN-ETA (db/403): History says a location was set, changed or cleared; no session selects the coordinates", async () => {
    const r = await newRoute();
    const [elm, oak] = r.stops;
    const url = `/api/transport/routes/${r.id}/stops/${elm.id}`;
    for (const body of [{ lat: 40.12345, lng: -74.54321 }, { lat: 41.5, lng: -73.25, comment: "Across the road" }, { lat: null, lng: null }, { name: "Elm Corner" }])
      assert.equal((await as("p1")("PATCH", url, body)).status, 200, JSON.stringify(body));
    assert.equal((await as("p1")("PATCH", `/api/transport/routes/${r.id}/stops/${oak.id}`, { lat: 40.5, lng: -74.5 })).status, 200);
    const h = (await history("p1", r.id)).body.data.filter(x => x.stopId === elm.id).reverse();
    assert.deepEqual(h.map(x => [x.kind, x.changes]), [["stop_edited", { location: "set" }], ["stop_edited", { location: "changed" }],
      ["stop_edited", { location: "cleared" }], ["stop_edited", { name: { from: "Elm Stop", to: "Elm Corner" } }]], "one entry each, one word, never a number");
    assert.equal(h[1].comment, "Across the road");
    const stored = (await admin.query("SELECT kind,changes::text AS changes,comment FROM transport_route_changes WHERE route_id=$1 AND changes ? 'location'", [r.id])).rows;
    assert.equal(stored.length, 4);
    assert.ok(stored.every(x => !/\d/.test(`${x.changes} ${x.comment ?? ""}`)), `no digits in any History column: ${JSON.stringify(stored)}`);
    assert.equal((await as("t1")("GET", `/api/transport/routes/${r.id}/history`)).status, 403, "History is the managers' read; they already read the coordinates");

    // The managers' definer: a principal (or a vice principal acting as one) at the route's school, or the district's superintendent.
    const located = (role, user, school, membership = role, district = ID.d1) => (async () => {
      await appDb.query("BEGIN");
      try {
        await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.membership_role',$5,true)", [district, user, role, school ?? "", membership]);
        return (await appDb.query("SELECT stop_id,lat,lng FROM eduos_transport_stop_locations($1::uuid[]) ORDER BY lat NULLS FIRST", [[r.id]])).rows;
      } finally { await appDb.query("ROLLBACK"); }
    })();
    const expected = [{ stop_id: elm.id, lat: null, lng: null }, { stop_id: oak.id, lat: 40.5, lng: -74.5 }];
    assert.deepEqual(await located("principal", USERS.p1[0], ID.s1), expected);
    assert.deepEqual(await located("principal", USERS.vp1[0], ID.s1, "vice_principal"), expected, "a vice principal acting as principal");
    assert.deepEqual(await located("superintendent", USERS.supt1[0], null), expected);
    for (const [role, user, school, membership, district] of [["parent", USERS.pa[0], ID.s1], ["pupil", USERS.pu[0], ID.s1], ["teacher", USERS.t1[0], ID.s1],
      ["driver", DRIVER, ID.s1], ["vice_principal", USERS.vp1[0], ID.s1], ["principal", USERS.p2[0], ID.s2], ["principal", USERS.t1[0], ID.s1, "teacher"],
      ["superintendent", USERS.supt2[0], null, "superintendent", ID.d2]])
      assert.deepEqual(await located(role, user, school, membership, district), [], `${role} ${membership ?? ""}`);

    // Direct SQL: the runtime role holds no SELECT on lat/lng, so every session is refused, managers included, and the other columns still read.
    for (const [role, user, school] of [["parent", USERS.pa[0], ID.s1], ["pupil", USERS.pu[0], ID.s1], ["teacher", USERS.t1[0], ID.s1], ["driver", DRIVER, ID.s1],
      ["vice_principal", USERS.vp1[0], ID.s1], ["sro", USERS.t1[0], ID.s1], ["nurse", USERS.t1[0], ID.s1], ["principal", USERS.p1[0], ID.s1], ["superintendent", USERS.supt1[0], null]]) {
      for (const sql of ["SELECT lat,lng FROM transport_stops WHERE id=$1", "SELECT * FROM transport_stops WHERE id=$1", "SELECT to_jsonb(s) FROM transport_stops s WHERE id=$1",
        "SELECT id FROM transport_stops WHERE id=$1 AND lat > 0", "UPDATE transport_stops SET name=name WHERE id=$1 RETURNING lat"])
        await assert.rejects(asRole(role, user, school, sql, [oak.id]), refused("42501"), `${role}: ${sql}`);
    }
    assert.equal((await asRole("driver", DRIVER, ID.s1, "SELECT id,name FROM transport_stops WHERE route_id=$1", [r.id])).rowCount, 2, "the driver still reads the route's stops");

    // A new route with typed locations: the managers' list returns them.
    const created = await as("p1")("POST", "/api/transport/routes", { name: `TRN-ETA located ${++n}`, busLabel: "Bus 2", direction: "pm", stops: [{ name: "Ash Stop", lat: 39.75, lng: -75.125 }] });
    assert.equal(created.status, 201);
    const listed = (await as("p1")("GET", "/api/transport/routes")).body.data.find(x => x.id === created.body.data.id).stops;
    assert.deepEqual(listed.map(s => [s.name, s.lat, s.lng]), [["Ash Stop", 39.75, -75.125]]);
  });
});
