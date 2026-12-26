// Receipt integrity: a refused attendance write must not consume the phone's key.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const MISSING = "b0000000-0000-4000-8000-00000000000e";

describe("attendance replay receipt integrity against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, today, tomorrow, observed, s = {};
  const roster = studentId => admin.query(`INSERT INTO teacher_student_rosters(district_id,school_id,teacher_user_id,student_id,created_by)
    VALUES($1,$2,$3,$4,$5)`, [ID.d1, ID.s1, USERS.t1[0], studentId, USERS.p1[0]]);
  const mark = async (who, studentId, key, { date = today, status = "present", csrf = true } = {}) => {
    const res = await fetch(`${server.base}/api/attendance`, {
      method: "POST", headers: { cookie: s[who].cookie, "content-type": "application/json",
        ...(csrf ? { "x-csrf-token": s[who].csrf } : {}), "idempotency-key": key, "x-eduos-queued-at": observed },
      body: JSON.stringify({ studentId, eventDate: date, status })
    });
    return { status: res.status, body: await res.json() };
  };
  const receipts = async key => (await admin.query(
    "SELECT district_id,user_id,route,queued_at FROM offline_replays WHERE idem_key=$1", [key])).rows;
  const observations = async (studentId, date = today) => (await admin.query(
    "SELECT id,status,observed_at FROM attendance_events WHERE student_id=$1 AND event_date=$2::date", [studentId, date])).rows;

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await roster(ID.alice);
    // Without a district context eduos_school_today() answers in UTC, a day ahead of the school every evening.
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    const date = (await admin.query("SELECT t::text AS today,(t+1)::text AS tomorrow FROM eduos_school_today($1) AS t", [ID.s1])).rows[0];
    today = date.today; tomorrow = date.tomorrow; observed = new Date(Date.now() - 60_000).toISOString();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const who of ["t1", "p1", "pa"]) {
      s[who] = await login(server.base, idp, who, { email_verified: true });
      assert.ok(s[who].cookie, `${who} signed in`);
    }
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  for (const [label, who, studentId, key] of [
    ["missing learner", "p1", MISSING, "attendance-missing-0001"],
    ["another school's learner", "p1", ID.carol, "attendance-school-0001"],
    ["another district's learner", "p1", ID.xavier, "attendance-district-0001"],
    ["unrostered learner in the same school", "t1", ID.bob, "attendance-roster-0001"]
  ]) {
    it(`${label}: repeats are 404 without receipt or observation`, async () => {
      const first = await mark(who, studentId, key);
      const second = await mark(who, studentId, key);
      // Check both responses and database state together so a false duplicate cannot hide a receipt.
      assert.deepEqual({
        responses: [first, second].map(r => [r.status, r.body]),
        receiptCount: (await receipts(key)).length,
        observationCount: (await observations(studentId)).length
      }, {
        responses: [[404, { error: "student_not_found" }], [404, { error: "student_not_found" }]],
        receiptCount: 0, observationCount: 0
      });
    });
  }

  it("a refused key remains usable after the learner is legitimately rostered", async () => {
    const key = "attendance-roster-0002";
    assert.equal((await mark("t1", ID.bob, key)).status, 404);
    assert.equal((await receipts(key)).length, 0);
    await roster(ID.bob); // synthetic setup simulates a later authorized roster assignment
    const saved = await mark("t1", ID.bob, key);
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.deepEqual(await mark("t1", ID.bob, key), { status: 200, body: { data: { duplicate: true } } });
    const rows = await observations(ID.bob);
    assert.deepEqual(rows.map(r => [r.id, r.status, r.observed_at.toISOString()]), [[saved.body.data.id, "present", observed]]);
    assert.deepEqual((await receipts(key)).map(r => [r.district_id, r.user_id, r.route, r.queued_at.toISOString()]),
      [[ID.d1, USERS.t1[0], "attendance", observed]]);
  });

  it("an authorized replay writes once; rule and CSRF refusals still leave no receipt", async () => {
    for (const [who, key, opts, expected] of [
      ["t1", "attendance-future-0001", { date: tomorrow }, [400, "attendance_date_in_future"]],
      ["t1", "attendance-csrf-0001", { csrf: false }, [403, "csrf_validation_failed"]],
      ["pa", "attendance-parent-0001", {}, [403, "forbidden"]]
    ]) {
      const result = await mark(who, ID.alice, key, opts);
      assert.deepEqual([result.status, result.body.error], expected);
      assert.equal((await receipts(key)).length, 0);
    }
    assert.equal((await observations(ID.alice)).length, 0);
    assert.equal((await observations(ID.alice, tomorrow)).length, 0);
    const key = "attendance-valid-0001";
    const saved = await mark("t1", ID.alice, key);
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.deepEqual(await mark("t1", ID.alice, key), { status: 200, body: { data: { duplicate: true } } });
    assert.deepEqual((await observations(ID.alice)).map(r => [r.id, r.status, r.observed_at.toISOString()]), [[saved.body.data.id, "present", observed]]);
    assert.deepEqual((await receipts(key)).map(r => [r.district_id, r.user_id, r.route, r.queued_at.toISOString()]),
      [[ID.d1, USERS.t1[0], "attendance", observed]]);
  });
});
