// APP-02: parent-teacher appointments (db/434) against real PostgreSQL, as the runtime role: who may offer,
// see, book and cancel a time, races and repeats, overlaps, custody, and the days the clocks change.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const iso = d => d.toISOString().slice(0, 10);
const inDays = n => iso(new Date(Date.now() + n * 86400000));
// The next nth Sunday of a month (0 = January): when US clocks change.
const sunday = (month, nth) => {
  for (let year = new Date().getUTCFullYear(); ; year++) {
    const d = new Date(Date.UTC(year, month, 1));
    d.setUTCDate(1 + ((7 - d.getUTCDay()) % 7) + 7 * (nth - 1));
    if (d.getTime() > Date.now() + 2 * 86400000) return iso(d);
  }
};

describe("APP-02: parent-teacher appointments", { skip }, () => {
  let db, idp, server, admin, s = {}, made = {};
  const as = name => client(server.base, s[name]);
  const q = (sql, params) => admin.query(sql, params);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const refused = (r, status, error) => assert.deepEqual([r.status, r.body.error], [status, error], JSON.stringify(r.body));
  const offer = (who, day, starts, ends, place = "Room 12") => as(who)("POST", "/api/appointments/times", { day, starts, ends, place });
  const book = (who, timeId, studentId) => as(who)("POST", "/api/appointments", { timeId, studentId });
  const cancel = (who, id) => as(who)("POST", `/api/appointments/${id}/cancel`, {});
  const list = async who => ok(await as(who)("GET", "/api/appointments"));
  const open = async (who, studentId) => ok(await as(who)("GET", `/api/appointments/open?studentId=${studentId}`)).map(t => t.timeId);
  const day = inDays(40);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await q("UPDATE schools SET timezone='America/New_York' WHERE id=$1", [ID.s1]);
    // t1 teaches Alice and Bob. tp is a second teacher at the school who teaches Alice only.
    await q(`INSERT INTO teacher_student_rosters(district_id, school_id, teacher_user_id, student_id, created_by) VALUES
      ($1,$2,$3,$4,$7), ($1,$2,$3,$5,$7), ($1,$2,$6,$4,$7)`, [ID.d1, ID.s1, USERS.t1[0], ID.alice, ID.bob, USERS.tp[0], USERS.p1[0]]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["t1", "tp", "p1", "p2", "vp1", "pa", "pb", "pu", "supt1"]) s[n] = await login(server.base, idp, n, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("only a teacher offers times, for themselves, and never overlapping or in the past", async () => {
    for (const who of ["pa", "pu", "p1", "supt1"]) refused(await offer(who, day, "15:00", "15:15"), 403, "role_not_allowed");
    made.a = ok(await offer("t1", day, "15:00", "15:15"), 201).timeId;
    made.b = ok(await offer("t1", day, "15:15", "15:30"), 201).timeId;
    made.c = ok(await offer("t1", day, "16:00", "16:15"), 201).timeId;
    refused(await offer("t1", day, "15:10", "15:20"), 409, "time_overlaps");
    refused(await offer("t1", "2020-01-06", "15:00", "15:15"), 400, "time_past");
    refused(await offer("t1", day, "15:00", "15:00"), 400, "time_length");
    refused(await offer("t1", day, "08:00", "13:00"), 400, "time_length");
    for (const bad of [{ day: "2027-02-30" }, { starts: "25:00" }, { place: " " }, { place: "x".repeat(61) }, { teacherUserId: USERS.tp[0] }]) {
      refused(await as("t1")("POST", "/api/appointments/times", { day, starts: "17:00", ends: "17:15", place: "Phone", ...bad }), 400, "invalid_appointment_time");
    }
  });

  it("times are the school's local time: a skipped time is refused and a repeated one takes the first", async () => {
    refused(await offer("t1", sunday(2, 2), "02:30", "03:30"), 400, "time_skipped");
    const fall = ok(await offer("t1", sunday(10, 1), "01:00", "01:30", "Phone"), 201).timeId;
    const at = (await q("SELECT to_char(starts_at AT TIME ZONE 'UTC', 'HH24:MI') AS t FROM appointment_times WHERE id=$1", [fall])).rows[0].t;
    assert.equal(at, "05:00", "the first 1:00, still on summer time");
    ok(await as("t1")("POST", `/api/appointments/times/${fall}/withdraw`, {}));
  });

  it("a guardian sees and books only their own child's teachers", async () => {
    assert.deepEqual(await open("pa", ID.alice), [made.a, made.b, made.c]);
    assert.deepEqual(await open("pa", ID.bob), [], "another family's child");
    refused(await book("pa", made.a, ID.bob), 404, "time_not_found");
    for (const who of ["t1", "p1", "pu", "supt1"]) refused(await book(who, made.a, ID.alice), 403, "role_not_allowed");
    const first = ok(await book("pa", made.a, ID.alice), 201);
    made.booking = first.bookingId;
    assert.deepEqual(ok(await book("pa", made.a, ID.alice)), { bookingId: first.bookingId, created: false }, "a repeat after a lost reply");
    refused(await book("pb", made.a, ID.bob), 409, "time_taken");
    assert.deepEqual(await open("pb", ID.bob), [made.b, made.c]);
    assert.deepEqual(await list("pb"), [], "one family never sees another's booking");
    const mine = await list("pa");
    assert.deepEqual(mine.map(r => [r.bookingId, r.status, r.student, r.teacher, r.place, r.timezone]),
      [[first.bookingId, "booked", "Alice A", "Teacher S1", "Room 12", "America/New_York"]]);
    assert.deepEqual([mine[0].local.day, mine[0].local.starts, mine[0].local.ends], [day, "15:00", "15:15"], "the school's clock");
    assert.match(mine[0].local.zone, /^E[SD]T$/);
  });

  it("who sees a booking: the teacher and the school's leads, nobody else", async () => {
    for (const who of ["t1", "p1", "vp1"]) assert.ok((await list(who)).some(r => r.bookingId === made.booking && r.status === "booked"), who);
    assert.ok(!(await list("tp")).some(r => r.bookingId === made.booking), "another teacher");
    assert.deepEqual(await list("p2"), [], "another school's principal");
    for (const who of ["pu", "supt1"]) refused(await as(who)("GET", "/api/appointments"), 403, "role_not_allowed");
    for (const who of ["pb", "tp", "p2"]) refused(await cancel(who, made.booking), 404, "appointment_not_found");
    for (const who of ["tp", "p1"]) assert.notEqual((await as(who)("POST", `/api/appointments/times/${made.b}/withdraw`, {})).status, 200, who);
  });

  it("two guardians taking one time at once get one booking and one refusal", async () => {
    const both = await Promise.all([book("pa", made.c, ID.alice), book("pb", made.c, ID.bob)]);
    assert.deepEqual(both.map(r => r.status).sort(), [201, 409], JSON.stringify(both.map(r => r.body)));
    const winner = both[0].status === 201 ? "pa" : "pb";
    ok(await cancel(winner, both.find(r => r.status === 201).body.data.bookingId));
  });

  it("a guardian can't hold two overlapping times", async () => {
    made.other = ok(await offer("tp", day, "15:05", "15:20"), 201).timeId;
    refused(await book("pa", made.other, ID.alice), 409, "guardian_busy");
  });

  it("either side cancels, the time opens again, and the notice carries no names", async () => {
    ok(await cancel("vp1", made.booking));
    ok(await cancel("p1", made.booking));
    assert.ok((await open("pb", ID.bob)).includes(made.a), "open again");
    assert.equal((await list("pa")).find(r => r.bookingId === made.booking).status, "cancelled");
    const notes = (await q("SELECT title, body, recipient_user_id FROM notification_outbox WHERE kind='appointment' AND ref_id=$1", [made.booking])).rows;
    assert.ok(notes.some(n => n.title === "Appointment cancelled" && n.recipient_user_id === USERS.pa[0]));
    assert.ok(notes.every(n => n.body === null && ["Appointment booked", "Appointment cancelled"].includes(n.title)));
    const audited = (await q("SELECT action FROM audit_events WHERE resource_type IN ('appointment','appointment_time')")).rows.map(r => r.action);
    for (const action of ["offer", "book", "cancel", "withdraw"]) assert.ok(audited.includes(action), action);
  });

  it("a custody restriction ends the booking and blocks another, and a withdrawn time can't be booked", async () => {
    const held = ok(await book("pa", made.b, ID.alice), 201).bookingId;
    await q(`INSERT INTO student_custody_restrictions(district_id, school_id, student_id, restricted_user_id, kind, basis, set_by)
      VALUES ($1,$2,$3,$4,'court_order','Court order 1',$5)`, [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    assert.deepEqual(await list("pa"), [], "the restricted guardian sees nothing about the child");
    assert.deepEqual(await open("pa", ID.alice), []);
    refused(await book("pa", made.a, ID.alice), 404, "time_not_found");
    refused(await cancel("pa", held), 404, "appointment_not_found");
    assert.equal((await list("t1")).find(r => r.bookingId === held).status, "cancelled");
    ok(await book("pb", made.b, ID.bob), 201);
    ok(await as("t1")("POST", `/api/appointments/times/${made.b}/withdraw`, {}));
    ok(await as("t1")("POST", `/api/appointments/times/${made.b}/withdraw`, {}));
    assert.ok((await list("pb")).every(r => r.status === "cancelled"));
    refused(await book("pb", made.b, ID.bob), 409, "time_not_open");
  });

  it("another district's time doesn't exist here, and the runtime role can't read the tables", async () => {
    const t = (await q(`INSERT INTO appointment_times(district_id, school_id, teacher_user_id, starts_at, ends_at, place)
      VALUES ($1,$2,$3, now() + interval '10 days', now() + interval '10 days 15 minutes', 'Room 1') RETURNING id`,
      [ID.d2, ID.sd2, USERS.supt2[0]])).rows[0].id;
    refused(await book("pb", t, ID.bob), 404, "time_not_found");
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      for (const table of ["appointment_times", "appointments"]) await assert.rejects(app.query(`SELECT 1 FROM ${table}`), /permission denied/, table);
    } finally { await app.end(); }
    for (const table of ["appointment_times", "appointments"]) {
      for (const [check, privilege] of [["has_any_column_privilege", "SELECT"], ["has_any_column_privilege", "INSERT"], ["has_any_column_privilege", "UPDATE"],
        ["has_table_privilege", "DELETE"], ["has_table_privilege", "TRUNCATE"]]) {
        assert.equal((await q(`SELECT ${check}($1,$2,$3) AS ok`, [db.names.app, table, privilege])).rows[0].ok, false, `${table} ${privilege}`);
      }
    }
  });
});
