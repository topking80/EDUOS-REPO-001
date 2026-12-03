// db/197: one current attendance mark per learner per day, against real
// PostgreSQL as the runtime role. A learner marked absent and then corrected
// to present is present everywhere: the learner's and family's own views, the
// home pages, the teacher dashboard, the attendance list, Student 360 and the
// family summary. The log keeps both observations.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
// The first value found for a key anywhere in a response.
const find = (o, key) => { if (!o || typeof o !== "object") return undefined; if (key in o) return o[key];
  for (const v of Object.values(o)) { const r = find(v, key); if (r !== undefined) return r; } return undefined; };

describe("attendance: one current mark per learner per day", { skip }, () => {
  let db, idp, server, admin, appDb; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data ?? r.body; };
  const mark = (studentId, status) => as("p1")("POST", "/api/attendance", { studentId, eventDate: today, status });
  let today;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    for (const st of [ID.alice, ID.bob])
      await admin.query("INSERT INTO teacher_student_rosters(district_id,school_id,teacher_user_id,student_id,created_by) VALUES ($1,$2,$3,$4,$5)", [ID.d1, ID.s1, USERS.t1[0], st, USERS.p1[0]]);
    today = (await admin.query("SELECT eduos_school_today($1)::text AS d", [ID.s1])).rows[0].d;
    await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES($1,$2,$3,'present'),($4,$5,$3,'present')", [ID.d1, ID.carol, today, ID.d2, ID.xavier]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["p1", "t1", "pa", "supt1"]) s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n][2] });
    // Alice: absent, then corrected to present. Bob: absent.
    ok(await mark(ID.alice, "absent"), 201); ok(await mark(ID.alice, "present"), 201); ok(await mark(ID.bob, "absent"), 201);
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the log keeps both observations; the view has one current mark", async () => {
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM attendance_events WHERE student_id=$1 AND event_date=$2", [ID.alice, today])).rows[0].n, 2);
    assert.deepEqual((await admin.query("SELECT status FROM attendance_current WHERE student_id=$1 AND event_date=$2", [ID.alice, today])).rows, [{ status: "present" }]);
  });

  it("the learner's and family's own views say present, counted once", async () => {
    const l = ok(await as("pa")("GET", `/api/learning/attendance?studentId=${ID.alice}`));
    assert.deepEqual([l.todayStatus, l.counts.present, l.counts.absent, l.counts.marked], ["present", 1, 0, 1]);
    assert.deepEqual(l.marks.filter(x => x.date === today), [{ date: today, status: "present" }]);
    const home = ok(await as("pa")("GET", "/api/home"));
    assert.deepEqual([find(home, "absences_30d"), find(home, "to_acknowledge")], [0, 0], "no absence to acknowledge after the correction");
    const summary = ok(await as("pa")("GET", `/api/family/children/${ID.alice}/summary`));
    assert.deepEqual(summary.attendance.filter(x => String(x.event_date).slice(0, 10) === today).map(x => x.status), ["present"]);
  });

  it("dashboards count Bob's absence only", async () => {
    assert.equal(find(ok(await as("p1")("GET", "/api/home")), "absent_today"), 1);
    assert.equal(find(ok(await as("p1")("GET", "/api/home")), "absences_7d"), 1);
    assert.equal(find(ok(await as("supt1")("GET", "/api/home")), "absences_7d"), 1);
    assert.equal(find(ok(await as("t1")("GET", "/api/teacher/dashboard")), "absences7d"), 1);
    const day = ok(await as("p1")("GET", `/api/attendance/day?date=${today}`));
    assert.deepEqual([day.counts.present, day.counts.absent], [1, 1]);
  });

  it("lists show one row per learner and day: the attendance list and Student 360", async () => {
    const list = (await as("p1")("GET", "/api/attendance?limit=50")).body.data;
    assert.deepEqual(list.filter(x => x.student_id === ID.alice).map(x => x.status), ["present"]);
    const s360 = await as("p1")("GET", `/api/student-360/${ID.alice}`);
    assert.equal(s360.status, 200, JSON.stringify(s360.body));
    const att = s360.body.data?.attendance ?? s360.body.attendance;
    assert.deepEqual(att.map(x => x.status), ["present"]);
  });

  it("the chief of staff's overview and a district records transfer count current marks", async () => {
    for (const fn of ["eduos_cos_overview()", "eduos_transfer_prepare(uuid,text,text[],text,text)"]) {
      const def = (await admin.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [fn])).rows[0].d;
      assert.ok(def.includes("attendance_current") && !def.includes("attendance_events"), fn);
    }
    const cos = (await admin.query("SELECT pg_get_functiondef('eduos_cos_overview()'::regprocedure) AS d")).rows[0].d;
    assert.match(cos, /coverage_shifts[\s\S]*status = 'open'[\s\S]*ends_at > now\(\)/);
    assert.match(cos, /SET search_path (?:TO|=) '?public'?, '?pg_temp'?/);
    assert.equal((await admin.query("SELECT has_function_privilege(0::oid,'eduos_cos_overview()'::regprocedure,'EXECUTE') AS allowed")).rows[0].allowed, false);
  });

  it("the security-invoker view keeps the attendance_events school and tenant boundary", async () => {
    const options = (await admin.query("SELECT reloptions FROM pg_class WHERE oid='attendance_current'::regclass")).rows[0].reloptions;
    assert.ok(options.includes("security_invoker=true"));
    await appDb.query("BEGIN");
    await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','principal',true),set_config('app.school_id',$3,true)", [ID.d1, USERS.p1[0], ID.s1]);
    const schoolRows = (await appDb.query("SELECT student_id FROM attendance_current WHERE event_date=$1 ORDER BY student_id", [today])).rows.map(x => x.student_id);
    assert.deepEqual(schoolRows, [ID.alice, ID.bob].sort(), "school S1 cannot see S2 or district D2 marks");
    await appDb.query("ROLLBACK");
    await appDb.query("BEGIN");
    await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','superintendent',true),set_config('app.school_id','',true)", [ID.d2, USERS.supt2[0]]);
    const districtRows = (await appDb.query("SELECT student_id FROM attendance_current WHERE event_date=$1", [today])).rows.map(x => x.student_id);
    assert.deepEqual(districtRows, [ID.xavier], "district D2 cannot see district D1 marks");
    await appDb.query("ROLLBACK");
  });

  it("IMP-07: SIS attendance imports don't outrank a later EduOS correction", async () => {
    const current = async () => (await admin.query("SELECT status FROM attendance_current WHERE student_id=$1 AND event_date=$2", [ID.alice, today])).rows[0].status;
    const csv = (id, extra = "") => ({ schoolId: ID.s1, sourceSystem: "csv-imp07", sourceBatchId: id,
      attendanceCsv: `source_event_id,local_student_number,event_date,status${extra ? ",recorded_at" : ""}\r\n${id},S1-A,${today},absent${extra}\r\n` });
    assert.equal(await current(), "present", "corrected in EduOS today");
    assert.equal((await as("supt1")("POST", "/api/integrations/sis/import-csv", csv("b-1"))).status, 201);
    assert.equal(await current(), "present");
    const future = new Date(Date.now() + 86_400e3).toISOString();
    assert.equal((await as("supt1")("POST", "/api/integrations/sis/import-csv", csv("b-2", `,${future}`))).body.error, "csv_invalid_recorded_at");
    assert.equal((await as("supt1")("POST", "/api/integrations/sis/import-csv", csv("b-3", `,${new Date().toISOString()}`))).status, 201);
    assert.equal(await current(), "absent");
  });
});
