// db/213: a district gives its location and time zone at setup, and the
// setup refuses a server whose clock is wrong; afterwards the superintendent
// or IT administrator changes them, new schools start in the district's zone,
// and the Account page shows the server's clock against the time server.
// Against real PostgreSQL as the runtime role, with a local SNTP server.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";
import { fakeTimeServer } from "../helpers/fake-time-server.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("district location, time zone and the server clock", { skip }, () => {
  let db, idp, server, admin, slowClock; const s = {};
  const as = name => client(server.base, s[name]);
  const boot = (extra, env) => run(["src/bootstrap-district.js", "--district", "Hilltop Schools", "--sub", "hilltop-supt", "--name", "Hana Hill", "--email", "hana@hilltop.test", ...extra], env);
  let ownerEnv;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    ownerEnv = { ...env, DATABASE_URL: db.ownerUrl };
    // The running server checks against a time server 45 s ahead of this clock.
    slowClock = await fakeTimeServer({ skewMs: 45_000 });
    server = await startServer({ ...env, DATABASE_URL: db.appUrl, TIME_SERVER: slowClock.server, TIME_CHECK_INTERVAL_MINUTES: "0" });
    for (const n of ["supt1", "p1"]) s[n] = await login(server.base, idp, n, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await slowClock?.close(); await db?.drop(); });

  const hilltop = async () => (await admin.query("SELECT d.id, p.location, p.time_zone FROM districts d LEFT JOIN district_place p ON p.district_id=d.id WHERE d.name='Hilltop Schools'")).rows[0];

  it("setup needs a location and a real time zone, and saves nothing on a server whose clock is wrong", async () => {
    const right = await fakeTimeServer({ skewMs: 0 }), wrong = await fakeTimeServer({ skewMs: 60_000 });
    try {
      const missing = await boot(["--time-server", right.server], ownerEnv);
      assert.notEqual(missing.code, 0); assert.match(missing.out, /--location and --time-zone are required/);
      const badZone = await boot(["--location", "Hilltop, VT, US", "--time-zone", "Mars/Olympus", "--time-server", right.server], ownerEnv);
      assert.notEqual(badZone.code, 0); assert.match(badZone.out, /IANA time zone/);
      const off = await boot(["--location", "Hilltop, VT, US", "--time-zone", "America/New_York", "--time-server", wrong.server], ownerEnv);
      assert.notEqual(off.code, 0); assert.match(off.out, /clock is 60\.\d s behind .*time sync on the host/);
      assert.equal(await hilltop(), undefined, "nothing saved");
      const ok = await boot(["--location", "Hilltop, VT, US", "--time-zone", "America/New_York", "--time-server", right.server], ownerEnv);
      assert.equal(ok.code, 0, ok.out); assert.match(ok.out, /The clock is right/);
      assert.deepEqual([(await hilltop()).location, (await hilltop()).time_zone], ["Hilltop, VT, US", "America/New_York"]);
      // TRN-06 (db/386): a new district starts on "require"; the seeded districts have no row and warn.
      assert.deepEqual((await admin.query("SELECT rider_check FROM transport_eligibility_rules WHERE district_id=$1", [(await hilltop()).id])).rows, [{ rider_check: "require" }]);
      // Run again without them: the district keeps its place.
      const again = await boot(["--time-server", "off"], ownerEnv);
      assert.equal(again.code, 0, again.out); assert.equal((await hilltop()).time_zone, "America/New_York");
    } finally { await right.close(); await wrong.close(); }
  });

  it("an unreachable time server doesn't block setup; it says the clock wasn't checked", async () => {
    const silent = await fakeTimeServer({ silent: true });
    try {
      const r = await boot(["--location", "Hilltop, VT, US", "--time-zone", "America/Detroit", "--time-server", silent.server], ownerEnv);
      assert.equal(r.code, 0, r.out); assert.match(r.out, /Couldn't reach the time server/);
      assert.equal((await hilltop()).time_zone, "America/Detroit");
    } finally { await silent.close(); }
  });

  it("an existing district without a place is asked for one; the Account page shows the clock is off", async () => {
    const r = await as("supt1")("GET", "/api/admin/district-place");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.needsSetup, true);
    assert.equal(r.body.data.clock.ok, false);
    assert.match(r.body.data.clock.summary, /45\.\d s behind/);
  });

  it("the superintendent sets it; schools on the old zone follow; a new school starts in it", async () => {
    assert.equal((await as("supt1")("PUT", "/api/admin/district-place", { location: "Springfield, IL, US", timeZone: "Not/AZone" })).status, 400);
    const before = (await admin.query("SELECT count(*)::int AS n FROM schools WHERE district_id=$1 AND timezone='America/New_York'", [ID.d1])).rows[0].n;
    const r = await as("supt1")("PUT", "/api/admin/district-place", { location: "Springfield, IL, US", timeZone: "America/Chicago", applyToSchools: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.data.location, r.body.data.timeZone, r.body.data.needsSetup, r.body.data.schoolsMoved], ["Springfield, IL, US", "America/Chicago", false, before]);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM schools WHERE district_id=$1 AND timezone<>'America/Chicago'", [ID.d1])).rows[0].n, 0);
    const school = await as("supt1")("POST", "/api/schools", { name: "Prairie Elementary", schoolLevel: "elementary" });
    assert.equal(school.status, 201, JSON.stringify(school.body)); assert.equal(school.body.data.timezone, "America/Chicago");
    assert.ok((await admin.query("SELECT 1 FROM audit_events WHERE resource_type='district_place' AND district_id=$1", [ID.d1])).rowCount);
  });

  it("a principal can't read or change it, through the route or the database", async () => {
    assert.equal((await as("p1")("GET", "/api/admin/district-place")).status, 403);
    assert.equal((await as("p1")("PUT", "/api/admin/district-place", { location: "Nowhere, XX", timeZone: "UTC" })).status, 403);
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.district_id',$1,true), set_config('app.role','principal',true), set_config('app.user_id',$2,true)", [ID.d1, USERS.p1[0]]);
      const upd = await app.query("UPDATE district_place SET time_zone='UTC', changed_by=$1 WHERE district_id=$2", [USERS.p1[0], ID.d1]);
      assert.equal(upd.rowCount, 0, "the row security keeps a principal out");
      await app.query("ROLLBACK");
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.district_id',$1,true), set_config('app.role','superintendent',true), set_config('app.user_id',$2,true)", [ID.d1, USERS.supt1[0]]);
      await assert.rejects(app.query("DELETE FROM district_place WHERE district_id=$1", [ID.d1]), /permission denied/);
      await app.query("ROLLBACK");
    } finally { await app.end(); }
  });
});
