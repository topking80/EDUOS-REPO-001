// db/410: date checks follow the school's or district's own day, not the UTC day.
// The zone is chosen so the local day differs from the UTC day whenever this runs:
// Pago Pago (UTC-11) is a day behind until 11:00 UTC, Kiritimati (UTC+14) a day ahead from 10:00 UTC.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

describe("dates follow the school's own day", { skip: !PG_URL && "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run" }, () => {
  let db, idp, server, admin, app, day;
  const s = {};
  const as = n => client(server.base, s[n]);
  const inDistrict = async (role, user, school, sql, params = []) => {
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school]);
      return (await app.query(sql, params)).rows;
    } finally { await app.query("ROLLBACK"); }
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    app = new pg.Client(db.appUrl); await app.connect();
    const zone = new Date().getUTCHours() < 11 ? "Pacific/Pago_Pago" : "Pacific/Kiritimati";
    await admin.query("UPDATE schools SET timezone=$2 WHERE district_id=$1", [ID.d1, zone]);
    await admin.query("INSERT INTO district_place(district_id,location,time_zone) VALUES ($1,'Test',$2)", [ID.d1, zone]);
    // [yesterday, today, tomorrow] where the school is.
    day = Object.values((await admin.query("SELECT (d-1)::text AS a, d::text AS b, (d+1)::text AS c, current_date::text AS utc FROM (SELECT (now() AT TIME ZONE $1)::date AS d) x", [zone])).rows[0]);
    assert.notEqual(day[1], day.pop(), "the school's day and the UTC day differ");
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "p1"]) s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n][2] });
  });
  after(async () => { await server?.stop(); await app?.end(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("a sports slip stays open through its last day and closes the day after", async () => {
    const statement = "Your child's action card may be sent to the host school when they travel for a game, for this season only.";
    for (const [endsOn, open] of [[day[1], 1], [day[0], 0]]) {
      const slip = await as("supt1")("POST", "/api/district/sports-slips", { seasonName: "Winter", startsOn: "2026-01-01", endsOn, statement });
      assert.equal(slip.status, 201, JSON.stringify(slip.body));
      assert.equal((await inDistrict("parent", USERS.pa[0], ID.s1, "SELECT * FROM eduos_sports_slip_family() WHERE season_ends_on=$1", [endsOn])).length, open, endsOn);
    }
  });

  it("a field trip can be planned and approved for today, not for yesterday", async () => {
    const trip = tripDate => as("p1")("POST", "/api/field-trips", { title: "Museum", destination: "City museum", tripDate, departsAt: "09:00", returnsAt: "14:00" });
    assert.equal((await trip(day[0])).status, 400);
    const r = await trip(day[1]);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const ok = await as("p1")("POST", `/api/field-trips/${r.body.data.id}/decision`, { decision: "approve" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await as("p1")("POST", `/api/field-trips/${r.body.data.id}/permissions`, { studentIds: [ID.alice] })).status, 201);
  });

  it("a standard set takes today's date, not tomorrow's", async () => {
    for (const [adopted_on, status] of [[day[2], 400], [day[1], 201]]) {
      const r = await as("supt1")("POST", "/api/learning/state-standard-sets", { state_code: "FL", subject: "Math", title: "Math", version: adopted_on, adopted_on, source_url: "https://example.org/standards" });
      assert.equal(r.status, status, JSON.stringify(r.body));
    }
  });

  it("a learner's rights transfer when the school's day arrives", async () => {
    const holds = async on => {
      await admin.query("DELETE FROM student_rights_transitions");
      await admin.query("INSERT INTO student_rights_transitions(district_id,school_id,student_id,basis,effective_on,recorded_by) VALUES ($1,$2,$3,'age_18',$4,$5)", [ID.d1, ID.s1, ID.alice, on, USERS.p1[0]]);
      await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
      return (await admin.query("SELECT eduos_student_holds_rights($1) AS ok", [ID.alice])).rows[0].ok;
    };
    assert.deepEqual([await holds(day[1]), await holds(day[2])], [true, false]);
  });
});
