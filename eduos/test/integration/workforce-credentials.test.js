import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const credentials = "/api/learning/workforce-credentials";
const records = id => `${credentials}/${id}/attainments`;
const studentRecords = id => `/api/learning/students/${id}/workforce-credentials`;
const voidRecord = id => `/api/learning/workforce-credential-attainments/${id}/void`;
const definition = { credential_code: "microsoft_office_specialist" };
const attainment = { student_id: ID.alice, earned_on: "2025-06-30", verification_code: "certificate_viewed" };
const reason = { reason_code: "incorrect_record" };
const extras = {
  counselor: [randomUUID(), "s1", "counselor"],
  chief: [randomUUID(), null, "chief_of_staff"],
  limited: [randomUUID(), "s1", "principal"],
  control: [randomUUID(), "s1", "principal"]
};
const user = name => extras[name]?.[0] ?? USERS[name][0];
const create = `INSERT INTO workforce_credentials (district_id,credential_code,created_by)
  VALUES ($1,$2,$3) RETURNING *`;
const publish = "UPDATE workforce_credentials SET status='published',published_by=$2 WHERE id=$1 RETURNING *";
const retire = "UPDATE workforce_credentials SET status='retired',retired_by=$2 WHERE id=$1 RETURNING *";
const insert = `INSERT INTO student_credential_attainments (district_id,school_id,student_id,credential_id,earned_on,expires_on,verification_code,recorded_by)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`;
const voidSql = "UPDATE student_credential_attainments SET voided_by=$2,void_reason_code=$3 WHERE id=$1 RETURNING *";

