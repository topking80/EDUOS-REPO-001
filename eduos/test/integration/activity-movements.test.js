// OPS-11 slice 4: drop-off and pick-up records for a program or a field trip.
// A pick-up runs the school's own release checks (pass, approved adult,
// do-not-release flag, custody order, photo-ID check) and the program record
// points at that release. Other schools, families and roles are refused, and
// db/256 refuses the same on direct SQL as the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("OPS-11 drop-off and pick-up records", { skip, concurrency: false }, () => {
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

  let lastAdult;
  const mark = async (who, id, status = "present", studentId = ID.alice) => assert.equal((await roll(who, id, [{ studentId, status }])).status, 200);
  const pass = async (name, relationship = "Grandparent", studentId = ID.alice, parent = "pa") => {
    const adult = lastAdult = (await as(parent)("POST", "/api/pickup/adults", { studentId, fullName: name, relationship })).body.data.id;
    assert.equal((await as("p1")("POST", `/api/pickup/adults/${adult}/decision`, { decision: "approve" })).status, 200);
    return (await as(parent)("POST", "/api/pickup/tags", { adultId: adult })).body.data.code;
  };
  const pick = (who, id, code, extra = {}) => as(who)("POST", `/api/activities/${id}/pickups`, { code, studentIds: [ID.alice], idChecked: true, ...extra });
  const events = async () => (await admin.query("SELECT event, id_checked, reason FROM pickup_events WHERE student_id=$1 ORDER BY at", [ID.alice])).rows;
  const moves = async id => (await admin.query("SELECT kind, pickup_event_id FROM activity_movements WHERE activity_id=$1 ORDER BY kind", [id])).rows;

  it("records drop-offs for children on the activity today, once each", async () => {
    const drop = (who, id, studentIds) => as(who)("POST", `/api/activities/${id}/drop-offs`, { studentIds });
    assert.equal((await drop("t1", programId, [ID.alice])).status, 201);
    assert.deepEqual((await as("t1")("GET", `/api/activities/${programId}/movements`)).body.data, { date: today, movements: [{ studentId: ID.alice, name: "Alice A", kind: "drop_off", at: (await as("t1")("GET", `/api/activities/${programId}/movements`)).body.data.movements[0].at }] });
    assert.equal((await drop("t1", programId, [ID.alice])).body.error, "already_recorded");
    assert.equal((await drop("p1", programId, [ID.bob])).body.error, "child_not_on_activity_today", "not enrolled");
    assert.equal((await drop("p1", offDayId, [ID.alice])).body.error, "child_not_on_activity_today", "not a program day");
    assert.equal((await drop("p1", offTripId, [ID.alice])).body.error, "child_not_on_activity_today", "not the trip day");
    assert.equal((await drop("p1", tripId, [ID.bob])).body.error, "child_not_on_activity_today", "permission never answered");
    assert.equal((await drop("p1", tripId, [ID.alice])).status, 201);
    for (const who of ["pa", "pb"]) assert.equal((await drop(who, programId, [ID.alice])).status, 403, who);
    assert.equal((await drop("p2", programId, [ID.alice])).status, 404, "another school");
    for (const bad of [[], ["x"], [ID.alice, ID.alice], Array(11).fill(ID.alice)]) assert.equal((await drop("p1", programId, bad)).status, 400);
    assert.equal((await as("p1")("POST", `/api/activities/${programId}/drop-offs`, { studentIds: [ID.alice], extra: 1 })).status, 400);
  });

  it("a do-not-release flag blocks the pick-up, is logged, and tells the office", async () => {
    const victor = await pass("Victor Uncle", "Uncle", ID.alice, "pa");
    assert.equal((await as("p1")("POST", "/api/pickup/restrictions", { studentId: ID.alice, kind: "do_not_release", personName: "victor uncle", detail: "Court order 2026-114: no contact." })).status, 201);
    await mark("t1", tripId);
    const r = await pick("t1", tripId, victor);
    assert.equal(r.status, 409); assert.equal(r.body.error, "release_blocked");
    assert.deepEqual((await events()).map(e => e.event), ["blocked"]);
    assert.equal((await moves(tripId)).filter(m => m.kind === "pick_up").length, 0);
    const note = (await admin.query("SELECT title, body FROM notification_outbox WHERE kind='pickup' ORDER BY created_at DESC LIMIT 1")).rows[0];
    assert.match(note.title, /blocked/);
    assert.doesNotMatch(note.body ?? "", /Court|Victor|Alice/, "no reason or surname");
  });

  it("a pick-up needs the child present, a good pass and the photo-ID check, and a custody order must be acknowledged", async () => {
    const ruth = await pass("Ruth Grandma"), ruthAdult = lastAdult;
    assert.equal((await pick("t1", programId, ruth)).body.error, "child_not_present_at_activity", "not marked yet");
    await mark("t1", programId, "absent");
    assert.equal((await pick("t1", programId, ruth)).body.error, "child_not_present_at_activity", "marked absent");
    await mark("t1", programId, "present");
    assert.equal((await pick("t1", programId, ruth, { idChecked: false })).body.error, "photo_id_check_required");
    assert.equal((await pick("t1", programId, "ZZZZZ-ZZZZZ")).status, 404, "unknown pass");
    const bobs = await pass("Bob's Aunt", "Aunt", ID.bob, "pb");
    assert.equal((await pick("t1", programId, bobs)).body.error, "adult_not_authorized_for_student", "an adult for another child");
    assert.equal((await as("t1")("POST", `/api/activities/${programId}/pickups`, { code: ruth, studentIds: [ID.alice], idChecked: true, custodyAcknowledged: "yes" })).status, 400);
    assert.equal((await as("t1")("POST", `/api/activities/${programId}/pickups`, { code: ruth, studentIds: [ID.alice], idChecked: true, extra: 1 })).status, 400);
    for (const who of ["pa", "pb"]) assert.equal((await pick(who, programId, ruth)).status, 403, who);
    assert.equal((await pick("p2", programId, ruth)).status, 404, "another school");
    assert.deepEqual((await moves(programId)).map(m => m.kind), ["drop_off"], "nothing recorded by the refusals");
    await as("p1")("POST", "/api/pickup/restrictions", { studentId: ID.alice, kind: "custody_order", detail: "Joint custody; check the schedule.", documentOnFile: true });
    assert.equal((await pick("t1", programId, ruth)).body.error, "custody_order_acknowledgement_required");
    const ok = await pick("t1", programId, ruth, { custodyAcknowledged: true });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.data, { released: 1 });
    const ev = (await events()).filter(e => e.event === "released");
    assert.equal(ev.length, 1); assert.equal(ev[0].id_checked, true); assert.equal(ev[0].reason, "custody order acknowledged");
    const m = await moves(programId);
    assert.deepEqual(m.map(x => x.kind), ["drop_off", "pick_up"]);
    const linked = (await admin.query("SELECT e.event FROM pickup_events e WHERE e.id=$1", [m[1].pickup_event_id])).rows[0];
    assert.equal(linked.event, "released", "the program record points at the school's release");
    const note = (await admin.query("SELECT title, body FROM notification_outbox WHERE ref_type='pickup_event' ORDER BY created_at DESC LIMIT 1")).rows[0];
    assert.match(note.title, /pick-up was recorded/);
    assert.doesNotMatch(`${note.title} ${note.body ?? ""}`, /Ruth|Alice|Grandma/, "names stay in EduOS");
    await as("pa")("POST", "/api/pickup/tags", { adultId: ruthAdult });
    assert.equal((await pick("t1", programId, ruth, { custodyAcknowledged: true })).body.error, "pass_revoked", "a pass the family replaced");
    const again = await pick("t1", programId, await pass("Ruth Again"), { custodyAcknowledged: true });
    assert.equal(again.body.error, "already_recorded");
    assert.equal((await events()).filter(e => e.event === "released").length, 1, "a repeat leaves no second release");
  });

  it("db/256 refuses the same on direct SQL as the runtime role", async () => {
    const mv = (kind, act, date, student = ID.alice, ev = null) => ["INSERT INTO activity_movements(district_id,school_id,activity_id,movement_date,student_id,kind,pickup_event_id,recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      [ID.d1, ID.s1, act, date, student, kind, ev, USERS.p1[0]]];
    await admin.query("DELETE FROM activity_movements WHERE activity_id=$1 AND kind='drop_off'", [programId]);
    await asRole(P1, ...mv("drop_off", programId, today));
    await assert.rejects(asRole(P1, ...mv("drop_off", programId, yesterday)), e => e.code === "23514", "another day");
    await assert.rejects(asRole(P1, ...mv("drop_off", programId, today, ID.bob)), e => e.code === "23514", "not enrolled");
    await assert.rejects(asRole(P1, ...mv("drop_off", offDayId, today)), e => e.code === "23514", "not a program day");
    await assert.rejects(asRole(PA, ...mv("drop_off", programId, today)), e => e.code === "42501", "a parent");
    // A pick-up needs a release of this child that the caller recorded today, and the child present or late on the roll.
    const release = async (by, event = "released") => (await admin.query(`INSERT INTO pickup_events(district_id,school_id,student_id,adult_id,event,id_checked,recorded_by,service_date)
      VALUES($1,$2,$3,(SELECT id FROM pickup_adults LIMIT 1),$4,true,$5,$6) RETURNING id`, [ID.d1, ID.s1, ID.alice, event, by, today])).rows[0].id;
    await assert.rejects(asRole(P1, ...mv("pick_up", tripId, today)), e => e.code === "23514" || e.code === "23502", "no release");
    const mine = await release(USERS.p1[0]);
    await asRole(P1, ...mv("pick_up", tripId, today, ID.alice, mine));
    const others = await release(USERS.t1[0]);
    await assert.rejects(asRole(P1, ...mv("pick_up", tripId, today, ID.alice, others)), e => e.code === "23514", "another person's release");
    await assert.rejects(asRole(P1, ...mv("pick_up", tripId, today, ID.bob, mine)), e => e.code === "23514", "a release for another child");
    const blocked = await release(USERS.p1[0], "blocked");
    await assert.rejects(asRole(P1, ...mv("pick_up", tripId, today, ID.alice, blocked)), e => e.code === "23514", "a blocked attempt is not a release");
    await admin.query("UPDATE activity_day_roll SET status='absent' WHERE activity_id=$1 AND student_id=$2", [tripId, ID.alice]);
    await assert.rejects(asRole(P1, ...mv("pick_up", tripId, today, ID.alice, mine)), e => e.code === "23514", "marked absent");
    await admin.query("UPDATE activity_day_roll SET status='late' WHERE activity_id=$1 AND student_id=$2", [tripId, ID.alice]);
    await asRole(P1, ...mv("pick_up", tripId, today, ID.alice, mine));
    // One release is one pick-up.
    await admin.query(...mv("pick_up", offTripId, today, ID.alice, mine));
    await assert.rejects(asRole(P1, ...mv("pick_up", tripId, today, ID.alice, mine)), e => e.code === "23505", "a release used twice");
    // Whoever is written as the recorder, the database records the caller.
    const [sql, params] = mv("drop_off", programId, today);
    const forged = await asRole(P1, `WITH i AS (${sql.replace("recorded_by) VALUES", "recorded_by) VALUES")} RETURNING recorded_by) SELECT recorded_by FROM i`, [...params.slice(0, 7), USERS.t1[0]]);
    assert.equal(forged.rows[0].recorded_by, USERS.p1[0], "the database records the caller, not what was written");
    await assert.rejects(asRole(P1, "UPDATE activity_movements SET kind='drop_off'"), e => e.code === "42501", "append only");
    await assert.rejects(asRole(P1, "DELETE FROM activity_movements"), e => e.code === "42501", "no delete");
    assert.equal((await asRole(PA, "SELECT 1 FROM activity_movements WHERE activity_id=$1", [programId])).rowCount, 0, "a parent sees none");
    assert.equal((await asRole(P2, "SELECT 1 FROM activity_movements WHERE activity_id=$1", [programId])).rowCount, 0, "another school");
    assert.equal((await asRole(T1, "SELECT 1 FROM activity_movements WHERE activity_id=$1", [programId])).rowCount >= 1, true, "the activity's staff");
  });
});
