// OPS-09 slice 1: meal service at the line (db/228, src/meal-service-routes.js).
// The API and the database each hold the rules: lunch staff at their own
// school, on the school's own day, one served meal per learner per service
// per day, void (never delete or edit) with a reason, readers by role.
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
  ls1: ["a0000000-0000-4000-8000-000000000061", "lunch-s1", "lunch_staff", ID.d1, ID.s1],
  ls1b: ["a0000000-0000-4000-8000-000000000062", "lunch-s1-second", "lunch_staff", ID.d1, ID.s1],
  ls2: ["a0000000-0000-4000-8000-000000000063", "lunch-s2", "lunch_staff", ID.d1, ID.s2],
  lsD2: ["a0000000-0000-4000-8000-000000000064", "lunch-d2", "lunch_staff", ID.d2, ID.sd2],
  lsGone: ["a0000000-0000-4000-8000-000000000065", "lunch-disabled-user", "lunch_staff", ID.d1, ID.s1],
  lsOff: ["a0000000-0000-4000-8000-000000000066", "lunch-disabled-membership", "lunch_staff", ID.d1, ID.s1],
  chief: ["a0000000-0000-4000-8000-000000000067", "meal-chief", "chief_of_staff", ID.d1, null],
  itAdmin: ["a0000000-0000-4000-8000-000000000068", "meal-it-admin", "it_admin", ID.d1, null],
  limiter: ["a0000000-0000-4000-8000-000000000069", "meal-limiter", "lunch_staff", ID.d1, ID.s1]
};
const DELETED = "b0000000-0000-4000-8000-0000000000e1";

