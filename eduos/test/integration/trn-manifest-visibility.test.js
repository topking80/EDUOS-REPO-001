// TRN-MANIFEST acceptance: staff and assigned drivers see the full route;
// guardians see only linked riders through both HTTP and runtime-role RLS.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const UID = {
  unrelated: "a0000000-0000-4000-8000-0000000000e1",
  crossGuardian: "a0000000-0000-4000-8000-0000000000e2",
  driver: "a0000000-0000-4000-8000-0000000000e3",
};

describe("TRN-MANIFEST acceptance: visibility", { skip }, () => {
  let db, idp, server, admin, appDb, sessions = {}, route, stops;
  const as = name => client(server.base, sessions[name]);
  const asRole = async (district, role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [district, user, role, school ?? ""]);
      return (await appDb.query(sql, params)).rows;
    } finally { await appDb.query("ROLLBACK"); }
  };

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [key, district, school, child] of [
      ["unrelated", ID.d1, ID.s1, null], ["crossGuardian", ID.d2, ID.sd2, ID.xavier],
    ]) {
      const user = UID[key], sub = `manifest-${key}`;
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$4,$5)", [user, idp.issuer, sub, key, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'parent',true)", [user, district, school]);
      if (child) await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES($1,$2,$3,'guardian')", [district, user, child]);
    }
    const driverSub = "manifest-driver";
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,'Manifest Driver',$4)", [UID.driver, idp.issuer, driverSub, `${driverSub}@test.invalid`]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [UID.driver, ID.d1, ID.s1]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "p1", "pa", "pb", "supt2"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    for (const key of ["unrelated", "crossGuardian"]) sessions[key] = await login(server.base, idp, `manifest-${key}`, { email: `manifest-${key}@test.invalid`, email_verified: true });
    sessions.driver = await login(server.base, idp, driverSub, { email: `${driverSub}@test.invalid`, email_verified: true });
    for (const [name, session] of Object.entries(sessions)) assert.ok(session.cookie, `${name} signed in`);

    const created = await as("p1")("POST", "/api/transport/routes", { name: "Manifest acceptance", busLabel: "Bus Manifest", direction: "am", driverUserId: UID.driver, stops: [{ name: "Maple Stop", time: "07:30" }] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    route = created.body.data;
    stops = (await as("p1")("GET", "/api/transport/routes")).body.data.find(r => r.id === route.id).stops;
    for (const studentId of [ID.alice, ID.bob]) assert.equal((await as("p1")("POST", `/api/transport/routes/${route.id}/riders`, { studentId, stopId: stops[0].id })).status, 201);
  });

  after(async () => {
    await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.();
  });

  it("district and school staff, and the assigned driver, see both riders", async () => {
    for (const who of ["supt1", "p1"]) {
      const response = await as(who)("GET", "/api/transport/routes");
      assert.equal(response.status, 200);
      assert.deepEqual(response.body.data.find(r => r.id === route.id).stops.flatMap(s => s.riders.map(x => x.studentId)).sort(), [ID.alice, ID.bob].sort(), who);
    }
    const driver = await as("driver")("GET", "/api/transport/today");
    assert.equal(driver.status, 200);
    assert.deepEqual(driver.body.data.routes.flatMap(r => r.stops.flatMap(s => s.riders.map(x => x.studentId))).sort(), [ID.alice, ID.bob].sort());
  });

  it("guardians see only their child in HTTP and direct runtime-role RLS", async () => {
    const guardian = await as("pa")("GET", "/api/transport/today");
    assert.equal(guardian.status, 200);
    assert.deepEqual(guardian.body.data.riders.map(r => r.id), [ID.alice]);
    assert.ok(!JSON.stringify(guardian.body).includes("Bob B"));
    assert.deepEqual((await asRole(ID.d1, "parent", USERS.pa[0], ID.s1, "SELECT s.id FROM transport_rider_assignments a JOIN students s ON s.id=a.student_id WHERE a.route_id=$1 ORDER BY s.id", [route.id])).map(r => r.id), [ID.alice]);
    assert.deepEqual((await asRole(ID.d1, "parent", USERS.pa[0], ID.s1, "SELECT student_id FROM transport_rider_assignments WHERE route_id=$1 AND student_id=$2", [route.id, ID.bob])), []);
  });

  it("unrelated guardian, cross-district staff and guardian, and staff-only endpoint are denied", async () => {
    assert.deepEqual((await as("unrelated")("GET", "/api/transport/today")).body.data.riders, []);
    assert.deepEqual(await asRole(ID.d1, "parent", UID.unrelated, ID.s1, "SELECT student_id FROM transport_rider_assignments WHERE route_id=$1", [route.id]), []);
    const crossStaff = await as("supt2")("GET", "/api/transport/today");
    assert.equal(crossStaff.status, 200); assert.deepEqual(crossStaff.body.data.routes, []);
    const crossGuardian = await as("crossGuardian")("GET", "/api/transport/today");
    assert.equal(crossGuardian.status, 200); assert.deepEqual(crossGuardian.body.data.riders, []);
    assert.deepEqual(await asRole(ID.d2, "parent", UID.crossGuardian, ID.sd2, "SELECT student_id FROM transport_rider_assignments WHERE route_id=$1", [route.id]), []);
    assert.equal((await as("pa")("GET", "/api/transport/routes")).status, 403);
    assert.equal((await as("supt2")("GET", "/api/transport/routes")).body.data.length, 0);
  });
});
