import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const path = "/api/staff/continuing-education";
const activities = `${path}/activities`;
const records = id => `${activities}/${id}/completions`;
const staff = id => `${path}/staff/${id}`;
const voidRecord = id => `${path}/completions/${id}/void`;
const definition = { topic_code: "literacy_instruction", credit_type: "contact_hours", credit_amount: 2.25,
  delivery_code: "online_live", provider_code: "district" };
const completion = { staff_user_id: USERS.t1[0], completed_on: "2025-06-30", verification_code: "certificate_viewed" };
const reason = { reason_code: "entered_in_error" };
const extras = {
  chief: [randomUUID(), null, "chief_of_staff"],
  it: [randomUUID(), null, "it_admin"],
  limited: [randomUUID(), "s1", "teacher"],
  control: [randomUUID(), "s1", "teacher"],
  voidTarget: [randomUUID(), "s1", "teacher"],
  validator: [randomUUID(), null, "superintendent"],
  writeLimited: [randomUUID(), null, "superintendent"],
  writeControl: [randomUUID(), null, "superintendent"],
};
const user = name => extras[name]?.[0] ?? USERS[name][0];
const create = `INSERT INTO continuing_education_activities
  (district_id,topic_code,credit_type,credit_amount,delivery_code,provider_code,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`;
const publish = "UPDATE continuing_education_activities SET status='published',published_by=$2 WHERE id=$1 RETURNING *";
const retire = "UPDATE continuing_education_activities SET status='retired',retired_by=$2 WHERE id=$1 RETURNING *";
const insert = `INSERT INTO staff_continuing_education_completions
  (district_id,staff_user_id,activity_id,completed_on,verification_code,recorded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`;
const voidSql = "UPDATE staff_continuing_education_completions SET voided_by=$2,void_reason_code=$3 WHERE id=$1 RETURNING *";
const activityArgs = (name = "supt1", district = ID.d1, data = definition) =>
  [district, data.topic_code, data.credit_type, data.credit_amount, data.delivery_code, data.provider_code, user(name)];
const recordArgs = (activity, name = "supt1", data = completion, district = ID.d1) =>
  [district, data.staff_user_id, activity, data.completed_on, data.verification_code, user(name)];

