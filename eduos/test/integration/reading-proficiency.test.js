import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const programs = "/api/learning/reading-programs";
const results = id => `${programs}/${id}/results`;
const studentResults = id => `/api/learning/students/${id}/reading-results`;
const voidResult = id => `/api/learning/reading-results/${id}/void`;
const definition = { name: "Early reading", screener_name: "Universal screener", grade_min: "K", grade_max: "3" };
const bands = [
  { label: "Below benchmark", min_score: 0, max_score: 25 },
  { label: "At benchmark", min_score: 25, max_score: 50 }
];
const screening = { student_id: ID.alice, score: 25, administered_on: "2025-06-30", screening_window: "spring" };
const reason = { reason: "Score entered for the wrong screening." };
const extras = {
  counselor: [randomUUID(), "s1", "counselor"],
  chief: [randomUUID(), null, "chief_of_staff"],
  limited: [randomUUID(), "s1", "principal"],
  control: [randomUUID(), "s1", "principal"]
};
const user = name => extras[name]?.[0] ?? USERS[name][0];
const create = `INSERT INTO reading_proficiency_programs (district_id,name,screener_name,grade_min,grade_max,created_by)
  VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`;
const band = `INSERT INTO reading_proficiency_bands (district_id,program_id,label,min_score,max_score,sort_order)
  VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`;
const clearBands = "SELECT eduos_clear_draft_reading_bands($1) AS cleared";
const publish = "UPDATE reading_proficiency_programs SET status='published',published_by=$2 WHERE id=$1 RETURNING *";
const retire = "UPDATE reading_proficiency_programs SET status='retired',retired_by=$2 WHERE id=$1 RETURNING *";
const resultColumns = "district_id,school_id,student_id,program_id,score,screening_window,administered_on,recorded_by";
const insert = `INSERT INTO reading_screening_results (${resultColumns}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`;
const voidSql = "UPDATE reading_screening_results SET voided_by=$2,void_reason=$3 WHERE id=$1 RETURNING *";
const record = "SELECT * FROM reading_screening_results WHERE id=$1";

