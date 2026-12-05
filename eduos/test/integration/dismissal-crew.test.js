// SAFE-07 / TRN-08: the school's dismissal and transport crew (db/227,
// src/dismissal-crew-routes.js). A principal names SROs, counselors and
// secretaries; being named (not the role) opens the learner lookup, the
// pick-up desk, bus boarding and reunification at that school. Each is
// checked in the API and in the database, against real PostgreSQL as the
// runtime role, with who must not get in.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login } from "./harness.js";
import { newPassCode, normalizePassCode, hashPassCode } from "../../src/safety-model.js";

const CUSTOM = {
  sro1: ["a0000000-0000-4000-8000-000000000071", "crew-sro-s1", "sro", ID.d1, ID.s1],
  co1: ["a0000000-0000-4000-8000-000000000072", "crew-counselor-s1", "counselor", ID.d1, ID.s1],
  sec1: ["a0000000-0000-4000-8000-000000000073", "crew-secretary-s1", "school_secretary", ID.d1, ID.s1],
  sroOff: ["a0000000-0000-4000-8000-000000000074", "sro-not-named", "sro", ID.d1, ID.s1],
  coGone: ["a0000000-0000-4000-8000-000000000075", "counselor-removed", "counselor", ID.d1, ID.s1],
  sro2: ["a0000000-0000-4000-8000-000000000076", "crew-sro-s2", "sro", ID.d1, ID.s2],
  nurse1: ["a0000000-0000-4000-8000-000000000077", "nurse-s1", "nurse", ID.d1, ID.s1],
  lunch1: ["a0000000-0000-4000-8000-000000000078", "lunch-s1", "lunch_staff", ID.d1, ID.s1],
  secNew: ["a0000000-0000-4000-8000-000000000079", "secretary-to-name", "school_secretary", ID.d1, ID.s1],
  chief: ["a0000000-0000-4000-8000-00000000007a", "crew-chief", "chief_of_staff", ID.d1, null],
  driver: ["a0000000-0000-4000-8000-00000000007b", "crew-bus-driver", "driver", ID.d1, ID.s1],
  limiter: ["a0000000-0000-4000-8000-00000000007c", "crew-limiter", "school_secretary", ID.d1, ID.s1]
};
const ROUTE = "a2000000-0000-4000-8000-0000000000c1", STOP = "a3000000-0000-4000-8000-0000000000c1";

