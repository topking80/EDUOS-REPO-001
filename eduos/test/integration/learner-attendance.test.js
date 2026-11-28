// Student app, Phase D: the learner's own attendance, against real PostgreSQL
// as the runtime role. A pupil sees only their own marks; a parent only a child
// they're actively linked to; staff use their own screens. Dates, statuses and
// totals only.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("student app: my attendance", { skip }, () => {
  let db, idp, server, admin, s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const mark = (student, offset, status) => admin.query(
    "INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES($1,$2,eduos_school_today($3) - $4::int,$5)", [ID.d1, student, ID.s1, offset, status]);

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await mark(ID.alice, 0, "present"); await mark(ID.alice, 1, "absent"); await mark(ID.alice, 2, "tardy");
    await mark(ID.alice, 3, "excused"); await mark(ID.alice, 40, "absent");
    await mark(ID.bob, 0, "absent");
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["pu", "pa", "pb", "t1", "p1", "supt1"]) s[n] = await login(server.base, idp, n, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a pupil sees their own marks for the last 30 days: dates, statuses and totals only", async () => {
    const d = ok(await as("pu")("GET", "/api/learning/attendance"));
    assert.equal(d.studentId, ID.alice);
    assert.equal(d.days, 30);
    assert.equal(d.todayStatus, "present");
    assert.deepEqual(d.counts, { present: 1, tardy: 1, absent: 1, excused: 1, other: 0, marked: 4 });
    assert.deepEqual(d.marks.map(m => m.status), ["present", "absent", "tardy", "excused"], "newest first, the 40-day-old mark is out of range");
    assert.ok(d.marks.every(m => Object.keys(m).sort().join() === "date,status"), "no acknowledgement, marker or note fields");
    assert.ok(!JSON.stringify(d).includes(ID.bob), "no other learner");
    const wide = ok(await as("pu")("GET", "/api/learning/attendance?days=60"));
    assert.equal(wide.counts.absent, 2, "a longer range includes the older mark");
    const audited = (await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE action='read' AND resource_type='student_attendance' AND resource_id=$1", [ID.alice])).rows[0].n;
    assert.ok(audited >= 2, "each read is audited");
  });

  it("a pupil can't ask for another learner, and the range is bounded", async () => {
    assert.equal((await as("pu")("GET", `/api/learning/attendance?studentId=${ID.bob}`)).body.error, "no_linked_learner");
    for (const q of ["days=6", "days=181", "days=abc"]) assert.equal((await as("pu")("GET", `/api/learning/attendance?${q}`)).body.error, "days_7_to_180", q);
  });

  it("a parent sees their own child only, and only while the link is active", async () => {
    assert.equal(ok(await as("pa")("GET", `/api/learning/attendance?studentId=${ID.alice}`)).counts.marked, 4);
    assert.equal((await as("pa")("GET", `/api/learning/attendance?studentId=${ID.bob}`)).body.error, "not_your_child");
    assert.equal((await as("pa")("GET", "/api/learning/attendance")).body.error, "student_id_required");
    assert.equal(ok(await as("pb")("GET", `/api/learning/attendance?studentId=${ID.bob}`)).todayStatus, "absent");
    await admin.query("UPDATE student_user_links SET status='disabled' WHERE user_id=$1 AND student_id=$2", [USERS.pa[0], ID.alice]);
    try { assert.equal((await as("pa")("GET", `/api/learning/attendance?studentId=${ID.alice}`)).status, 403, "an ended link ends access"); }
    finally { await admin.query("UPDATE student_user_links SET status='active' WHERE user_id=$1 AND student_id=$2", [USERS.pa[0], ID.alice]); }
  });

  it("staff use their own attendance screens, not this one", async () => {
    for (const n of ["t1", "p1", "supt1"]) assert.equal((await as(n)("GET", `/api/learning/attendance?studentId=${ID.alice}`)).body.error, "learners_and_families_only", n);
  });
});
