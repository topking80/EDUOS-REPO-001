// Parent App phase 6: a family sees which absences and late arrivals are
// waiting for them and acknowledges each one, for their own child only.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

describe("family attendance acknowledgement", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set" }, () => {
  let db, idp, server, admin, s = {};
  const as = name => client(server.base, s[name]);
  const ev = {};

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [k, student, day, status] of [["absent", ID.alice, 3, "absent"], ["tardy", ID.alice, 2, "tardy"], ["present", ID.alice, 1, "present"], ["bob", ID.bob, 2, "absent"]])
      ev[k] = (await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES($1,$2,current_date-$3::int,$4) RETURNING id", [ID.d1, student, day, status])).rows[0].id;
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["pa", "pb"]) s[n] = await login(server.base, idp, n, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  const pending = async () => (await as("pa")("GET", `/api/family/children/${ID.alice}/summary`)).body.toAcknowledge.map(x => x.id);

  it("the summary lists the absences and late arrivals waiting for the family, with ids", async () => {
    const r = await as("pa")("GET", `/api/family/children/${ID.alice}/summary`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.toAcknowledge.map(x => [x.id, x.status]), [[ev.tardy, "tardy"], [ev.absent, "absent"]]);
    assert.ok(r.body.attendance.every(x => x.id), "attendance rows carry ids");
  });

  it("acknowledging one clears it, once; it's recorded as this parent", async () => {
    assert.deepEqual((await as("pa")("POST", `/api/attendance/${ev.absent}/acknowledge`, {})).body, { acknowledged: true });
    assert.deepEqual((await as("pa")("POST", `/api/attendance/${ev.absent}/acknowledge`, {})).body, { acknowledged: false }, "a second tap changes nothing");
    assert.deepEqual(await pending(), [ev.tardy]);
    const row = (await admin.query("SELECT family_acknowledged_by FROM attendance_events WHERE id=$1", [ev.absent])).rows[0];
    assert.ok(row.family_acknowledged_by);
    assert.equal((await admin.query("SELECT count(*)::int n FROM audit_events WHERE action='acknowledge' AND resource_id=$1", [ev.absent])).rows[0].n, 1);
  });

  it("a parent can't acknowledge, or see, another family's child", async () => {
    assert.equal((await as("pa")("POST", `/api/attendance/${ev.bob}/acknowledge`, {})).status, 404, "another child's record isn't visible");
    assert.equal((await as("pb")("POST", `/api/attendance/${ev.tardy}/acknowledge`, {})).status, 404);
    assert.equal((await as("pb")("GET", `/api/family/children/${ID.alice}/summary`)).status, 404);
    assert.deepEqual(await pending(), [ev.tardy], "still waiting");
  });

  it("a day marked absent, then corrected to present, isn't waiting for the family (attendance_current)", async () => {
    const wrong = (await admin.query(`INSERT INTO attendance_events(district_id,student_id,event_date,status,observed_at)
      VALUES($1,$2,current_date-5,'absent',now()-interval '1 hour') RETURNING id`, [ID.d1, ID.alice])).rows[0].id;
    assert.ok((await pending()).includes(wrong), "waiting while it's the day's only mark");
    await admin.query(`INSERT INTO attendance_events(district_id,student_id,event_date,status,observed_at) VALUES($1,$2,current_date-5,'present',now())`, [ID.d1, ID.alice]);
    assert.ok(!(await pending()).includes(wrong), "the correction ends it");
    const shown = (await as("pa")("GET", `/api/family/children/${ID.alice}/summary`)).body.attendance.filter(x => x.id === wrong);
    assert.deepEqual(shown, [], "the summary shows the day's current mark only");
  });
});
