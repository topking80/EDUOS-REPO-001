import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const path = "/api/learning/cte-programs";
const target = (id, suffix = "") => `${path}/${id}${suffix}`;
const cluster = "advanced_manufacturing";
const reason = { retire_reason: "Replaced" };
const insert = `INSERT INTO cte_programs (district_id, title, career_cluster, created_by)
  VALUES ($1,$2,'advanced_manufacturing',$3)`;
const add = `INSERT INTO cte_program_courses (district_id,program_id,course_id,sequence_position,course_role,added_by)
  VALUES ($1,$2,$3,$4,$5,$6)`;
const remove = "DELETE FROM cte_program_courses WHERE program_id = $1 AND course_id = $2";
const publish = "UPDATE cte_programs SET status = 'published', published_by = $2 WHERE id = $1";
const retire = "UPDATE cte_programs SET status = 'retired', retired_by = $2, retire_reason = $3 WHERE id = $1";
const courseBody = (course_id, sequence_position, course_role = "introductory") =>
  ({ course_id, sequence_position, course_role });

describe("LRN-10 CTE programs", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, first, second, foreign;
  const sessions = {};
  const extra = {
    chief: [randomUUID(), null, "chief_of_staff"],
    inactive: [randomUUID(), null, "superintendent"],
    limited: [randomUUID(), null, "superintendent"],
    control: [randomUUID(), null, "superintendent"]
  };
  const uid = actor => extra[actor]?.[0] ?? USERS[actor][0];

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrationEnv = { ...env, DATABASE_URL: db.ownerUrl };
    const migration = await run(["src/migrate.js"], { ...migrationEnv, MIGRATE_APPLY_GRANTS: "false" });
    assert.equal(migration.code, 0, migration.out);
    admin = new pg.Client(db.adminUrl);
    await admin.connect();
    for (const fn of ["eduos_cte_program_guard()", "eduos_cte_program_course_guard()"]) {
      const { rows: [privilege] } = await admin.query(
        "SELECT has_function_privilege('public', $1, 'EXECUTE') AS allowed", [fn]);
      assert.equal(privilege.allowed, false, fn);
    }
    const grants = await run(["src/migrate.js"], { ...migrationEnv, MIGRATE_APPLY_GRANTS: "true" });
    assert.equal(grants.code, 0, grants.out);
    await seed(db.adminUrl, idp.issuer);
    runtime = new pg.Client(db.appUrl);
    await runtime.connect();
    for (const [name, [user, school, role]] of Object.entries(extra)) {
      await admin.query(`INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email)
        VALUES ($1,$2,$3,$3,$4)`, [user, idp.issuer, name, `${name}@d1.test`]);
      await admin.query(`INSERT INTO memberships(user_id,district_id,school_id,role,is_default,status)
        VALUES ($1,$2,$3,$4,true,$5)`, [user, ID.d1, school, role, name === "inactive" ? "disabled" : "active"]);
    }
    for (const [district, school, teacher, slot] of [
      [ID.d1, ID.s1, uid("t1"), "first"], [ID.d1, ID.s2, uid("p2"), "second"],
      [ID.d2, ID.sd2, uid("supt2"), "foreign"]
    ]) {
      const { rows: [{ id }] } = await admin.query(`INSERT INTO courses
        (district_id,school_id,teacher_user_id,title,subject,grade_level)
        VALUES ($1,$2,$3,$4,'Technology','9') RETURNING id`, [district, school, teacher, slot]);
      if (slot === "first") first = id;
      if (slot === "second") second = id;
      if (slot === "foreign") foreign = id;
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const actor of ["supt1", "supt1b", "supt2", "t1", "p2", "pa", "pu", "chief", "limited", "control"]) {
      sessions[actor] = await login(server.base, idp, actor);
    }
  });

  after(async () => {
    await runtime?.end();
    await admin?.end();
    await server?.stop();
    await idp?.close();
    await db?.drop();
  });

  async function api(actor, method, url, expected, body, error) {
    const reply = await client(server.base, sessions[actor])(method, url, body);
    assert.equal(reply.status, expected, `${actor} ${method} ${url}: ${JSON.stringify(reply.body)}`);
    if (error) assert.equal(reply.body.error, error);
    return reply.body.data;
  }

  async function sql(actor, statement, params = [], context = {}) {
    const [district, school, role] = extra[actor] ? ["d1", ...extra[actor].slice(1)] : USERS[actor][3][0];
    await runtime.query(context.repeatable ? "BEGIN ISOLATION LEVEL REPEATABLE READ" : "BEGIN");
    try {
      await runtime.query("SELECT set_config('lock_timeout', $1, true)", [context.lockTimeout ?? "1s"]);
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true),
        set_config('app.role',$3,true), set_config('app.school_id',$4,true)`,
      [ID[district], uid(actor), context.role ?? role, context.school ?? ID[school] ?? ""]);
      return await runtime.query(statement, params);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  const create = (title, fields) => api("supt1", "POST", path, 201, { title, career_cluster: cluster, ...fields });
  const addApi = (id, course, position, role, expected = 201) =>
    api("supt1", "POST", target(id, "/courses"), expected, courseBody(course, position, role));
  const addSql = (id, course, position, role, actor = "supt1", district = ID.d1, addedBy = uid(actor)) =>
    sql(actor, add, [district, id, course, position, role, addedBy]);
  const retireApi = id => api("supt1", "POST", target(id, "/retire"), 200, reason);

  it("creates, repairs, publishes and retires an ordered district sequence", async () => {
    const draft = await create("  Welding  ", { cip_code: "48.0508" });
    const { id } = draft;
    assert.equal(draft.title, "Welding");
    assert.equal(draft.created_by, uid("supt1"));
    assert.equal(draft.cip_code, "48.0508");
    assert.equal(draft.status, "draft");
    for (const key of ["description", "published_by", "published_at", "retired_by", "retired_at", "retire_reason"]) {
      assert.equal(key in draft, false, key);
    }
    await api("supt1", "POST", path, 409, { title: "WELDING", career_cluster: cluster });
    await assert.rejects(sql("supt1", insert, [ID.d1, "welding", uid("supt1")]), { code: "23505" });
    await addApi(id, second, 8, "capstone");
    await addApi(id, first, 8, "introductory", 409);
    await addApi(id, second, 2, "introductory", 409);
    await assert.rejects(addSql(id, first, 8, "introductory"), { code: "23505" });
    await assert.rejects(addSql(id, second, 2, "introductory"), { code: "23505" });
    assert.deepEqual(await api("supt1", "DELETE", target(id, `/courses/${second}`), 200),
      { program_id: id, course_id: second });
    await api("supt1", "DELETE", target(id, `/courses/${second}`), 404);
    await addApi(id, second, 2, "capstone");
    await addApi(id, first, 1);
    const detail = await api("p2", "GET", target(id), 200);
    assert.deepEqual(detail.courses.map(c => [c.sequence_position, c.course_id]), [[1, first], [2, second]]);

    const published = await api("supt1b", "POST", target(id, "/publish"), 200);
    assert.equal(published.published_by, uid("supt1b"));
    assert.ok(published.published_at >= published.created_at);
    assert.ok((await api("t1", "GET", `${path}?status=published`, 200)).some(p => p.id === id));
    assert.ok(!(await api("t1", "GET", `${path}?status=draft`, 200)).some(p => p.id === id));
    await api("supt1b", "POST", target(id, "/publish"), 409);
    await addApi(id, randomUUID(), 3, "introductory", 409);
    await api("supt1", "DELETE", target(id, `/courses/${first}`), 409);
    await assert.rejects(addSql(id, first, 3, "introductory"), { code: "23514" });
    await assert.rejects(sql("supt1", remove, [id, first]), { code: "23514" });
    await assert.rejects(sql("supt1", "UPDATE cte_programs SET title = 'Changed' WHERE id = $1", [id]), { code: "42501" });
    await assert.rejects(admin.query(`UPDATE cte_programs SET status = 'retired', title = 'Changed',
      retired_by = $2, retire_reason = 'Replaced' WHERE id = $1`, [id, uid("supt1")]), { code: "23514" });
    await assert.rejects(admin.query("UPDATE cte_program_courses SET sequence_position = 4 WHERE program_id = $1", [id]),
      { code: "23514" });
    for (const change of ["published_by = $2", "published_at = created_at"]) {
      await assert.rejects(admin.query(`UPDATE cte_programs SET status = 'retired', retired_by = $2,
        retire_reason = 'Changed', ${change} WHERE id = $1`, [id, uid("supt1")]), { code: "23514" });
    }
    await assert.rejects(sql("supt1", retire, [id, uid("supt1b"), "Replaced"]), { code: "42501" });
    await assert.rejects(sql("supt1b", retire, [id, uid("supt1"), "Replaced"]), { code: "42501" });
    await api("supt1", "POST", target(id, "/retire"), 400);
    for (const invalid of [null, "\t", "x".repeat(501)]) {
      await assert.rejects(sql("supt1", retire, [id, uid("supt1"), invalid]), { code: "23514" });
    }
    await assert.rejects(sql("supt1", "DELETE FROM cte_programs WHERE id = $1", [id]), { code: "42501" });
    await assert.rejects(admin.query("DELETE FROM cte_programs WHERE id = $1", [id]), { code: "23514" });
    const retired = await retireApi(id);
    assert.equal(retired.published_at, published.published_at);
    assert.equal(retired.published_by, published.published_by);
    assert.equal(retired.retired_by, uid("supt1"));
    assert.ok(retired.retired_at >= retired.published_at);
    await assert.rejects(admin.query(`UPDATE cte_programs SET status = 'published', published_by = $2,
      retired_by = NULL, retired_at = NULL, retire_reason = NULL WHERE id = $1`, [id, uid("supt1")]), { code: "23514" });
    await api("supt1", "POST", target(id, "/retire"), 409, reason);
    await assert.rejects(sql("supt1", retire, [id, uid("supt1"), "Again"]), { code: "23514" });
    await assert.rejects(sql("supt1", remove, [id, first]), { code: "23514" });
    const replacement = await create("Welding");
    await assert.rejects(admin.query("DELETE FROM cte_programs WHERE id = $1", [replacement.id]), { code: "23514" });
    const audit = await admin.query(`SELECT action, detail FROM audit_events
      WHERE resource_type = 'cte_program' AND resource_id = $1 ORDER BY occurred_at, id`, [id]);
    assert.deepEqual(audit.rows, [
      { action: "create", detail: null }, { action: "add_course", detail: second },
      { action: "remove_course", detail: second }, { action: "add_course", detail: second },
      { action: "add_course", detail: first }, { action: "publish", detail: null }, { action: "retire", detail: null }
    ]);
  });

  it("enforces active district membership and actor identity through API and runtime SQL", async () => {
    const { id } = await create("District scope");
    await addApi(id, first, 1);
    await addApi(id, second, 2, "concentrator");
    const writes = [
      ["POST", path, { title: "Denied", career_cluster: cluster }],
      ["POST", target(id, "/courses"), courseBody(first, 3)],
      ["DELETE", target(id, `/courses/${first}`)],
      ["POST", target(id, "/publish")], ["POST", target(id, "/retire"), reason]
    ];
    for (const actor of ["t1", "pa", "pu", "chief", "supt2", "inactive"]) {
      const visible = actor === "t1" ? 1 : 0;
      if (sessions[actor]) {
        await api(actor, "GET", target(id), visible ? 200 : actor === "supt2" ? 404 : 403);
        for (const [method, url, body] of writes) {
          if (actor === "supt2" && url === path) continue;
          await api(actor, method, url, actor === "supt2" ? 404 : 403, body);
        }
      }
      for (const table of ["cte_programs", "cte_program_courses"]) {
        const key = table === "cte_programs" ? "id" : "program_id";
        assert.equal((await sql(actor, `SELECT * FROM ${table} WHERE ${key} = $1`, [id])).rowCount,
          table === "cte_programs" ? visible : 2 * visible);
      }
      await assert.rejects(sql(actor, insert, [ID.d1, "Denied", uid(actor)]), { code: "42501" });
      await assert.rejects(addSql(id, first, 3, "introductory", actor), { code: "42501" });
      assert.equal((await sql(actor, publish, [id, uid(actor)])).rowCount, 0);
      assert.equal((await sql(actor, remove, [id, first])).rowCount, 0);
    }
    assert.ok(!(await api("supt2", "GET", path, 200)).some(p => p.id === id));
    for (const [actor, context] of [
      ["t1", { role: "superintendent", school: "" }], ["supt1", { school: ID.s1 }]
    ]) {
      await assert.rejects(sql(actor, insert, [ID.d1, "Denied", uid(actor)], context), { code: "42501" });
      assert.equal((await sql(actor, publish, [id, uid(actor)], context)).rowCount, 0);
    }
    await assert.rejects(sql("supt1", insert, [ID.d1, "Spoofed", uid("supt1b")]), { code: "42501" });
    await assert.rejects(addSql(id, first, 3, "introductory", "supt1", ID.d1, uid("supt1b")), { code: "42501" });
    await assert.rejects(sql("supt1", publish, [id, uid("supt1b")]), { code: "42501" });
    await assert.rejects(sql("supt1", retire, [id, uid("supt1b"), "Replaced"]), { code: "42501" });
    await addApi(id, foreign, 3, "capstone", 404);
    await assert.rejects(addSql(id, foreign, 3, "capstone"), { code: "23503" });
    const other = await api("supt2", "POST", path, 201, { title: "District scope", career_cluster: cluster });
    await assert.rejects(addSql(other.id, first, 3, "capstone", "supt1", ID.d1), { code: "23503" });
    await assert.rejects(addSql(other.id, foreign, 3, "capstone", "supt1", ID.d2), { code: "42501" });
  });

  it("restricts runtime inserts to API columns", async () => {
    const { rows: [{ id }] } = await admin.query(insert + " RETURNING id",
      [ID.d1, "Restricted insert columns", uid("supt1")]);
    for (const [column, value] of [
      ["id", "gen_random_uuid()"], ["status", "'draft'"], ["created_at", "now()"],
      ["published_by", "NULL"], ["published_at", "NULL"], ["retired_by", "NULL"],
      ["retired_at", "NULL"], ["retire_reason", "NULL"]
    ]) {
      const statement = insert.replace("created_by)", `created_by, ${column})`)
        .replace("$3)", `$3, ${value})`);
      await assert.rejects(sql("supt1", statement, [ID.d1, "Explicit column", uid("supt1")]), { code: "42501" },
        column);
    }
    const statement = add.replace("added_by)", "added_by, added_at)").replace("$6)", "$6, now())");
    await assert.rejects(sql("supt1", statement, [ID.d1, id, first, 1, "introductory", uid("supt1")]),
      { code: "42501" });
  });

  it("rejects invalid publication and preserves history on both retirement paths", async () => {
    const { id } = await create("Publication checks");
    const denied = async () => {
      await api("supt1", "POST", target(id, "/publish"), 409, undefined, "cte_program_incomplete_sequence");
      await assert.rejects(sql("supt1", publish, [id, uid("supt1")]), { code: "23514" });
    };
    await addApi(id, first, 1, "concentrator");
    await denied();
    await api("supt1", "DELETE", target(id, `/courses/${first}`), 200);
    await addApi(id, first, 1);
    await addApi(id, second, 2);
    await denied();
    await assert.rejects(admin.query(`UPDATE cte_programs SET status = 'retired', retired_by = $2,
      retire_reason = 'Changed', published_by = $2, published_at = now() WHERE id = $1`, [id, uid("supt1")]),
    { code: "23514" });
    const retired = await retireApi(id);
    assert.equal("published_at" in retired, false);
    assert.equal("published_by" in retired, false);
    assert.ok(retired.retired_at >= retired.created_at);
    await assert.rejects(sql("supt1", publish, [id, uid("supt1")]), { code: "23514" });
    await assert.rejects(admin.query(`INSERT INTO cte_programs
      (district_id, title, career_cluster, created_by, status, retired_by, retired_at, retire_reason)
      VALUES ($1,'Born retired','advanced_manufacturing',$2,'retired',$2,now(),'Replaced')`, [ID.d1, uid("supt1")]),
    { code: "23514" });
  });

  it("checks lifecycle time in the API and database", async () => {
    const draft = await api("supt1b", "POST", path, 201, { title: "Future draft", career_cluster: cluster });
    const live = await api("supt1b", "POST", path, 201, { title: "Future publication", career_cluster: cluster });
    for (const { id } of [draft, live]) {
      await admin.query(add, [ID.d1, id, first, 1, "concentrator", uid("supt1")]);
      await admin.query(add, [ID.d1, id, second, 2, "introductory", uid("supt1")]);
    }
    await api("supt1b", "POST", target(live.id, "/publish"), 200);
    await admin.query(`BEGIN;
      ALTER TABLE cte_programs DISABLE TRIGGER cte_program_guard;
      UPDATE cte_programs SET created_at = now() + interval '1 day' WHERE title = 'Future draft';
      UPDATE cte_programs SET published_at = now() + interval '1 day' WHERE title = 'Future publication';
      ALTER TABLE cte_programs ENABLE TRIGGER cte_program_guard;
      COMMIT`);
    await api("supt1b", "POST", target(draft.id, "/publish"), 409, undefined, "invalid_cte_program_time");
    await assert.rejects(sql("supt1", publish, [draft.id, uid("supt1")]), { code: "23514" });
    for (const { id } of [draft, live]) {
      await api("supt1b", "POST", target(id, "/retire"), 409, reason, "invalid_cte_program_time");
      await assert.rejects(sql("supt1", retire, [id, uid("supt1"), "Replaced"]), { code: "23514" });
    }
  });

  it("enforces row checks independently and generates timestamps on the server", async () => {
    const { rows: [draft] } = await admin.query(`INSERT INTO cte_programs
      (district_id,title,career_cluster,created_by,created_at)
      VALUES ($1,'Checked row','agriculture',$2,'infinity') RETURNING *`, [ID.d1, uid("supt1")]);
    const { id } = draft;
    assert.ok(draft.created_at instanceof Date);
    const { rows: [course] } = await admin.query(`INSERT INTO cte_program_courses
      (district_id,program_id,course_id,sequence_position,course_role,added_by,added_at)
      VALUES ($1,$2,$3,$4,$5,$6,'infinity') RETURNING added_at`, [ID.d1, id, first, 1, "concentrator", uid("supt1")]);
    assert.ok(course.added_at instanceof Date);
    await admin.query(add, [ID.d1, id, second, 2, "introductory", uid("supt1")]);
    const { rows: [published] } = await admin.query(`UPDATE cte_programs
      SET status = 'published', published_by = $2, published_at = 'infinity' WHERE id = $1 RETURNING *`, [id, uid("supt1")]);
    assert.ok(published.published_at instanceof Date);
    const { rows: [retired] } = await admin.query(`UPDATE cte_programs
      SET status = 'retired', retired_by = $2, retired_at = 'infinity', retire_reason = 'Replaced'
      WHERE id = $1 RETURNING *`, [id, uid("supt1")]);
    assert.ok(retired.retired_at instanceof Date);

    await admin.query("BEGIN");
    try {
      await admin.query("ALTER TABLE cte_programs DISABLE TRIGGER cte_program_guard");
      await admin.query("ALTER TABLE cte_program_courses DISABLE TRIGGER cte_program_course_guard");
      const clearRetirement = "retired_by = NULL, retired_at = NULL, retire_reason = NULL";
      for (const fields of [
        "title = ' '", "title = repeat('x', 201)", "career_cluster = 'other'", "cip_code = '01.234'",
        "description = repeat('x', 2001)", "published_by = NULL", "published_at = NULL",
        "published_at = created_at - interval '1 day'", "retired_at = published_at - interval '1 day'",
        "retired_by = NULL", "retired_at = NULL", "retire_reason = NULL", "retire_reason = ' '",
        "retire_reason = repeat('x', 501)",
        `status = 'unknown', ${clearRetirement}`, `status = 'draft', ${clearRetirement}`,
        `status = 'published', published_by = NULL, published_at = NULL, ${clearRetirement}`,
        "status = 'published', retired_at = NULL, retire_reason = NULL",
        "status = 'published', retired_by = NULL, retire_reason = NULL",
        "status = 'published', retired_by = NULL, retired_at = NULL"
      ]) {
        await admin.query("SAVEPOINT invalid_row");
        await assert.rejects(admin.query(`UPDATE cte_programs SET ${fields} WHERE id = $1`, [id]),
          { code: "23514" }, fields);
        await admin.query("ROLLBACK TO invalid_row");
      }
      for (const fields of ["sequence_position = 0", "sequence_position = 9", "course_role = 'other'"]) {
        await admin.query("SAVEPOINT invalid_course");
        await assert.rejects(admin.query(`UPDATE cte_program_courses SET ${fields}
          WHERE program_id = $1 AND course_id = $2`, [id, first]), { code: "23514" }, fields);
        await admin.query("ROLLBACK TO invalid_course");
      }
    } finally {
      await admin.query("ROLLBACK");
    }
  });

  it("keeps catalog rows out of student records exports", async () => {
    const { id } = await create("District catalog");
    await addApi(id, first, 1);
    await admin.query(`INSERT INTO course_enrollments (district_id,course_id,student_id)
      VALUES ($1,$2,$3)`, [ID.d1, first, ID.alice]);
    const reply = await client(server.base, sessions.supt1)("POST", `/api/students/${ID.alice}/records-export`);
    assert.equal(reply.status, 200);
    assert.equal(reply.body.student.id, ID.alice);
    assert.ok(reply.body.courseEnrollments.some(row => row.course_id === first));
    for (const key of ["cte_programs", "cte_program_courses"]) {
      assert.equal(key in reply.body.otherRecords, false);
      assert.ok(!reply.body.notReadableByYourRole.includes(key));
    }
  });

  it("serializes publication with sequence edits", async () => {
    const { id } = await create("Concurrent edit");
    await admin.query(add, [ID.d1, id, first, 1, "concentrator", uid("supt1")]);
    await admin.query(add, [ID.d1, id, second, 2, "introductory", uid("supt1")]);
    await assert.rejects(sql("supt1", publish, [id, uid("supt1")], { repeatable: true }), { code: "25000" });
    await admin.query("BEGIN");
    let request;
    try {
      assert.equal((await admin.query(remove, [id, second])).rowCount, 1);
      request = client(server.base, sessions.supt1b)("POST", target(id, "/publish"));
      await waitForPublicationLock();
      await admin.query("COMMIT");
      const reply = await request;
      assert.equal(reply.status, 409);
      assert.equal(reply.body.error, "cte_program_incomplete_sequence");
    } finally {
      await admin.query("ROLLBACK");
      await request;
    }

    await admin.query(add, [ID.d1, id, second, 2, "introductory", uid("supt1")]);
    await admin.query("BEGIN");
    try {
      await admin.query(publish, [id, uid("supt1")]);
      await assert.rejects(addSql(id, first, 3, "capstone"), { code: "55P03" });
      await admin.query("COMMIT");
    } finally {
      await admin.query("ROLLBACK");
    }
    await assert.rejects(addSql(id, first, 3, "capstone"), { code: "23514" });
  });

  async function waitForPublicationLock(pid = null) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const { rows: [state] } = await admin.query(`SELECT EXISTS (
        SELECT FROM pg_stat_activity WHERE usename = $1 AND ($2::int IS NULL OR pid = $2)
          AND pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS blocked`, [db.names.app, pid]);
      if (state.blocked) return;
      await setTimeout(20);
    }
    assert.fail("the lifecycle request should wait for the parent row lock");
  }

  it("rechecks the sequence after a runtime publication waits for deletion", async () => {
    const { rows: [{ id }] } = await admin.query(insert + " RETURNING id",
      [ID.d1, "Concurrent runtime deletion", uid("supt1")]);
    await admin.query(add, [ID.d1, id, first, 1, "concentrator", uid("supt1")]);
    await admin.query(add, [ID.d1, id, second, 2, "introductory", uid("supt1")]);
    await admin.query("BEGIN");
    let publication;
    try {
      assert.equal((await admin.query(remove, [id, first])).rowCount, 1);
      publication = assert.rejects(sql("supt1", publish, [id, uid("supt1")], { lockTimeout: "10s" }),
        { code: "23514" });
      publication.catch(() => {});
      await waitForPublicationLock(runtime.processID);
      await admin.query("COMMIT");
    } finally {
      await admin.query("ROLLBACK");
      await publication;
    }
  });

  it("stamps lifecycle transitions after waiting for sequence edits", async () => {
    const { rows: [{ id }] } = await admin.query(insert + " RETURNING id",
      [ID.d1, "Concurrent runtime addition", uid("supt1")]);
    await admin.query(add, [ID.d1, id, first, 1, "concentrator", uid("supt1")]);
    await admin.query("BEGIN");
    let publication;
    try {
      await admin.query("SELECT id FROM cte_programs WHERE id = $1 FOR NO KEY UPDATE", [id]);
      publication = sql("supt1", publish + " RETURNING published_at::text", [id, uid("supt1")], { lockTimeout: "10s" });
      publication.catch(() => {});
      await waitForPublicationLock(runtime.processID);
      const { rows: [course] } = await admin.query(add + " RETURNING added_at::text, added_at > now() AS stamped",
        [ID.d1, id, second, 2, "introductory", uid("supt1")]);
      await admin.query("COMMIT");
      const { rows: [program] } = await publication;
      const { rows: [times] } = await admin.query(
        "SELECT $1::timestamptz >= $2::timestamptz AS ordered", [program.published_at, course.added_at]);
      assert.ok(times.ordered, "publication should follow the course addition");
      assert.ok(course.stamped, "course addition should follow the transaction start");
    } finally {
      await admin.query("ROLLBACK");
      await publication;
    }

    await admin.query("BEGIN");
    let retirement;
    try {
      await admin.query("SELECT id FROM cte_programs WHERE id = $1 FOR NO KEY UPDATE", [id]);
      retirement = api("supt1b", "POST", target(id, "/retire"), 200, reason);
      retirement.catch(() => {});
      await waitForPublicationLock();
      await admin.query(publish, [id, uid("supt1")]);
      await admin.query("COMMIT");
      const retired = await retirement;
      assert.ok(retired.retired_at >= retired.published_at);
    } finally {
      await admin.query("ROLLBACK");
      await retirement;
    }
  });

  it("validates filters and IDs, checks CSRF and isolates the account limiters", async () => {
    assert.equal((await fetch(`${server.base}${path}`)).status, 401);
    await api("control", "GET", target("bad"), 400);
    await api("control", "DELETE", target(randomUUID(), "/courses/bad"), 400);
    for (const query of ["status=other", "status=draft&status=retired", "unknown=draft"]) {
      await api("control", "GET", `${path}?${query}`, 400);
    }
    const csrf = await client(server.base, { ...sessions.control, csrf: "" })("POST", path,
      { title: "No CSRF", career_cluster: cluster });
    assert.equal(csrf.status, 403);
    for (let i = 0; i < 60; i++) await api("limited", "GET", path, 200);
    await api("limited", "GET", path, 429);
    await api("control", "GET", path, 200);
    const missing = target(randomUUID(), "/publish");
    for (let i = 0; i < 30; i++) await api("limited", "POST", missing, 404);
    await api("limited", "POST", missing, 429);
    await api("control", "POST", missing, 404);
  });
});