describe("LRN-09 reading proficiency", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, published, draft, retired, recorded;
  const sessions = {};
  const catalogArgs = (name, creator = "supt1") => [ID.d1, name, definition.screener_name, "K", "3", user(creator)];
  const bandArgs = (id, index = 0) => [ID.d1, id, bands[index].label, bands[index].min_score, bands[index].max_score, index + 1];
  const resultArgs = (id = published, name = "p1", student = ID.alice, school = ID.s1, score = 25, date = screening.administered_on) =>
    [ID.d1, school, student, id, score, "spring", date, user(name)];

  async function makeProgram(name, status = "published") {
    const { rows: [{ id }] } = await admin.query(create, catalogArgs(name));
    for (const index of bands.keys()) await admin.query(band, bandArgs(id, index));
    if (status !== "draft") await admin.query(publish, [id, user("supt1")]);
    if (status === "retired") await admin.query(retire, [id, user("supt1")]);
    return id;
  }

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
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await runtime.connect();
    for (const [name, [id, school, role]] of Object.entries(extras)) {
      await admin.query("INSERT INTO users (id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$3,$4)",
        [id, idp.issuer, name, `${name}@d1.test`]);
      await admin.query("INSERT INTO memberships (user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,$4,true)",
        [id, ID.d1, ID[school] ?? null, role]);
    }
    published = await makeProgram("Published");
    draft = await makeProgram("Draft", "draft");
    retired = await makeProgram("Retired", "retired");
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "vp1", "t1", "pa", "pu", ...Object.keys(extras)]) {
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

  async function setActor(name, overrides = {}, connection = runtime) {
    const [district, school, role] = extras[name] ? ["d1", ...extras[name].slice(1)] : USERS[name][3][0];
    await connection.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true),
      set_config('app.user_id',$3,true), set_config('app.role',$4,true), set_config('app.membership_role',$5,true)`,
    [ID[district], overrides.school ?? ID[school] ?? "", user(name), role === "vice_principal" ? "principal" : role, role]);
  }

  async function sql(name, statement, params = [], overrides) {
    await runtime.query(overrides?.repeatableRead ? "BEGIN ISOLATION LEVEL REPEATABLE READ" : "BEGIN");
    try {
      await setActor(name, overrides);
      return await runtime.query(statement, params);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  it("creates, replaces bands atomically, publishes and retires a district catalog", async () => {
    const created = await api("supt1", "POST", programs, 201, definition);
    const path = `${programs}/${created.id}`;
    assert.equal(created.status, "draft");
    assert.equal(created.created_by, user("supt1"));
    assert.equal("published_at" in created, false);
    await api("supt1", "POST", programs, 409, { ...definition, name: definition.name.toUpperCase() });
    await api("supt1", "POST", `${path}/retire`, 409);
    await assert.rejects(sql("supt1", retire, [created.id, user("supt1")]), { code: "23514" });
    await api("supt1", "POST", `${path}/publish`, 409);
    await assert.rejects(sql("supt1", publish, [created.id, user("supt1")]), { code: "23514" });

    const edited = await api("supt1", "PUT", `${path}/bands`, 200, { bands });
    assert.deepEqual(edited.bands.map(b => [b.label, b.sort_order]), bands.map((b, i) => [b.label, i + 1]));
    await api("supt1", "PUT", `${path}/bands`, 409, { bands: [bands[0], { ...bands[1], min_score: 24 }] });
    assert.deepEqual((await api("t1", "GET", path, 200)).bands, edited.bands);
    for (const [min, max] of [[-5, 1], [24, 30], [49, 60]]) {
      await assert.rejects(sql("supt1", band, [ID.d1, created.id, "Overlap", min, max, 3]), { code: "23514" });
    }
    await assert.rejects(sql("supt1", band, [ID.d1, created.id, "Duplicate order", 50, 60, 2]), { code: "23505" });
    await assert.rejects(sql("supt1", publish, [created.id, user("supt2")]), { code: "42501" });
    const ready = await api("supt1", "POST", `${path}/publish`, 200);
    await assert.rejects(sql("supt1", publish, [created.id, user("supt1")]), { code: "23514" });
    assert.equal(ready.published_by, user("supt1"));
    assert.ok(ready.published_at >= ready.created_at);
    await api("supt1", "PUT", `${path}/bands`, 409, { bands: [] });
    await assert.rejects(sql("supt1", band, [ID.d1, created.id, "Other", 50, 60, 3]), { code: "23514" });
    await assert.rejects(sql("supt1", clearBands, [created.id]), { code: "23514", message: /replacement requires a draft/ });
    await assert.rejects(admin.query("UPDATE reading_proficiency_bands SET label='Edit' WHERE id=$1", [edited.bands[0].id]), { code: "23514" });
    await assert.rejects(sql("supt1", retire, [created.id, user("supt2")]), { code: "42501" });
    const ended = await api("supt1", "POST", `${path}/retire`, 200);
    assert.equal(ended.retired_by, user("supt1"));
    assert.ok(ended.retired_at >= ended.published_at);
    await api("supt1", "POST", `${path}/retire`, 409);
    await assert.rejects(sql("supt1", retire, [created.id, user("supt1")]), { code: "23514" });
    await api("supt1", "POST", programs, 201, definition);
  });

  it("derives boundary bands, school and year, preserves void history and permits a replacement", async () => {
    const program = await api("t1", "GET", `${programs}/${published}`, 200);
    const first = await api("vp1", "POST", results(published), 201, { ...screening, score: 0 });
    assert.equal(first.band_id, program.bands[0].id);
    assert.equal(first.score, "0");
    assert.equal(program.bands[0].min_score, "0");
    assert.equal(first.school_year, "2024-2025");
    assert.equal(first.school_id, ID.s1);
    assert.equal(first.recorded_by, user("vp1"));
    for (const key of ["voided_at", "voided_by", "void_reason"]) assert.equal(key in first, false);
    await api("p1", "POST", results(published), 409, screening);
    await assert.rejects(sql("p1", insert, resultArgs()), { code: "23505" });
    await api("p1", "POST", voidResult(first.id), 400, { reason: " " });
    await assert.rejects(sql("p1", voidSql, [first.id, user("p1"), null]), { code: "23514" });
    await assert.rejects(sql("p1", voidSql, [first.id, user("p2"), reason.reason]), { code: "42501" });
    const ended = await api("p1", "POST", voidResult(first.id), 200, reason);
    assert.equal(ended.void_reason, reason.reason);
    assert.equal(ended.voided_by, user("p1"));
    assert.ok(ended.voided_at >= ended.recorded_at);
    await api("p1", "POST", voidResult(first.id), 409, reason);
    await assert.rejects(sql("p1", voidSql, [first.id, user("p1"), "Edit"]), { code: "23514" });
    await assert.rejects(admin.query("UPDATE reading_screening_results SET score=5 WHERE id=$1", [first.id]), { code: "23514" });
    await assert.rejects(admin.query("DELETE FROM reading_screening_results WHERE id=$1", [first.id]), { code: "23514" });
    await assert.rejects(sql("p1", "DELETE FROM reading_screening_results WHERE id=$1", [first.id]), { code: "42501" });

    recorded = await api("counselor", "POST", results(published), 201, { ...screening, school_year: "2024-2025" });
    assert.equal(recorded.band_id, program.bands[1].id);
    const july = await api("p1", "POST", results(published), 201, { ...screening, administered_on: "2025-07-01" });
    assert.equal(july.school_year, "2025-2026");
    const visible = await api("counselor", "GET", `${results(published)}?school_id=${ID.s1}&school_year=2024-2025&window=spring`, 200);
    assert.deepEqual(new Set(visible.map(row => row.id)), new Set([first.id, recorded.id]));
    assert.equal((await api("p1", "GET", studentResults(ID.alice), 200)).length, 3);
  });

  it("enforces active district and school roles and actor identity in the API and runtime SQL", async () => {
    for (const [name, status] of [
      ["t1", 403], ["pa", 403], ["pu", 403], ["chief", 403], ["p2", 404], ["supt2", 404]
    ]) {
      await api(name, "GET", studentResults(ID.alice), status);
      await api(name, "GET", `${results(published)}?school_id=${ID.s1}`, status);
      await api(name, "POST", results(published), status, screening);
      await api(name, "POST", voidResult(recorded.id), status, reason);
      assert.equal((await sql(name, record, [recorded.id])).rowCount, 0, name);
      assert.equal((await sql(name, voidSql, [recorded.id, user(name), reason.reason])).rowCount, 0, name);
      await assert.rejects(sql(name, insert, resultArgs(published, name)), { code: "42501" });
    }
    for (const name of ["pa", "pu", "chief"]) {
      await api(name, "GET", programs, 403);
      for (const table of ["reading_proficiency_programs", "reading_proficiency_bands"]) {
        assert.equal((await sql(name, `SELECT * FROM ${table}`)).rowCount, 0, name);
      }
    }
    await api("supt2", "GET", `${programs}/${published}`, 404);
    await api("t1", "POST", programs, 403, definition);
    await assert.rejects(sql("t1", create, catalogArgs("Forbidden", "t1")), { code: "42501" });
    await assert.rejects(sql("t1", band, [ID.d1, draft, "Forbidden", 50, 60, 3]), { code: "23514" });
    await assert.rejects(sql("supt1", "DELETE FROM reading_proficiency_bands WHERE program_id=$1", [draft]), { code: "42501" });
    const { rows: [{ public_execute }] } = await admin.query(`SELECT EXISTS (
      SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      WHERE p.oid = 'eduos_clear_draft_reading_bands(uuid)'::regprocedure
        AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
    ) AS public_execute`);
    assert.equal(public_execute, false);
    for (const name of ["t1", "pa", "pu", "chief", "p1"]) {
      await assert.rejects(sql(name, clearBands, [draft]), { code: "42501" });
    }
    assert.equal((await sql("supt2", clearBands, [draft])).rows[0].cleared, false);
    await api("supt2", "PUT", `${programs}/${draft}/bands`, 404, { bands: [] });
    assert.equal((await api("supt1", "GET", `${programs}/${draft}`, 200)).bands.length, bands.length);
    assert.equal((await sql("t1", publish, [draft, user("t1")])).rowCount, 0);
    await assert.rejects(sql("supt1", create, catalogArgs("Spoof", "supt2")), { code: "42501" });
    await assert.rejects(sql("p1", insert, resultArgs(published, "p2")), { code: "42501" });
    await assert.rejects(sql("supt1", insert, resultArgs(retired, "supt1", ID.alice, ID.s2)), { code: "23503" });
    assert.equal((await sql("p1", record, [recorded.id], { school: ID.s2 })).rowCount, 0);
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [user("counselor")]);
    try {
      await api("counselor", "GET", studentResults(ID.alice), 401);
      assert.equal((await sql("counselor", record, [recorded.id])).rowCount, 0);
      await assert.rejects(sql("counselor", insert, resultArgs(published, "counselor")), { code: "42501" });
    } finally {
      await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1", [user("counselor")]);
    }
  });

  it("rejects invalid, stale or spoofed results before they can persist", async () => {
    const path = results(published);
    for (const bad of [{ score: "25" }, { administered_on: "2025-02-29" }, { administered_on: "9999-12-31" },
      { school_year: "2025-2026" }, { band_id: randomUUID() }, { student_id: "not-a-uuid" }, { school_year: null }]) {
      await api("p1", "POST", path, 400, { ...screening, ...bad });
    }
    await api("p1", "GET", `${path}?window=fall&window=spring`, 400);
    await api("p1", "GET", `${path}?extra=x`, 400);
    await api("p1", "GET", `${path}?school_year=2025-2027`, 400);
    for (const id of [draft, retired]) {
      await api("p1", "POST", results(id), 409, screening);
      await assert.rejects(sql("p1", insert, resultArgs(id)), { code: "23514", message: /published program/ });
    }
    await api("p2", "POST", path, 409, { ...screening, student_id: ID.carol });
    await assert.rejects(sql("p2", insert, resultArgs(published, "p2", ID.carol, ID.s2)), { code: "23514", message: /student grade/i });
    for (const score of [-1, 50]) {
      await api("p1", "POST", path, 409, { ...screening, score });
      await assert.rejects(sql("p1", insert, resultArgs(published, "p1", ID.bob, ID.s1, score)), { code: "23514", message: /outside the benchmark/ });
    }
    await assert.rejects(sql("p1", insert, resultArgs(published, "p1", ID.bob, ID.s1, 25, "9999-12-31")), { code: "23514" });
    const spoof = `INSERT INTO reading_screening_results (${resultColumns},band_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`;
    await assert.rejects(sql("p1", spoof, [...resultArgs(), recorded.band_id]), { code: "42501" });
    await assert.rejects(admin.query(spoof, [...resultArgs(), recorded.band_id]), { code: "23514", message: /derived band/ });
    await assert.rejects(sql("p1", "UPDATE reading_screening_results SET score=3 WHERE id=$1", [recorded.id]), { code: "42501" });
    await assert.rejects(sql("p1", `
      CREATE TEMP TABLE reading_trigger_fixture (id uuid);
      CREATE TRIGGER reading_target_fixture BEFORE INSERT ON reading_trigger_fixture
        FOR EACH ROW EXECUTE FUNCTION eduos_reading_result_targets();
      INSERT INTO reading_trigger_fixture DEFAULT VALUES
    `), { code: "42501", message: /permission denied for function/ });
    await admin.query("BEGIN");
    try {
      await assert.rejects(admin.query(`
        CREATE TEMP TABLE reading_trigger_fixture (id uuid);
        CREATE TRIGGER reading_target_fixture BEFORE INSERT ON reading_trigger_fixture
          FOR EACH ROW EXECUTE FUNCTION eduos_reading_result_targets();
        INSERT INTO reading_trigger_fixture DEFAULT VALUES
      `), { code: "42501", message: /require the screening results table/ });
    } finally {
      await admin.query("ROLLBACK");
    }
    await assert.rejects(admin.query("UPDATE reading_screening_results SET score=3,voided_by=$2,void_reason=$3 WHERE id=$1",
      [recorded.id, user("p1"), reason.reason]), { code: "23514", message: /immutable/ });
    const noCsrf = await fetch(`${server.base}${path}`, {
      method: "POST", headers: { cookie: sessions.p1.cookie, "content-type": "application/json" }, body: JSON.stringify(screening)
    });
    assert.equal(noCsrf.status, 403);
  });

  it("includes visible student results in records-officer exports and audits IDs only", async () => {
    for (const name of ["p1", "supt1", "pa", "pu", "p2"]) {
      const exported = await client(server.base, sessions[name])("POST", `/api/students/${ID.alice}/records-export`);
      assert.equal(exported.status, ["pa", "pu"].includes(name) ? 403 : name === "p2" ? 404 : 200);
      if (exported.status !== 200) continue;
      const items = exported.body.otherRecords.reading_screening_results;
      assert.equal(items.length, 3);
      assert.ok(items.some(row => row.id === recorded.id && row.student_id === ID.alice));
      assert.ok(items.every(row => row.student_id === ID.alice));
      const voided = items.find(row => row.voided_at);
      assert.equal(voided.void_reason, reason.reason);
      assert.equal(voided.voided_by, user("p1"));
      for (const row of items.filter(row => row.id !== voided.id)) {
        for (const key of ["voided_at", "voided_by", "void_reason"]) assert.equal(key in row, false);
      }
      assert.equal("reading_proficiency_programs" in exported.body.otherRecords, false);
    }
    await admin.query("UPDATE students SET grade_level='3' WHERE id=$1", [ID.carol]);
    const { rows: [otherSchool] } = await admin.query(insert, resultArgs(published, "p2", ID.carol, ID.s2));
    assert.deepEqual((await api("p2", "GET", results(published), 200)).map(row => row.id), [otherSchool.id]);
    assert.equal((await api("supt1", "GET", results(published), 200)).length, 4);
    assert.equal((await api("p1", "GET", results(published), 200)).length, 3);
    const { rows: events } = await admin.query("SELECT action,detail FROM audit_events WHERE resource_type='reading_screening_result'");
    assert.deepEqual(events.map(row => row.action).sort(), [
      "reading_result_record", "reading_result_record", "reading_result_record", "reading_result_void"
    ]);
    assert.ok(events.every(event => event.detail === null));
  });

  it("commits one concurrent void and audits only the winner", async () => {
    const id = await makeProgram("Concurrent void");
    const entry = await api("p1", "POST", results(id), 201, screening);
    const actors = ["p1", "vp1"];
    const reasons = ["Wrong screening", "Duplicate entry"];
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query("SELECT id FROM reading_screening_results WHERE id=$1 FOR NO KEY UPDATE", [entry.id]);
      pending = Promise.all(reasons.map((reason, index) =>
        client(server.base, sessions[actors[index]])("POST", voidResult(entry.id), { reason })));
      let waiting = 0;
      for (let attempt = 0; attempt < 100 && waiting < 2; attempt++) {
        await admin.query("SELECT pg_stat_clear_snapshot()");
        const { rows: [locks] } = await admin.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND usename = $1 AND wait_event_type = 'Lock'
            AND query LIKE '%FROM reading_screening_results WHERE id = $1 FOR NO KEY UPDATE%'`, [db.names.app]);
        waiting = locks.waiting;
        if (waiting < 2) await setTimeout(15);
      }
      assert.equal(waiting, 2);
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
    const attempts = await pending;
    assert.deepEqual(attempts.map(reply => reply.status).sort(), [200, 409]);
    const winner = attempts.findIndex(reply => reply.status === 200);
    assert.equal(attempts[winner].body.data.void_reason, reasons[winner]);

    const stored = await admin.query(record, [entry.id]);
    assert.equal(stored.rows[0].void_reason, reasons[winner]);
    const { rows: events } = await admin.query(`SELECT actor_user_id, detail FROM audit_events
      WHERE action = 'reading_result_void' AND resource_type = 'reading_screening_result' AND resource_id = $1`, [entry.id]);
    assert.deepEqual(events, [{ actor_user_id: user(actors[winner]), detail: null }]);
  });

  it("preserves identities, metadata and chronology in privileged SQL", async () => {
    const { rows: [{ id }] } = await admin.query(create, catalogArgs("Direct validation"));
    await assert.rejects(admin.query("DELETE FROM reading_proficiency_programs WHERE id=$1", [id]), { code: "23514" });
    for (const [field, value] of [
      ["name", "  "], ["name", "x".repeat(201)], ["screener_name", "  "], ["screener_name", "x".repeat(201)],
      ["grade_min", "unknown"], ["grade_max", "13"], ["grade_min", "4"]
    ]) {
      const columns = ["district_id", "name", "screener_name", "grade_min", "grade_max", "created_by"];
      const args = catalogArgs("Invalid definition");
      args[columns.indexOf(field)] = value;
      await assert.rejects(admin.query(create, args), { code: "23514" }, field);
    }
    for (const [label, min, max, order] of [
      ["  ", 0, 25, 1], ["x".repeat(101), 0, 25, 1], ["Equal", 25, 25, 1],
      ["Infinite low", "-Infinity", 25, 1], ["Infinite high", 25, "Infinity", 1], ["Zero order", 0, 25, 0]
    ]) {
      await assert.rejects(admin.query(band, [ID.d1, id, label, min, max, order]), { code: "23514" }, label);
    }
    for (const stamp of ["published_at", "retired_at"]) {
      await assert.rejects(admin.query(create.replace("created_by)", `created_by,${stamp})`)
        .replace("$6)", "$6,clock_timestamp() + interval '1 minute')"), catalogArgs("Unpaired timestamp")), { code: "23514" });
    }
    for (const phase of ["published", "retired"]) {
      await assert.rejects(admin.query(create.replace("created_by)", `created_by,${phase}_by,${phase}_at)`)
        .replace("$6)", "$6,$6,clock_timestamp() + interval '1 minute')"), catalogArgs("Premature lifecycle fields")), { code: "23514" });
    }
    const { rows: [backdated] } = await admin.query(create.replace("created_by)", "created_by,created_at)")
      .replace("$6)", "$6,'2000-01-01')"), catalogArgs("Backdated"));
    assert.ok(backdated.created_at > new Date("2025-01-01"));
    await assert.rejects(admin.query(create.replace("created_by)", "created_by,status,published_by,published_at)")
      .replace("$6)", "$6,'published',$6,clock_timestamp() + interval '1 minute')"), catalogArgs("Publish on insert")), { code: "23514" });
    await admin.query(band, bandArgs(id));
    assert.equal((await admin.query("UPDATE reading_proficiency_bands SET label='New label' WHERE program_id=$1", [id])).rowCount, 1);
    await assert.rejects(sql("supt1", band, bandArgs(id, 1), { repeatableRead: true }), { code: "25000" });
    await assert.rejects(sql("supt1", publish, [id, user("supt1")], { repeatableRead: true }), { code: "25000" });
    await assert.rejects(admin.query(publish.replace("published_by=$2", "published_by=$2,name='Edit'"),
      [id, user("supt1")]), { code: "23514" });
    await assert.rejects(admin.query("UPDATE reading_proficiency_bands SET program_id=$2 WHERE program_id=$1",
      [id, draft]), { code: "23514", message: /cannot move/ });
    await admin.query(publish, [id, user("supt1")]);
    await assert.rejects(admin.query(retire.replace("retired_by=$2", "retired_by=$2,published_by=$2"),
      [id, user("supt2")]), { code: "23514" });

    const args = resultArgs(id, "p1", ID.alice, ID.s1, 0);
    await assert.rejects(admin.query(insert.replace("recorded_by)", "recorded_by,void_reason)")
      .replace("$8)", "$8,'Early void')"), args), { code: "23514" });
    const wrongWindow = [...args];
    wrongWindow[5] = "summer";
    await assert.rejects(admin.query(insert, wrongWindow), { code: "23514" });
    await assert.rejects(admin.query(insert, resultArgs(id, "p1", ID.alice, ID.s1, 0, "0001-01-01 BC")), { code: "23514" });
    await assert.rejects(admin.query(insert.replace("recorded_by)", "recorded_by,school_year)")
      .replace("$8)", "$8,'2030-2031')"), args), { code: "23514" });
    const { rows: [entry] } = await admin.query(insert.replace("recorded_by)", "recorded_by,recorded_at)")
      .replace("$8)", "$8,'2000-01-01')"), args);
    assert.ok(entry.recorded_at > new Date("2025-01-01"));
    for (const invalid of [" ", "x".repeat(501)]) {
      await assert.rejects(sql("p1", voidSql, [entry.id, user("p1"), invalid]), { code: "23514" });
    }

    await admin.query("BEGIN");
    try {
      await admin.query(`SET LOCAL ROLE ${db.names.owner}`);
      await assert.rejects(admin.query("DELETE FROM reading_screening_results WHERE id=$1", [entry.id]), { code: "23514" });
    } finally {
      await admin.query("ROLLBACK");
    }

    // Stamp future fixture times after the guards to exercise the chronology constraints.
    await admin.query("BEGIN");
    try {
      await admin.query(`CREATE FUNCTION pg_temp.reading_future_clock() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          RETURN jsonb_populate_record(NEW, jsonb_build_object(TG_ARGV[0], clock_timestamp() + interval '1 day'));
        END $$;
        CREATE TRIGGER zz_future_clock BEFORE INSERT ON reading_proficiency_programs
          FOR EACH ROW EXECUTE FUNCTION pg_temp.reading_future_clock('created_at');
        CREATE TRIGGER zz_future_clock BEFORE INSERT ON reading_screening_results
          FOR EACH ROW EXECUTE FUNCTION pg_temp.reading_future_clock('recorded_at');`);
      const { rows: [future] } = await admin.query(create, catalogArgs("Future catalog"));
      await admin.query(band, bandArgs(future.id));
      const { rows: [futureResult] } = await admin.query(insert, resultArgs(id, "p1", ID.alice, ID.s1, 0, "2025-07-01"));
      await admin.query("DROP TRIGGER zz_future_clock ON reading_proficiency_programs");
      const { rows: [futureRetire] } = await admin.query(create, catalogArgs("Future retirement"));
      await admin.query(band, bandArgs(futureRetire.id));
      await admin.query(`CREATE TRIGGER zz_future_clock BEFORE UPDATE ON reading_proficiency_programs
        FOR EACH ROW WHEN (NEW.status = 'published')
        EXECUTE FUNCTION pg_temp.reading_future_clock('published_at')`);
      await admin.query(publish, [futureRetire.id, user("supt1")]);
      await admin.query("DROP TRIGGER zz_future_clock ON reading_proficiency_programs");
      await admin.query("DROP TRIGGER zz_future_clock ON reading_screening_results");
      await admin.query("SAVEPOINT before_publish");
      await assert.rejects(admin.query(publish, [future.id, user("supt1")]), { code: "23514" });
      await admin.query("ROLLBACK TO SAVEPOINT before_publish");
      await admin.query("SAVEPOINT before_retire");
      await assert.rejects(admin.query(retire, [futureRetire.id, user("supt1")]), { code: "23514" });
      await admin.query("ROLLBACK TO SAVEPOINT before_retire");
      await admin.query("SAVEPOINT before_void");
      await assert.rejects(admin.query(voidSql, [futureResult.id, user("p1"), reason.reason]), { code: "23514" });
      await admin.query("ROLLBACK TO SAVEPOINT before_void");
      await admin.query("COMMIT");
      await api("supt1", "PUT", `${programs}/${future.id}/bands`, 409, { bands: [] });
      await api("supt1", "POST", `${programs}/${future.id}/publish`, 409);
      await api("supt1", "POST", `${programs}/${futureRetire.id}/retire`, 409);
      await api("p1", "POST", voidResult(futureResult.id), 409, reason);
    } finally {
      await admin.query("ROLLBACK");
    }
  });

  async function waitForBlock(observer, waiter, blocker) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { rows: [{ blocked }] } = await observer.query(
        "SELECT $2::int = ANY(pg_blocking_pids($1)) AS blocked", [waiter.processID, blocker.processID]);
      if (blocked) return true;
      await setTimeout(15);
    }
    return false;
  }

  it("rechecks program retirement after the second client acquires the program lock", async () => {
    const id = await makeProgram("Retire race");
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query(retire, [id, user("supt1")]);
      pending = sql("p1", insert, resultArgs(id)).catch(error => error);
      assert.ok(await waitForBlock(admin, runtime, admin), "insert must wait for retirement");
      await admin.query("COMMIT");
      const result = await pending;
      assert.equal(result?.code, "23514");
      assert.match(result.message, /published program/);
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
  });

  it("serializes publication against draft edits in both lock orders", async () => {
    const id = await makeProgram("Publish race", "draft");
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query(publish, [id, user("supt1")]);
      pending = sql("supt1", band, [ID.d1, id, "Upper", 50, 75, 3]).catch(error => error);
      assert.ok(await waitForBlock(admin, runtime, admin), "draft edit must wait for publication");
      await admin.query("COMMIT");
      assert.equal((await pending)?.code, "23514");
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
    const empty = await makeProgram("Empty race", "draft");
    await admin.query("BEGIN");
    try {
      await setActor("supt1", {}, admin);
      assert.equal((await admin.query(clearBands, [empty])).rows[0].cleared, true);
      pending = sql("supt1", publish, [empty, user("supt1")]).catch(error => error);
      assert.ok(await waitForBlock(admin, runtime, admin), "publication must wait for band deletion");
      await admin.query("COMMIT");
      const result = await pending;
      assert.equal(result?.code, "23514");
      assert.match(result.message, /at least one benchmark band/);
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
  });

  it("locks the draft program before waiting to delete a band", async () => {
    const id = await makeProgram("Replacement lock order", "draft");
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query("SELECT id FROM reading_proficiency_bands WHERE program_id=$1 FOR UPDATE", [id]);
      pending = sql("supt1", clearBands, [id]).catch(error => error);
      assert.ok(await waitForBlock(admin, runtime, admin), "replacement must wait for the band lock");
      await assert.rejects(
        admin.query("SELECT id FROM reading_proficiency_programs WHERE id=$1 FOR NO KEY UPDATE NOWAIT", [id]),
        { code: "55P03" });
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
    const outcome = await pending;
    if (outcome instanceof Error) throw outcome;
    assert.equal(outcome.rows[0].cleared, true);
  });

  it("serializes result insertion with draft band replacement and publication", async () => {
    const id = await makeProgram("Replacement race", "draft");
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query(`SET LOCAL ROLE ${db.names.app}`);
      await setActor("supt1", {}, admin);
      await admin.query("SELECT id FROM reading_proficiency_programs WHERE id=$1 FOR NO KEY UPDATE", [id]);
      pending = sql("p1", insert, resultArgs(id)).catch(error => error);
      assert.ok(await waitForBlock(admin, runtime, admin), "insert must wait for the program lock");
      assert.equal((await admin.query(clearBands, [id])).rows[0].cleared, true);
      const { rows: [replacement] } = await admin.query(band, bandArgs(id, 1));
      await admin.query(publish, [id, user("supt1")]);
      await admin.query("COMMIT");
      const outcome = await pending;
      if (outcome instanceof Error) throw outcome;
      assert.equal(outcome.rows[0].band_id, replacement.id);
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
  });

  it("derives the interval after a draft band changes and the program is published", async () => {
    const id = await makeProgram("Band derivation race", "draft");
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query("UPDATE reading_proficiency_bands SET min_score=1 WHERE program_id=$1 AND sort_order=1", [id]);
      await admin.query(publish, [id, user("supt1")]);
      pending = sql("p1", insert, resultArgs(id, "p1", ID.alice, ID.s1, 0)).catch(error => error);
      assert.ok(await waitForBlock(admin, runtime, admin), "insert must wait for publication");
      await admin.query("COMMIT");
      const result = await pending;
      assert.equal(result?.code, "23514");
      assert.match(result.message, /outside the benchmark bands/i);
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
  });

  it("sweeps a result committed while purge waits, and rejects an insert racing a retained student tombstone", async () => {
    await runtime.query("BEGIN");
    await admin.query("BEGIN");
    let pending;
    try {
      await setActor("p1");
      await runtime.query(insert, resultArgs(published, "p1", ID.bob));
      await admin.query(`SET LOCAL ROLE ${db.names.app}`);
      await setActor("supt1", {}, admin);
      pending = admin.query("SELECT eduos_purge_student($1, false) AS counts", [ID.bob]).catch(error => error);
      assert.ok(await waitForBlock(runtime, admin, runtime), "purge must wait for the screening write");
      await runtime.query("COMMIT");
      const result = await pending;
      if (result instanceof Error) throw result;
      await admin.query("COMMIT");
      assert.equal(result.rows[0].counts.other.reading_screening_results, 1);
      assert.equal((await admin.query("SELECT id FROM reading_screening_results WHERE student_id=$1", [ID.bob])).rowCount, 0);
    } finally {
      await runtime.query("ROLLBACK");
      await pending;
      await admin.query("ROLLBACK");
    }

    await admin.query("BEGIN");
    try {
      await admin.query("UPDATE students SET records_deleted_at=now() WHERE id=$1", [ID.alice]);
      pending = sql("p1", insert, resultArgs(retired)).catch(error => error);
      assert.ok(await waitForBlock(admin, runtime, admin), "insert must wait for student deletion marker");
      await admin.query("COMMIT");
      assert.equal((await pending)?.code, "23503");
      await assert.rejects(sql("p1", insert, resultArgs(retired)), { code: "23503" });
    } finally {
      await admin.query("ROLLBACK");
      await pending;
      await admin.query("UPDATE students SET records_deleted_at=NULL WHERE id=$1", [ID.alice]);
    }
  });

  it("limits writes per account independently after sign-in", async () => {
    for (let count = 0; count < 30; count++) await api("limited", "POST", results(published), 400, {});
    await api("limited", "POST", results(published), 429, {});
    await api("control", "POST", results(published), 400, {});
  });
});
