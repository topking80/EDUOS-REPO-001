// Home attendance summaries use each school's local day and the latest mark.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("home attendance counts", { skip }, () => {
  let db, idp, server, admin, principal, today;
  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    // Without district context, eduos_school_today() falls back to UTC.
    await admin.query("SELECT set_config('app.district_id', $1, false)", [ID.d1]);
    await admin.query("UPDATE schools SET timezone='America/Los_Angeles' WHERE id=$1", [ID.s1]);
    today = (await admin.query("SELECT eduos_school_today($1)::text AS day", [ID.s1])).rows[0].day;
    // After 4 PM Pacific, LA's date already differs from UTC. During Pacific
    // daytime, use a zone 12h behind or 14h ahead so the test still fails if
    // counts use the UTC date instead of the school's day.
    if (today === new Date().toISOString().slice(0, 10)) {
      await admin.query("UPDATE schools SET timezone=$1 WHERE id=$2", [new Date().getUTCHours() < 12 ? "Etc/GMT+12" : "Etc/GMT-14", ID.s1]);
      today = (await admin.query("SELECT eduos_school_today($1)::text AS day", [ID.s1])).rows[0].day;
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    principal = await login(server.base, idp, "p1", { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("counts the latest mark on the Pacific school-local day", async () => {
    const as = client(server.base, principal);
    const absent = await as("POST", "/api/attendance", { studentId: ID.alice, eventDate: today, status: "absent" });
    assert.equal(absent.status, 201, JSON.stringify(absent.body));
    const corrected = await as("POST", "/api/attendance", { studentId: ID.alice, eventDate: today, status: "present" });
    assert.equal(corrected.status, 201, JSON.stringify(corrected.body));
    const home = await as("GET", "/api/home");
    assert.equal(home.status, 200, JSON.stringify(home.body));
    assert.equal(home.body.data.absent_today, 0);
    const local = (await admin.query("SELECT eduos_school_today($1)::text AS day", [ID.s1])).rows[0].day;
    assert.equal(today, local);
    assert.notEqual(today, new Date().toISOString().slice(0, 10));
  });
});
