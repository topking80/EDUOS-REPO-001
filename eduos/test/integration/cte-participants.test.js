import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const programs = "/api/learning/cte-programs";
const roster = (program, query = "") => `${programs}/${program}/participants${query}`;
const student = (id = ID.alice) => `/api/learning/students/${id}/cte-participation`;
const end = (id, action = "complete") => `/api/learning/cte-participants/${id}/${action}`;
const started_on = "2026-01-01";
const start = { student_id: ID.alice, started_on };
const extra = {
  counselor: [randomUUID(), "s1", "counselor"],
  chief: [randomUUID(), null, "chief_of_staff"],
  limited: [randomUUID(), "s1", "principal"],
  control: [randomUUID(), "s1", "principal"]
};
const user = name => extra[name]?.[0] ?? USERS[name][0];
const insert = `INSERT INTO cte_program_participants (district_id,school_id,student_id,program_id,started_on,started_by)
  VALUES ($1,$2,$3,$4,$5,$6)`;
const complete = `UPDATE cte_program_participants SET status='completed', ended_by=$2 WHERE id=$1`;
const record = "SELECT * FROM cte_program_participants WHERE id=$1";

describe("LRN-10 CTE student participation", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, published, raceProgram, draft, retired, courses, active;
  const sessions = {};
  const args = (name = "p1", program = published, date = started_on) =>
    [ID.d1, ID.s1, ID.alice, program, date, user(name)];

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migration = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migration.code, 0, migration.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    runtime = new pg.Client(db.appUrl);
    await admin.connect();
    await runtime.connect();
    for (const [name, [id, school, role]] of Object.entries(extra)) {
      await admin.query(`INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$3,$4)`,
        [id, idp.issuer, name, `${name}@d1.test`]);
      await admin.query(`INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,$4,true)`,
        [id, ID.d1, ID[school] ?? null, role]);
    }
    courses = (await admin.query(`INSERT INTO courses (district_id,school_id,teacher_user_id,title,subject,grade_level)
      VALUES ($1,$2,$4,'Welding','Technology','9'), ($1,$3,$5,'Machining','Technology','9'),
        ($1,$2,$4,'Unsequenced','Technology','9') RETURNING id`, [ID.d1, ID.s1, ID.s2, user("t1"), user("p2")])).rows.map(r => r.id);
    async function makeProgram(title, status) {
      const { rows: [{ id }] } = await admin.query(`INSERT INTO cte_programs (district_id,title,career_cluster,created_by)
        VALUES ($1,$2,'advanced_manufacturing',$3) RETURNING id`, [ID.d1, title, user("supt1")]);
      if (status === "published") {
        await admin.query(`INSERT INTO cte_program_courses (district_id,program_id,course_id,sequence_position,course_role,added_by)
          VALUES ($1,$2,$3,1,'introductory',$5), ($1,$2,$4,2,'concentrator',$5)`, [ID.d1, id, ...courses.slice(0, 2), user("supt1")]);
        await admin.query("UPDATE cte_programs SET status='published', published_by=$2 WHERE id=$1", [id, user("supt1")]);
      }
      if (status === "retired") {
        await admin.query("UPDATE cte_programs SET status='retired', retired_by=$2, retire_reason='Replaced' WHERE id=$1", [id, user("supt1")]);
      }
      return id;
    }
    published = await makeProgram("Manufacturing", "published");
    raceProgram = await makeProgram("Retirement race", "published");
    draft = await makeProgram("Draft", "draft");
    retired = await makeProgram("Retired", "retired");
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "t1", "pa", "pu", "supt1", "supt2", ...Object.keys(extra)]) {
      sessions[name] = await login(server.base, idp, name);
    }
  });

  after(async () => {
    await runtime?.end();
    await admin?.end();
    await server?.stop();
    await idp?.close();
    await db?.drop();
  });

  async function api(name, method, path, status, body) {
    const reply = await client(server.base, sessions[name])(method, path, body);
    assert.equal(reply.status, status, `${name} ${method} ${path}: ${JSON.stringify(reply.body)}`);
    return reply.body.data;
  }

  async function setRuntimeActor(name, overrides = {}) {
    const [district, school, role] = extra[name] ? ["d1", ...extra[name].slice(1)] : USERS[name][3][0];
    await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true),
      set_config('app.user_id',$3,true), set_config('app.role',$4,true), set_config('app.membership_role',$5,true)`,
    [ID[district], overrides.school ?? ID[school] ?? "", user(name), role === "vice_principal" ? "principal" : role, role]);
  }

  async function sql(name, statement, params = [], overrides = {}) {
    await runtime.query("BEGIN");
    try {
      await setRuntimeActor(name, overrides);
      return await runtime.query(statement, params);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  it("starts and lists actor-stamped participation within school scope", async () => {
    active = await api("vp1", "POST", roster(published), 201, start);
    assert.equal(active.status, "active");
    assert.equal(active.started_by, user("vp1"));
    assert.equal(active.started_on, started_on);
    assert.equal(active.school_id, ID.s1);
    assert.equal(active.student_id, ID.alice);
    assert.equal(active.program_id, published);
    assert.ok(Number.isFinite(Date.parse(active.started_at)));
    for (const key of ["ended_at", "ended_by", "end_reason"]) assert.equal(key in active, false, key);
    await api("p2", "POST", roster(published), 201, { ...start, student_id: ID.carol });
    const visible = await api("counselor", "GET", roster(published, `?school_id=${ID.s1}&status=active`), 200);
    assert.deepEqual(visible.map(r => [r.id, r.courses_completed, r.is_concentrator]), [[active.id, 0, false]]);
    assert.equal((await api("supt1", "GET", roster(published), 200)).length, 2);
    assert.deepEqual(await api("p1", "GET", roster(published, "?status=withdrawn"), 200), []);
    assert.equal((await api("p1", "GET", student(), 200))[0].id, active.id);
    assert.equal((await sql("p1", record, [active.id])).rowCount, 1);
    await assert.rejects(sql("p1", `UPDATE cte_program_participants
      SET status='completed', ended_by=$2, ended_at=now() WHERE id=$1`, [active.id, user("p1")]), { code: "42501" });
    assert.equal((await sql("p1", complete, [active.id, user("p1")])).rowCount, 1);
  });

  it("refuses unrelated roles and scopes in the API and runtime SQL", async () => {
    for (const [name, status] of [["t1", 403], ["pa", 403], ["pu", 403], ["chief", 403], ["p2", 404], ["supt2", 404]]) {
      await api(name, "GET", student(), status);
      await api(name, "GET", roster(published, `?school_id=${ID.s1}`), status);
      await api(name, "POST", roster(published), status, start);
      await api(name, "POST", end(active.id), status);
      assert.equal((await sql(name, record, [active.id])).rowCount, 0, name);
      assert.equal((await sql(name, complete, [active.id, user(name)])).rowCount, 0, name);
      await assert.rejects(sql(name, insert, args(name, raceProgram)), { code: "42501" }, name);
      const { rows: [{ count }] } = await sql(name, "SELECT eduos_cte_courses_completed($1) AS count", [active.id]);
      assert.equal(count, null, name);
    }
    assert.equal((await sql("p1", record, [active.id], { school: ID.s2 })).rowCount, 0);
    await assert.rejects(sql("supt1", insert, [ID.d1, ID.s2, ID.alice, raceProgram, started_on, user("supt1")]), { code: "23503" });
    await api("supt1", "GET", roster(published, `?school_id=${ID.sd2}`), 404);
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [user("counselor")]);
    try {
      assert.equal((await sql("counselor", record, [active.id])).rowCount, 0);
      await assert.rejects(sql("counselor", insert, args("counselor", raceProgram)), { code: "42501" });
    } finally {
      await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1", [user("counselor")]);
    }
  });

  it("validates input, publication, dates, uniqueness and actor identity", async () => {
    for (const program of [draft, retired]) {
      await api("p1", "POST", roster(program), 409, start);
      await assert.rejects(sql("p1", insert, args("p1", program)), { code: "23514" });
    }
    for (const date of ["9999-12-31", "0000-01-01"]) {
      await api("p1", "POST", roster(published), 400, { ...start, started_on: date });
    }
    for (const date of ["9999-12-31", "0001-01-01 BC"]) {
      await assert.rejects(sql("p1", insert, args("p1", raceProgram, date)), { code: "23514" });
    }
    for (const body of [null, [], { ...start, started_by: user("p1") }, { ...start, student_id: "bad" },
      { ...start, started_on: "2026-02-30" }]) {
      await api("p1", "POST", roster(published), 400, body);
    }
    for (const query of ["?status=invalid", "?status=active&status=completed", "?school_id=bad", "?extra=1"]) {
      await api("p1", "GET", roster(published, query), 400);
    }
    await api("p1", "GET", student("bad"), 400);
    await api("p1", "POST", roster(published), 409, start);
    await assert.rejects(sql("p1", insert, args()), { code: "23505" });
    await assert.rejects(sql("p1", insert, args("p2", raceProgram)), { code: "42501" });
    await assert.rejects(sql("p1", complete, [active.id, user("p2")]), { code: "42501" });
    const noCsrf = await fetch(server.base + end(active.id), { method: "POST", headers: { cookie: sessions.p1.cookie } });
    assert.equal(noCsrf.status, 403);
  });

  it("counts only distinct sequenced courses with a posted final grade", async () => {
    const check = async (count, concentrator) => {
      const [participation] = await api("counselor", "GET", student(), 200);
      assert.equal(participation.courses_completed, count);
      assert.equal(participation.is_concentrator, concentrator);
    };
    async function grade(course, school, learner, supersedes = null, percent = 90, letter = "A") {
      const { rows: [{ id }] } = await admin.query(`INSERT INTO course_final_grades
        (district_id,school_id,course_id,student_id,percent,letter,posted_by,supersedes,reason)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [ID.d1, school, course, learner, percent, letter, user("supt1"), supersedes, supersedes ? "Corrected grade" : null]);
      return id;
    }
    await admin.query("INSERT INTO course_enrollments (district_id,course_id,student_id) VALUES ($1,$2,$3)",
      [ID.d1, courses[0], ID.alice]);
    await grade(courses[1], ID.s2, ID.carol);
    await grade(courses[2], ID.s1, ID.alice);
    await check(0, false);
    const original = await grade(courses[0], ID.s1, ID.alice);
    await grade(courses[0], ID.s1, ID.alice, original);
    await check(1, false);
    await grade(courses[1], ID.s2, ID.alice, null, 50, "F");
    await check(2, true);
  });

  it("ends participation once, keeps history, and exports only the requested learner", async () => {
    for (const reason of [undefined, "  \n ", "x".repeat(501)]) {
      await api("p1", "POST", end(active.id, "withdraw"), 400, { reason });
      await assert.rejects(sql("p1", `UPDATE cte_program_participants
        SET status='withdrawn', ended_by=$2, end_reason=$3 WHERE id=$1`,
      [active.id, user("p1"), reason ?? null]), { code: "23514" });
    }
    await api("p1", "POST", end(active.id), 400, { ended_by: user("p2") });
    const completed = await api("p1", "POST", end(active.id), 200);
    assert.equal(completed.status, "completed");
    assert.equal(completed.ended_by, user("p1"));
    assert.ok(completed.ended_at >= completed.started_at);
    assert.equal("end_reason" in completed, false);
    await api("p1", "POST", end(active.id), 409);
    const reenrolled = await api("p1", "POST", roster(published), 201, start);
    const withdrawn = await api("counselor", "POST", end(reenrolled.id, "withdraw"), 200, { reason: " Changed elective " });
    assert.equal(withdrawn.status, "withdrawn");
    assert.equal(withdrawn.end_reason, "Changed elective");
    for (const id of [completed.id, withdrawn.id]) {
      await assert.rejects(sql("p1", complete, [id, user("p1")]), { code: "23514" });
      await assert.rejects(sql("p1", `UPDATE cte_program_participants SET status='active',ended_by=$2 WHERE id=$1`,
        [id, user("p1")]), { code: "23514" });
      await assert.rejects(sql("p1", "DELETE FROM cte_program_participants WHERE id=$1", [id]), { code: "42501" });
      await assert.rejects(admin.query("DELETE FROM cte_program_participants WHERE id=$1", [id]), { code: "23514" });
    }
    for (const name of ["p1", "supt1"]) {
      const exported = await client(server.base, sessions[name])("POST", `/api/students/${ID.alice}/records-export`);
      assert.equal(exported.status, 200);
      const items = exported.body.otherRecords.cte_program_participants;
      assert.deepEqual(new Set(items.map(row => row.id)), new Set([completed.id, withdrawn.id]));
      assert.ok(items.every(row => row.student_id === ID.alice));
    }
    const { rows: events } = await admin.query(`SELECT action, detail FROM audit_events
      WHERE resource_type='cte_program_participant' AND resource_id=ANY($1::text[]) ORDER BY id`, [[completed.id, withdrawn.id]]);
    assert.deepEqual(events.map(event => event.action).sort(),
      ["complete_participation", "start_participation", "start_participation", "withdraw_participation"]);
    assert.ok(events.every(event => event.detail === null));
  });

  it("allows only the authorized records purge to remove participation", async () => {
    const bob = { ...start, student_id: ID.bob };
    const entered = await api("p1", "POST", roster(published), 201, bob);
    await admin.query("BEGIN");
    try {
      await admin.query(`SET LOCAL ROLE ${db.names.owner}`);
      await assert.rejects(admin.query("DELETE FROM cte_program_participants WHERE id=$1", [entered.id]),
        { code: "23514" });
    } finally {
      await admin.query("ROLLBACK");
    }
    const deletion = await client(server.base, sessions.supt1)("POST", `/api/students/${ID.bob}/records-delete`, {
      confirmLocalStudentNumber: "S1-B", reason: "Verified learner records deletion request."
    });
    assert.equal(deletion.status, 200, JSON.stringify(deletion.body));
    assert.equal(deletion.body.counts.other.cte_program_participants, 1);
    assert.equal((await admin.query(record, [entered.id])).rowCount, 0);
    await admin.query("UPDATE students SET records_deleted_at=now() WHERE id=$1", [ID.carol]);
    try {
      await api("p2", "POST", roster(raceProgram), 404, { ...start, student_id: ID.carol });
      await assert.rejects(sql("p2", insert, [ID.d1, ID.s2, ID.carol, raceProgram, started_on, user("p2")]),
        { code: "42501" });
    } finally {
      await admin.query("UPDATE students SET records_deleted_at=NULL WHERE id=$1", [ID.carol]);
    }
  });

  async function waitsFor(observer, waiter, blocker) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { rows: [{ blocked }] } = await observer.query(
        "SELECT $2::int = ANY(pg_blocking_pids($1)) AS blocked", [waiter.processID, blocker.processID]);
      if (blocked) return true;
      await setTimeout(15);
    }
    return false;
  }

  it("sweeps participation committed while the purge waits for the student lock", async () => {
    const learner = randomUUID();
    await admin.query(`INSERT INTO students(id,district_id,school_id,local_student_number,display_name)
      VALUES ($1,$2,$3,'CTE-PURGE','CTE purge fixture')`, [learner, ID.d1, ID.s1]);
    await runtime.query("BEGIN");
    await admin.query("BEGIN");
    let purge;
    try {
      await setRuntimeActor("p1");
      await runtime.query(insert, [ID.d1, ID.s1, learner, published, started_on, user("p1")]);
      await admin.query(`SET LOCAL ROLE ${db.names.app}`);
      await admin.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true),
        set_config('app.role','superintendent',true), set_config('app.school_id','',true)`, [ID.d1, USERS.supt1[0]]);
      purge = admin.query("SELECT eduos_purge_student($1, false) AS counts", [learner]).catch(error => error);
      assert.ok(await waitsFor(runtime, admin, runtime), "the purge must wait for the start transaction");
      await runtime.query("COMMIT");
      const result = await purge;
      if (result instanceof Error) throw result;
      await admin.query("COMMIT");
      assert.equal((await admin.query("SELECT id FROM cte_program_participants WHERE student_id=$1", [learner])).rowCount, 0);
      assert.equal(result.rows[0].counts.other.cte_program_participants, 1);
    } finally {
      await runtime.query("ROLLBACK");
      await purge;
      await admin.query("ROLLBACK");
    }
  });

  it("rechecks the live student after a concurrent records-deleted update", async () => {
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query("UPDATE students SET records_deleted_at=now() WHERE id=$1", [ID.carol]);
      pending = sql("p2", insert, [ID.d1, ID.s2, ID.carol, raceProgram, started_on, user("p2")]).catch(error => error);
      assert.ok(await waitsFor(admin, runtime, admin), "the start must wait for the records-deleted update");
      await admin.query("COMMIT");
      const result = await pending;
      assert.equal(result?.code, "23503");
      assert.match(result.message, /requires a live student/);
    } finally {
      await admin.query("ROLLBACK");
      await pending;
      await admin.query("UPDATE students SET records_deleted_at=NULL WHERE id=$1", [ID.carol]);
    }
  });

  it("enforces lifecycle constraints and database timestamps for privileged SQL", async () => {
    const fields = "district_id,school_id,student_id,program_id,started_on,started_by";
    const values = "$1,$2,$3,$4,$5,$6";
    const initial = args("p1", raceProgram);
    for (const [columns, valuesToAdd, message] of [
      ["status,ended_by,ended_at", "'completed',$6,clock_timestamp()", /must start active/],
      ["ended_by,ended_at", "$6,clock_timestamp() + interval '1 minute'", /check constraint/],
      ["end_reason", "'Early reason'", /check constraint/]
    ]) {
      await assert.rejects(admin.query(`INSERT INTO cte_program_participants (${fields},${columns})
        VALUES (${values},${valuesToAdd})`, initial), { code: "23514", message });
    }

    await admin.query("BEGIN");
    try {
      await admin.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);
      const { rows: [entered] } = await admin.query(`INSERT INTO cte_program_participants (${fields},started_at)
        VALUES (${values},'2000-01-01') RETURNING id, started_at`, initial);
      assert.ok(entered.started_at > new Date("2026-01-01"));
      for (const edit of [
        "id=gen_random_uuid()", "district_id=gen_random_uuid()", "school_id=gen_random_uuid()",
        "student_id=gen_random_uuid()", "program_id=gen_random_uuid()", "started_on=started_on-1",
        "started_by=gen_random_uuid()", "started_at=started_at-interval '1 second'"
      ]) {
        await admin.query("SAVEPOINT immutable_field");
        await assert.rejects(admin.query(`UPDATE cte_program_participants
          SET ${edit}, status='completed', ended_by=$2 WHERE id=$1`, [entered.id, user("p1")]),
        { code: "23514", message: /start fields are immutable/ }, edit);
        await admin.query("ROLLBACK TO SAVEPOINT immutable_field");
      }
      for (const [edit, message] of [
        ["status='completed'", /check constraint/],
        ["status='active',ended_by=started_by", /invalid CTE participation transition/]
      ]) {
        await admin.query("SAVEPOINT invalid_transition");
        await assert.rejects(admin.query(`UPDATE cte_program_participants SET ${edit} WHERE id=$1`, [entered.id]),
          { code: "23514", message });
        await admin.query("ROLLBACK TO SAVEPOINT invalid_transition");
      }
      const { rows: [finished] } = await admin.query(`UPDATE cte_program_participants
        SET status='completed', ended_by=$2, ended_at='2000-01-01' WHERE id=$1 RETURNING ended_at`,
      [entered.id, user("p1")]);
      assert.ok(finished.ended_at >= entered.started_at);

      // Inject a later start time to exercise the chronology check without changing the server clock.
      await admin.query(`CREATE FUNCTION pg_temp.cte_future_clock() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN NEW.started_at := clock_timestamp() + interval '1 hour'; RETURN NEW; END $$;
        CREATE TRIGGER zz_cte_future_clock BEFORE INSERT ON cte_program_participants
          FOR EACH ROW EXECUTE FUNCTION pg_temp.cte_future_clock()`);
      const { rows: [future] } = await admin.query(`${insert} RETURNING id`, initial);
      await assert.rejects(admin.query(complete, [future.id, user("p1")]), { code: "23514", message: /check constraint/ });
    } finally {
      await admin.query("ROLLBACK");
    }
  });

  it("serializes enrollment with program retirement", async () => {
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query("UPDATE cte_programs SET status='retired', retired_by=$2, retire_reason='Replaced' WHERE id=$1",
        [raceProgram, user("supt1")]);
      pending = sql("p1", insert, args("p1", raceProgram)).catch(error => error);
      assert.ok(await waitsFor(admin, runtime, admin), "the insert must wait for the lifecycle lock");
      await admin.query("COMMIT");
      assert.equal((await pending).code, "23514");
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
  });

  it("limits writes by signed-in account", async () => {
    for (let i = 0; i < 30; i++) await api("limited", "POST", roster(draft), 409, start);
    await api("limited", "POST", roster(draft), 429, start);
    await api("control", "POST", roster(draft), 409, start);
  });
});
