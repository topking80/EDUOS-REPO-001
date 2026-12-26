// The arrival alert job on a real database, as the table owner that runs it. Row-level security is forced on the
// owner too, so a mocked database can't show whether the job sees any handoff.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, setDaytimeSchoolZone } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("arrival alert job", { skip, concurrency: false }, () => {
  let db, admin, owner, runtime, dispatch;
  const handoff = async (student, status, minutes) => (await admin.query(`INSERT INTO arrival_handoffs
      (district_id,school_id,student_id,method,status,initiated_by,initiated_at,received_by,received_at)
    VALUES($1,$2,$3,'walk_in',$4,$5,now()-make_interval(mins=>$6),
      CASE WHEN $4='received' THEN $5::uuid END, CASE WHEN $4='received' THEN now() END) RETURNING id`,
    [ID.d1, ID.s1, student, status, USERS.p1[0], minutes])).rows[0].id;
  const heard = async id => (await admin.query("SELECT recipient_user_id AS u FROM notification_outbox WHERE ref_type='arrival_exception' AND ref_id=$1 AND channel='in_app'", [id])).rows.map(r => r.u).sort();
  const people = (...names) => names.map(n => USERS[n][0]).sort();

  before(async () => {
    db = await createDatabase();
    const env = baseEnv({ EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, "http://127.0.0.1:9");
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await setDaytimeSchoolZone(admin); // so "today" and 40 minutes ago are the same school day
    // Without a district context eduos_school_today() answers in UTC, which can be another day at the school.
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    owner = new pg.Pool({ connectionString: db.ownerUrl });
    runtime = new pg.Pool({ connectionString: db.appUrl });
    // The job's module reads its configuration when it loads.
    Object.assign(process.env, env, { DATABASE_URL: db.ownerUrl });
    ({ dispatchArrivalEscalations: dispatch } = await import("../../src/arrival-escalation-dispatch.js"));
  });
  after(async () => { await owner?.end(); await runtime?.end(); await admin?.end(); await db?.drop?.(); });

  it("tells the school's principal, and the superintendents once it is urgent, each time once", async () => {
    const urgent = await handoff(ID.alice, "pending", 40), unmarked = await handoff(ID.bob, "received", 20);
    await assert.rejects(dispatch({ db: runtime }), { code: "42501" }, "the API's own role can't run the job");
    assert.equal((await dispatch({ db: owner })).alertsCreated, 2);
    assert.deepEqual(await heard(urgent), people("p1", "supt1", "supt1b"), "waiting 40 minutes: not another school or district, a teacher or a family");
    assert.deepEqual(await heard(unmarked), people("p1"), "received 20 minutes ago with no attendance mark");
    assert.equal((await dispatch({ db: owner })).alertsCreated, 0, "a second run repeats nothing");
  });

  it("tells the person the exception is assigned to; quiet once it is resolved or attendance is recorded", async () => {
    await admin.query("DELETE FROM arrival_escalation_alerts"); await admin.query("DELETE FROM arrival_handoffs");
    const assigned = await handoff(ID.alice, "received", 20), resolved = await handoff(ID.alice, "received", 20), marked = await handoff(ID.bob, "received", 20);
    const exception = (id, status) => admin.query(`INSERT INTO arrival_exception_resolutions
        (district_id,school_id,handoff_id,exception_kind,opened_by,status,assigned_to,resolved_by,resolved_at)
      VALUES($1,$2,$3,'first_attendance_missing',$4,$5,$6,CASE WHEN $5='resolved' THEN $4::uuid END,CASE WHEN $5='resolved' THEN now() END)`,
      [ID.d1, ID.s1, id, USERS.p1[0], status, USERS.t1[0]]);
    await exception(assigned, "open"); await exception(resolved, "resolved");
    await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES($1,$2,eduos_school_today($3),'present')", [ID.d1, ID.bob, ID.s1]);
    assert.equal((await dispatch({ db: owner })).alertsCreated, 1);
    assert.deepEqual(await heard(assigned), people("p1", "t1"));
    for (const quiet of [resolved, marked]) assert.deepEqual(await heard(quiet), []);
  });
});
