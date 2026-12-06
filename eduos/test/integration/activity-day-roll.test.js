// OPS-11 slice 3a: the day's roll for a program or a field trip. Staff and
// leads mark children present, late, excused or absent for the session that is
// happening today at the school; only children on the activity today can be
// marked. Other schools, families and roles are refused, and db/255 refuses the
// same on direct SQL as the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("OPS-11 the day's roll", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, today, otherDay, yesterday, programId, offDayId, tripId, offTripId;
  const as = name => client(server.base, sessions[name]);
  const roll = (who, id, marks) => as(who)("PUT", `/api/activities/${id}/roll`, { marks });
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const T1 = ["teacher", USERS.t1[0], ID.s1], PA = ["parent", USERS.pa[0], ID.s1], P1 = ["principal", USERS.p1[0], ID.s1], P2 = ["principal", USERS.p2[0], ID.s2];
  const marks = async id => (await admin.query("SELECT s.display_name AS name, r.status FROM activity_day_roll r JOIN students s ON s.id=r.student_id WHERE r.activity_id=$1 ORDER BY s.display_name", [id])).rows;
  const activity = async (kind, title) => (await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,description,status,created_by) VALUES($1,$2,$3,$4,'','published',$5) RETURNING id", [ID.d1, ID.s1, kind, title, USERS.p1[0]])).rows[0].id;
  const program = async (title, days) => {
    const id = await activity("program", title);
    await admin.query("INSERT INTO school_program_schedules(activity_id,district_id,school_id,days,starts_at,ends_at,capacity,updated_by) VALUES($1,$2,$3,$4,'15:00','18:00',20,$5)", [id, ID.d1, ID.s1, days, USERS.p1[0]]);
    await admin.query("INSERT INTO program_enrollments(district_id,school_id,activity_id,student_id,status,requested_by,decided_by,decided_at) VALUES($1,$2,$3,$4,'active',$5,$5,now())", [ID.d1, ID.s1, id, ID.alice, USERS.pa[0]]);
    await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'advisor',$5)", [ID.d1, ID.s1, id, USERS.t1[0], USERS.p1[0]]);
    return id;
  };
  const trip = async (title, date, status = "approved") => {
    const id = await activity("field_trip", title);
    await admin.query("INSERT INTO field_trips(activity_id,district_id,school_id,destination,trip_date,departs_at,returns_at,status,planned_by,decided_by,decided_at) VALUES($1,$2,$3,'Museum',$4,'08:30','15:00',$5,$6,$6,now())", [id, ID.d1, ID.s1, date, status, USERS.p1[0]]);
    for (const [sid, st] of [[ID.alice, "granted"], [ID.bob, "asked"]])
      await admin.query("INSERT INTO trip_permissions(district_id,school_id,activity_id,student_id,status,asked_by,answered_by,answered_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
        [ID.d1, ID.s1, id, sid, st, USERS.p1[0], st === "asked" ? null : USERS.pa[0], st === "asked" ? null : new Date()]);
    await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'advisor',$5)", [ID.d1, ID.s1, id, USERS.t1[0], USERS.p1[0]]);
    return id;
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    // The school's own date and weekday (America/New_York by default), so no run depends on when it starts.
    const d = (await admin.query("SELECT (now() AT TIME ZONE 'America/New_York')::date AS d, extract(isodow FROM now() AT TIME ZONE 'America/New_York')::int AS dow, ((now() AT TIME ZONE 'America/New_York')::date - 1) AS y")).rows[0];
    today = d.d.toISOString ? d.d.toISOString().slice(0, 10) : d.d; 
    const ymd = v => (v instanceof Date ? new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : v);
    today = ymd(d.d); yesterday = ymd(d.y);
    otherDay = new Date(Date.parse(today) + 3 * 86400000).toISOString().slice(0, 10);
    programId = await program("After School Art", 127);
    offDayId = await program("Off Day Chess", 127 - (1 << (d.dow - 1)));
    tripId = await trip("Museum Today", today);
    offTripId = await trip("Museum Later", otherDay);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "t1", "pa", "pb", "supt1", "supt2"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("shows today's children only: an active enrollment on a program day, a granted permission on the trip day", async () => {
    for (const who of ["t1", "p1", "supt1"]) {
      const r = await as(who)("GET", `/api/activities/${programId}/roll`);
      assert.equal(r.status, 200, `${who} ${JSON.stringify(r.body)}`);
      assert.deepEqual(r.body.data, { date: today, kind: "program", learners: [{ studentId: ID.alice, name: "Alice A" }] });
    }
    assert.deepEqual((await as("t1")("GET", `/api/activities/${tripId}/roll`)).body.data.learners, [{ studentId: ID.alice, name: "Alice A" }]);
    assert.deepEqual((await as("p1")("GET", `/api/activities/${offDayId}/roll`)).body.data.learners, [], "not a program day");
    assert.deepEqual((await as("p1")("GET", `/api/activities/${offTripId}/roll`)).body.data.learners, [], "not the trip day");
  });

  it("staff and leads mark and correct the roll; every mark is recorded with who and when", async () => {
    assert.equal((await roll("t1", programId, [{ studentId: ID.alice, status: "late" }])).status, 200);
    assert.deepEqual(await marks(programId), [{ name: "Alice A", status: "late" }]);
    assert.equal((await roll("p1", programId, [{ studentId: ID.alice, status: "present" }])).status, 200, "a correction by a lead");
    assert.deepEqual(await marks(programId), [{ name: "Alice A", status: "present" }]);
    assert.equal((await as("t1")("GET", `/api/activities/${programId}/roll`)).body.data.learners[0].status, "present");
    const row = (await admin.query("SELECT marked_by, roll_date::text AS d FROM activity_day_roll WHERE activity_id=$1", [programId])).rows[0];
    assert.deepEqual(row, { marked_by: USERS.p1[0], d: today });
    assert.equal((await roll("t1", tripId, [{ studentId: ID.alice, status: "absent" }])).status, 200);
    assert.equal((await roll("supt1", tripId, [{ studentId: ID.alice, status: "excused" }])).status, 200);
    const audits = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='activity_day_roll' AND action='mark'")).rows.map(r => r.detail);
    assert.ok(audits.length >= 4 && audits.every(d => /^date=\d{4}-\d{2}-\d{2};count=\d+$/.test(d)), "counts only, no names");
  });

  it("refuses a child who is not on the activity today, and bad requests", async () => {
    const mark = (who, id, ms) => roll(who, id, ms);
    assert.equal((await mark("p1", programId, [{ studentId: ID.bob, status: "present" }])).body.error, "child_not_on_activity_today", "not enrolled");
    assert.equal((await mark("p1", offDayId, [{ studentId: ID.alice, status: "present" }])).body.error, "child_not_on_activity_today", "not a program day");
    assert.equal((await mark("p1", tripId, [{ studentId: ID.bob, status: "present" }])).body.error, "child_not_on_activity_today", "permission never answered");
    assert.equal((await mark("p1", offTripId, [{ studentId: ID.alice, status: "present" }])).body.error, "child_not_on_activity_today", "not the trip day");
    assert.equal((await mark("p1", programId, [{ studentId: ID.carol, status: "present" }])).status, 409, "a child at another school");
    assert.equal((await mark("p1", programId, [{ studentId: crypto.randomUUID(), status: "present" }])).status, 409, "no such child");
    await admin.query("UPDATE trip_permissions SET status='declined' WHERE activity_id=$1 AND student_id=$2", [tripId, ID.alice]);
    assert.equal((await mark("p1", tripId, [{ studentId: ID.alice, status: "present" }])).status, 409, "permission withdrawn");
    await admin.query("UPDATE trip_permissions SET status='granted' WHERE activity_id=$1 AND student_id=$2", [tripId, ID.alice]);
    await admin.query("UPDATE field_trips SET status='cancelled' WHERE activity_id=$1", [tripId]);
    assert.equal((await mark("p1", tripId, [{ studentId: ID.alice, status: "present" }])).status, 409, "trip cancelled");
    await admin.query("UPDATE field_trips SET status='approved' WHERE activity_id=$1", [tripId]);
    for (const bad of [[], [{ studentId: ID.alice, status: "gone" }], [{ studentId: "x", status: "present" }], [{ studentId: ID.alice, status: "present", extra: 1 }],
      [{ studentId: ID.alice, status: "present" }, { studentId: ID.alice, status: "late" }], Array(201).fill({ studentId: ID.alice, status: "present" })])
      assert.equal((await mark("p1", programId, bad)).status, 400);
    assert.equal((await as("p1")("PUT", `/api/activities/${programId}/roll`, { marks: [{ studentId: ID.alice, status: "present" }], extra: 1 })).status, 400);
    assert.equal((await as("p1")("PUT", `/api/activities/not-an-id/roll`, { marks: [] })).status, 400);
  });

  it("refuses other roles, schools and kinds", async () => {
    const ok = [{ studentId: ID.alice, status: "present" }];
    for (const who of ["pa", "pb"]) {
      assert.equal((await roll(who, programId, ok)).status, 403, who);
      assert.equal((await as(who)("GET", `/api/activities/${programId}/roll`)).status, 403, who);
    }
    await admin.query("DELETE FROM activity_staff WHERE activity_id=$1", [programId]);
    assert.equal((await roll("t1", programId, ok)).status, 403, "a teacher who is not on this program's staff");
    assert.equal((await as("t1")("GET", `/api/activities/${programId}/roll`)).status, 403);
    assert.equal((await roll("p2", programId, ok)).status, 404, "another school's principal");
    assert.equal((await roll("supt2", programId, ok)).status, 404, "another district");
    const club = await activity("club", "Chess Club");
    assert.equal((await roll("p1", club, ok)).status, 404, "a club has no roll here");
    assert.equal((await roll("p1", crypto.randomUUID(), ok)).status, 404);
  });

  it("db/255 refuses the same on direct SQL as the runtime role", async () => {
    const ins = (date, by = USERS.p1[0], act = programId, student = ID.alice) => ["INSERT INTO activity_day_roll(district_id,school_id,activity_id,roll_date,student_id,status,marked_by) VALUES($1,$2,$3,$4,$5,'present',$6)", [ID.d1, ID.s1, act, date, student, by]];
    await admin.query("DELETE FROM activity_day_roll WHERE activity_id=$1", [programId]);
    await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'advisor',$5)", [ID.d1, ID.s1, programId, USERS.t1[0], USERS.p1[0]]);
    await asRole(P1, ...ins(today));
    await assert.rejects(asRole(P1, ...ins(yesterday)), e => e.code === "23514", "another day");
    await assert.rejects(asRole(P1, ...ins(otherDay)), e => e.code === "23514", "a future day");
    await assert.rejects(asRole(P1, ...ins(today, USERS.p1[0], programId, ID.bob)), e => e.code === "23514", "not enrolled");
    await assert.rejects(asRole(P1, ...ins(today, USERS.p1[0], offDayId)), e => e.code === "23514", "not a program day");
    const club = await activity("club", "Direct Chess Club");
    await assert.rejects(asRole(P1, ...ins(today, USERS.p1[0], club)), e => e.code === "23514", "a club has no roll");
    await assert.rejects(asRole(PA, ...ins(today, USERS.pa[0])), e => e.code === "42501", "a parent");
    await assert.rejects(asRole(P2, ...ins(today, USERS.p2[0])), e => e.code === "42501" || e.code === "23514", "another school's principal");
    await asRole(T1, ...ins(today, USERS.t1[0]));
    // Marks are attributed by the database, whatever the caller writes.
    await asRole(P1, ...ins(today, USERS.p1[0]));
    const forged = await asRole(P1, `WITH i AS (${ins(today, USERS.t1[0])[0]} RETURNING marked_by) SELECT marked_by FROM i`, ins(today, USERS.t1[0])[1]);
    assert.equal(forged.rows[0].marked_by, USERS.p1[0], "the database records the caller, not what was written");
    // One mark per child per day, and the mark can only change status.
    await admin.query(...ins(today));
    await assert.rejects(asRole(P1, ...ins(today)), e => e.code === "23505");
    await assert.rejects(asRole(P1, "UPDATE activity_day_roll SET roll_date=roll_date + 1"), e => e.code === "42501", "column grants");
    await assert.rejects(asRole(P1, "UPDATE activity_day_roll SET student_id=$1", [ID.bob]), e => e.code === "42501");
    await assert.rejects(asRole(P1, "DELETE FROM activity_day_roll"), e => e.code === "42501", "no delete");
    assert.equal((await asRole(P1, "UPDATE activity_day_roll SET status='late' WHERE activity_id=$1", [programId])).rowCount, 1);
    assert.equal((await asRole(PA, "UPDATE activity_day_roll SET status='late' WHERE activity_id=$1", [programId])).rowCount, 0, "a parent sees no marks");
    assert.equal((await asRole(PA, "SELECT 1 FROM activity_day_roll WHERE activity_id=$1", [programId])).rowCount, 0);
    assert.equal((await asRole(P2, "SELECT 1 FROM activity_day_roll WHERE activity_id=$1", [programId])).rowCount, 0, "another school");
    assert.equal((await asRole(T1, "SELECT 1 FROM activity_day_roll WHERE activity_id=$1", [programId])).rowCount, 1, "the activity's own staff");
    // A child withdrawn after being marked can't be re-marked.
    await admin.query("UPDATE program_enrollments SET status='withdrawn' WHERE activity_id=$1", [programId]);
    await assert.rejects(asRole(P1, "UPDATE activity_day_roll SET status='absent' WHERE activity_id=$1", [programId]), e => e.code === "23514");
  });
});