describe("OPS-09 meal service at the line", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, admin, owner, runtime, today;
  const sessions = {};
  const api = name => async (method, path, body, csrf = true) => {
    const r = await fetch(`${server.base}${path}`, {
      method,
      headers: {
        cookie: sessions[name].cookie,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(csrf ? { "x-csrf-token": sessions[name].csrf } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await r.text();
    let parsed; try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
    return { status: r.status, body: parsed };
  };
  const get = (name, path) => api(name)("GET", path, undefined, false);
  const serve = (name, body) => api(name)("POST", "/api/meal-service/meals", body);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.deepEqual(r.body, { error });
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
  const useRuntime = async (name, fn, ctx = {}) => {
    const a = { ...actor(name), ...ctx };
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role',$3,true),
          set_config('app.membership_role',$4,true), set_config('app.school_id',$5,true)`,
        [a.districtId, a.userId, a.role, a.membershipRole, a.schoolId ?? ""]);
      const result = await fn();
      await runtime.query("COMMIT");
      return result;
    } catch (e) { await runtime.query("ROLLBACK"); throw e; }
  };
  const expectSqlReject = (name, sql, params, codes, ctx) => useRuntime(name, async () => {
    await runtime.query("SAVEPOINT rejected");
    await assert.rejects(runtime.query(sql, params), e => [codes].flat().includes(e.code), `${name}: ${sql}`);
    await runtime.query("ROLLBACK TO SAVEPOINT rejected");
  }, ctx);
  const asOwner = (sql, params) => owner.query(sql, params);
  const insertSql = `INSERT INTO meal_service_records(district_id, school_id, student_id, service_date, meal_service, served_by)
    VALUES($1, $2, $3, $4, $5, $6) RETURNING id`;
  const ownerMeal = async (date, service = "lunch", student = ID.alice) => (await asOwner(insertSql, [ID.d1, ID.s1, student, date, service, CUSTOM.ls1[0]])).rows[0].id;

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
      await admin.query("INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES($1, $2, $3, $3, $4)",
        [userId, idp.issuer, subject, `${subject}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES($1, $2, $3, $4, true)",
        [userId, districtId, schoolId, role]);
    }
    await admin.query(`INSERT INTO students(id, district_id, school_id, local_student_number, display_name, grade_level, records_deleted_at)
      VALUES($1, $2, $3, 'S1-DEL', 'Deleted D', '3', now())`, [DELETED, ID.d1, ID.s1]);
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["ls1", "ls1b", "ls2", "lsD2", "lsOff", "chief", "itAdmin", "limiter", "p1", "vp1", "t1", "pa", "pu", "supt1", "supt2"]) {
      const subject = CUSTOM[name]?.[1] ?? name;
      sessions[name] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
      assert.ok(sessions[name].cookie, `session for ${name}`);
    }
    // Disabled after sign-in: the session alone must not be enough.
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [CUSTOM.lsOff[0]]);
    await admin.query("UPDATE users SET status='disabled' WHERE id=$1", [CUSTOM.lsGone[0]]);
    today = dayIn(ZONE);
  });
  afterEach(async () => { await admin.query("DELETE FROM meal_service_records"); });
  after(async () => {
    await server?.stop(); await runtime?.end(); await owner?.end(); await admin?.end(); await idp?.close(); await db?.drop?.();
  });

  it("searches only the lunch worker's school and audits without search terms", async () => {
    const path = "/api/meal-service/learners?q=";
    const alice = [{ id: ID.alice, displayName: "Alice A", localStudentNumber: "S1-A" }];
    for (const q of ["aLiCe", "S1-A"]) assert.deepEqual(expect(await get("ls1", path + q), 200), alice);
    assert.deepEqual(expect(await get("ls1", path + "S1-DEL"), 200), []);
    for (const name of ["ls2", "lsD2"]) assert.deepEqual(expect(await get(name, path + "Alice"), 200), []);
    for (const name of ["p1", "supt1", "itAdmin", "t1", "pa"]) expect(await get(name, path + "Alice"), 403, "forbidden");
    expect(await get("ls1", path), 400, "invalid_search");
    const log = await admin.query("SELECT detail FROM audit_events WHERE resource_type='meal_service_learners' ORDER BY occurred_at");
    assert.deepEqual(log.rows.map(r => r.detail), ["count=1", "count=1", "count=0", "count=0", "count=0"]);
  });

  it("serves on the school's own day, one per learner per service, and audits ids only", async () => {
    assert.ok(ZONE, "one of the two zones always differs from UTC");
    const meal = expect(await serve("ls1", { service: "lunch", studentId: ID.alice }), 201);
    assert.deepEqual(Object.keys(meal).sort(), ["displayName", "id", "schoolId", "servedAt", "servedBy", "service", "serviceDate", "status", "studentId"],
      "no void keys on a served meal");
    assert.deepEqual([meal.serviceDate.slice(0, 10), meal.status, meal.servedBy, meal.schoolId], [today, "served", CUSTOM.ls1[0], ID.s1]);
    const stored = (await admin.query("SELECT service_date::text AS d FROM meal_service_records WHERE id=$1", [meal.id])).rows[0].d;
    assert.equal(stored, today, "the school's date, not UTC's");
    expect(await serve("ls1", { service: "lunch", studentId: ID.alice }), 409, "already_served");
    expect(await serve("ls1b", { service: "lunch", localStudentNumber: " S1-A " }), 409, "already_served");
    const breakfast = expect(await serve("ls1b", { service: "breakfast", localStudentNumber: "S1-A" }), 201);
    assert.equal(breakfast.studentId, ID.alice);
    const audits = (await admin.query("SELECT action, detail, resource_id FROM audit_events WHERE resource_type='meal_service_records' ORDER BY occurred_at")).rows;
    assert.deepEqual(audits.map(a => [a.action, a.detail]), [["serve", null], ["serve", null]]);
    assert.deepEqual(audits.map(a => a.resource_id), [meal.id, breakfast.id]);
  });

  it("refuses bad bodies, other learners and other roles", async () => {
    for (const body of [
      {}, { service: "lunch" }, { service: "dinner", studentId: ID.alice }, { service: "lunch", studentId: ID.alice, localStudentNumber: "S1-A" },
      { service: "lunch", studentId: null }, { service: "lunch", studentId: "nope" }, { service: "lunch", localStudentNumber: 12 },
      { service: "lunch", localStudentNumber: "  " }, { service: "lunch", studentId: ID.alice, price: 3 }, [ID.alice]
    ]) assert.equal((await serve("ls1", body)).status, 400, JSON.stringify(body));
    for (const student of [ID.carol, ID.xavier, DELETED]) expect(await serve("ls1", { service: "lunch", studentId: student }), 404, "learner_not_found");
    expect(await serve("ls1", { service: "lunch", localStudentNumber: "S1-DEL" }), 404, "learner_not_found");
    for (const name of ["t1", "pa", "pu", "p1", "vp1", "supt1", "itAdmin", "chief"]) expect(await serve(name, { service: "lunch", studentId: ID.alice }), 403);
    assert.ok([401, 403].includes((await serve("lsOff", { service: "lunch", studentId: ID.alice })).status), "a disabled membership");
    assert.equal((await api("ls1")("POST", "/api/meal-service/meals", { service: "lunch", studentId: ID.alice }, false)).status, 403, "CSRF");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM meal_service_records")).rows[0].n, 0);
  });

  it("voids with a reason on the school day only, once, at the same school; then the learner can be served again", async () => {
    const meal = expect(await serve("ls1", { service: "lunch", studentId: ID.bob }), 201);
    const voidIt = (name, id, body) => api(name)("POST", `/api/meal-service/meals/${id}/void`, body);
    for (const body of [{}, { reason: "spilled" }, { reason: "other", note: "x" }, { reason: null }]) expect(await voidIt("ls1b", meal.id, body), 400);
    expect(await voidIt("ls1", "not-a-uuid", { reason: "other" }), 400);
    expect(await voidIt("ls2", meal.id, { reason: "duplicate" }), 404, "meal_not_found");
    expect(await voidIt("p1", meal.id, { reason: "duplicate" }), 403, "forbidden");
    const voided = expect(await voidIt("ls1b", meal.id, { reason: "wrong_learner" }), 200);
    assert.deepEqual([voided.status, voided.voidedBy, voided.voidReason], ["voided", CUSTOM.ls1b[0], "wrong_learner"]);
    // OPS-09 privacy rule: the register never shows eligibility or prices (OPS-10's data).
    assert.deepEqual(Object.keys(voided).sort(), ["id", "schoolId", "servedAt", "servedBy", "service", "serviceDate",
      "status", "studentId", "voidReason", "voidedAt", "voidedBy"]);
    assert.ok(Date.parse(voided.voidedAt) >= Date.parse(voided.servedAt));
    expect(await voidIt("ls1", meal.id, { reason: "duplicate" }), 409, "already_voided");
    expect(await serve("ls1", { service: "lunch", studentId: ID.bob }), 201);
    const old = await ownerMeal(shift(today, -1));
    expect(await voidIt("ls1", old, { reason: "duplicate" }), 409, "not_school_day");
    const audits = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='meal_service_records' AND action='void'")).rows;
    assert.deepEqual(audits, [{ detail: null }]);
  });

  it("lets lunch staff and principals read their school, district leads a named school, and nobody else", async () => {
    expect(await serve("ls1", { service: "lunch", studentId: ID.alice }), 201);
    expect(await serve("ls1", { service: "snack", studentId: ID.bob }), 201);
    const yesterday = await ownerMeal(shift(today, -1), "breakfast");
    await asOwner("UPDATE meal_service_records SET status='voided', voided_by=$2, voided_at=now(), void_reason='other' WHERE id=$1", [yesterday, CUSTOM.ls1[0]]);
    for (const name of ["ls1", "ls1b", "p1", "vp1"]) {
      assert.equal(expect(await get(name, "/api/meal-service/meals"), 200).length, 2, name);
    }
    assert.equal(expect(await get("ls1", "/api/meal-service/meals?service=snack"), 200).length, 1);
    const [entry] = expect(await get("ls1", "/api/meal-service/meals?service=lunch"), 200);
    assert.deepEqual([entry.displayName, entry.localStudentNumber], ["Alice A", "S1-A"]);
    assert.equal(expect(await get("p1", "/api/meal-service/meals"), 200)[0].displayName, undefined);
    const past = expect(await get("ls1", `/api/meal-service/meals?date=${shift(today, -1)}`), 200);
    assert.equal(past[0].displayName, undefined);
    assert.doesNotMatch(JSON.stringify(past), /eligib|free|reduced|price|amount|balance/i, "no eligibility or money on the register");
    assert.deepEqual(past.map(m => [m.id, m.status, m.voidReason]), [[yesterday, "voided", "other"]]);
    for (const name of ["supt1", "itAdmin"]) {
      assert.equal(expect(await get(name, `/api/meal-service/meals?schoolId=${ID.s1}`), 200).length, 2, name);
      expect(await get(name, "/api/meal-service/meals"), 400, "school_id_required");
    }
    assert.deepEqual(expect(await get("supt2", `/api/meal-service/meals?schoolId=${ID.s1}`), 200), [], "another district");
    assert.deepEqual(expect(await get("ls2", "/api/meal-service/meals"), 200), []);
    expect(await get("ls2", `/api/meal-service/meals?schoolId=${ID.s1}`), 403, "forbidden");
    expect(await get("p1", `/api/meal-service/meals?schoolId=${ID.s2}`), 403, "forbidden");
    for (const name of ["t1", "pa", "pu", "chief"]) {
      expect(await get(name, "/api/meal-service/meals"), 403, "forbidden");
      expect(await get(name, "/api/meal-service/counts"), 403, "forbidden");
    }
    for (const q of ["date=2026-02-30", "date=tomorrow", "date=2026-1-05", "service=dinner", "schoolId=nope"]) {
      assert.equal((await get("ls1", `/api/meal-service/meals?${q}`)).status, 400, q);
    }
    assert.equal((await get("ls1", "/api/meal-service/counts?date=2026-13-01")).status, 400);

    assert.deepEqual(expect(await get("ls1", "/api/meal-service/counts"), 200), [
      { schoolId: ID.s1, service: "lunch", served: 1, voided: 0 }, { schoolId: ID.s1, service: "snack", served: 1, voided: 0 }]);
    assert.deepEqual(expect(await get("p1", `/api/meal-service/counts?date=${shift(today, -1)}`), 200), [
      { schoolId: ID.s1, service: "breakfast", served: 0, voided: 1 }]);
    expect(await get("supt1", "/api/meal-service/counts"), 400, "date_required");
    assert.equal(expect(await get("supt1", `/api/meal-service/counts?date=${today}`), 200).length, 2, "district-wide on a date");
    assert.equal(expect(await get("supt1", `/api/meal-service/counts?schoolId=${ID.s1}`), 200).length, 2);
    assert.deepEqual(expect(await get("supt2", `/api/meal-service/counts?date=${today}`), 200), []);
  });

  it("holds in the database for the runtime role: who, where, when, once, and no edits or deletes", async () => {
    const row = (name, overrides = {}) => {
      const a = actor(name);
      const v = { district: ID.d1, school: ID.s1, student: ID.alice, date: today, service: "lunch", by: a.userId, ...overrides };
      return [v.district, v.school, v.student, v.date, v.service, v.by];
    };
    // Policy: only an active lunch_staff membership at the school, signed in as itself.
    for (const name of ["t1", "p1", "vp1", "supt1"]) await expectSqlReject(name, insertSql, row(name), "42501");
    await expectSqlReject("lsGone", insertSql, row("lsGone"), "42501");
    await expectSqlReject("lsOff", insertSql, row("lsOff"), "42501");
    await expectSqlReject("t1", insertSql, row("t1"), "42501", { role: "lunch_staff" }); // a role claim without the membership
    await expectSqlReject("ls1", insertSql, row("ls1"), ["42501", "23514"], { schoolId: ID.s2 }); // context at another school
    await expectSqlReject("ls2", insertSql, row("ls2"), ["42501", "23514"]);
    await expectSqlReject("lsD2", insertSql, row("lsD2"), ["42501", "23514"]);
    // Trigger: the requester, today, a live learner at the school.
    await expectSqlReject("ls1", insertSql, row("ls1", { by: CUSTOM.ls1b[0] }), "23514");
    await expectSqlReject("ls1", insertSql, row("ls1", { date: shift(today, -1) }), "23514");
    await expectSqlReject("ls1", insertSql, row("ls1", { date: shift(today, 1) }), "23514");
    await expectSqlReject("ls1", insertSql, row("ls1", { student: DELETED }), "23514");
    await expectSqlReject("ls1", `INSERT INTO meal_service_records(district_id, school_id, student_id, service_date, meal_service, served_by, status, voided_by, voided_at, void_reason)
      VALUES($1, $2, $3, $4, 'lunch', $5, 'voided', $5, now(), 'other')`, [ID.d1, ID.s1, ID.alice, today, CUSTOM.ls1[0]], "23514");
    // Once per learner, service and day.
    const id = await useRuntime("ls1", async () => (await runtime.query(insertSql, row("ls1"))).rows[0].id);
    await expectSqlReject("ls1b", insertSql, row("ls1b"), "23505");
    // Reads.
    for (const name of ["t1", "pa", "pu", "chief", "ls2", "supt2"]) {
      assert.equal(await useRuntime(name, async () => (await runtime.query("SELECT id FROM meal_service_records")).rowCount), 0, name);
    }
    assert.equal(await useRuntime("ls1b", async () => (await runtime.query("SELECT id FROM meal_service_records")).rowCount), 1);
    // Updates: void only, by oneself, with a reason; no other column; no delete.
    await expectSqlReject("ls1", "UPDATE meal_service_records SET service_date=service_date-1 WHERE id=$1", [id], "42501");
    await expectSqlReject("ls1", "UPDATE meal_service_records SET served_by=$2 WHERE id=$1", [id, CUSTOM.ls1b[0]], "42501");
    await expectSqlReject("ls1", "DELETE FROM meal_service_records WHERE id=$1", [id], "42501");
    await expectSqlReject("ls1", "UPDATE meal_service_records SET status='voided', voided_by=$2, void_reason='other' WHERE id=$1", [id, CUSTOM.ls1b[0]], ["42501", "23514"]);
    await expectSqlReject("ls1", "UPDATE meal_service_records SET status='voided', voided_by=$2 WHERE id=$1", [id, CUSTOM.ls1[0]], "23514");
    for (const name of ["p1", "ls2", "t1"]) {
      const n = await useRuntime(name, async () => (await runtime.query(
        "UPDATE meal_service_records SET status='voided', voided_by=$2, void_reason='other' WHERE id=$1", [id, actor(name).userId])).rowCount);
      assert.equal(n, 0, `${name} can't void`);
    }
    await useRuntime("ls1", () => runtime.query("UPDATE meal_service_records SET status='voided', voided_by=$2, void_reason='duplicate' WHERE id=$1", [id, CUSTOM.ls1[0]]));
    await expectSqlReject("ls1", "UPDATE meal_service_records SET status='served', voided_by=NULL, void_reason=NULL WHERE id=$1", [id], "23514");
    const old = await ownerMeal(shift(today, -1), "snack");
    await expectSqlReject("ls1", "UPDATE meal_service_records SET status='voided', voided_by=$2, void_reason='other' WHERE id=$1", [old, CUSTOM.ls1[0]], "23514");
  });

  it("rate-limits per account (an isolated actor)", async () => {
    for (let i = 0; i < 120; i++) assert.equal((await get("limiter", "/api/meal-service/counts")).status, 200, `request ${i + 1}`);
    assert.equal((await get("limiter", "/api/meal-service/counts")).status, 429);
    assert.equal((await get("ls1", "/api/meal-service/counts")).status, 200, "another account keeps its own budget");
  });
});