describe("SAFE-07 / TRN-08 dismissal and transport crew", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, admin, owner, runtime;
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
      return await fn();
    } finally { await runtime.query("ROLLBACK"); }
  };
  const sqlValue = (name, sql, params, ctx) => useRuntime(name, async () => Object.values((await runtime.query(sql, params)).rows[0])[0], ctx);
  const sqlCount = (name, sql, params, ctx) => useRuntime(name, async () => (await runtime.query(sql, params)).rowCount, ctx);
  const expectSqlReject = (name, sql, params, codes, ctx) => useRuntime(name, async () => {
    await assert.rejects(runtime.query(sql, params), e => [codes].flat().includes(e.code), `${name}: ${sql}`);
  }, ctx);
  const name = (n, role = CUSTOM[n][2], by = USERS.p1[0], school = CUSTOM[n][4]) => owner.query(
    `INSERT INTO school_dismissal_crew(district_id, school_id, user_id, role, added_by) VALUES($1, $2, $3, $4, $5) RETURNING id`,
    [ID.d1, school, CUSTOM[n][0], role, by]).then(r => r.rows[0].id);
  const asP1 = async (sql, params) => {
    await admin.query("BEGIN");
    try {
      await admin.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role','principal',true),
          set_config('app.membership_role','principal',true), set_config('app.school_id',$3,true)`, [ID.d1, USERS.p1[0], ID.s1]);
      const r = await admin.query(sql, params);
      await admin.query("COMMIT");
      return r;
    } catch (e) { await admin.query("ROLLBACK"); throw e; }
  };
  const crewInsert = `INSERT INTO school_dismissal_crew(district_id, school_id, user_id, role, added_by) VALUES($1, $2, $3, $4, $5)`;
  const pass = async (studentId, adultName) => {
    const adult = (await asP1(`INSERT INTO pickup_adults(district_id, school_id, student_id, full_name, relationship, kind, status, requested_by, decided_at)
        VALUES($1, $2, $3, $4, 'Aunt', 'authorized', 'approved', $5, now()) RETURNING id`, [ID.d1, ID.s1, studentId, adultName, USERS.p1[0]])).rows[0].id;
    const code = newPassCode(), norm = normalizePassCode(code);
    await asP1(`INSERT INTO pickup_tags(district_id, school_id, adult_id, code_hash, code_hint, issued_by, expires_at)
        VALUES($1, $2, $3, $4, $5, $6, now() + interval '1 day')`, [ID.d1, ID.s1, adult, hashPassCode(norm), norm.slice(-2), USERS.p1[0]]);
    return { code, hash: hashPassCode(norm), adultId: adult };
  };

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    owner = new pg.Client(db.ownerUrl); await owner.connect();
    for (const [userId, subject, role, districtId, schoolId] of Object.values(CUSTOM)) {
      await admin.query("INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES($1, $2, $3, $3, $4)",
        [userId, idp.issuer, subject, `${subject}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES($1, $2, $3, $4, true)",
        [userId, districtId, schoolId, role]);
    }
    for (const n of ["sro1", "co1", "sec1", "limiter"]) await name(n);
    await name("sro2", "sro", USERS.p2[0]);
    const gone = await name("coGone");
    await owner.query("UPDATE school_dismissal_crew SET removed_by=$2, removed_at=now(), removal_reason='Changed duties' WHERE id=$1", [gone, USERS.p1[0]]);
    await admin.query(`INSERT INTO transport_routes(id, district_id, school_id, name, bus_label, direction, driver_user_id, created_by)
        VALUES($1, $2, $3, 'Crew route', 'Bus 9', 'pm', $4, $5)`, [ROUTE, ID.d1, ID.s1, CUSTOM.driver[0], USERS.p1[0]]);
    await admin.query("INSERT INTO transport_stops(id, district_id, school_id, route_id, seq, name, is_school) VALUES($1, $2, $3, $4, 1, 'School', true)",
      [STOP, ID.d1, ID.s1, ROUTE]);
    await admin.query(`INSERT INTO transport_rider_assignments(district_id, school_id, route_id, stop_id, student_id, created_by)
        VALUES($1, $2, $3, $4, $5, $6), ($1, $2, $3, $4, $7, $6)`, [ID.d1, ID.s1, ROUTE, STOP, ID.alice, USERS.p1[0], ID.bob]);
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of [...Object.keys(CUSTOM), "p1", "vp1", "p2", "t1", "pa", "supt1"]) {
      const subject = CUSTOM[n]?.[1] ?? n;
      sessions[n] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
      assert.ok(sessions[n].cookie, `session for ${n}`);
    }
  });
  afterEach(async () => {
    await owner.query("DELETE FROM school_dismissal_crew WHERE user_id=$1", [CUSTOM.secNew[0]]);
    // The pick-up and incident logs are append-only: retire what a test made instead of deleting it.
    await admin.query("UPDATE pickup_tags SET revoked_at=now() WHERE revoked_at IS NULL");
    await admin.query("UPDATE pickup_adults SET status='revoked' WHERE status<>'revoked'");
    await admin.query("UPDATE safety_incidents SET status='closed', closed_by=initiated_by, closed_at=now() WHERE status NOT IN ('closed','cancelled')");
  });
  after(async () => {
    await server?.stop(); await runtime?.end(); await owner?.end(); await admin?.end(); await idp?.close(); await db?.drop?.();
  });

  it("a principal or vice principal names and removes crew; nobody else can", async () => {
    const list = expect(await get("p1", "/api/dismissal-crew"), 200);
    assert.deepEqual(list.crew.map(c => c.userId).sort(), [CUSTOM.co1[0], CUSTOM.limiter[0], CUSTOM.sec1[0], CUSTOM.sro1[0]].sort());
    assert.ok(list.crew.every(c => !("removedAt" in c)), "removed people are not listed and null keys are omitted");
    const eligible = list.eligible.map(e => e.userId);
    assert.ok(eligible.includes(CUSTOM.secNew[0]) && eligible.includes(CUSTOM.sroOff[0]));
    assert.ok(!eligible.includes(CUSTOM.nurse1[0]) && !eligible.includes(CUSTOM.lunch1[0]) && !eligible.includes(CUSTOM.sro2[0]));

    const added = expect(await api("vp1")("POST", "/api/dismissal-crew", { userId: CUSTOM.secNew[0], role: "school_secretary" }), 201);
    assert.deepEqual([added.userId, added.role, added.addedBy], [CUSTOM.secNew[0], "school_secretary", USERS.vp1[0]]);
    expect(await api("p1")("POST", "/api/dismissal-crew", { userId: CUSTOM.secNew[0], role: "school_secretary" }), 409, "already_on_crew");
    assert.equal(expect(await get("secNew", "/api/dismissal-crew/me"), 200).onCrew, true, "named");
    for (const [userId, role] of [[CUSTOM.nurse1[0], "counselor"], [CUSTOM.secNew[0], "sro"], [CUSTOM.sro2[0], "sro"], [USERS.t1[0], "counselor"]]) {
      expect(await api("p1")("POST", "/api/dismissal-crew", { userId, role }), 409, "not_eligible");
    }
    for (const body of [{}, { userId: CUSTOM.sroOff[0] }, { userId: CUSTOM.sroOff[0], role: "nurse" }, { userId: "x", role: "sro" },
      { userId: CUSTOM.sroOff[0], role: "sro", schoolId: ID.s2 }, null]) {
      assert.equal((await api("p1")("POST", "/api/dismissal-crew", body)).status, 400, JSON.stringify(body));
    }
    for (const n of ["t1", "sro1", "sec1", "supt1", "pa", "chief", "nurse1"]) {
      assert.equal((await api(n)("POST", "/api/dismissal-crew", { userId: CUSTOM.sroOff[0], role: "sro" })).status, 403, n);
    }
    expect(await api("p2")("POST", `/api/dismissal-crew/${added.id}/remove`, { reason: "Not mine" }), 404, "not_found");
    for (const body of [{}, { reason: "  " }, { reason: "x".repeat(301) }, { reason: "ok", extra: 1 }]) {
      assert.equal((await api("p1")("POST", `/api/dismissal-crew/${added.id}/remove`, body)).status, 400, JSON.stringify(body));
    }
    const removed = expect(await api("p1")("POST", `/api/dismissal-crew/${added.id}/remove`, { reason: "Moved to the library" }), 200);
    assert.equal(removed.removedBy, USERS.p1[0]);
    expect(await api("p1")("POST", `/api/dismissal-crew/${added.id}/remove`, { reason: "Again" }), 409, "already_removed");
    assert.equal(expect(await get("secNew", "/api/dismissal-crew/me"), 200).onCrew, false, "removal takes effect at once");
    expect(await get("secNew", "/api/dismissal-crew/learners?q=Alice"), 403, "forbidden");

    assert.equal(expect(await get("supt1", `/api/dismissal-crew?schoolId=${ID.s1}`), 200).crew.length, 4);
    expect(await get("supt1", "/api/dismissal-crew"), 400, "school_id_required");
    expect(await get("p1", `/api/dismissal-crew?schoolId=${ID.s2}`), 403, "forbidden");
    for (const n of ["t1", "sro1", "pa", "chief"]) expect(await get(n, "/api/dismissal-crew"), 403, "forbidden");
    const audits = (await admin.query("SELECT action, detail FROM audit_events WHERE resource_type='school_dismissal_crew' ORDER BY occurred_at")).rows;
    assert.deepEqual(audits, [{ action: "add", detail: null }, { action: "remove", detail: null }]);
  });

  it("the crew table holds in the database: only the school's principal adds, only valid people, removal only, never deleted", async () => {
    const args = (by, user = CUSTOM.secNew[0], role = "school_secretary", school = ID.s1) => [ID.d1, school, user, role, by];
    for (const n of ["t1", "sro1", "supt1", "p2", "chief"]) await expectSqlReject(n, crewInsert, args(actor(n).userId), ["42501", "23514"]);
    await expectSqlReject("p1", crewInsert, args(USERS.vp1[0]), ["42501", "23514"]); // added_by is the caller
    await expectSqlReject("p1", crewInsert, args(USERS.p1[0], CUSTOM.nurse1[0], "counselor"), "23514");
    await expectSqlReject("p1", crewInsert, args(USERS.p1[0], CUSTOM.lunch1[0], "lunch_staff"), "23514");
    await expectSqlReject("p1", crewInsert, args(USERS.p1[0], CUSTOM.sro2[0], "sro", ID.s2), ["42501", "23514"]);
    await expectSqlReject("p1", crewInsert, args(USERS.p1[0], CUSTOM.sro2[0], "sro"), "23514"); // an SRO at another school
    await expectSqlReject("t1", crewInsert, args(USERS.t1[0]), ["42501", "23514"], { role: "principal" }); // a role claim without the membership
    await useRuntime("p1", () => runtime.query(crewInsert, args(USERS.p1[0])));
    const id = await name("secNew");
    await expectSqlReject("p1", "UPDATE school_dismissal_crew SET user_id=$2 WHERE id=$1", [id, CUSTOM.sroOff[0]], "42501");
    await expectSqlReject("p1", "UPDATE school_dismissal_crew SET removed_at=now() - interval '1 year' WHERE id=$1", [id], "42501");
    await expectSqlReject("p1", "DELETE FROM school_dismissal_crew WHERE id=$1", [id], "42501");
    await expectSqlReject("p1", "UPDATE school_dismissal_crew SET removed_by=$2, removal_reason='x' WHERE id=$1", [id, USERS.vp1[0]], ["42501", "23514"]);
    await expectSqlReject("p1", "UPDATE school_dismissal_crew SET removed_by=$2 WHERE id=$1", [id, USERS.p1[0]], "23514");
    for (const n of ["t1", "sro1", "p2"]) {
      assert.equal(await sqlCount(n, "UPDATE school_dismissal_crew SET removed_by=$2, removal_reason='x' WHERE id=$1", [id, actor(n).userId]), 0, n);
    }
    for (const n of ["t1", "pa", "chief", "p2", "sroOff"]) {
      assert.equal(await sqlCount(n, "SELECT id FROM school_dismissal_crew WHERE school_id=$1", [ID.s1]), 0, n);
    }
    assert.equal(await sqlCount("sro1", "SELECT id FROM school_dismissal_crew"), 1, "a crew member sees only their own row");
  });

  it("crew learner lookup: name, grade and number at their own school only", async () => {
    const found = expect(await get("sro1", "/api/dismissal-crew/learners?q=alice"), 200);
    assert.deepEqual(found, [{ id: ID.alice, displayName: "Alice A", localStudentNumber: "S1-A", grade: "3" }]);
    assert.deepEqual(expect(await get("sec1", "/api/dismissal-crew/learners?q=S1-B"), 200).map(s => s.id), [ID.bob]);
    assert.deepEqual(expect(await get("co1", "/api/dismissal-crew/learners?q=Carol"), 200), [], "another school's learner");
    assert.deepEqual(expect(await get("sro2", "/api/dismissal-crew/learners?q=Alice"), 200), []);
    assert.deepEqual(expect(await get("sro1", "/api/dismissal-crew/learners?q=%25%25"), 200), [], "wildcards are text");
    for (const q of ["", "a", "x".repeat(101)]) expect(await get("sro1", `/api/dismissal-crew/learners?q=${q}`), 400, "query_required");
    expect(await get("sro1", "/api/dismissal-crew/learners"), 400, "query_required");
    for (const n of ["sroOff", "coGone", "nurse1", "lunch1", "t1", "pa", "chief", "p1"]) {
      expect(await get(n, "/api/dismissal-crew/learners?q=Alice"), 403, "forbidden");
    }
    const lookup = "SELECT count(*)::int FROM eduos_crew_learners('Alice')";
    assert.equal(await sqlValue("sro1", lookup), 1);
    for (const n of ["sroOff", "coGone", "nurse1", "t1", "p1"]) assert.equal(await sqlValue(n, lookup), 0, n);
    assert.equal(await sqlValue("sro1", lookup, [], { schoolId: ID.s2 }), 0, "context at another school");
    assert.equal(await sqlValue("t1", lookup, [], { role: "sro", membershipRole: "sro" }), 0, "a role claim without the membership or crew row");
    // Being named adds no direct student-table access beyond what the role already had (db/183).
    const direct = "SELECT id FROM students";
    assert.equal(await sqlCount("sro1", direct), await sqlCount("sroOff", direct));
    const audit = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='crew_learner_lookup' ORDER BY occurred_at LIMIT 1")).rows[0];
    assert.equal(audit.detail, "count=1");
  });

  it("the pick-up desk: named crew verify and release with the same checks; others refused", async () => {
    const { code, hash, adultId } = await pass(ID.alice, "Ana Aunt");
    const earlyId = (await asP1(`INSERT INTO pickup_early_dismissals(district_id,school_id,student_id,adult_id,dismissal_date,dismissal_time,reason,status,requested_by,decided_by,decided_at)
        VALUES($1,$2,$3,$4,eduos_school_today($2),'14:00','Appointment','approved',$5,$5,now()) RETURNING id`,
      [ID.d1, ID.s1, ID.alice, adultId, USERS.p1[0]])).rows[0].id;
    for (const n of ["sroOff", "coGone", "nurse1", "lunch1"]) {
      expect(await get(n, "/api/pickup/queue"), 403);
      assert.equal((await api(n)("POST", "/api/pickup/verify", { code })).status, 403, n);
    }
    expect(await api("sro2")("POST", "/api/pickup/verify", { code }), 404, "unknown_pass"); // another school's crew
    const checked = expect(await api("sec1")("POST", "/api/pickup/verify", { code }), 200);
    assert.deepEqual(checked.students.map(s => [s.studentId, s.eligible]), [[ID.alice, true]]);
    assert.equal(expect(await get("sec1", "/api/pickup/queue"), 200).waiting[0].studentId, ID.alice);
    expect(await api("sro1")("POST", "/api/pickup/release", { code, studentIds: [ID.alice] }), 400, "photo_id_check_required");
    const released = expect(await api("sro1")("POST", "/api/pickup/release", { code, studentIds: [ID.alice], idChecked: true }), 201);
    assert.equal(released.released[0].studentId, ID.alice);
    const earlyAfter = (await admin.query("SELECT status,decided_by,decided_at FROM pickup_early_dismissals WHERE id=$1", [earlyId])).rows[0];
    assert.equal(earlyAfter.status, "released");
    assert.equal(earlyAfter.decided_by, USERS.p1[0]);
    assert.ok(earlyAfter.decided_at, "release preserves the original approval timestamp");
    assert.equal(await sqlCount("sec1", `UPDATE pickup_early_dismissals SET status='released',decided_by=$2,decided_at=now() WHERE id=$1`,
      [earlyId, CUSTOM.sec1[0]]), 0, "crew cannot directly update the approval row");
    const tagId = (await admin.query("SELECT id FROM pickup_tags WHERE adult_id=$1", [adultId])).rows[0].id;
    await expectSqlReject("sec1", `INSERT INTO pickup_events(district_id,school_id,student_id,adult_id,tag_id,event,id_checked,recorded_by,service_date)
      VALUES($1,$2,$3,$4,$5,'released',true,$6,eduos_school_today($2))`,
      [ID.d1, ID.s1, ID.alice, adultId, tagId, CUSTOM.sec1[0]], "42501");
    // A live lockdown stops a crew release as it stops a teacher's.
    await asP1(`INSERT INTO safety_incidents(district_id, school_id, kind, is_drill, status, initiated_by, confirmed_by, confirmed_at)
        VALUES($1, $2, 'lockdown', true, 'active', $3, $3, now())`, [ID.d1, ID.s1, USERS.p1[0]]);
    const locked = expect(await api("co1")("POST", "/api/pickup/verify", { code }), 200);
    assert.deepEqual(locked.students.map(s => [s.eligible, s.reason]), [[false, "safety_incident_live"]]);
    // In reunification a crew release is allowed and logged on the incident.
    await admin.query("UPDATE safety_incidents SET status='reunification', reunification_at=now() WHERE school_id=$1 AND status='active'", [ID.s1]);
    expect(await api("co1")("POST", "/api/pickup/release", { code, studentIds: [ID.alice], idChecked: true }), 201);
    const logged = (await admin.query("SELECT event FROM safety_events WHERE actor_user_id=$1", [CUSTOM.co1[0]])).rows;
    assert.deepEqual(logged, [{ event: "released" }]);
    await expectSqlReject("co1", `INSERT INTO safety_events(district_id,school_id,incident_id,event,actor_user_id,actor_role)
      SELECT district_id,school_id,id,'released',$1,'counselor' FROM safety_incidents WHERE school_id=$2 LIMIT 1`,
      [CUSTOM.co1[0], ID.s1], "42501");
    // Database: the lookup and the log follow the crew row, not the role.
    const look = "SELECT count(*)::int FROM eduos_pickup_lookup($1)";
    assert.equal(await sqlValue("sec1", look, [hash]), 1);
    for (const n of ["sroOff", "coGone", "nurse1", "lunch1"]) assert.equal(await sqlValue(n, look, [hash]), 0, n);
    assert.equal(await sqlValue("sro2", look, [hash]), 0, "a crew member at another school");
    const logRow = n => [ID.d1, ID.s1, ID.alice, actor(n).userId];
    const logSql = `INSERT INTO pickup_events(district_id, school_id, student_id, event, reason, recorded_by, service_date)
      VALUES($1, $2, $3, 'denied', 'test', $4, eduos_school_today($2))`;
    for (const n of ["sroOff", "coGone", "nurse1"]) await expectSqlReject(n, logSql, logRow(n), "42501");
    await expectSqlReject("sec1", logSql, [ID.d1, ID.s1, ID.alice, USERS.t1[0]], "42501"); // recorded_by is the caller
    assert.equal(await sqlCount("sroOff", "SELECT id FROM pickup_events"), 0);
    assert.ok(await sqlCount("sec1", "SELECT id FROM pickup_events") > 0);
    await expectSqlReject("sroOff", `INSERT INTO safety_events(district_id, school_id, incident_id, event, actor_user_id, actor_role)
      SELECT district_id, school_id, id, 'released', $1, 'sro' FROM safety_incidents LIMIT 1`, [CUSTOM.sroOff[0]], "42501");
    await expectSqlReject("sec1", `INSERT INTO safety_events(district_id, school_id, incident_id, event, actor_user_id, actor_role)
      SELECT district_id, school_id, id, 'all_clear', $1, 'school_secretary' FROM safety_incidents LIMIT 1`, [CUSTOM.sec1[0]], "42501");
  });

  it("bus logistics: named crew see today's runs at their school, board and return; others refused", async () => {
    const runId = (await asP1(`INSERT INTO transport_runs(district_id, school_id, route_id, service_date, driver_user_id, status)
        VALUES($1, $2, $3, eduos_school_today($2), $4, 'in_progress') RETURNING id`, [ID.d1, ID.s1, ROUTE, CUSTOM.driver[0]])).rows[0].id;
    try {
      const today = expect(await get("co1", "/api/transport/today"), 200);
      const route = today.routes.find(r => r.id === ROUTE);
      assert.equal(route?.run?.id, runId);
      assert.ok(route.stops.every(s => !("riders" in s)), "no rider lists, as for principals");
      assert.ok(today.routes.every(r => r.school_id === ID.s1));
      for (const n of ["sroOff", "coGone", "lunch1", "nurse1"]) expect(await get(n, "/api/transport/today"), 403);
      assert.ok(!expect(await get("sro2", "/api/transport/today"), 200).routes.some(r => r.id === ROUTE), "another school's crew");
      for (const n of ["sroOff", "coGone"]) {
        assert.equal((await api(n)("POST", "/api/transport/handoffs", { runId, studentId: ID.alice })).status, 403, n);
      }
      const boarded = expect(await api("co1")("POST", "/api/transport/handoffs", { runId, studentId: ID.alice }), 201);
      expect(await api("sec1")("POST", `/api/transport/handoffs/${boarded.id}/return`, {}), 201);
      const runs = "SELECT id FROM transport_runs WHERE id=$1";
      assert.equal(await sqlCount("co1", runs, [runId]), 1);
      for (const n of ["sroOff", "coGone", "lunch1"]) assert.equal(await sqlCount(n, runs, [runId]), 0, n);
      assert.equal(await sqlValue("sroOff", "SELECT eduos_transport_staff($1)", [ID.s1]), false);
      assert.equal(await sqlValue("co1", "SELECT eduos_transport_staff($1)", [ID.s2]), false, "only the crew's own school");
      await expectSqlReject("sroOff", `INSERT INTO transport_handoffs(district_id, school_id, run_id, route_id, service_date, student_id, school_staff_id, driver_user_id)
        VALUES($1, $2, $3, $4, eduos_school_today($2), $5, $6, $7)`, [ID.d1, ID.s1, runId, ROUTE, ID.bob, CUSTOM.sroOff[0], CUSTOM.driver[0]], ["42501", "23514"]);
    } finally {
      await admin.query("DELETE FROM transport_handoffs WHERE run_id=$1", [runId]);
      await admin.query("DELETE FROM transport_runs WHERE id=$1", [runId]);
    }
  });

  it("reunification: SROs, counselors and secretaries only while named; nurses and teachers as before", async () => {
    const event = (await asP1(`INSERT INTO reunification_events(district_id, school_id, site_label, opened_by)
        VALUES($1, $2, 'Crew drill', $3) RETURNING id`, [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    try {
      for (const n of ["sroOff", "coGone", "sro2"]) {
        assert.ok([403, 404].includes((await api(n)("POST", `/api/reunification/events/${event}/records`, { studentId: ID.bob })).status), n);
        assert.ok([403, 404].includes((await get(n, `/api/reunification/events/${event}`)).status), n);
      }
      expect(await api("sro1")("POST", `/api/reunification/events/${event}/records`, { studentId: ID.bob }), 201);
      expect(await get("sec1", `/api/reunification/events/${event}`), 200);
      const staff = "SELECT eduos_reunification_staff($1)";
      for (const n of ["sro1", "co1", "sec1", "t1", "nurse1", "p1"]) assert.equal(await sqlValue(n, staff, [ID.s1]), true, n);
      for (const n of ["sroOff", "coGone", "lunch1", "sro2"]) assert.equal(await sqlValue(n, staff, [ID.s1]), false, n);
      assert.equal(await sqlCount("sroOff", "SELECT id FROM reunification_records WHERE event_id=$1", [event]), 0);
      await expectSqlReject("coGone", `INSERT INTO reunification_records(district_id, school_id, event_id, student_id, accounted_by)
        VALUES($1, $2, $3, $4, $5)`, [ID.d1, ID.s1, event, ID.alice, CUSTOM.coGone[0]], ["42501", "23514"]);
    } finally {
      await admin.query("DELETE FROM reunification_records WHERE event_id=$1", [event]);
      await admin.query("DELETE FROM reunification_events WHERE id=$1", [event]);
    }
  });

  it("rate-limits per account (an isolated actor)", async () => {
    for (let i = 0; i < 60; i++) assert.equal((await get("limiter", "/api/dismissal-crew/me")).status, 200, `request ${i + 1}`);
    assert.equal((await get("limiter", "/api/dismissal-crew/me")).status, 429);
    assert.equal((await get("sec1", "/api/dismissal-crew/me")).status, 200, "another account keeps its own budget");
  });
});
