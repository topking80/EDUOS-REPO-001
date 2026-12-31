// Operations queues: who sees which queue (db/244; owner decisions, 6 December;
// docs/OPS-QUEUE-SCOPE-REQUIREMENTS.md). Each queue's team reads its own queue
// at its school; principals and vice principals read and file in all four;
// the district reads every school; anyone reads an item assigned to them.
// Teachers no longer see other queues' unassigned items, including a
// counseling crisis item left unassigned because the school has two counselors.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const STAFF = { "q-nurse": ["nurse", "s1"], "q-couns1": ["counselor", "s1"], "q-couns2": ["counselor", "s1"], "q-maint": ["maintenance", "s1"],
  "q-lunch": ["lunch_staff", "s1"], "q-maint2": ["maintenance", "s2"] };

describe("operations queue scope", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, U = {}, W = {};
  const as = name => client(server.base, sessions[name]);
  const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)); return r.body.data; };
  const ids = list => list.map(t => t.id).sort();
  // Direct SQL as the runtime role in someone's context, rolled back.
  const asRole = async ([role, user, school, district = ID.d1], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),
        set_config('app.school_id',$4,true)`, [district, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const refuses = (who, sql, params) => assert.rejects(asRole(who, sql, params), e => e.code === "42501", `${who[0]}: ${sql}`);
  const item = async (school, domain, assignedTo = null, kind = "other") => (await admin.query(`INSERT INTO school_service_work(district_id,school_id,domain,kind,priority,summary,created_by,assigned_to)
    VALUES($1,$2,$3,$4,'urgent',$5,$6,$7) RETURNING id`, [ID.d1, school, domain, kind, `${domain} fixture`, USERS.p1[0], assignedTo])).rows[0].id;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [sub, [role, school]] of Object.entries(STAFF)) {
      U[sub] = crypto.randomUUID();
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,$3,$3,$4,'active')", [U[sub], idp.issuer, sub, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [U[sub], ID.d1, ID[school], role]);
    }
    // Two counselors, so a crisis item is left unassigned (db/063).
    W.crisis = await item(ID.s1, "counseling", null, "wellbeing_crisis");
    W.health = await item(ID.s1, "health_office");
    W.facilities = await item(ID.s1, "facilities");
    W.meal = await item(ID.s1, "meal_service");
    W.forTeacher = await item(ID.s1, "facilities", USERS.t1[0]);
    W.s2 = await item(ID.s2, "facilities");
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "t1", "supt1", "supt2"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    for (const sub of Object.keys(STAFF)) sessions[sub] = await login(server.base, idp, sub, { email: `${sub}@test.invalid`, email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a teacher sees only items assigned to them; each team sees its own queue; leads see all four", async () => {
    const dash = ok(await as("t1")("GET", "/api/teacher/dashboard"));
    assert.equal(dash.workQueue.openTasks, 1, "only the item assigned to the teacher");
    assert.deepEqual(dash.alerts.urgentTasks.map(t => t.id), [W.forTeacher], "the counseling crisis item is not on a teacher's dashboard");
    const tasks = async name => ids(ok(await as(name)("GET", "/api/staff-workspace")).tasks);
    assert.deepEqual(await tasks("t1"), [W.forTeacher]);
    assert.deepEqual(await tasks("q-couns1"), [W.crisis]);
    assert.deepEqual(await tasks("q-nurse"), [W.health]);
    assert.deepEqual(await tasks("q-maint"), [W.facilities].sort(), "maintenance sees unassigned facilities work, not the teacher's item");
    assert.deepEqual(await tasks("q-maint2"), [W.s2]);
    for (const lead of ["p1", "vp1"]) assert.deepEqual(await tasks(lead), ids([W.crisis, W.health, W.facilities, W.meal, W.forTeacher].map(id => ({ id }))), lead);
  });

  it("principals and vice principals read and file in every queue at their school; others are refused", async () => {
    for (const lead of ["p1", "vp1"]) for (const domain of ["health_office", "counseling"])
      assert.equal(ok(await as(lead)("GET", `/api/school-operations/${domain}`)).length, 1, `${lead} ${domain}`);
    assert.equal(ok(await as("p2")("GET", "/api/school-operations/counseling")).length, 0, "another school's principal");
    const filed = ok(await as("vp1")("POST", "/api/school-operations/counseling", { kind: "schedule_change", summary: "Move Thursday groups" }), 201);
    assert.equal((await admin.query("SELECT school_id,created_by FROM school_service_work WHERE id=$1", [filed.id])).rows[0].school_id, ID.s1);
    assert.equal((await as("p1")("POST", "/api/school-operations/health_office", { kind: "supply", summary: "Order gloves", details: "Student X" })).status, 400, "still no free-text details");
    for (const [who, domain] of [["q-nurse", "counseling"], ["q-couns1", "health_office"], ["q-maint", "counseling"], ["t1", "facilities"]])
      assert.equal((await as(who)("GET", `/api/school-operations/${domain}`)).status, 403, `${who} ${domain}`);
    await admin.query("DELETE FROM school_service_work WHERE id=$1", [filed.id]);
  });

  it("the database holds the same scope on direct SQL", async () => {
    const read = async who => ids((await asRole(who, "SELECT id FROM school_service_work")).rows);
    const T = ["teacher", USERS.t1[0], ID.s1], NURSE = ["nurse", U["q-nurse"], ID.s1], COUNS = ["counselor", U["q-couns1"], ID.s1],
      MAINT2 = ["maintenance", U["q-maint2"], ID.s2], P1 = ["principal", USERS.p1[0], ID.s1], P2 = ["principal", USERS.p2[0], ID.s2],
      SUPT = ["superintendent", USERS.supt1[0], null], PARENT = ["parent", USERS.pa[0], null];
    assert.deepEqual(await read(T), [W.forTeacher], "a teacher reads only the item assigned to them");
    assert.deepEqual(await read(PARENT), []);
    assert.deepEqual(await read(NURSE), [W.health]);
    assert.deepEqual(await read(COUNS), [W.crisis]);
    assert.deepEqual(await read(MAINT2), [W.s2]);
    assert.equal((await read(P1)).length, 5);
    assert.deepEqual(await read(P2), [W.s2]);
    assert.equal((await read(SUPT)).length, 6);
    assert.deepEqual(await read(["superintendent", USERS.supt2[0], null, ID.d2]), []);

    const insert = "INSERT INTO school_service_work(district_id,school_id,domain,kind,summary,created_by) VALUES($1,$2,$3,'other','x',$4)";
    for (const [who, school, domain, by] of [[T, ID.s1, "facilities", USERS.t1[0]], [NURSE, ID.s1, "counseling", U["q-nurse"]], [COUNS, ID.s1, "health_office", U["q-couns1"]],
      [MAINT2, ID.s1, "facilities", U["q-maint2"]], [P2, ID.s1, "counseling", USERS.p2[0]], [P1, ID.s1, "counseling", USERS.p2[0]], [PARENT, ID.s1, "facilities", USERS.pa[0]]])
      await refuses(who, insert, [ID.d1, school, domain, by]);
    assert.equal((await asRole(P1, `${insert} RETURNING id`, [ID.d1, ID.s1, "counseling", USERS.p1[0]])).rowCount, 1);
    assert.equal((await asRole(NURSE, `${insert} RETURNING id`, [ID.d1, ID.s1, "health_office", U["q-nurse"]])).rowCount, 1);
    // Changes stay with the queue's team and the school's leads.
    for (const [who, id] of [[NURSE, W.crisis], [T, W.forTeacher], [MAINT2, W.facilities], [P2, W.health]])
      assert.equal((await asRole(who, "UPDATE school_service_work SET status='cancelled' WHERE id=$1", [id])).rowCount, 0, `${who[0]} ${who[2]}`);
    await refuses(COUNS, "UPDATE school_service_work SET domain='health_office' WHERE id=$1", [W.crisis]);
    assert.equal((await asRole(COUNS, "UPDATE school_service_work SET status='in_progress' WHERE id=$1", [W.crisis])).rowCount, 1);

    // Schedules: the school's principals and the district.
    const sched = "INSERT INTO school_operation_schedules(district_id,school_id,domain,kind,summary,cadence,next_run_at,created_by) VALUES($1,$2,'facilities','check','Doors','weekly',now(),$3)";
    for (const [who, school, by] of [[T, ID.s1, USERS.t1[0]], [["maintenance", U["q-maint"], ID.s1], ID.s1, U["q-maint"]], [P2, ID.s1, USERS.p2[0]]])
      await refuses(who, sched, [ID.d1, school, by]);
    await admin.query(sched, [ID.d1, ID.s1, USERS.p1[0]]);
    for (const [who, count] of [[P1, 1], [SUPT, 1], [P2, 0], [T, 0], [["maintenance", U["q-maint"], ID.s1], 0]])
      assert.equal((await asRole(who, "SELECT id FROM school_operation_schedules")).rowCount, count, `${who[0]} ${who[2]}`);
  });

  it("a teacher reports to each team, sees only their own reports, and can't name a student (db/433)", async () => {
    const file = (who, domain, body = {}) => as(who)("POST", `/api/school-operations/${domain}`, { kind: "Broken", summary: "The window will not latch", priority: "high", ...body });
    const made = [];
    for (const domain of ["facilities", "health_office", "counseling", "meal_service"]) made.push(ok(await file("t1", domain), 201).id);
    assert.deepEqual(ids(ok(await as("t1")("GET", "/api/teacher/reports"))), [...made].sort());
    assert.ok(ok(await as("q-maint")("GET", "/api/school-operations/facilities")).some(r => r.id === made[0]), "the team sees it");
    assert.equal((await as("t1")("GET", "/api/school-operations/facilities")).status, 403, "the queue stays closed to teachers");
    assert.equal((await as("t1")("POST", `/api/school-operations/facilities/${made[0]}/status`, { status: "completed" })).status, 403);
    for (const who of ["p1", "q-maint"]) assert.equal((await as(who)("GET", "/api/teacher/reports")).status, 403, who);

    const student = (await admin.query("SELECT display_name FROM students WHERE school_id=$1 LIMIT 1", [ID.s1])).rows[0].display_name;
    for (const summary of [`${student} needs a chair`, "Refill the asthma inhaler"]) {
      const r = await file("t1", "health_office", { summary });
      assert.equal(r.status, 400, summary);
      assert.equal(r.body.error, "report_text_not_allowed");
    }
    assert.equal((await file("t1", "facilities", { details: "x" })).status, 400);
    assert.equal((await as("t1")("POST", "/api/school-operations/__proto__", { kind: "a", summary: "b" })).status, 403);

    // Direct SQL holds the same limits.
    const T = ["teacher", USERS.t1[0], ID.s1];
    const sql = (extra, values) => `INSERT INTO school_service_work(district_id,school_id,domain,kind,summary,created_by,teacher_report${extra}) VALUES($1,$2,'facilities','Broken',$3,$4,true${values})`;
    for (const [school, summary, by, extra, values] of [
      [ID.s2, "Door", USERS.t1[0], "", ""], [ID.s1, "Door", USERS.p1[0], "", ""], [ID.s1, `${student} broke it`, USERS.t1[0], "", ""],
      [ID.s1, "Door", USERS.t1[0], ",assigned_to", `,'${USERS.t1[0]}'`], [ID.s1, "Door", USERS.t1[0], ",due_at", ",now()"],
      [ID.s1, "Door", USERS.t1[0], ",details", ",'x'"], [ID.s1, "Door", USERS.t1[0], ",status", ",'completed'"]])
      await refuses(T, sql(extra, values), [ID.d1, school, summary, by]);
    assert.equal((await asRole(T, `${sql("", "")} RETURNING id`, [ID.d1, ID.s1, "Door", USERS.t1[0]])).rowCount, 1);
    assert.deepEqual(ids((await asRole(T, "SELECT id FROM school_service_work WHERE teacher_report")).rows), [...made].sort());
    assert.equal((await asRole(T, "UPDATE school_service_work SET status='cancelled' WHERE id=$1", [made[0]])).rowCount, 0);
    await admin.query("DELETE FROM school_service_work WHERE id = ANY($1)", [made]);
  });
});