describe("LRN-12 workforce credentials", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, published, draft, retired, replacement;
  const sessions = {};
  const catalogArgs = (code, creator = "supt1") => [ID.d1, code, user(creator)];
  const recordArgs = (id = published, name = "p1", student = ID.alice, school = ID.s1, date = attainment.earned_on, expiry = null, verification = attainment.verification_code) =>
    [ID.d1, school, student, id, date, expiry, verification, user(name)];

  async function makeCredential(code, status = "published") {
    const { rows: [{ id }] } = await admin.query(create, catalogArgs(code));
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
    published = await makeCredential("osha_10_general_industry");
    draft = await makeCredential("osha_10_construction", "draft");
    retired = await makeCredential("cpr_first_aid_aed", "retired");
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

  it("creates, publishes and retires catalog entries with fixed metadata", async () => {
    const entry = await api("supt1", "POST", credentials, 201, definition);
    const path = `${credentials}/${entry.id}`;
    assert.equal(entry.status, "draft");
    assert.equal(entry.credential_code, definition.credential_code);
    assert.equal(entry.category, "business");
    assert.equal(entry.label, "Microsoft Office Specialist");
    assert.equal("name" in entry, false);
    assert.equal(entry.created_by, user("supt1"));
    assert.equal("published_at" in entry, false);
    assert.ok((await api("t1", "GET", credentials, 200)).some(row => row.id === entry.id));
    assert.deepEqual(await api("p1", "GET", path, 200), entry);
    await api("supt2", "GET", path, 404);
    await api("supt1", "POST", credentials, 409, definition);
    await api("supt1", "POST", `${path}/retire`, 409);
    await assert.rejects(sql("supt1", publish, [entry.id, user("p1")]), { code: "42501" });
    const live = await api("supt1", "POST", `${path}/publish`, 200);
    assert.ok(live.published_at >= live.created_at);
    assert.equal(live.label, entry.label);
    await api("supt1", "POST", `${path}/publish`, 409);
    await assert.rejects(sql("supt1", retire, [entry.id, user("p1")]), { code: "42501" });
    const closed = await api("supt1", "POST", `${path}/retire`, 200);
    assert.ok(closed.retired_at >= closed.published_at);
    await assert.rejects(sql("supt1", retire, [entry.id, user("supt1")]), { code: "23514" });
    await api("supt1", "POST", `${path}/publish`, 409);
    await assert.rejects(admin.query(`UPDATE workforce_credentials SET status='published', published_by=$2,
      retired_by=NULL, retired_at=NULL WHERE id=$1`, [entry.id, user("supt1")]), { code: "23514" });
    await api("supt1", "POST", credentials, 201, definition);
    await assert.rejects(admin.query("UPDATE workforce_credentials SET credential_code='comptia_a_plus' WHERE id=$1", [entry.id]),
      { code: "23514", message: /metadata is immutable/ });
    await assert.rejects(admin.query("DELETE FROM workforce_credentials WHERE id=$1", [entry.id]), { code: "23514" });
    await assert.rejects(sql("supt1", create, catalogArgs("comptia_a_plus", "p1")), { code: "42501" });
  });

  it("validates inputs and refuses unpublished credentials, invalid dates or codes", async () => {
    for (const credential of [draft, retired]) {
      await api("p1", "POST", records(credential), 409, attainment);
      await assert.rejects(sql("p1", insert, recordArgs(credential)), { code: "23514" });
    }
    for (const earned_on of ["9999-12-31", "2025-02-30", "0000-01-01", "2025-6-30", null]) {
      await api("p1", "POST", records(published), 400, { ...attainment, earned_on });
    }
    await assert.rejects(sql("p1", insert, recordArgs(published, "p1", ID.alice, ID.s1, "9999-12-31")), { code: "23514" });
    await assert.rejects(sql("p1", insert, recordArgs(published, "p1", ID.alice, ID.s1, "0001-01-01 BC")), { code: "23514" });
    await api("p1", "POST", records(published), 400, { ...attainment, test_score: 123 });
    await api("p1", "GET", records(published) + "?school_year=2024-2026", 400);
    await api("p1", "GET", records(published) + "?school_id=bad", 400);
    await api("p1", "GET", records(published) + "?extra=1", 400);
    await api("p1", "GET", records("bad"), 400);
    const studentText = "Synthetic Learner is at risk";
    for (const field of ["name", "label", "category", "notes", "issuer", "certificate_number"]) {
      await api("supt1", "POST", credentials, 400, { ...definition, [field]: studentText });
      await assert.rejects(sql("supt1", `INSERT INTO workforce_credentials
        (district_id,credential_code,created_by,${field}) VALUES ($1,$2,$3,$4)`,
      [...catalogArgs("comptia_a_plus"), studentText]), { code: "42703" });
    }
    for (const code of [studentText, " ", "x".repeat(201), "MICROSOFT_OFFICE_SPECIALIST", "constructor"]) {
      await api("supt1", "POST", credentials, 400, { ...definition, credential_code: code });
      await assert.rejects(sql("supt1", create, catalogArgs(code)), { code: "23514" });
    }
    for (const expires_on of [attainment.earned_on, "2025-06-29", "infinity", null]) {
      await api("p1", "POST", records(published), 400, { ...attainment, expires_on });
    }
    for (const expiry of [attainment.earned_on, "2025-06-29", "infinity"]) {
      await assert.rejects(sql("p1", insert, recordArgs(published, "p1", ID.alice, ID.s1, attainment.earned_on, expiry)),
        { code: "23514" });
    }
    await api("p1", "POST", records(published), 400, { ...attainment, verification_code: studentText });
    await assert.rejects(sql("p1", insert,
      recordArgs(published, "p1", ID.alice, ID.s1, attainment.earned_on, null, studentText)), { code: "23514" });
    for (const field of ["notes", "issuer", "certificate_number"]) {
      await api("p1", "POST", records(published), 400, { ...attainment, [field]: studentText });
      await assert.rejects(sql("p1", insert.replace("recorded_by)", `recorded_by,${field})`)
        .replace("$8)", "$8,$9)"), [...recordArgs(), studentText]), { code: "42703" });
    }
    const noCsrf = await fetch(server.base + records(published), {
      method: "POST", headers: { cookie: sessions.p1.cookie, "content-type": "application/json" }, body: JSON.stringify(attainment)
    });
    assert.equal(noCsrf.status, 403);
  });

  it("records, lists, voids once and permits one replacement", async () => {
    const entry = await api("counselor", "POST", records(published), 201, attainment);
    assert.equal(entry.school_year, "2024-2025");
    assert.equal(entry.earned_on, attainment.earned_on);
    assert.equal(entry.recorded_by, user("counselor"));
    assert.equal(entry.verification_code, attainment.verification_code);
    for (const key of ["expires_on", "voided_by", "voided_at", "void_reason_code"]) assert.equal(key in entry, false);
    await api("vp1", "POST", records(published), 409, attainment);
    await assert.rejects(sql("vp1", insert, recordArgs(published, "vp1")), { code: "23505" });
    assert.deepEqual(await api("vp1", "GET", studentRecords(ID.alice), 200), [entry]);
    assert.deepEqual(await api("supt1", "GET", records(published) + `?school_id=${ID.s1}&school_year=2024-2025`, 200), [entry]);
    assert.deepEqual(await api("supt1", "GET", records(published) + "?school_year=2025-2026", 200), []);
    await api("p1", "POST", voidRecord(entry.id), 400, {});
    await api("p1", "POST", voidRecord(entry.id), 400, { ...reason, notes: "Synthetic text" });
    for (const invalid of [" ", null, "x".repeat(501), "Arbitrary text", " duplicate "]) {
      await api("p1", "POST", voidRecord(entry.id), 400, { reason_code: invalid });
      await assert.rejects(sql("p1", voidSql, [entry.id, user("p1"), invalid]), { code: "23514" });
    }
    await assert.rejects(sql("p1", voidSql, [entry.id, user("vp1"), reason.reason_code]), { code: "42501" });
    await assert.rejects(sql("p1", "UPDATE student_credential_attainments SET earned_on=current_date WHERE id=$1", [entry.id]), { code: "42501" });
    await assert.rejects(admin.query(`UPDATE student_credential_attainments SET earned_on=current_date,
      voided_by=$2, void_reason_code=$3 WHERE id=$1`, [entry.id, user("p1"), reason.reason_code]), { code: "23514", message: /immutable/ });
    await assert.rejects(sql("p1", "DELETE FROM student_credential_attainments WHERE id=$1", [entry.id]), { code: "42501" });
    await assert.rejects(admin.query("DELETE FROM student_credential_attainments WHERE id=$1", [entry.id]), { code: "23514" });
    await admin.query("BEGIN");
    try {
      await admin.query(`SET LOCAL ROLE ${db.names.owner}`);
      await assert.rejects(admin.query("DELETE FROM student_credential_attainments WHERE id=$1", [entry.id]), { code: "23514" });
    } finally {
      await admin.query("ROLLBACK");
    }
    const voided = await api("vp1", "POST", voidRecord(entry.id), 200, reason);
    assert.equal(voided.voided_by, user("vp1"));
    assert.ok(voided.voided_at >= voided.recorded_at);
    await api("p1", "POST", voidRecord(entry.id), 409, reason);
    await assert.rejects(sql("p1", voidSql, [entry.id, user("p1"), reason.reason_code]), { code: "23514" });
    replacement = await api("p1", "POST", records(published), 201, { ...attainment, earned_on: "2025-07-01" });
    assert.equal(replacement.school_year, "2025-2026");
  });

  it("uses the UTC earning date even when the runtime session crosses midnight", async () => {
    const id = await makeCredential("nims_machining_level_1");
    await runtime.query("BEGIN");
    let tomorrow;
    try {
      await setActor("p1");
      const { rows: [dates] } = await runtime.query(`SELECT
        to_char((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS today,
        to_char((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date + 1, 'YYYY-MM-DD') AS tomorrow,
        CASE WHEN (CURRENT_TIMESTAMP AT TIME ZONE 'Pacific/Kiritimati')::date >
          (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date THEN 'Pacific/Kiritimati' ELSE 'Etc/GMT+12' END AS zone`);
      tomorrow = dates.tomorrow;
      await runtime.query("SELECT set_config('TimeZone',$1,true)", [dates.zone]);
      const { rows: [{ local_day }] } = await runtime.query("SELECT to_char(current_date, 'YYYY-MM-DD') AS local_day");
      assert.notEqual(local_day, dates.today);
      await runtime.query(insert, recordArgs(id, "p1", ID.bob, ID.s1, dates.today));
      await assert.rejects(runtime.query(insert, recordArgs(id, "p1", ID.alice, ID.s1, tomorrow)), { code: "23514" });
    } finally {
      await runtime.query("ROLLBACK");
    }
    await api("p1", "POST", records(id), 400, { ...attainment, earned_on: tomorrow });
  });

  it("prevents a later student school-key change from orphaning an attainment", async () => {
    await admin.query("BEGIN");
    try {
      const { rows: [{ id }] } = await admin.query(`INSERT INTO students
        (district_id, school_id, local_student_number, display_name) VALUES ($1,$2,'LRN12-FK','Synthetic Learner') RETURNING id`, [ID.d1, ID.s1]);
      await admin.query(insert, recordArgs(published, "p1", id));
      await assert.rejects(admin.query("UPDATE students SET school_id=$2 WHERE id=$1", [id, ID.s2]),
        { code: "23503", table: "student_credential_attainments" });
    } finally {
      await admin.query("ROLLBACK");
    }
  });

  it("keeps API and runtime SQL within role, school and district boundaries", async () => {
    for (const name of ["t1", "pa", "pu", "chief", "p2", "supt2"]) {
      const scoped = ["p2", "supt2"].includes(name);
      await api(name, "POST", records(published), scoped ? 404 : 403, attainment);
      await api(name, "GET", studentRecords(ID.alice), scoped ? 404 : 403);
      await api(name, "POST", voidRecord(replacement.id), scoped ? 404 : 403, reason);
      await api(name, "POST", credentials, name === "supt2" ? 201 : 403, definition);
      const catalogVisible = ["t1", "p2"].includes(name);
      assert.equal((await sql(name, "SELECT id FROM workforce_credentials WHERE id=$1", [published])).rowCount,
        catalogVisible ? 1 : 0);
      await api(name, "GET", `${credentials}/${published}`, catalogVisible ? 200 : name === "supt2" ? 404 : 403);
      assert.equal((await sql(name, "SELECT id FROM student_credential_attainments WHERE id=$1", [replacement.id])).rowCount, 0);
      assert.equal((await sql(name, voidSql, [replacement.id, user(name), reason.reason_code])).rowCount, 0);
      await assert.rejects(sql(name, insert, recordArgs(published, name, ID.bob)), { code: "42501" });
      await assert.rejects(sql(name, create, catalogArgs("comptia_a_plus", name)), { code: "42501" });
    }
    await assert.rejects(sql("vp1", insert, recordArgs(published, "p1", ID.bob)), { code: "42501" });
    await api("p2", "GET", records(published) + `?school_id=${ID.s1}`, 404);
    assert.deepEqual(await api("p2", "GET", records(published), 200), []);
  });

  it("denies catalog lifecycle updates to readers and other districts", async () => {
    for (const name of ["t1", "supt2"]) {
      assert.equal((await sql(name, publish, [draft, user(name)])).rowCount, 0);
      assert.equal((await sql(name, retire, [published, user(name)])).rowCount, 0);
    }
  });

  it("rejects spoofed actors and out-of-scope inserts before locking the credential", async () => {
    await runtime.query("SET lock_timeout = '1s'");
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT id FROM workforce_credentials WHERE id=$1 FOR UPDATE", [published]);
      await assert.rejects(sql("p1", insert, recordArgs(published, "vp1")), { code: "42501" });
      await assert.rejects(sql("p2", insert, recordArgs(published, "p2")), { code: "42501" });
      await assert.rejects(sql("supt2", insert, recordArgs(published, "supt2")), { code: "42501" });
    } finally {
      await admin.query("ROLLBACK");
      await runtime.query("RESET lock_timeout");
    }
  });

  it("rejects foreign students and credentials without waiting for their row locks", async () => {
    const foreign = await api("supt2", "POST", credentials, 201,
      { ...definition, credential_code: "certified_nursing_assistant" });
    await api("supt2", "POST", `${credentials}/${foreign.id}/publish`, 200);

    await runtime.query("SET lock_timeout = '250ms'");
    try {
      await admin.query("BEGIN");
      assert.equal((await admin.query("SELECT id FROM workforce_credentials WHERE id=$1 FOR UPDATE",
        [foreign.id])).rowCount, 1);
      await admin.query("SELECT id FROM workforce_credentials WHERE id=$1 FOR UPDATE", [published]);
      assert.equal((await admin.query("SELECT id FROM students WHERE id IN ($1,$2) FOR UPDATE",
        [ID.carol, ID.xavier])).rowCount, 2);

      for (const [student, scope] of [[ID.carol, "other school"], [ID.xavier, "other district"]]) {
        await assert.rejects(sql("p1", insert, recordArgs(published, "p1", student)),
          { code: "23503", message: /require a live student/ }, scope);
      }
      await assert.rejects(sql("p1", insert, recordArgs(foreign.id)),
        { code: "23514", message: /require a published credential/ });
      assert.equal((await admin.query(`SELECT id FROM student_credential_attainments
        WHERE district_id=$1 AND school_id=$2 AND (student_id IN ($3,$4) OR credential_id=$5)`,
        [ID.d1, ID.s1, ID.carol, ID.xavier, foreign.id])).rowCount, 0);
    } finally {
      await admin.query("ROLLBACK");
      await runtime.query("RESET lock_timeout");
    }
  });

  it("rejects inconsistent lifecycle history even when the writer can supply the timestamps", async () => {
    const id = await makeCredential("emergency_medical_responder", "draft");
    const recordCredential = await makeCredential("pharmacy_technician");
    const { rows: [{ valid: creationStamped }] } = await admin.query(`WITH draft AS (
      INSERT INTO workforce_credentials (district_id,credential_code,created_by,created_at)
      VALUES ($1,$2,$3,'-infinity') RETURNING created_at
    ) SELECT isfinite(created_at) AS valid FROM draft`, catalogArgs("certified_nursing_assistant"));
    assert.equal(creationStamped, true);
    const { rows: [entry] } = await admin.query(`INSERT INTO student_credential_attainments
      (district_id,school_id,student_id,credential_id,earned_on,expires_on,verification_code,recorded_by,recorded_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'-infinity') RETURNING id, isfinite(recorded_at) AS valid`,
    recordArgs(recordCredential, "p1", ID.bob));
    assert.equal(entry.valid, true);
    for (const [field, value] of [["voided_by", user("p1")], ["voided_at", "2025-07-01T00:00:00Z"], ["void_reason_code", reason.reason_code]]) {
      await assert.rejects(admin.query(`INSERT INTO student_credential_attainments
        (district_id,school_id,student_id,credential_id,earned_on,expires_on,verification_code,recorded_by,${field})
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [...recordArgs(recordCredential), value]),
      { code: "23514", message: /start unvoided/ });
    }
    await assert.rejects(admin.query(publish, [id, null]), { code: "23514" });
    await assert.rejects(admin.query(`INSERT INTO workforce_credentials
      (district_id,credential_code,created_by,status,published_by,published_at)
      VALUES ($1,$2,$3,'published',$3,clock_timestamp() + interval '1 second')`,
    catalogArgs("certified_nursing_assistant")), { code: "23514", message: /start as drafts/ });
    const probes = [
      ["workforce_credentials", "NEW.published_at := NEW.created_at - interval '1 second'", publish, [id, user("supt1")]],
      ["workforce_credentials", "NEW.published_at := NULL", publish, [id, user("supt1")]],
      ["workforce_credentials", "NEW.published_by := NULL; NEW.published_at := NULL", publish, [id, user("supt1")]],
      ["workforce_credentials", "NEW.status := 'other'", publish, [id, user("supt1")]],
      ["student_credential_attainments", "NEW.voided_at := NEW.recorded_at - interval '1 second'",
        voidSql, [entry.id, user("p1"), reason.reason_code]],
      ["student_credential_attainments", "NEW.voided_by := NULL", voidSql, [entry.id, user("p1"), reason.reason_code]],
      ["student_credential_attainments", "NEW.void_reason_code := NULL", voidSql, [entry.id, user("p1"), reason.reason_code]],
    ];
    async function disallowCorruption([table, change, statement, args, event = "UPDATE"]) {
      await admin.query("BEGIN");
      try {
        await admin.query(`CREATE FUNCTION pg_temp.bad_lifecycle() RETURNS trigger LANGUAGE plpgsql AS
          $$ BEGIN ${change}; RETURN NEW; END $$;
          CREATE TRIGGER zz_bad_lifecycle BEFORE ${event} ON ${table}
          FOR EACH ROW EXECUTE FUNCTION pg_temp.bad_lifecycle()`);
        await assert.rejects(admin.query(statement, args), { code: "23514" }, change);
      } finally {
        await admin.query("ROLLBACK");
      }
    }
    for (const probe of probes) await disallowCorruption(probe);
    await disallowCorruption(["student_credential_attainments", "NEW.school_year := '2025-2026'",
      insert, recordArgs(recordCredential), "INSERT"]);
    await admin.query(publish, [id, user("supt1")]);
    await assert.rejects(admin.query(retire, [id, null]), { code: "23514" });
    await disallowCorruption(["workforce_credentials", "NEW.retired_at := NULL", retire, [id, user("supt1")]]);
    await disallowCorruption(["workforce_credentials", "NEW.retired_by := NULL; NEW.retired_at := NULL", retire, [id, user("supt1")]]);
    await disallowCorruption(["workforce_credentials", "NEW.retired_at := NEW.published_at - interval '1 second'",
      retire, [id, user("supt1")]]);
    await assert.rejects(admin.query(`UPDATE workforce_credentials SET status='retired', retired_by=$2,
      published_by=$2 WHERE id=$1`, [id, user("p1")]), { code: "23514" });
    await admin.query(retire, [recordCredential, user("supt1")]);
  });

  it("returns conflicts when stored lifecycle timestamps are ahead of the server clock", async () => {
    await admin.query(`CREATE FUNCTION workforce_future_clock() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN
        IF TG_TABLE_NAME='workforce_credentials' THEN
          IF NEW.status='draft' THEN NEW.created_at := 'infinity';
          ELSE NEW.published_at := 'infinity';
          END IF;
        ELSE NEW.recorded_at := 'infinity';
        END IF;
        RETURN NEW;
      END $$`);
    const recordCredential = await makeCredential("comptia_a_plus");
    const futurePublication = await makeCredential("cisco_ccst", "draft");
    try {
      await admin.query(`CREATE TRIGGER zz_workforce_clock BEFORE INSERT OR UPDATE ON workforce_credentials
        FOR EACH ROW EXECUTE FUNCTION workforce_future_clock();
        CREATE TRIGGER zz_workforce_clock BEFORE INSERT ON student_credential_attainments
        FOR EACH ROW EXECUTE FUNCTION workforce_future_clock()`);
      const futureDraft = await makeCredential("comptia_it_fundamentals", "draft");
      await admin.query(publish, [futurePublication, user("supt1")]);
      const { rows: [futureRecord] } = await admin.query(insert, recordArgs(recordCredential, "p1", ID.bob));
      await api("supt1", "POST", `${credentials}/${futureDraft}/publish`, 409);
      await api("supt1", "POST", `${credentials}/${futurePublication}/retire`, 409);
      await api("p1", "POST", voidRecord(futureRecord.id), 409, reason);
    } finally {
      await admin.query("DROP FUNCTION workforce_future_clock() CASCADE");
    }
  });

  it("binds the privileged target trigger to its record table", async () => {
    await assert.rejects(sql("p1", `CREATE TEMP TABLE workforce_trigger_fixture (id uuid);
      CREATE TRIGGER workforce_fixture BEFORE INSERT ON workforce_trigger_fixture
        FOR EACH ROW EXECUTE FUNCTION eduos_workforce_credential_attainment_targets();
      INSERT INTO workforce_trigger_fixture DEFAULT VALUES`),
    { code: "42501", message: /permission denied for function/ });
    await admin.query("BEGIN");
    try {
      await assert.rejects(admin.query(`CREATE TEMP TABLE workforce_trigger_fixture (id uuid);
        CREATE TRIGGER workforce_fixture BEFORE INSERT ON workforce_trigger_fixture
          FOR EACH ROW EXECUTE FUNCTION eduos_workforce_credential_attainment_targets();
        INSERT INTO workforce_trigger_fixture DEFAULT VALUES`),
      { code: "42501", message: /require the credential attainments table/ });
    } finally {
      await admin.query("ROLLBACK");
    }
  });

  it("exports only the learner's visible records and omits null void fields", async () => {
    await admin.query(insert, recordArgs(published, "p1", ID.bob));
    for (const name of ["p1", "supt1", "pa", "pu", "p2"]) {
      const exported = await client(server.base, sessions[name])("POST", `/api/students/${ID.alice}/records-export`);
      assert.equal(exported.status, ["pa", "pu"].includes(name) ? 403 : name === "p2" ? 404 : 200);
      if (exported.status !== 200) continue;
      const { student_credential_attainments: items } = exported.body.otherRecords;
      assert.equal(items.length, 2);
      assert.ok(items.every(row => row.student_id === ID.alice));
      assert.equal(items.find(row => row.voided_at).void_reason_code, reason.reason_code);
      const live = items.find(row => row.id === replacement.id);
      for (const key of ["expires_on", "voided_by", "voided_at", "void_reason_code"]) assert.equal(key in live, false);
      assert.equal("workforce_credentials" in exported.body.otherRecords, false);
    }
  });

  async function waitForBlock(connection, blocked, blocker) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { rows: [{ waiting }] } = await connection.query(
        "SELECT $2::int = ANY(pg_blocking_pids($1)) AS waiting", [blocked.processID, blocker.processID]);
      if (waiting) return true;
      await setTimeout(15);
    }
    return false;
  }

  it("waits for retirement and then refuses the racing insert", async () => {
    const id = await makeCredential("cpr_first_aid_aed");
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query(retire, [id, user("supt1")]);
      pending = sql("p1", insert, recordArgs(id)).catch(error => error);
      assert.ok(await waitForBlock(admin, runtime, admin));
      await admin.query("COMMIT");
      assert.equal((await pending)?.code, "23514");
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
  });

  it("serializes concurrent void requests and audits only the winner", async () => {
    const id = await makeCredential("cpr_first_aid_aed");
    const entry = await api("p1", "POST", records(id), 201, { ...attainment, expires_on: "2026-06-30" });
    assert.equal(entry.expires_on, "2026-06-30");
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query("SELECT id FROM student_credential_attainments WHERE id=$1 FOR NO KEY UPDATE", [entry.id]);
      pending = Promise.all(["p1", "vp1"].map(actor =>
        client(server.base, sessions[actor])("POST", voidRecord(entry.id), { reason_code: "duplicate" })));
      let waiting = 0;
      for (let attempt = 0; attempt < 100 && waiting < 2; attempt++) {
        await admin.query("SELECT pg_stat_clear_snapshot()");
        const result = await admin.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname=current_database() AND usename=$1 AND wait_event_type='Lock'
            AND query LIKE '%FROM student_credential_attainments WHERE id = $1 FOR NO KEY UPDATE%'`, [db.names.app]);
        waiting = result.rows[0].waiting;
        if (waiting < 2) await setTimeout(15);
      }
      assert.equal(waiting, 2);
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
    const attempts = await pending;
    assert.deepEqual(attempts.map(reply => reply.status).sort(), [200, 409]);
    const winner = attempts.find(reply => reply.status === 200).body.data.voided_by;
    const { rows: events } = await admin.query(`SELECT actor_user_id, detail FROM audit_events
      WHERE action='student_credential_attainment_void' AND resource_type='student_credential_attainment' AND resource_id=$1`, [entry.id]);
    assert.deepEqual(events, [{ actor_user_id: winner, detail: null }]);
  });

  it("denies the runtime role direct execution of the internal purge function", async () => {
    await assert.rejects(sql("supt1", "SELECT eduos_purge_student_body($1, false)", [ID.alice]), {
      code: "42501", message: "permission denied for function eduos_purge_student_body",
    });
  });

  it("requires an active superintendent and honors legal holds in both runtime purge overloads", async () => {
    const statements = ["SELECT eduos_purge_student($1)", "SELECT eduos_purge_student($1, false)"];
    const checkDenied = async (actor, student, error) => {
      for (const statement of statements) await assert.rejects(sql(actor, statement, [student]), error);
    };
    await checkDenied("pa", ID.alice, { code: "42501" });
    await admin.query("UPDATE users SET status='disabled' WHERE id=$1", [user("supt1")]);
    try {
      await checkDenied("supt1", ID.alice, { code: "42501" });
    } finally {
      await admin.query("UPDATE users SET status='active' WHERE id=$1", [user("supt1")]);
    }
    await admin.query(`INSERT INTO history_legal_holds (district_id,school_id,student_id,reason,placed_by)
      VALUES ($1,$2,$3,'Synthetic hold',$4)`, [ID.d1, ID.s1, ID.alice, user("supt1")]);
    await checkDenied("supt1", ID.alice, { code: "23514", message: "legal_hold" });
    const policyBundle = value => ({ effective_from: "2000-01-01", policies: [{ id: "records.legal_hold", value }] });
    await admin.query(`INSERT INTO district_policy_bundles
      (district_id,bundle_id,release_id,version,sha256,key_fingerprint,bundle,received_by)
      VALUES ($1,'synthetic-hold','synthetic-hold',1,repeat('a',64),repeat('b',32),$2,$4),
             ($1,'synthetic-clear','synthetic-clear',2,repeat('c',64),repeat('d',32),$3,$4)`,
    [ID.d2, policyBundle(true), policyBundle(false), user("supt2")]);
    await checkDenied("supt2", ID.xavier, { code: "23514", message: "legal_hold" });
    await api("supt2", "POST", `/api/students/${ID.xavier}/records-delete`, 409,
      { confirmLocalStudentNumber: "D2-X", reason: "Synthetic learner deletion request" });
    assert.equal((await sql("p1", "SELECT id FROM student_credential_attainments WHERE id=$1", [replacement.id])).rowCount, 1);
  });

  it("sweeps a concurrent attainment and refuses a write to a learner tombstone", async () => {
    const id = await makeCredential("ase_entry_level");
    const catalog = await api("supt1", "GET", credentials, 200);
    await runtime.query("BEGIN");
    await admin.query("BEGIN");
    let pending;
    try {
      await setActor("p1");
      await runtime.query(insert, recordArgs(id, "p1", ID.bob));
      await admin.query(`SET LOCAL ROLE ${db.names.app}`);
      await setActor("supt1", {}, admin);
      pending = admin.query("SELECT eduos_purge_student($1, false) AS counts", [ID.bob]).catch(error => error);
      assert.ok(await waitForBlock(runtime, admin, runtime));
      await runtime.query("COMMIT");
      const result = await pending;
      if (result instanceof Error) throw result;
      await admin.query("COMMIT");
      assert.equal(result.rows[0].counts.other.student_credential_attainments, 4);
      assert.equal((await admin.query("SELECT id FROM student_credential_attainments WHERE student_id=$1", [ID.bob])).rowCount, 0);
    } finally {
      await runtime.query("ROLLBACK");
      await pending;
      await admin.query("ROLLBACK");
    }

    assert.deepEqual(await api("supt1", "GET", credentials, 200), catalog);

    await admin.query("BEGIN");
    try {
      await admin.query("UPDATE students SET records_deleted_at=now() WHERE id=$1", [ID.alice]);
      pending = sql("p1", insert, recordArgs(id)).catch(error => error);
      assert.ok(await waitForBlock(admin, runtime, admin));
      await admin.query("COMMIT");
      assert.equal((await pending)?.code, "23503");
    } finally {
      await admin.query("ROLLBACK");
      await pending;
      await admin.query("UPDATE students SET records_deleted_at=NULL WHERE id=$1", [ID.alice]);
    }
  });

  it("refuses an insert that races a committed learner purge", async () => {
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query(`SET LOCAL ROLE ${db.names.app}`);
      await setActor("supt1", {}, admin);
      const { rows: [{ counts }] } = await admin.query(
        "SELECT eduos_purge_student($1, false) AS counts", [ID.carol]);
      assert.ok(counts);
      pending = sql("p2", insert, recordArgs(published, "p2", ID.carol, ID.s2)).catch(error => error);
      assert.ok(await waitForBlock(admin, runtime, admin));
      await admin.query("COMMIT");
      assert.equal((await pending)?.code, "23503");
      await api("p2", "GET", studentRecords(ID.carol), 404);
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
  });

  it("limits writes per signed-in account", async () => {
    for (let count = 0; count < 30; count++) await api("limited", "POST", records(published), 400, {});
    await api("limited", "POST", records(published), 429, {});
    await api("control", "POST", records(published), 400, {});
  });
});
