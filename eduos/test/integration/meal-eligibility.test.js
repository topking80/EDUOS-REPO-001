// OPS-10 slice 1: a learner's confidential meal-price category (db/230,
// src/meal-service-routes.js). The district sets and reads it; the learner's
// principal reads it; nobody else does, through the API or direct SQL.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login } from "./harness.js";

const dayIn = z => new Intl.DateTimeFormat("en-CA", { timeZone: z, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const utc = () => new Date().toISOString().slice(0, 10);
// A zone on another date from UTC right now, so the school's day can't be confused with the server's.
const ZONE = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].find(z => dayIn(z) !== utc());
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

const CUSTOM = {
  ls1: ["a0000000-0000-4000-8000-000000000071", "elig-lunch-s1", "lunch_staff", ID.d1, ID.s1],
  chief: ["a0000000-0000-4000-8000-000000000072", "elig-chief", "chief_of_staff", ID.d1, null],
  itAdmin: ["a0000000-0000-4000-8000-000000000073", "elig-it-admin", "it_admin", ID.d1, null],
  itOff: ["a0000000-0000-4000-8000-000000000074", "elig-it-disabled", "it_admin", ID.d1, null]
};
const DELETED = "b0000000-0000-4000-8000-0000000000f1";
const PATH = id => `/api/meal-service/eligibility/${id}`;

describe("OPS-10 meal eligibility", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, admin, owner, runtime, today;
  const sessions = {};
  const api = name => async (method, path, body, csrf = true) => {
    const r = await fetch(`${server.base}${path}`, {
      method,
      headers: { cookie: sessions[name].cookie, ...(body === undefined ? {} : { "content-type": "application/json" }), ...(csrf ? { "x-csrf-token": sessions[name].csrf } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await r.text();
    let parsed; try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
    return { status: r.status, body: parsed };
  };
  const read = (name, id) => api(name)("GET", PATH(id), undefined, false);
  const set = (name, id, body) => api(name)("PUT", PATH(id), body);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const actor = name => {
    if (CUSTOM[name]) {
      const [userId, , role, districtId, schoolId] = CUSTOM[name];
      return { userId, role, districtId, schoolId, membershipRole: role };
    }
    const [userId, , , [[d, s, role]]] = USERS[name];
    return { userId, role: role === "vice_principal" ? "principal" : role, districtId: ID[d], schoolId: s ? ID[s] : null, membershipRole: role };
  };
  // Direct SQL as the runtime role with a signed-in person's context; always rolled back.
  const asRuntime = async (name, sql, params = []) => {
    const a = actor(name);
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role',$3,true),
          set_config('app.membership_role',$4,true), set_config('app.school_id',$5,true)`,
        [a.districtId, a.userId, a.role, a.membershipRole, a.schoolId ?? ""]);
      return await runtime.query(sql, params);
    } finally { await runtime.query("ROLLBACK"); }
  };
  const rejects = (name, sql, params, codes) => assert.rejects(asRuntime(name, sql, params), e => [codes].flat().includes(e.code), `${name}: ${sql}`);
  const insertSql = "INSERT INTO meal_eligibility(district_id, student_id, category, starts_on, recorded_by) VALUES($1, $2, $3, $4, $5) RETURNING id";
  const ownerRow = (student, category, startsOn = today) => owner.query(insertSql, [ID.d1, student, category, startsOn, USERS.supt1[0]]).then(r => r.rows[0].id);

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    owner = new pg.Client(db.ownerUrl); await owner.connect();
    await admin.query("UPDATE schools SET timezone=$1 WHERE id=$2", [ZONE, ID.s1]);
    for (const [userId, subject, role, districtId, schoolId] of Object.values(CUSTOM)) {
      await admin.query("INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES($1, $2, $3, $3, $4)", [userId, idp.issuer, subject, `${subject}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES($1, $2, $3, $4, true)", [userId, districtId, schoolId, role]);
    }
    await admin.query(`INSERT INTO students(id, district_id, school_id, local_student_number, display_name, grade_level, records_deleted_at)
      VALUES($1, $2, $3, 'S1-ELIG-DEL', 'Deleted E', '3', now())`, [DELETED, ID.d1, ID.s1]);
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["ls1", "chief", "itAdmin", "p1", "p2", "vp1", "t1", "pa", "pu", "supt1", "supt2"]) {
      const subject = CUSTOM[name]?.[1] ?? name;
      sessions[name] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
      assert.ok(sessions[name].cookie, `session for ${name}`);
    }
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [CUSTOM.itOff[0]]);
    today = dayIn(ZONE);
  });
  // Audit events are append-only, so tests that check them look only at rows written since they started.
  afterEach(async () => { await owner.query("DELETE FROM meal_eligibility"); });
  after(async () => {
    await server?.stop(); await runtime?.end(); await owner?.end(); await admin?.end(); await idp?.close(); await db?.drop?.();
  });

  it("no record reads as paid; the district sets a category from the school's day, changes keep history, audits carry no category", async () => {
    assert.ok(ZONE, "one of the two zones always differs from UTC");
    const since = (await admin.query("SELECT clock_timestamp() AS t")).rows[0].t;
    assert.deepEqual(expect(await read("supt1", ID.alice), 200), { studentId: ID.alice, category: "paid", recorded: false, startsOn: null, history: [] });
    const free = expect(await set("supt1", ID.alice, { category: "free" }), 200);
    assert.deepEqual([free.category, free.recorded, free.changed, free.startsOn.slice(0, 10)], ["free", true, true, today], "the school's date, not UTC's");
    assert.equal(expect(await set("supt1", ID.alice, { category: "free" }), 200).changed, false);
    assert.equal(expect(await set("itAdmin", ID.alice, { category: "reduced" }), 200).changed, true);
    const now = expect(await read("p1", ID.alice), 200);
    assert.deepEqual([now.category, now.recorded], ["reduced", true]);
    assert.deepEqual(now.history.map(h => [h.category, h.startsOn.slice(0, 10), h.endedOn?.slice(0, 10) ?? null]), [["reduced", today, null], ["free", today, today]]);
    assert.deepEqual(now.history.map(h => h.recordedBy), [CUSTOM.itAdmin[0], USERS.supt1[0]]);
    assert.equal(now.history[1].endedBy, CUSTOM.itAdmin[0]);
    // "paid" with no record is a no-op; "paid" after a record is a change.
    assert.equal(expect(await set("supt1", ID.bob, { category: "paid" }), 200).changed, false);
    assert.equal(expect(await set("supt1", ID.alice, { category: "paid" }), 200).changed, true);
    const audits = (await admin.query("SELECT action, resource_id, detail FROM audit_events WHERE resource_type='meal_eligibility' AND occurred_at >= $1 ORDER BY occurred_at", [since])).rows;
    assert.deepEqual(audits.map(a => [a.action, a.detail]), [["read", "periods=0"], ["set", "ended=0"], ["set", "ended=1"], ["read", "periods=2"], ["set", "ended=1"]]);
    assert.ok(audits.every(a => a.resource_id === ID.alice && !/free|reduced|paid/i.test(a.detail)), "no category in the audit log");
  });

  it("readers: the district, and the principal or vice principal of the learner's school; nobody else", async () => {
    await ownerRow(ID.alice, "free");
    for (const name of ["supt1", "itAdmin", "p1", "vp1"]) assert.equal(expect(await read(name, ID.alice), 200).category, "free", name);
    expect(await read("p2", ID.alice), 404, "learner_not_found");
    assert.equal(expect(await read("p2", ID.carol), 200).category, "paid");
    expect(await read("supt2", ID.alice), 404, "learner_not_found");
    for (const name of ["t1", "pa", "pu", "ls1", "chief"]) expect(await read(name, ID.alice), 403, "forbidden");
    expect(await read("supt1", DELETED), 404, "learner_not_found");
    expect(await read("supt1", "nope"), 400, "invalid_student_id");
  });

  it("writers: the district only; bad bodies are 400, never 500", async () => {
    for (const name of ["p1", "vp1", "t1", "pa", "pu", "ls1", "chief"]) expect(await set(name, ID.alice, { category: "free" }), 403, "forbidden");
    expect(await set("supt2", ID.alice, { category: "free" }), 404, "learner_not_found");
    expect(await set("supt1", DELETED, { category: "free" }), 404, "learner_not_found");
    for (const body of [{}, { category: "FREE" }, { category: null }, { category: "free", startsOn: "2026-01-01" }, ["free"], { category: 1 }])
      expect(await set("supt1", ID.alice, body), 400, "invalid_eligibility");
    expect(await set("supt1", "nope", { category: "free" }), 400, "invalid_student_id");
    const noCsrf = await api("supt1")("PUT", PATH(ID.alice), { category: "free" }, false);
    assert.equal(noCsrf.status, 403);
    assert.equal((await owner.query("SELECT count(*)::int AS n FROM meal_eligibility")).rows[0].n, 0, "nothing was written");
  });

  it("direct SQL as the runtime role: row policies and the guard hold the same rules", async () => {
    const rowId = await ownerRow(ID.alice, "free");
    // Reads: the district and the learner's principal; nobody else, nor another district.
    for (const name of ["supt1", "itAdmin", "p1", "vp1"])
      assert.equal((await asRuntime(name, "SELECT 1 FROM meal_eligibility")).rowCount, 1, name);
    for (const name of ["p2", "t1", "pa", "pu", "ls1", "chief", "supt2", "itOff"])
      assert.equal((await asRuntime(name, "SELECT 1 FROM meal_eligibility")).rowCount, 0, name);
    // Inserts: a district manager, as themselves, starting on the school's day, one current row per learner.
    const ins = (student, category, startsOn, by) => [insertSql, [ID.d1, student, category, startsOn, by]];
    for (const name of ["p1", "vp1", "t1", "ls1", "chief", "itOff"])
      await rejects(name, ...ins(ID.bob, "free", today, actor(name).userId), ["42501", "23514"]);
    await rejects("supt1", ...ins(ID.bob, "free", shift(today, -1), USERS.supt1[0]), "23514");
    await rejects("supt1", ...ins(ID.bob, "free", today, USERS.supt1b[0]), ["23514", "42501"]);
    await rejects("supt1", ...ins(DELETED, "free", today, USERS.supt1[0]), "23514");
    await rejects("supt1", ...ins(ID.alice, "reduced", today, USERS.supt1[0]), "23505");
    await rejects("supt1", ...ins(ID.bob, "half", today, USERS.supt1[0]), "23514");
    assert.equal((await asRuntime("supt1", ...ins(ID.bob, "reduced", today, USERS.supt1[0]))).rowCount, 1);
    // Updates: only ending, as yourself, once; nothing else changes and nothing is deleted.
    await rejects("supt1", "UPDATE meal_eligibility SET category='paid' WHERE id=$1", [rowId], "42501");
    await rejects("supt1", "UPDATE meal_eligibility SET starts_on=starts_on-1 WHERE id=$1", [rowId], "42501");
    await rejects("supt1", "UPDATE meal_eligibility SET ended_by=$2 WHERE id=$1", [rowId, USERS.supt1b[0]], ["23514", "42501"]);
    await rejects("supt1", "DELETE FROM meal_eligibility WHERE id=$1", [rowId], "42501");
    for (const name of ["p1", "vp1", "t1", "itOff"])
      assert.equal((await asRuntime(name, "UPDATE meal_eligibility SET ended_by=$2 WHERE id=$1", [rowId, actor(name).userId])).rowCount, 0, name);
    const ended = (await asRuntime("supt1", "UPDATE meal_eligibility SET ended_by=$2 WHERE id=$1 RETURNING ended_on::text AS d", [rowId, USERS.supt1[0]])).rows[0];
    assert.equal(ended.d, today, "the guard sets the end to the school's day");
    await owner.query("UPDATE meal_eligibility SET ended_on=$2, ended_by=$3 WHERE id=$1", [rowId, today, USERS.supt1[0]]);
    await rejects("supt1", "UPDATE meal_eligibility SET ended_by=$2 WHERE id=$1", [rowId, USERS.supt1[0]], "23514");
    // The helpers answer only the people they describe.
    const helper = async (name, sql, params = []) => (await asRuntime(name, sql, params)).rows[0].ok;
    assert.equal(await helper("supt1", "SELECT eduos_meal_eligibility_manager() AS ok"), true);
    for (const name of ["p1", "ls1", "chief", "itOff"]) assert.equal(await helper(name, "SELECT eduos_meal_eligibility_manager() AS ok"), false, name);
    assert.equal(await helper("p1", "SELECT eduos_meal_eligibility_reader($1) AS ok", [ID.alice]), true);
    for (const [name, student] of [["p1", ID.carol], ["p2", ID.alice], ["t1", ID.alice], ["p1", DELETED]])
      assert.equal(await helper(name, "SELECT eduos_meal_eligibility_reader($1) AS ok", [student]), false, `${name} ${student}`);
  });

  it("learner record deletion takes the category with it", async () => {
    await ownerRow(ID.bob, "reduced");
    await owner.query("SELECT eduos_purge_rows($1, eduos_purge_kept_tables(false))", [ID.bob]);
    assert.equal((await owner.query("SELECT count(*)::int AS n FROM meal_eligibility WHERE student_id=$1", [ID.bob])).rows[0].n, 0);
  });
});
