// OPS-11 slice 3b: the missing-child flow. The job opens an alert 15 minutes
// after a program starts or a trip departs (school time) for a child on it who
// has no present, late or excused mark; tells the parents and the activity's
// staff with a neutral notice; takes a parent's reply; and tells the school's
// leads if the child is still unaccounted for. Every run takes its own "now",
// so nothing here depends on the wall clock or the school's time zone.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("OPS-11 missing-child alerts", { skip, concurrency: false }, () => {
  let runMissingChildSweep, db, idp, server, admin, appDb, pool, sessions = {}, today, programId, shortId, tripId;
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const T1 = ["teacher", USERS.t1[0], ID.s1], PA = ["parent", USERS.pa[0], ID.s1], PB = ["parent", USERS.pb[0], ID.s1], P1 = ["principal", USERS.p1[0], ID.s1];
  // The school's own clock: a time today at the school, as an instant.
  const at = async time => (await admin.query("SELECT (($1::date || ' ' || $2)::timestamp AT TIME ZONE 'America/New_York') AS t", [today, time])).rows[0].t;
  // The job stamps notified_at and escalated_at with the real clock; pin each stamp this run makes to the simulated
  // time, so the 15-minute rules read the same whenever the test runs (not only when the school's day is already past).
  const sweep = async time => {
    const asOf = await at(time), started = (await admin.query("SELECT clock_timestamp() AS t")).rows[0].t;
    const out = await runMissingChildSweep({ db: pool, asOf });
    const ended = (await admin.query("SELECT clock_timestamp() AS t")).rows[0].t; // stamps made by this run lie between the two; the test's own simulated stamps do not
    await admin.query("UPDATE activity_missing_alerts SET notified_at=$3 WHERE notified_at BETWEEN $1 AND $2", [started, ended, asOf]);
    await admin.query("UPDATE activity_missing_alerts SET escalated_at=$3 WHERE escalated_at BETWEEN $1 AND $2", [started, ended, asOf]);
    return out;
  };
  const activity = async (kind, title) => (await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,description,status,created_by) VALUES($1,$2,$3,$4,'','published',$5) RETURNING id", [ID.d1, ID.s1, kind, title, USERS.p1[0]])).rows[0].id;
  const staff = (id, user) => admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'advisor',$5)", [ID.d1, ID.s1, id, user, USERS.p1[0]]);
  const program = async (title, days, from, to) => {
    const id = await activity("program", title);
    await admin.query("INSERT INTO school_program_schedules(activity_id,district_id,school_id,days,starts_at,ends_at,capacity,updated_by) VALUES($1,$2,$3,$4,$5,$6,20,$7)", [id, ID.d1, ID.s1, days, from, to, USERS.p1[0]]);
    await admin.query("INSERT INTO program_enrollments(district_id,school_id,activity_id,student_id,status,requested_by,decided_by,decided_at) VALUES($1,$2,$3,$4,'active',$5,$5,now())", [ID.d1, ID.s1, id, ID.alice, USERS.pa[0]]);
    await staff(id, USERS.t1[0]);
    return id;
  };
  const alerts = async id => (await admin.query("SELECT * FROM activity_missing_alerts WHERE activity_id=$1", [id])).rows;
  const heard = async (id, title) => (await admin.query("SELECT DISTINCT recipient_user_id AS u FROM notification_outbox WHERE ref_id=$1 AND channel='in_app' AND title=$2", [id, title])).rows.map(r => r.u).sort();
  const mark = async (id, status) => assert.equal((await as("t1")("PUT", `/api/activities/${id}/roll`, { marks: [{ studentId: ID.alice, status }] })).status, 200);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    pool = new pg.Pool({ connectionString: db.appUrl });
    // The job's module reads its configuration when it loads.
    Object.assign(process.env, env, { DATABASE_URL: db.appUrl });
    ({ runMissingChildSweep } = await import("../../src/missing-child.js"));
    const d = (await admin.query("SELECT to_char(now() AT TIME ZONE 'America/New_York', 'YYYY-MM-DD') AS d")).rows[0];
    today = d.d;
    programId = await program("After School Art", 127, "15:00", "18:00");
    shortId = await program("Short Club", 127, "15:00", "15:30");
    tripId = await activity("field_trip", "Museum Today");
    await admin.query("INSERT INTO field_trips(activity_id,district_id,school_id,destination,trip_date,departs_at,returns_at,status,planned_by,decided_by,decided_at) VALUES($1,$2,$3,'Museum',$4,'08:30','15:00','approved',$5,$5,now())", [tripId, ID.d1, ID.s1, today, USERS.p1[0]]);
    await admin.query("INSERT INTO trip_permissions(district_id,school_id,activity_id,student_id,status,asked_by,answered_by,answered_at) VALUES($1,$2,$3,$4,'granted',$5,$6,now())", [ID.d1, ID.s1, tripId, ID.alice, USERS.p1[0], USERS.pa[0]]);
    await staff(tripId, USERS.t1[0]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "t1", "pa", "pb"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await pool?.end(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("opens one alert per child, after the window and before the end, and tells parents and staff once", async () => {
    // Trip, 08:30 departure: nothing before 08:45; an excused, present or late child never counts; an absent child does.
    assert.deepEqual(await sweep("08:44"), { notified: 0, escalated: 0, skipped: 0, errors: 0 });
    for (const status of ["excused", "present", "late"]) {
      await mark(tripId, status);
      assert.equal((await sweep("08:50")).notified, 0, status);
    }
    assert.equal((await alerts(tripId)).length, 0);
    await mark(tripId, "absent");
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    assert.equal((await sweep("08:45")).notified, 1, "absent counts as not checked in");
    const [t] = await alerts(tripId);
    assert.deepEqual(await heard(t.id, "Please check EduOS"), [USERS.pa[0], USERS.t1[0], USERS.tp[0]].sort(), "the child's parents (Parent A and the teacher who is also a parent) and the activity's staff, not the other family or the school's leads");
    // Program, 15:00 start, 18:00 end: not yet at 15:14; the short club has ended by 15:40.
    assert.equal((await sweep("15:14")).notified, 0);
    assert.equal((await alerts(programId)).length, 0);
    assert.equal((await sweep("15:40")).notified, 1);
    assert.equal((await alerts(programId)).length, 1);
    assert.equal((await alerts(shortId)).length, 0, "after the session ended");
    // The same run again changes nothing.
    assert.deepEqual(await sweep("15:41"), { notified: 0, escalated: 0, skipped: 0, errors: 0 });
    assert.equal((await alerts(programId)).length, 1);
    const note = (await admin.query("SELECT title, body FROM notification_outbox WHERE ref_id=$1 AND channel='in_app' LIMIT 1", [(await alerts(programId))[0].id])).rows[0];
    assert.doesNotMatch(`${note.title} ${note.body}`, /alice|missing|absent|lost/i, "a neutral notice");
  });

  it("a parent replies for their own child only; the database says the same", async () => {
    const [alert] = await alerts(programId);
    const reply = (who, id, status) => as(who)("POST", `/api/activity-alerts/${id}/reply`, { status });
    const mine = (await as("pa")("GET", "/api/activity-alerts")).body.data;
    assert.deepEqual(mine.map(m => [m.id, m.studentName, m.activityTitle]).sort(), [[alert.id, "Alice A", "After School Art"], [(await alerts(tripId))[0].id, "Alice A", "Museum Today"]].sort());
    assert.deepEqual((await as("pb")("GET", "/api/activity-alerts")).body.data, [], "another family sees none");
    assert.equal((await as("p1")("GET", "/api/activity-alerts")).status, 403);
    assert.equal((await reply("pb", alert.id, "with_me")).status, 404, "another family");
    assert.equal((await reply("t1", alert.id, "with_me")).status, 403, "staff do not reply for a parent");
    assert.equal((await reply("pa", crypto.randomUUID(), "with_me")).status, 404);
    for (const bad of ["missing", "", null, 7]) assert.equal((await reply("pa", alert.id, bad)).status, 400, String(bad));
    assert.equal((await as("pa")("POST", `/api/activity-alerts/${alert.id}/reply`, { status: "with_me", extra: 1 })).status, 400);
    assert.equal((await reply("pa", alert.id, "on_the_way")).status, 200);
    const row = (await alerts(programId))[0];
    assert.equal(row.parent_status, "on_the_way"); assert.equal(row.parent_replied_by, USERS.pa[0]); assert.ok(row.parent_replied_at);
    // Staff and leads read it; a parent and another school do not use the activity view.
    const view = (await as("t1")("GET", `/api/activities/${programId}/missing-alerts`)).body.data;
    assert.equal(view.date, today); assert.equal(view.alerts[0].parentStatus, "on_the_way"); assert.equal(view.alerts[0].name, "Alice A");
    assert.equal((await as("p1")("GET", `/api/activities/${programId}/missing-alerts`)).status, 200);
    assert.equal((await as("pa")("GET", `/api/activities/${programId}/missing-alerts`)).status, 403);
    assert.equal((await as("p2")("GET", `/api/activities/${programId}/missing-alerts`)).status, 404);
    // Yesterday's alert cannot be answered.
    await admin.query("UPDATE activity_missing_alerts SET alert_date = alert_date - 1 WHERE id=$1", [alert.id]);
    assert.equal((await reply("pa", alert.id, "with_me")).body?.error, "alert_not_today");
    await admin.query("UPDATE activity_missing_alerts SET alert_date = alert_date + 1 WHERE id=$1", [alert.id]);
    // Direct SQL as the runtime role.
    await assert.rejects(asRole(PA, "UPDATE activity_missing_alerts SET notified_at=NULL"), e => e.code === "42501", "only the reply is a parent's to change");
    await assert.rejects(asRole(P1, "INSERT INTO activity_missing_alerts(district_id,school_id,activity_id,alert_date,student_id) VALUES($1,$2,$3,$4,$5)", [ID.d1, ID.s1, programId, today, ID.bob]), e => e.code === "42501", "only the job opens an alert");
    await assert.rejects(asRole(P1, "DELETE FROM activity_missing_alerts"), e => e.code === "42501");
    assert.equal((await asRole(PB, "UPDATE activity_missing_alerts SET parent_status='with_me'")).rowCount, 0, "another family's reply");
    assert.equal((await asRole(T1, "UPDATE activity_missing_alerts SET parent_status='with_me'")).rowCount, 0, "staff");
    assert.equal((await asRole(PB, "SELECT 1 FROM activity_missing_alerts")).rowCount, 0);
    assert.equal((await asRole(PA, "SELECT 1 FROM activity_missing_alerts")).rowCount, 2);
    assert.equal((await asRole(P1, "SELECT 1 FROM activity_missing_alerts")).rowCount, 2);
    assert.equal((await asRole(["teacher", USERS.tp[0], ID.s1], "SELECT 1 FROM activity_missing_alerts")).rowCount, 0, "a teacher who is not on the activity");
  });

  it("escalates to the school's leads once the child is still unaccounted for", async () => {
    const [alert] = await alerts(programId);
    const lead = [USERS.p1[0], USERS.vp1[0]].sort();
    const set = async (status, repliedAt) => admin.query(
      "UPDATE activity_missing_alerts SET escalated_at=NULL, notified_at=$2, parent_status=$3, parent_replied_at=$4, parent_replied_by=$5 WHERE id=$1",
      [alert.id, await at("15:20"), status, status ? await at(repliedAt) : null, status ? USERS.pa[0] : null]);
    const sent = () => heard(alert.id, "An activity needs attention");
    // No reply: 15 minutes after the notice, not before.
    await set(null);
    assert.equal((await sweep("15:34")).escalated, 0);
    assert.equal((await sweep("15:36")).escalated, 1);
    assert.deepEqual(await sent(), lead, "the principal and the vice principal, nobody else");
    assert.equal((await sweep("15:40")).escalated, 0, "once");
    const note = (await admin.query("SELECT title, body FROM notification_outbox WHERE ref_id=$1 AND title='An activity needs attention' LIMIT 1", [alert.id])).rows[0];
    assert.doesNotMatch(`${note.title} ${note.body}`, /alice|missing|absent|lost/i);
    await admin.query("DELETE FROM notification_outbox WHERE ref_id=$1 AND title='An activity needs attention'", [alert.id]);
    // "With me" settles it.
    await set("with_me", "15:22");
    assert.equal((await sweep("16:30")).escalated, 0);
    // "I don't know where they are" does not wait.
    await set("unknown_whereabouts", "15:22");
    assert.equal((await sweep("15:23")).escalated, 1);
    // The 15:23 run also opened the short club's alert; mark it handled so the runs below, on the simulated clock, are only about the program.
    await admin.query("UPDATE activity_missing_alerts SET notified_at=COALESCE(notified_at,now()), escalated_at=COALESCE(escalated_at,now()) WHERE activity_id=$1", [shortId]);
    await admin.query("DELETE FROM notification_outbox WHERE ref_id=$1 AND title='An activity needs attention'", [alert.id]);
    // "On the way" waits 15 minutes from the reply.
    await set("on_the_way", "15:30");
    assert.equal((await sweep("15:44")).escalated, 0);
    assert.equal((await sweep("15:46")).escalated, 1);
    await admin.query("DELETE FROM notification_outbox WHERE ref_id=$1 AND title='An activity needs attention'", [alert.id]);
    // A check-in ends it.
    await set(null);
    await mark(programId, "present");
    assert.equal((await sweep("15:50")).escalated, 0);
    await mark(programId, "late");
    assert.equal((await sweep("15:50")).escalated, 0);
    await mark(programId, "absent");
    assert.equal((await sweep("15:50")).escalated, 1, "absent is still unaccounted for");
  });

  it("tells a parent under a custody restriction nothing, and stamps each notice once", async () => {
    await admin.query("INSERT INTO student_custody_restrictions(district_id, school_id, student_id, restricted_user_id, kind, basis, set_by) VALUES ($1,$2,$3,$4,'court_order','Court order on file',$5)",
      [ID.d1, ID.s1, ID.alice, USERS.tp[0], USERS.p1[0]]);
    const lateId = await program("Late Club", 127, "15:00", "15:30");
    assert.equal((await sweep("15:20")).notified, 1);
    const [alert] = await alerts(lateId);
    assert.deepEqual(await heard(alert.id, "Please check EduOS"), [USERS.pa[0], USERS.t1[0]].sort(), "the restricted parent is not told");
    // Asking for the same notice again returns nobody.
    const again = await pool.query("SELECT * FROM eduos_missing_child_stage($1,$2,'notify')", [ID.d1, alert.id]);
    assert.equal(again.rowCount, 0);
    assert.equal((await pool.query("SELECT * FROM eduos_missing_child_stage($1,$2,'escalate')", [ID.d1, alert.id])).rowCount, 2, "the escalation, once");
    assert.equal((await pool.query("SELECT * FROM eduos_missing_child_stage($1,$2,'escalate')", [ID.d1, alert.id])).rowCount, 0);
    await assert.rejects(pool.query("SELECT * FROM eduos_missing_child_stage($1,$2,'other')", [ID.d1, alert.id]), e => e.code === "22023");
  });

  it("tells nobody whose link to the child has ended, and escalates only a notified alert", async () => {
    const thirdId = await program("Third Club", 127, "15:00", "15:30");
    await admin.query("UPDATE student_user_links SET status='disabled' WHERE student_id=$1 AND user_id=$2", [ID.alice, USERS.pa[0]]);
    assert.equal((await sweep("15:21")).notified, 1);
    const [alert] = await alerts(thirdId);
    assert.deepEqual(await heard(alert.id, "Please check EduOS"), [USERS.t1[0]], "a disabled link and a restricted parent are not told");
    await admin.query("UPDATE student_user_links SET status='active' WHERE student_id=$1 AND user_id=$2", [ID.alice, USERS.pa[0]]);
    await admin.query("UPDATE activity_missing_alerts SET notified_at=NULL WHERE id=$1", [alert.id]);
    assert.equal((await pool.query("SELECT * FROM eduos_missing_child_stage($1,$2,'escalate')", [ID.d1, alert.id])).rowCount, 0, "no escalation before the notice");
  });
});
