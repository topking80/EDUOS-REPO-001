// Attendance date window, against real PostgreSQL as the runtime role:
//  - no mark for a day that hasn't happened yet at the learner's school;
//  - back to the start of this school year (1 July) for anyone who may mark;
//  - earlier only for a school lead or the superintendent, with a reason that
//    goes in the audit record;
//  - SIS imports take earlier school years (backfill) but no future days.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("attendance date window", { skip }, () => {
  let db, idp, server, admin; const s = {};
  const as = name => client(server.base, s[name]);
  const mark = (who, eventDate, status, extra = {}) => as(who)("POST", "/api/attendance", { studentId: ID.alice, eventDate, status, ...extra });
  let today, tomorrow, yearStart, lastYear;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await admin.query("INSERT INTO teacher_student_rosters(district_id,school_id,teacher_user_id,student_id,created_by) VALUES ($1,$2,$3,$4,$5)",
      [ID.d1, ID.s1, USERS.t1[0], ID.alice, USERS.p1[0]]);
    const d = (await admin.query(`SELECT t::text AS today, (t + 1)::text AS tomorrow,
        make_date(extract(year FROM t)::int - CASE WHEN extract(month FROM t) >= 7 THEN 0 ELSE 1 END, 7, 1)::text AS ys,
        (make_date(extract(year FROM t)::int - CASE WHEN extract(month FROM t) >= 7 THEN 0 ELSE 1 END, 7, 1) - 1)::text AS ly
        FROM eduos_school_today($1) AS t`, [ID.s1])).rows[0];
    today = d.today; tomorrow = d.tomorrow;
    yearStart = d.ys; lastYear = d.ly;
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "p1", "vp1", "t1"]) s[n] = await login(server.base, idp, n, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("no one marks a day that hasn't happened yet at the learner's school", async () => {
    for (const who of ["t1", "p1", "vp1", "supt1"]) {
      const r = await mark(who, tomorrow, "absent", { reason: "planned absence" });
      assert.deepEqual([r.status, r.body.error], [400, "attendance_date_in_future"], who);
    }
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM attendance_events WHERE event_date > $1::date", [today])).rows[0].n, 0);
  });

  it("a teacher marks today and back to 1 July, but not an earlier school year", async () => {
    assert.equal((await mark("t1", today, "present")).status, 201);
    // A distinct status also keeps this assertion valid when today is 1 July.
    assert.equal((await mark("t1", yearStart, "tardy")).status, 201);
    const r = await mark("t1", lastYear, "absent", { reason: "late paperwork" });
    assert.deepEqual([r.status, r.body.error], [403, "attendance_date_before_school_year"]);
    assert.equal((await mark("t1", "1999-01-04", "absent")).status, 403);
  });

  it("a school lead or the superintendent marks an earlier school year only with a reason, which is audited", async () => {
    assert.equal((await mark("p1", lastYear, "absent")).body.error, "reason_required_before_school_year");
    assert.equal((await mark("p1", lastYear, "absent", { reason: "   " })).status, 400);
    assert.equal((await mark("p1", lastYear, "absent", { reason: "x".repeat(501) })).status, 400);
    const saved = await mark("p1", lastYear, "absent", { reason: "Late attendance correction, office record 4411" });
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    const audit = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='attendance' AND resource_id=$1", [saved.body.data.id])).rows[0];
    assert.equal(audit.detail, `earlier school year (${lastYear}); reason: Late attendance correction, office record 4411`);
    const vicePrincipal = await mark("vp1", lastYear, "excused", { reason: "Late attendance entry, office record 4412" });
    assert.deepEqual([vicePrincipal.status, vicePrincipal.body.error], [403, "attendance_date_before_school_year"],
      "historical corrections are limited to principals and superintendents");
    assert.equal((await mark("supt1", lastYear, "present", { reason: "District records review" })).status, 201);
    // Inside this school year no reason is needed, and none is recorded.
    const now = await mark("p1", today, "tardy");
    assert.equal(now.status, 201);
    assert.equal((await admin.query("SELECT detail FROM audit_events WHERE resource_id=$1", [now.body.data.id])).rows[0].detail, null);
  });

  it("an SIS import backfills earlier school years but takes no future day", async () => {
    const batch = (id, day) => ({ schoolId: ID.s1, sourceSystem: "csv-window", sourceBatchId: id,
      studentsCsv: "local_student_number,display_name,grade_level\r\nWIN-1,Window Learner,4\r\n",
      attendanceCsv: `source_event_id,local_student_number,event_date,status\r\n${id}-ev,WIN-1,${day},absent\r\n` });
    const future = await as("supt1")("POST", "/api/integrations/sis/import-csv", batch("w-1", tomorrow));
    assert.deepEqual([future.status, future.body.error], [409, "sis_attendance_date_in_future"]);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM students WHERE local_student_number='WIN-1'")).rows[0].n, 0, "the whole batch rolled back");
    assert.equal((await as("supt1")("POST", "/api/integrations/sis/import-csv", batch("w-2", "2019-10-01"))).status, 201);
    assert.equal((await as("supt1")("POST", "/api/integrations/sis/import-csv", batch("w-3", today))).status, 201);
  });
});