describe("LRN-13 continuing education", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, published, draft, retired, foreign, live;
  const sessions = {};

  async function makeActivity(status = "published", name = "supt1", district = ID.d1) {
    const { rows: [{ id }] } = await admin.query(create, activityArgs(name, district));
    if (status !== "draft") await admin.query(publish, [id, user(name)]);
    if (status === "retired") await admin.query(retire, [id, user(name)]);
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
    published = await makeActivity();
    draft = await makeActivity("draft");
    retired = await makeActivity("retired");
    foreign = await makeActivity("published", "supt2", ID.d2);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt1b", "supt2", "p1", "vp1", "t1", "tp", "pa", "pu", ...Object.keys(extras)]) {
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

  async function api(name, method, url, status, body) {
    const reply = await client(server.base, sessions[name])(method, url, body);
    assert.equal(reply.status, status, `${name} ${method} ${url}: ${JSON.stringify(reply.body)}`);
    return reply.body.data;
  }

  async function sql(name, statement, params = [], { roleOverride, membershipOverride, schoolOverride, timezone } = {}) {
    const [district, school, role] = extras[name] ? ["d1", ...extras[name].slice(1)] : USERS[name][3][0];
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true),
        set_config('app.user_id',$3,true), set_config('app.role',$4,true), set_config('app.membership_role',$5,true),
        set_config('TimeZone',$6,true)`,
      [ID[district], schoolOverride ?? ID[school] ?? "", user(name),
        roleOverride ?? (role === "vice_principal" ? "principal" : role), membershipOverride ?? roleOverride ?? role, timezone ?? "UTC"]);
      return await runtime.query(statement, params);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  it("creates, publishes and retires fixed-code activities", async () => {
    const entry = await api("it", "POST", activities, 201, definition);
    const url = `${activities}/${entry.id}`;
    assert.equal(entry.status, "draft");
    assert.equal(entry.topic_label, "Literacy instruction");
    assert.equal(entry.created_by, user("it"));
    assert.equal("published_at" in entry, false);
    assert.ok((await api("t1", "GET", activities, 200)).some(row => row.id === entry.id));
    assert.deepEqual(await api("vp1", "GET", url, 200), entry);
    await api("supt2", "GET", url, 404);
    await api("supt2", "POST", `${url}/publish`, 404);
    await api("it", "POST", `${url}/retire`, 409);
    await assert.rejects(sql("supt1", publish, [entry.id, user("it")]), { code: "42501" });
    const active = await api("it", "POST", `${url}/publish`, 200);
    assert.ok(active.published_at >= active.created_at);
    await api("it", "POST", `${url}/publish`, 409);
    await assert.rejects(sql("it", publish, [entry.id, user("it")]), { code: "23514" });
    await assert.rejects(sql("it", retire, [entry.id, user("supt1")]), { code: "42501" });
    const closed = await api("it", "POST", `${url}/retire`, 200);
    assert.ok(closed.retired_at >= closed.published_at);
    await assert.rejects(sql("it", retire, [entry.id, user("it")]), { code: "23514" });
    await api("it", "POST", `${url}/retire`, 409);
    await api("it", "POST", `${url}/publish`, 409);
    await assert.rejects(sql("it", publish, [entry.id, user("it")]), { code: "23514" });
  });

  it("copies activity credits and provides exact totals only to the staff member and district managers", async () => {
    live = await api("supt1", "POST", records(published), 201, completion);
    assert.equal(live.completed_on, completion.completed_on);
    assert.equal(live.school_year, "2024-2025");
    assert.equal(live.credit_type, "contact_hours");
    assert.equal(live.credit_amount, "2.25");
    assert.equal(live.recorded_by, user("supt1"));
    for (const key of ["voided_by", "voided_at", "void_reason_code", "void_reason_label"]) assert.equal(key in live, false);
    assert.deepEqual(await api("it", "GET", `${records(published)}?school_year=2024-2025`, 200), [live]);
    assert.deepEqual(await api("it", "GET", `${records(published)}?school_year=2025-2026`, 200), []);
    const own = await api("t1", "GET", `${path}/me`, 200);
    assert.deepEqual(own.completions, [live]);
    assert.deepEqual(own.totals, [{ school_year: "2024-2025", credit_type: "contact_hours",
      credit_amount: "2.25", credit_type_label: "Contact hours" }]);
    assert.deepEqual(await api("it", "GET", staff(user("t1")), 200), own);
    assert.deepEqual(await api("t1", "GET", staff(user("t1").toUpperCase()), 200), own);
    await api("tp", "GET", staff(user("t1")), 404);
    await api("supt2", "GET", staff(user("t1")), 404);
    await api("supt1", "GET", staff(user("pa")), 404);
    await api("supt1", "POST", records(published), 409, completion);
    await assert.rejects(sql("supt1", insert, recordArgs(published)), { code: "23505" });
    assert.deepEqual((await sql("t1", "SELECT id FROM staff_continuing_education_completions")).rows, [{ id: live.id }]);
    for (const name of ["tp", "p1", "pa", "pu", "supt2", "chief"]) {
      assert.equal((await sql(name, "SELECT id FROM staff_continuing_education_completions")).rowCount, 0, name);
    }
  });

  it("rejects invalid, extra and forged fields in the API and at the database boundary", async () => {
    const malformed = { topic_code: "unknown", credit_type: "unknown", delivery_code: "unknown", provider_code: "unknown" };
    for (const [key, value] of Object.entries(malformed)) {
      await api("validator", "POST", activities, 400, { ...definition, [key]: value });
      await assert.rejects(sql("supt1", create, activityArgs("supt1", ID.d1, { ...definition, [key]: value })), { code: "23514" });
    }
    for (const amount of [0, -1, 61, 1.009, 60.001, "2.25"]) {
      await api("validator", "POST", activities, 400, { ...definition, credit_amount: amount });
      if (typeof amount === "number") await assert.rejects(sql("supt1", create,
        activityArgs("supt1", ID.d1, { ...definition, credit_amount: amount })), { code: "23514" });
    }
    for (const body of [null, [], { ...definition, title: "Training" }, { ...definition, status: "published" }]) {
      await api("validator", "POST", activities, 400, body);
    }
    for (const body of [{ ...completion, notes: "Training" }, { ...completion, credit_amount: 3 }, { ...completion, credit_type: "ceu" },
      { ...completion, completed_on: "2025-02-30" }, { ...completion, completed_on: "0000-01-01" },
      { ...completion, verification_code: "unknown" }, { ...completion, recorded_by: user("it") }]) {
      await api("validator", "POST", records(published), 400, body);
    }
    const id = await makeActivity();
    await assert.rejects(sql("supt1", insert, recordArgs(id, "supt1", { ...completion, verification_code: "unknown" })), { code: "23514" });
    await assert.rejects(sql("supt1", create.replace("created_by)", "created_by,title)").replace("$7)", "$7,'Training')"),
      activityArgs()), { code: "42703" });
    for (const [column, value] of [["credit_amount", "3"], ["credit_type", "'ceu'"], ["school_year", "'2024-2025'"]]) {
      await assert.rejects(sql("supt1", insert.replace("recorded_by)", `recorded_by,${column})`).replace("$6)", `$6,${value})`),
        recordArgs(id)), { code: "42501" });
    }
    await assert.rejects(sql("supt1", create, activityArgs("it")), { code: "42501" });
    await assert.rejects(sql("supt1", insert, recordArgs(id, "it")), { code: "42501" });
    await api("validator", "GET", `${records(published)}?school_year=2024-2026`, 400);
    await api("validator", "GET", `${records(published)}?school_year=2024-2025&school_year=2024-2025`, 400);
    await api("validator", "GET", `${activities}?notes=foo`, 400);
    await api("validator", "GET", `${activities}/bad-id`, 400);
    const noCsrf = { ...sessions.validator, csrf: "" };
    assert.equal((await client(server.base, noCsrf)("POST", activities, definition)).status, 403);
  });

  it("requires authorized active staff and checks requester and target scope before locks", async () => {
    for (const name of ["t1", "p1", "vp1", "pa", "pu", "chief", "supt2"]) {
      const localManager = name === "supt2";
      await api(name, "POST", records(published), localManager ? 404 : 403, completion);
      await api(name, "GET", records(published), localManager ? 404 : 403);
      await api(name, "POST", voidRecord(live.id), localManager ? 404 : 403, reason);
      if (!localManager) await api(name, "POST", activities, 403, definition);
      await assert.rejects(sql(name, create, activityArgs(name)), { code: "42501" });
      assert.equal((await sql(name, retire, [published, user(name)])).rowCount, 0);
      assert.equal((await sql(name, voidSql, [live.id, user(name), reason.reason_code])).rowCount, 0);
    }
    for (const name of ["pa", "pu", "chief"]) {
      await api(name, "GET", activities, 403);
      await api(name, "GET", `${path}/me`, 403);
      assert.equal((await sql(name, "SELECT id FROM continuing_education_activities")).rowCount, 0);
    }
    assert.equal((await sql("supt2", "SELECT id FROM continuing_education_activities WHERE id=$1", [published])).rowCount, 0);
    await api("supt1", "POST", records(foreign), 404, completion);
    await assert.rejects(sql("supt1", insert, recordArgs(foreign)), { code: "23503" });
    for (const prefix of ["pa", "pu", "supt2", "chief"]) {
      await api("supt1", "POST", records(published), 404, { ...completion, staff_user_id: user(prefix) });
    }
    await api("it", "POST", records(published), 404, { ...completion, staff_user_id: user("supt1") });
    await api("it", "POST", records(draft), 404, { ...completion, staff_user_id: user("supt1") });
    await api("supt1", "POST", records(published), 400, { ...completion, staff_user_id: user("supt1") });
    await assert.rejects(sql("supt1", insert, recordArgs(published, "supt1", { ...completion, staff_user_id: user("supt1") })), { code: "23514" });
    await runtime.query("SET lock_timeout = '250ms'");
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT id FROM continuing_education_activities WHERE id IN ($1,$2) FOR UPDATE", [published, foreign]);
      for (const name of ["t1", "p1", "pa", "pu", "chief", "supt2"]) {
        await assert.rejects(sql(name, insert, recordArgs(published, name)), { code: "42501" });
      }
      for (const name of ["pa", "pu", "supt2", "chief"]) {
        await assert.rejects(sql("supt1", insert, recordArgs(published, "supt1", { ...completion, staff_user_id: user(name) })),
          { code: "23503", message: "Completion requires active staff in scope" });
      }
      await assert.rejects(sql("supt1", insert, recordArgs(published, "it")), { code: "42501" });
      await assert.rejects(sql("t1", insert, recordArgs(published, "t1", { ...completion, staff_user_id: user("tp") }),
        { roleOverride: "superintendent", schoolOverride: "" }), { code: "42501" });
      await assert.rejects(sql("t1", insert, recordArgs(published, "t1", { ...completion, staff_user_id: user("tp") }),
        { roleOverride: "superintendent", membershipOverride: "teacher" }), { code: "42501" });
      await assert.rejects(sql("t1", insert, recordArgs(published, "t1", { ...completion, staff_user_id: user("tp") }),
        { roleOverride: "superintendent" }), { code: "42501" });
      assert.equal((await sql("t1", "SELECT id FROM continuing_education_activities", [], { schoolOverride: ID.s2 })).rowCount, 0);
      await assert.rejects(sql("it", insert, recordArgs(published, "it", { ...completion, staff_user_id: user("supt1") })),
        { code: "23503", message: "Completion requires active staff in scope" });
      await assert.rejects(sql("supt1", insert, recordArgs(foreign)), { code: "23503" });
    } finally {
      await admin.query("ROLLBACK");
      await runtime.query("RESET lock_timeout");
    }
  });

  it("refuses draft or retired activities and dates outside the district's day", async () => {
    for (const id of [draft, retired]) {
      await api("supt1b", "POST", records(id), 409, completion);
      await assert.rejects(sql("supt1b", insert, recordArgs(id, "supt1b")), { code: "23514" });
    }
    const id = await makeActivity();
    const { rows: [{ tomorrow }] } = await admin.query("SELECT (eduos_district_today($1) + 1)::text AS tomorrow", [ID.d1]);
    const future = { ...completion, completed_on: tomorrow };
    await api("supt1b", "POST", records(id), 400, future);
    await assert.rejects(sql("supt1b", insert, recordArgs(id, "supt1b", future), { timezone: "Pacific/Kiritimati" }), { code: "23514" });
    await assert.rejects(sql("supt1b", insert, recordArgs(id, "supt1b", { ...completion, completed_on: "0001-01-01 BC" })), { code: "23514" });
  });

  it("voids once, rejects edits and deletion, and excludes voided rows from totals", async () => {
    const args = [live.id, user("supt1b"), reason.reason_code];
    for (const body of [{}, { reason_code: "unknown" }, { ...reason, comment: "Correction" }]) {
      await api("supt1b", "POST", voidRecord(live.id), 400, body);
    }
    await assert.rejects(sql("supt1b", voidSql, [live.id, user("supt1b"), "unknown"]), { code: "23514" });
    await assert.rejects(sql("supt1b", voidSql, [live.id, user("supt1b"), null]), { code: "23514" });
    await assert.rejects(sql("supt1b", voidSql, [live.id, user("supt1"), reason.reason_code]), { code: "42501" });
    const closed = await api("supt1b", "POST", voidRecord(live.id), 200, reason);
    assert.ok(closed.voided_at >= closed.recorded_at);
    assert.equal(closed.void_reason_code, reason.reason_code);
    await api("supt1b", "POST", voidRecord(live.id), 409, reason);
    await assert.rejects(sql("supt1b", voidSql, args), { code: "23514" });
    const history = await api("t1", "GET", `${path}/me`, 200);
    assert.deepEqual(history, { completions: [closed], totals: [] });
    await assert.rejects(sql("supt1b", "UPDATE staff_continuing_education_completions SET completed_on = completed_on + 1 WHERE id=$1", [live.id]), { code: "42501" });
    await assert.rejects(admin.query("UPDATE staff_continuing_education_completions SET completed_on = completed_on + 1 WHERE id=$1", [live.id]), { code: "23514", message: /immutable/ });
    await assert.rejects(admin.query("UPDATE continuing_education_activities SET credit_amount=10 WHERE id=$1", [published]), { code: "23514", message: /immutable/ });
    for (const [table, id] of [["continuing_education_activities", published], ["staff_continuing_education_completions", live.id]]) {
      const statement = `DELETE FROM ${table} WHERE id=$1`;
      await assert.rejects(sql("supt1b", statement, [id]), { code: "42501" });
      await assert.rejects(admin.query(statement, [id]), { code: "23514" });
    }
    const replacement = await api("supt1b", "POST", records(published), 201, completion);
    const self = await api("t1", "GET", `${path}/me`, 200);
    assert.deepEqual(new Set(self.completions.map(row => row.id)), new Set([live.id, replacement.id]));
    assert.deepEqual(self.totals.map(row => row.credit_amount), ["2.25"]);
  });

  it("enforces lifecycle time and paired fields even for privileged writes", async () => {
    const id = await makeActivity("draft");
    const publishedId = await makeActivity();
    const actor = user("supt1b");
    const { rows: [record] } = await admin.query(insert, recordArgs(publishedId, "supt1b", { ...completion, staff_user_id: user("limited") }));
    const args = [record.id, actor, reason.reason_code];
    const activityTable = "continuing_education_activities";
    const recordTable = "staff_continuing_education_completions";
    const overrideCreatedAt = create.replace("created_by)", "created_by,created_at)").replace("$7)", "$7,'-infinity')");
    const { rows: [created] } = await admin.query(overrideCreatedAt, activityArgs("supt1b"));
    assert.ok(Number.isFinite(+created.created_at));
    const overrideRecordedAt = insert.replace("recorded_by)", "recorded_by,recorded_at)").replace("$6)", "$6,'infinity')");
    const { rows: [recorded] } = await admin.query(overrideRecordedAt, recordArgs(publishedId, "supt1b", {
      ...completion, staff_user_id: user("p1"),
    }));
    assert.ok(Number.isFinite(+recorded.recorded_at));
    const invalid = [
      [activityTable, "NEW.published_at := NEW.created_at - interval '1 second'", publish, [id, actor]],
      [activityTable, "NEW.published_at := NULL", publish, [id, actor]],
      [activityTable, "NEW.published_by := NULL; NEW.published_at := NULL", publish, [id, actor]],
      [activityTable, "NEW.status := 'unknown'", publish, [id, actor]],
      [activityTable, "NEW.retired_at := NEW.published_at - interval '1 second'", retire, [publishedId, actor]],
      [activityTable, "NEW.retired_at := NULL", retire, [publishedId, actor]],
      [activityTable, "NEW.retired_by := NULL; NEW.retired_at := NULL", retire, [publishedId, actor]],
      [recordTable, "NEW.voided_at := NEW.recorded_at - interval '1 second'", voidSql, args],
      [recordTable, "NEW.voided_by := NULL", voidSql, args],
      [recordTable, "NEW.void_reason_code := NULL", voidSql, args],
      [recordTable, "NEW.school_year := '2026-2027'", insert, recordArgs(publishedId, "supt1b"), "INSERT"],
      [recordTable, "NEW.credit_type := 'unknown'", insert, recordArgs(publishedId, "supt1b"), "INSERT"],
      [recordTable, "NEW.credit_amount := 0", insert, recordArgs(publishedId, "supt1b"), "INSERT"],
      [recordTable, "NEW.credit_amount := 61", insert, recordArgs(publishedId, "supt1b"), "INSERT"],
      [recordTable, "NEW.credit_amount := 1.009", insert, recordArgs(publishedId, "supt1b"), "INSERT"],
      [recordTable, `NEW.activity_id := '${foreign}'`, insert, recordArgs(publishedId, "supt1b"), "INSERT", "23503"],
      [recordTable, "NEW.recorded_by := NEW.staff_user_id", insert, recordArgs(publishedId, "supt1b"), "INSERT"],
    ];
    for (const [table, mutation, statement, params, operation = "UPDATE", code = "23514"] of invalid) {
      await admin.query("BEGIN");
      try {
        await admin.query(`CREATE FUNCTION lrn13_corrupt_fixture() RETURNS trigger LANGUAGE plpgsql AS
          $$ BEGIN ${mutation}; RETURN NEW; END $$;
          CREATE TRIGGER zz_lrn13_corrupt_fixture BEFORE ${operation} ON ${table}
          FOR EACH ROW EXECUTE FUNCTION lrn13_corrupt_fixture()`);
        await assert.rejects(admin.query(statement, params), { code }, mutation);
      } finally {
        await admin.query("ROLLBACK");
      }
    }
    await assert.rejects(admin.query(create.replace("created_by)", "created_by,status,published_by,published_at)")
      .replace("$7)", "$7,'published',$7,clock_timestamp() + interval '1 second')"), activityArgs()), { code: "23514" });
    await assert.rejects(admin.query(publish.replace("published_by=$2", "published_by=$2,credit_amount=10"), [id, actor]),
      { code: "23514", message: /immutable/ });
    await assert.rejects(admin.query(voidSql.replace("void_reason_code=$3", "void_reason_code=$3,completed_on=completed_on+1"), args),
      { code: "23514", message: /immutable/ });
    await assert.rejects(admin.query(retire.replace("retired_by=$2", "retired_by=$2,published_by=$2"), [publishedId, actor]),
      { code: "23514" });
    for (const [column, value] of [["voided_by", "$6"], ["voided_at", "clock_timestamp()"], ["void_reason_code", "'entered_in_error'"]]) {
      await assert.rejects(admin.query(insert.replace("recorded_by)", `recorded_by,${column})`).replace("$6)", `$6,${value})`),
        recordArgs(publishedId, "supt1b")), { code: "23514", message: "New completions start unvoided" });
    }
  });

  it("reports lifecycle clock conflicts without writing an audit event", async () => {
    await admin.query(`CREATE FUNCTION lrn13_future_fixture() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN
        IF TG_TABLE_NAME = 'continuing_education_activities' THEN
          IF NEW.status = 'draft' THEN NEW.created_at := 'infinity';
          ELSE NEW.published_at := 'infinity';
          END IF;
        ELSE NEW.recorded_at := 'infinity';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER zz_lrn13_future_fixture BEFORE INSERT OR UPDATE ON continuing_education_activities
        FOR EACH ROW EXECUTE FUNCTION lrn13_future_fixture();
      CREATE TRIGGER zz_lrn13_future_fixture BEFORE INSERT ON staff_continuing_education_completions
        FOR EACH ROW EXECUTE FUNCTION lrn13_future_fixture()`);
    try {
      const futureActivity = await makeActivity();
      const futureDraft = await makeActivity("draft");
      const futureRecord = await api("it", "POST", records(futureActivity), 201, completion);
      await admin.query("DROP FUNCTION lrn13_future_fixture() CASCADE");
      await api("it", "POST", `${activities}/${futureDraft}/publish`, 409);
      await api("it", "POST", `${activities}/${futureActivity}/retire`, 409);
      await api("it", "POST", voidRecord(futureRecord.id), 409, reason);
      const { rowCount } = await admin.query(`SELECT 1 FROM audit_events
        WHERE resource_id IN ($1,$2,$3)
          AND action IN ('continuing_education_activity_publish','continuing_education_activity_retire','continuing_education_completion_void')`,
      [futureDraft, futureActivity, futureRecord.id]);
      assert.equal(rowCount, 0);
    } finally {
      await admin.query("DROP FUNCTION IF EXISTS lrn13_future_fixture() CASCADE");
    }
  });

  async function waitForRuntimeLock(queryPattern, count = 1) {
    for (let attempt = 0; attempt < 100; attempt++) {
      await admin.query("SELECT pg_stat_clear_snapshot()");
      const { rows: [{ waiting }] } = await admin.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname=current_database() AND usename=$1 AND wait_event_type='Lock' AND query LIKE $2`, [db.names.app, queryPattern]);
      if (waiting >= count) return;
      await setTimeout(20);
    }
    assert.fail(`Expected ${count} runtime lock waits for ${queryPattern}`);
  }

  it("serializes retirement against completion insertion", async () => {
    const id = await makeActivity();
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query(retire, [id, user("supt1b")]);
      pending = client(server.base, sessions.supt1b)("POST", records(id), completion);
      await waitForRuntimeLock("INSERT INTO staff_continuing_education_completions%");
      await admin.query("COMMIT");
      assert.equal((await pending).status, 409);
      assert.deepEqual(await api("supt1b", "GET", records(id), 200), []);
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
  });

  it("serializes concurrent voids and audits the winner once", async () => {
    const id = await makeActivity();
    const entry = await api("supt1b", "POST", records(id), 201, completion);
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query("SELECT id FROM staff_continuing_education_completions WHERE id=$1 FOR NO KEY UPDATE", [entry.id]);
      pending = Promise.all(["supt1b", "it"].map(name => client(server.base, sessions[name])("POST", voidRecord(entry.id), reason)));
      await waitForRuntimeLock("UPDATE staff_continuing_education_completions%", 2);
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
    const attempts = await pending;
    assert.deepEqual(attempts.map(reply => reply.status).sort(), [200, 409]);
    const winner = attempts.find(reply => reply.status === 200).body.data.voided_by;
    const { rows: events } = await admin.query(`SELECT actor_user_id, detail FROM audit_events
      WHERE action='continuing_education_completion_void' AND resource_type='continuing_education_completion' AND resource_id=$1`, [entry.id]);
    assert.deepEqual(events, [{ actor_user_id: winner, detail: null }]);
  });

  it("serializes target offboarding with inserts and retains the target's existing records", async () => {
    const id = await makeActivity();
    const target = { ...completion, staff_user_id: user("tp") };
    const existing = await api("supt1b", "POST", records(published), 201, target);
    for (const [table, predicate] of [["memberships", "user_id=$1 AND district_id=$2 AND role='teacher'"], ["users", "id=$1"]]) {
      const params = table === "users" ? [user("tp")] : [user("tp"), ID.d1];
      await admin.query("BEGIN");
      let pending;
      try {
        await admin.query(`UPDATE ${table} SET status='disabled' WHERE ${predicate}`, params);
        pending = sql("supt1b", insert, recordArgs(id, "supt1b", target)).catch(error => error);
        await waitForRuntimeLock("INSERT INTO staff_continuing_education_completions%");
        await admin.query("COMMIT");
        assert.equal((await pending).code, "23503");
        await api("supt1b", "POST", records(id), 404, target);
        await api("supt1b", "POST", records(draft), 404, target);
        assert.ok((await api("supt1b", "GET", staff(user("tp")), 200)).completions.some(row => row.id === existing.id));
        assert.equal((await sql("tp", "SELECT id FROM staff_continuing_education_completions")).rowCount, 0);
        await admin.query("BEGIN");
        await admin.query("SELECT id FROM continuing_education_activities WHERE id=$1 FOR UPDATE", [id]);
        await runtime.query("SET lock_timeout = '250ms'");
        try {
          await assert.rejects(sql("supt1b", insert, recordArgs(id, "supt1b", target)),
            { code: "23503", message: "Completion requires active staff in scope" });
        } finally {
          await runtime.query("RESET lock_timeout");
        }
      } finally {
        await admin.query("ROLLBACK");
        await pending;
        await admin.query(`UPDATE ${table} SET status='active' WHERE ${predicate}`, params);
      }
    }
  });

  it("rejects writes when the requester loses authority while waiting for a row", async () => {
    const pendingDraft = await makeActivity("draft");
    const pendingActivity = await makeActivity();
    const entry = await api("supt1b", "POST", records(pendingActivity), 201, completion);
    const revoke = "UPDATE memberships SET status=$1 WHERE user_id=$2 AND district_id=$3";
    const args = [user("it"), ID.d1];

    for (const [table, id, statement, params, pattern] of [
      ["continuing_education_activities", pendingActivity, insert,
        recordArgs(pendingActivity, "it", { ...completion, staff_user_id: user("control") }), "INSERT"],
      ["continuing_education_activities", pendingDraft, publish, [pendingDraft, user("it")], "UPDATE"],
      ["continuing_education_activities", pendingActivity, retire, [pendingActivity, user("it")], "UPDATE"],
      ["staff_continuing_education_completions", entry.id, voidSql, [entry.id, user("it"), reason.reason_code], "UPDATE"],
    ]) {
      await admin.query("BEGIN");
      let pending;
      try {
        await admin.query(`SELECT id FROM ${table} WHERE id=$1 FOR UPDATE`, [id]);
        pending = sql("it", statement, params).catch(error => error);
        await waitForRuntimeLock(`${pattern} %`);
        await admin.query(revoke, ["disabled", ...args]);
        await admin.query("COMMIT");
        assert.equal((await pending).code, "42501", statement);
      } finally {
        await admin.query("ROLLBACK");
        await pending;
        await admin.query(revoke, ["active", ...args]);
      }
    }

    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query(revoke, ["disabled", ...args]);
      pending = sql("it", create, activityArgs("it")).catch(error => error);
      await waitForRuntimeLock("INSERT INTO continuing_education_activities%");
      await admin.query("COMMIT");
      assert.equal((await pending).code, "42501");
    } finally {
      await admin.query("ROLLBACK");
      await pending;
      await admin.query(revoke, ["active", ...args]);
    }
  });

  it("rejects completion after EDEN purges multiple memberships in lock order", async () => {
    const id = await makeActivity();
    const failover = randomUUID();
    const school = randomUUID();
    const lower = "00000000-0000-4000-8000-000000000001";
    const higher = "ffffffff-ffff-4fff-bfff-ffffffffffff";
    await admin.query("BEGIN");
    try {
      await admin.query("INSERT INTO schools (id,district_id,name) VALUES ($1,$2,'Hosted school')", [school, ID.d1]);
      await admin.query(`INSERT INTO memberships (id,user_id,district_id,school_id,role)
        VALUES ($1,$3,$4,$5,'librarian'),($2,$3,$4,$5,'teacher')`, [higher, lower, user("pa"), ID.d1, school]);
      await admin.query(`INSERT INTO decn_hosting (failover_id,district_id,hosted_school_id,origin_node_id,expires_at,package_sha256)
        VALUES ($1,$2,$3,$1,now(),repeat('0',64))`, [failover, ID.d1, school]);
      await admin.query(`INSERT INTO decn_hosted_rows (district_id,failover_id,table_name,row_id)
        VALUES ($1,$2,'memberships',$3),($1,$2,'memberships_reenabled',$4)`, [ID.d1, failover, higher, lower]);
      await admin.query("COMMIT");
    } finally {
      await admin.query("ROLLBACK");
    }
    const agent = new pg.Client(db.appUrl);
    await agent.connect();
    await admin.query("BEGIN");
    let pending, purge;
    try {
      await admin.query("SELECT id FROM memberships WHERE id=$1 FOR UPDATE", [lower]);
      await agent.query(`SELECT set_config('app.district_id',$1,false), set_config('app.role','eden_agent',false)`, [ID.d1]);
      purge = agent.query("SELECT eduos_decn_purge($1)", [failover]).catch(error => error);
      await waitForRuntimeLock("SELECT eduos_decn_purge%");
      await admin.query("SAVEPOINT probe");
      await admin.query("SELECT id FROM memberships WHERE id=$1 FOR UPDATE NOWAIT", [higher]);
      await admin.query("ROLLBACK TO SAVEPOINT probe");

      pending = sql("supt1b", insert, recordArgs(id, "supt1b", { ...completion, staff_user_id: user("pa") })).catch(error => error);
      await waitForRuntimeLock("INSERT INTO staff_continuing_education_completions%");
      await admin.query("SELECT id FROM memberships WHERE id=$1 FOR UPDATE NOWAIT", [higher]);
      await admin.query("COMMIT");

      assert.equal((await purge).rows?.[0].eduos_decn_purge.memberships, 1);
      assert.equal((await pending).code, "23503");
    } finally {
      await admin.query("ROLLBACK");
      await pending;
      await purge;
      await agent.end();
    }
  });

  it("rejects out-of-scope lock helper calls before waiting on staff accounts", async () => {
    const lockStaff = "SELECT eduos_continuing_education_lock_staff($1,$2,$3,$4)";
    await admin.query("BEGIN");
    try {
      const locked = await admin.query("SELECT id FROM users WHERE id = ANY($1::uuid[]) FOR UPDATE",
        [[user("supt2"), user("control")]]);
      assert.equal(locked.rowCount, 2);
      await runtime.query("SET lock_timeout = '250ms'");
      await assert.rejects(sql("supt1", lockStaff, [ID.d1, user("supt1"), user("supt2"), false]), { code: "42501" });
      await assert.rejects(sql("supt1", lockStaff, [ID.d1, user("supt1"), user("supt2"), true]), { code: "23503" });
      await assert.rejects(sql("supt1", lockStaff, [ID.d2, user("supt1"), user("supt2"), true]), { code: "42501" });
      await assert.rejects(sql("t1", lockStaff, [ID.d1, user("t1"), user("control"), true]), { code: "42501" });
      await assert.rejects(sql("supt1", lockStaff, [ID.d1, user("supt1b"), user("control"), true]), { code: "42501" });
      await assert.rejects(sql("supt1", lockStaff, [ID.d1, user("supt1"), user("control"), false]), { code: "42501" });
      await assert.rejects(sql("supt1", lockStaff, [ID.d1, user("supt1"), user("control"), null]), { code: "42501" });
    } finally {
      await runtime.query("RESET lock_timeout");
      await admin.query("ROLLBACK");
    }
  });

  it("protects leadership accounts with an additional staff membership from IT writes", async () => {
    const id = await makeActivity();
    for (const [name, role] of [["supt1", null], ["control", "it_admin"]]) {
      const { rows: [membership] } = await admin.query(`INSERT INTO memberships (user_id,district_id,school_id,role,status)
        VALUES ($1,$2,$3,$4,$5) RETURNING id`, [user(name), ID.d1, role ? null : ID.s1,
        role ?? "teacher", role ? "disabled" : "active"]);
      const target = { ...completion, staff_user_id: user(name) };
      try {
        await api("it", "POST", records(id), 404, target);
        await assert.rejects(sql("it", insert, recordArgs(id, "it", target)), { code: "23503" });
        await admin.query("BEGIN");
        await admin.query("SELECT id FROM memberships WHERE id=$1 FOR UPDATE", [membership.id]);
        await runtime.query("SET lock_timeout = '250ms'");
        await assert.rejects(sql("it", "SELECT eduos_continuing_education_lock_staff($1,$2,$3)",
          [ID.d1, user("it"), target.staff_user_id]), { code: "23503" });
      } finally {
        await admin.query("ROLLBACK");
        await runtime.query("RESET lock_timeout");
        await admin.query("DELETE FROM memberships WHERE id=$1", [membership.id]);
      }
    }
  });

  it("denies IT voids for leadership accounts with an additional staff membership", async () => {
    const activity = await makeActivity();
    for (const [name, school, role, status] of [
      ["supt1", ID.s1, "teacher", "active"],
      ["voidTarget", null, "it_admin", "disabled"],
    ]) {
      const { rows: [membership] } = await admin.query(`INSERT INTO memberships (user_id,district_id,school_id,role,status)
        VALUES ($1,$2,$3,$4,$5) RETURNING id`, [user(name), ID.d1, school, role, status]);
      try {
        const target = { ...completion, staff_user_id: user(name) };
        const entry = await api("supt1b", "POST", records(activity), 201, target);
        await admin.query("BEGIN");
        try {
          await admin.query("SELECT id FROM memberships WHERE user_id=$1 AND district_id=$2 FOR UPDATE", [user(name), ID.d1]);
          await runtime.query("SET lock_timeout = '250ms'");
          assert.equal((await sql("it", voidSql, [entry.id, user("it"), reason.reason_code])).rowCount, 0);
          await assert.rejects(sql("it", "SELECT eduos_continuing_education_lock_staff($1,$2,$3,false)",
            [ID.d1, user("it"), target.staff_user_id]), { code: "42501" });
        } finally {
          await runtime.query("RESET lock_timeout");
          await admin.query("ROLLBACK");
        }
        await api("it", "POST", voidRecord(entry.id), 403, reason);
        await api("supt1b", "POST", voidRecord(entry.id), 200, reason);
      } finally {
        await admin.query("DELETE FROM memberships WHERE id=$1", [membership.id]);
      }
    }
  });

  it("allows IT to void an ordinary staff completion after offboarding", async () => {
    const activity = await makeActivity();
    const target = { ...completion, staff_user_id: user("voidTarget") };
    const entry = await api("supt1b", "POST", records(activity), 201, target);
    const status = "UPDATE users SET status=$2 WHERE id=$1";
    try {
      await admin.query(status, [user("voidTarget"), "disabled"]);
      const closed = await api("it", "POST", voidRecord(entry.id), 200, reason);
      assert.equal(closed.voided_by, user("it"));
    } finally {
      await admin.query(status, [user("voidTarget"), "active"]);
    }
  });

  it("rechecks the IT administrator's target authority after a membership change", async () => {
    const id = await makeActivity();
    const target = { ...completion, staff_user_id: user("voidTarget") };
    const entry = await api("supt1b", "POST", records(await makeActivity()), 201, target);
    const params = [user("voidTarget"), ID.d1, ID.s1];
    for (const [statement, args, pattern, code] of [
      [insert, recordArgs(id, "it", target), "INSERT INTO staff_continuing_education_completions%", "23503"],
      [voidSql, [entry.id, user("it"), reason.reason_code], "UPDATE staff_continuing_education_completions%", "42501"],
    ]) {
      await admin.query("BEGIN");
      let pending;
      try {
        await admin.query(`UPDATE memberships SET role='superintendent', school_id=NULL
          WHERE user_id=$1 AND district_id=$2 AND school_id=$3`, params);
        pending = sql("it", statement, args).catch(error => error);
        await waitForRuntimeLock(pattern);
        await admin.query("COMMIT");
        assert.equal((await pending).code, code);
      } finally {
        await admin.query("ROLLBACK");
        await pending;
        await admin.query(`UPDATE memberships SET role='teacher', school_id=$3
          WHERE user_id=$1 AND district_id=$2 AND role='superintendent'`, params);
      }
    }
  });

  it("groups exact totals by school year and credit type", async () => {
    const definitions = [
      [definition, "2023-12-01"], [{ ...definition, credit_amount: 0.01 }, "2023-12-01"],
      [{ ...definition, credit_type: "ceu", credit_amount: 0.1 }, "2023-12-01"], [definition, "2024-07-01"],
    ];
    for (const [activity, completedOn] of definitions) {
      const { rows: [{ id }] } = await admin.query(create, activityArgs("supt1b", ID.d1, activity));
      await admin.query(publish, [id, user("supt1b")]);
      await api("supt1b", "POST", records(id), 201, { ...completion, staff_user_id: user("control"), completed_on: completedOn });
    }
    const data = await api("control", "GET", `${path}/me`, 200);
    assert.equal(data.completions.length, 4);
    assert.deepEqual(data.totals.map(({ school_year, credit_type, credit_amount }) =>
      [school_year, credit_type, credit_amount]).sort(),
    [["2023-2024", "ceu", "0.1"], ["2023-2024", "contact_hours", "2.26"], ["2024-2025", "contact_hours", "2.25"]]);
  });

  it("uses the configured district date independently of session timezone", async () => {
    // These time zones are 26 hours apart, so their local dates always differ.
    await admin.query(`INSERT INTO district_place (district_id, location, time_zone)
      VALUES ($1,'Test district','Etc/GMT+12')
      ON CONFLICT (district_id) DO UPDATE SET time_zone=EXCLUDED.time_zone`, [ID.d1]);
    const { rows: [{ today, east }] } = await admin.query(`SELECT eduos_district_today($1)::text AS today,
      (now() AT TIME ZONE 'Pacific/Kiritimati')::date::text AS east`, [ID.d1]);
    const id = await makeActivity();
    await api("supt1b", "POST", records(id), 400, { ...completion, completed_on: east });
    await assert.rejects(sql("supt1b", insert, recordArgs(id, "supt1b", { ...completion, completed_on: east }),
      { timezone: "Pacific/Kiritimati" }), { code: "23514" });
    await api("supt1b", "POST", records(id), 201, { ...completion, completed_on: today });
  });

  it("requires privileged inserts to use the activity district's date context", async () => {
    const id = await makeActivity();
    await admin.query(`INSERT INTO district_place (district_id, location, time_zone)
      VALUES ($1,'Test district','Etc/GMT+12')
      ON CONFLICT (district_id) DO UPDATE SET time_zone=EXCLUDED.time_zone`, [ID.d1]);
    const owner = new pg.Client(db.ownerUrl);
    await owner.connect();
    try {
      for (const privileged of [admin, owner]) {
        await privileged.query("BEGIN");
        try {
          const { rows: [{ today, tomorrow }] } = await privileged.query(`SELECT
            (now() AT TIME ZONE 'Etc/GMT+12')::date::text AS today,
            ((now() AT TIME ZONE 'Etc/GMT+12')::date + 1)::text AS tomorrow`);
          for (const [district, date, code] of [
            ["", tomorrow, "42501"], [ID.d2, tomorrow, "42501"], [ID.d1, tomorrow, "23514"],
          ]) {
            await privileged.query("SELECT set_config('app.district_id',$1,true)", [district]);
            await privileged.query("SAVEPOINT completion_date");
            await assert.rejects(privileged.query(insert,
              recordArgs(id, "supt1", { ...completion, completed_on: date })), { code });
            await privileged.query("ROLLBACK TO SAVEPOINT completion_date");
          }
          assert.equal((await privileged.query(insert,
            recordArgs(id, "supt1", { ...completion, completed_on: today }))).rowCount, 1);
        } finally {
          await privileged.query("ROLLBACK");
        }
      }
    } finally {
      await owner.end();
    }
  });

  it("rejects disabled actor accounts and memberships in the database", async () => {
    for (const [table, predicate] of [["memberships", "user_id=$1 AND district_id=$2"], ["users", "id=$1"]]) {
      const params = table === "users" ? [user("it")] : [user("it"), ID.d1];
      await admin.query(`UPDATE ${table} SET status='disabled' WHERE ${predicate}`, params);
      try {
        assert.equal((await sql("it", "SELECT id FROM continuing_education_activities")).rowCount, 0);
        await assert.rejects(sql("it", create, activityArgs("it")), { code: "42501" });
        await assert.rejects(sql("it", insert, recordArgs(published, "it")), { code: "42501" });
      } finally {
        await admin.query(`UPDATE ${table} SET status='active' WHERE ${predicate}`, params);
      }
    }
    await api("it", "GET", activities, 200);
  });

  it("keeps catalog and staff history through the learner purge", async () => {
    await api("supt1b", "POST", `/api/students/${ID.bob}/records-delete`, 200,
      { confirmLocalStudentNumber: "S1-B", reason: "Learner records deletion test" });
    assert.equal((await admin.query("SELECT id FROM students WHERE id=$1", [ID.bob])).rowCount, 0);
    assert.equal((await admin.query("SELECT id FROM continuing_education_activities WHERE id=$1", [published])).rowCount, 1);
    assert.equal((await admin.query("SELECT id FROM staff_continuing_education_completions WHERE id=$1", [live.id])).rowCount, 1);
  });

  it("isolates per-account read and write budgets", async () => {
    for (let n = 0; n < 60; n++) await api("limited", "GET", activities, 200);
    await api("limited", "GET", activities, 429);
    await api("control", "GET", activities, 200);
    for (let n = 0; n < 30; n++) await api("writeLimited", "POST", activities, 400, {});
    await api("writeLimited", "POST", activities, 429, definition);
    await api("writeControl", "POST", activities, 201, definition);
  });
});
