// TRN-09 slice 1 acceptance: during a live safety incident a school leader sees, for each
// in-progress run at their school, how many riders are accounted for: counts only, no
// names, stops, times or location. Teachers, families and other schools get nothing.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DRIVER = "a0000000-0000-4000-8000-0000000000e1";
const R = n => `a2000000-0000-4000-8000-00000000009${n}`, S = n => `a3000000-0000-4000-8000-00000000009${n}`;

describe("TRN-09 run accountability during an incident", { skip, concurrency: false }, () => {
  let db, idp, server, admin, sessions = {}, live, liveS2, closed;
  const as = name => client(server.base, sessions[name]);
  const get = (who, incident) => as(who)("GET", `/api/safety/incidents/${incident}/transport-accountability`);
  const incident = async (school, status) => (await admin.query(
    `INSERT INTO safety_incidents(district_id,school_id,kind,is_drill,status,initiated_by,initiated_at,confirmed_by,confirmed_at,closed_by,closed_at)
     VALUES($1,$2,'shelter',false,$3::text,$4::uuid,now(),$4::uuid,now(),CASE WHEN $3::text='closed' THEN $4::uuid END,CASE WHEN $3::text='closed' THEN now() END) RETURNING id`,
    [ID.d1, school, status, USERS.p1[0]])).rows[0].id;
  const route = async (n, school, name, runStatus, riders) => {
    await admin.query(`INSERT INTO transport_routes(id,district_id,school_id,name,bus_label,direction,driver_user_id,created_by) VALUES($1,$2,$3,$4,$5,'pm',$6,$7)`,
      [R(n), ID.d1, school, name, `Bus ${n}`, DRIVER, USERS.p1[0]]);
    await admin.query(`INSERT INTO transport_stops(id,district_id,school_id,route_id,seq,name,is_school) VALUES($1,$2,$3,$4,1,'Maple Corner',false)`, [S(n), ID.d1, school, R(n)]);
    for (const st of riders) await admin.query(`INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by) VALUES($1,$2,$3,$4,$5,$6)`, [ID.d1, school, R(n), S(n), st, USERS.p1[0]]);
    if (!runStatus) return null;
    return (await admin.query(`INSERT INTO transport_runs(district_id,school_id,route_id,service_date,driver_user_id,status,completed_at)
      VALUES($1,$2,$3,eduos_school_today($2),$4,$5::text,CASE WHEN $5::text='completed' THEN now() END) RETURNING id`, [ID.d1, school, R(n), DRIVER, runStatus])).rows[0].id;
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'drvs','Driver','driver@test.invalid')", [DRIVER, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [DRIVER, ID.d1, ID.s1]);
    const run1 = await route(1, ID.s1, "Elm Route", "in_progress", [ID.alice, ID.bob]);
    await route(2, ID.s1, "No Run Route", null, [ID.alice]);
    await route(3, ID.s1, "Done Route", "completed", [ID.bob]);
    await route(4, ID.s2, "Other School Route", "in_progress", [ID.carol]);
    await admin.query(`INSERT INTO transport_checkins(district_id,school_id,run_id,student_id,stop_id,event,recorded_by) VALUES($1,$2,$3,$4,$5,'boarded',$6)`, [ID.d1, ID.s1, run1, ID.alice, S(1), DRIVER]);
    live = await incident(ID.s1, "active"); liveS2 = await incident(ID.s2, "active"); closed = await incident(ID.s1, "closed");
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "supt1", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a principal, a vice principal and the superintendent see counts for in-progress runs at the school", async () => {
    for (const who of ["p1", "vp1", "supt1"]) {
      const r = await get(who, live);
      assert.equal(r.status, 200, `${who} ${JSON.stringify(r.body)}`);
      assert.equal(r.body.data.schoolId, ID.s1);
      assert.deepEqual(r.body.data.runs.map(x => x.routeName), ["Elm Route"], `${who}: no run, completed run or other school`);
      const c = r.body.data.runs[0].counts;
      assert.deepEqual([c.riders, c.boarded, c.alighted, c.onBoard, c.expected], [2, 1, 0, 1, 1], who);
    }
    assert.equal((await get("supt1", liveS2)).body.data.runs[0].routeName, "Other School Route", "the superintendent, any school");
    assert.ok((await admin.query("SELECT 1 FROM audit_events WHERE resource_type='transport_accountability'")).rowCount >= 3);
  });

  it("the answer carries no names, stops, times or location", async () => {
    const text = JSON.stringify((await get("p1", live)).body);
    for (const word of ["Alice", "Bob", "Maple", "recorded", "lat", "lng", "location", "stop", "studentId", "displayName"]) assert.ok(!text.toLowerCase().includes(word.toLowerCase()), `leaks ${word}`);
    const keys = new Set(); const walk = o => { if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { keys.add(k); walk(v); } };
    walk((await get("p1", live)).body);
    assert.deepEqual([...keys].filter(k => k !== "0").sort(), ["alighted", "boarded", "busLabel", "counts", "data", "direction", "expected", "incidentId", "notRiding", "onBoard", "riders", "routeId", "routeName", "runs", "schoolId"]);
  });

  it("teachers, families and pupils are refused; a closed incident or another school's incident is a 404", async () => {
    for (const who of ["t1", "pa", "pu"]) assert.equal((await get(who, live)).status, 403, who);
    assert.equal((await get("p2", live)).status, 404, "another school's principal");
    assert.equal((await get("p1", liveS2)).status, 404, "an incident at another school");
    assert.equal((await get("p1", closed)).status, 404, "a closed incident");
    assert.equal((await get("p1", "not-an-id")).status, 400);
    assert.equal((await get("p1", "a0000000-0000-4000-8000-00000000dead")).status, 404);
  });
});
