import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {
  PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login
} from "./harness.js";

const extra = {
  member: ["a0000000-0000-4000-8000-000000000031", "teacher", ID.s1],
  unrelated: ["a0000000-0000-4000-8000-000000000032", "teacher", ID.s1],
  chief: ["a0000000-0000-4000-8000-000000000033", "chief_of_staff", null],
  volunteer: ["a0000000-0000-4000-8000-000000000034", "volunteer", ID.s1],
  limiter: ["a0000000-0000-4000-8000-000000000035", "principal", ID.s1],
  otherLimiter: ["a0000000-0000-4000-8000-000000000036", "principal", ID.s1]
};
function actor(name) {
  if (extra[name]) {
    const [id, role, school] = extra[name];
    return { id, role, district: ID.d1, school };
  }
  const [id, , , [[district, school, role]]] = USERS[name];
  return { id, role, district: ID[district], school: ID[school] };
}
const measureBody = { name: "Words read", unit: "words", baseline: 20, target: 25, direction: "increase" };
const path = plan => `/api/interventions/plans/${plan}/measures`;
const insertMeasure = `INSERT INTO support_plan_measures
  (district_id, school_id, student_id, plan_id, created_by, name, unit, baseline, target, direction)
  VALUES ($1,$2,$3,$4,$5,'Words read','words',20,25,'increase')`;
const insertPoint = `INSERT INTO support_plan_progress_points
  (district_id, school_id, student_id, plan_id, recorded_by, measure_id, observed_on, value)
  VALUES ($1,$2,$3,$4,$5,$6,$7,25)`;
const retire = `UPDATE support_plan_measures SET status = 'retired', retired_by = $2, retire_reason = 'Replaced'
  WHERE id = $1`;

describe("LRN-08 intervention progress", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set" }, () => {
  let db, idp, server, admin, runtime, plan, draft, team, dates;
  const sessions = {};
  const measures = {};
  const params = (user, planId = plan) => [ID.d1, ID.s1, ID.alice, planId, actor(user).id];

  async function api(user, method, url, expected, body, csrf = true) {
    const session = sessions[user];
    const res = await fetch(server.base + url, {
      method,
      headers: {
        cookie: session.cookie,
        ...(csrf ? { "x-csrf-token": session.csrf } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" })
      },
      body: JSON.stringify(body)
    });
    const raw = await res.text();
    assert.equal(res.status, expected, `${user} ${method} ${url}: ${raw}`);
    if (!res.headers.get("content-type")?.includes("application/json")) return raw;
    const parsed = JSON.parse(raw);
    return parsed.data ?? parsed;
  }

  async function asRuntime(user, fn, overrides = {}, repeatableRead = false) {
    const { id, role, district, school } = { ...actor(user), ...overrides };
    await runtime.query(repeatableRead ? "BEGIN ISOLATION LEVEL REPEATABLE READ" : "BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.user_id',$1,true), set_config('app.role',$2,true),
        set_config('app.membership_role',$2,true), set_config('app.district_id',$3,true),
        set_config('app.school_id',$4,true)`, [id, role, district, school ?? ""]);
      return await fn();
    } finally {
      await runtime.query("ROLLBACK");
    }
  }
  const reject = (client, sql, args, code) => assert.rejects(client.query(sql, args), { code });
  const runtimeReject = (user, sql, args, code = "42501") =>
    asRuntime(user, () => reject(runtime, sql, args, code));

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
    await admin.query(`SELECT set_config('app.user_id', $1, false),
      set_config('app.role', 'principal', false), set_config('app.membership_role', 'principal', false),
      set_config('app.district_id', $2, false), set_config('app.school_id', $3, false)`,
    [actor("p1").id, ID.d1, ID.s1]);
    for (const [name, [id, role, school]] of Object.entries(extra)) {
      await admin.query("INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES($1,$2,$3,$3,$4)",
        [id, idp.issuer, name, `${name}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)",
        [id, ID.d1, school, role]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "pa", "pu", "supt2", ...Object.keys(extra)]) {
      sessions[name] = await login(server.base, idp, name, { email: `${name}@test.invalid`, email_verified: true });
      assert.ok(sessions[name].cookie, name);
    }
    // The school's day, not the UTC day.
    dates = (await admin.query(`SELECT d::text AS today, (d - 1)::text AS yesterday,
      (d - 2)::text AS start, (d - 3)::text AS before, (d + 1)::text AS future, (d + 30)::text AS review
      FROM (SELECT (now() AT TIME ZONE timezone)::date AS d FROM schools WHERE id = $1) x`, [ID.s1])).rows[0];
    team = (await api("p1", "POST", "/api/interventions/teams", 201, { name: "MTSS", teamType: "mtss" })).id;
    await api("p1", "POST", `/api/interventions/teams/${team}/members`, 201,
      { userId: actor("member").id, teamRole: "member" });
    const body = { studentId: ID.alice, leadUserId: actor("t1").id, teamId: team, tier: 2, focusArea: "academic",
      goals: "Practice reading", startDate: dates.start, reviewDate: dates.review };
    plan = (await api("p1", "POST", "/api/interventions/plans", 201, { ...body, status: "active" })).id;
    draft = (await api("p1", "POST", "/api/interventions/plans", 201, body)).id;
  });

  after(async () => {
    await server?.stop();
    await runtime?.end();
    await admin?.end();
    await idp?.close();
    await db?.drop?.();
  });

  it("allows the lead, team member and manager to record observations and summarizes the latest date", async () => {
    for (const user of ["t1", "member", "p1"]) {
      measures[user] = await api(user, "POST", path(plan), 201, user === "member"
        ? { ...measureBody, direction: "decrease", target: 15 }
        : measureBody);
      const m = measures[user];
      assert.equal(m.created_by, actor(user).id);
      assert.equal(m.baseline, 20);
      assert.equal(m.status, "active");
      for (const key of ["retired_at", "retired_by", "retire_reason", "active_slot"]) assert.ok(!(key in m));
    }
    const pointPath = user => `${path(plan)}/${measures[user].id}/points`;
    const point = await api("t1", "POST", pointPath("t1"), 201, { observed_on: dates.today, value: 25 });
    assert.equal(point.observed_on, dates.today);
    assert.equal(point.recorded_by, actor("t1").id);
    assert.ok(!("note" in point));
    await api("t1", "POST", pointPath("t1"), 201, { observed_on: dates.start, value: 3, note: " Practice " });
    await api("member", "POST", pointPath("member"), 201, { observed_on: dates.yesterday, value: 17 });
    const early = await api("member", "GET", path(plan), 200);
    assert.deepEqual(early.find(row => row.id === measures.member.id).summary,
      { latest_value: 17, points_count: 1, met_target: false });
    await api("p1", "POST", pointPath("member"), 201, { observed_on: dates.today, value: 14 });
    await api("t1", "POST", pointPath("t1"), 409, { observed_on: dates.today, value: 99 });
    const result = await api("member", "GET", path(plan), 200);
    const byId = Object.fromEntries(result.map(row => [row.id, row]));
    assert.deepEqual(byId[measures.t1.id].points.map(p => p.observed_on), [dates.start, dates.today]);
    assert.equal(byId[measures.t1.id].points[0].note, "Practice");
    assert.deepEqual(byId[measures.t1.id].points[1], point);
    assert.deepEqual(byId[measures.t1.id].summary, { latest_value: 25, points_count: 2, met_target: true });
    assert.deepEqual(byId[measures.member.id].summary, { latest_value: 14, points_count: 2, met_target: true });
    assert.deepEqual(byId[measures.p1.id].summary, { points_count: 0, met_target: false });
  });

  it("checks CSRF, UUIDs, dates, active plans and limits in the API and database", async () => {
    const pointPath = `${path(plan)}/${measures.p1.id}/points`;
    const retirePath = `${path(plan)}/${measures.p1.id}/retire`;
    await api("t1", "GET", path("bad"), 400);
    await api("t1", "POST", `${path(draft)}/${measures.p1.id}/retire`, 404, { retire_reason: "Wrong plan" });
    await api("t1", "POST", `${path(plan)}/bad/points`, 400, { observed_on: dates.today, value: 3 });
    await api("t1", "POST", path(plan), 403, measureBody, false);
    await api("t1", "POST", pointPath, 403, { observed_on: dates.today, value: 3 }, false);
    await api("t1", "POST", retirePath, 403, { retire_reason: "Replaced" }, false);
    await api("t1", "POST", path(plan), 400, { ...measureBody, target: 19 });
    await api("t1", "POST", path(draft), 409, measureBody);
    await runtimeReject("t1", insertMeasure, params("t1", draft));
    await reject(admin, insertMeasure, params("t1", draft), "23514");
    for (const observed_on of [dates.before, dates.future]) {
      await api("t1", "POST", pointPath, 400, { observed_on, value: 3 });
      const args = [...params("t1"), measures.p1.id, observed_on];
      await runtimeReject("t1", insertPoint, args);
      await reject(admin, insertPoint, args, "23514");
    }
    await api("p1", "PATCH", `/api/interventions/plans/${plan}`, 200, { status: "on_hold" });
    await api("t1", "POST", pointPath, 409, { observed_on: dates.today, value: 3 });
    const args = [...params("t1"), measures.p1.id, dates.today];
    await runtimeReject("t1", insertPoint, args);
    await reject(admin, insertPoint, args, "23514");
    await api("p1", "PATCH", `/api/interventions/plans/${plan}`, 200, { status: "active" });
    const raced = await Promise.all(["t1", "member", "p1"].map(async user => {
      const res = await fetch(server.base + path(plan), {
        method: "POST", headers: { cookie: sessions[user].cookie, "x-csrf-token": sessions[user].csrf,
          "content-type": "application/json" }, body: JSON.stringify(measureBody)
      });
      await res.text();
      return res.status;
    }));
    assert.deepEqual(raced.sort(), [201, 201, 409]);
    assert.deepEqual(await api("t1", "POST", path(plan), 409, measureBody), { error: "measure_limit_reached" });
    await runtimeReject("t1", insertMeasure, params("t1"), "23514");
    await assert.rejects(admin.query(insertMeasure, params("t1")), { code: "23514", message: "measure limit reached" });
  });

  it("keeps retired history, releases a slot, and audits only IDs", async () => {
    const m = measures.t1;
    const url = `${path(plan)}/${m.id}`;
    await api("member", "POST", `${url}/retire`, 400, {});
    await api("member", "POST", `${url}/retire`, 400, { retire_reason: " " });
    await runtimeReject("member", retire.replace("'Replaced'", "NULL"), [m.id, actor("member").id], "23514");
    await runtimeReject("member", retire, [m.id, actor("p1").id]);
    const retired = await api("member", "POST", `${url}/retire`, 201, { retire_reason: "Replaced" });
    assert.equal(retired.retired_by, actor("member").id);
    assert.equal(retired.retire_reason, "Replaced");
    assert.ok(retired.retired_at >= retired.created_at);
    await api("member", "POST", `${url}/retire`, 409, { retire_reason: "Again" });
    await reject(admin, retire, [m.id, actor("p1").id], "23514");
    await asRuntime("member", async () => {
      await assert.doesNotReject(async () => {
        assert.equal((await runtime.query(retire, [m.id, actor("member").id])).rowCount, 0);
      });
    });
    await api("member", "POST", `${url}/points`, 409, { observed_on: dates.yesterday, value: 3 });
    const args = [...params("member"), m.id, dates.yesterday];
    await runtimeReject("member", insertPoint, args);
    await reject(admin, insertPoint, args, "23514");
    await api("member", "POST", path(plan), 201, measureBody);
    const list = await api("member", "GET", path(plan), 200);
    assert.equal(list.find(row => row.id === m.id).points.length, 2);
    const events = (await admin.query(`SELECT resource_type, resource_id, detail, action FROM audit_events
      WHERE resource_type IN ('support_plan_measures', 'support_plan_progress_points')`)).rows;
    assert.ok(events.some(e => e.resource_id === m.id && e.action === "retire"));
    assert.ok(events.some(e => e.resource_type === "support_plan_progress_points" && e.action === "create"));
    assert.ok(events.every(e => e.resource_id && e.detail === null));
  });

  it("denies out-of-scope API and runtime access and denies identity spoofing", async () => {
    const m = measures.p1;
    const point = { observed_on: dates.today, value: 3 };
    for (const user of ["unrelated", "pa", "pu", "chief", "volunteer", "p2", "supt2"]) {
      await api(user, "GET", path(plan), 404);
      await api(user, "POST", path(plan), 404, measureBody);
      await api(user, "POST", `${path(plan)}/${m.id}/retire`, 404, { retire_reason: "Replaced" });
      await api(user, "POST", `${path(plan)}/${m.id}/points`, 404, point);
      await asRuntime(user, async () => {
        assert.equal((await runtime.query("SELECT id FROM support_plan_measures WHERE plan_id = $1", [plan])).rowCount, 0);
        assert.equal((await runtime.query("SELECT id FROM support_plan_progress_points WHERE plan_id = $1", [plan])).rowCount, 0);
        assert.equal((await runtime.query(retire, [m.id, actor(user).id])).rowCount, 0);
      });
      await runtimeReject(user, insertMeasure, params(user));
      await runtimeReject(user, insertPoint, [...params(user), m.id, dates.today]);
    }
    await admin.query(`UPDATE support_plan_measures
      SET status = 'retired', retired_by = $2, retire_reason = 'Replaced'
      WHERE id = (SELECT id FROM support_plan_measures
        WHERE plan_id = $1 AND status = 'active' AND id <> ALL($3::uuid[]) LIMIT 1)`,
    [plan, actor("p1").id, Object.values(measures).map(m => m.id)]);
    await runtimeReject("t1", insertMeasure, params("p1", plan));
    await runtimeReject("t1", insertPoint, [...params("p1"), m.id, dates.today]);
    await asRuntime("member", async () => {
      assert.equal((await runtime.query("SELECT id FROM support_plan_measures WHERE id = $1", [m.id])).rowCount, 0);
    }, { school: ID.s2 });
    const leadDenied = () => asRuntime("t1", async () => {
      assert.equal((await runtime.query("SELECT id FROM support_plan_measures WHERE id = $1", [m.id])).rowCount, 0);
    });
    for (const [table, field, blocked, restored] of [
      ["memberships", "status", "disabled", "active"], ["users", "status", "disabled", "active"],
      ["memberships", "school_id", ID.s2, ID.s1]
    ]) {
      const key = table === "users" ? "id" : "user_id";
      await admin.query(`UPDATE ${table} SET ${field} = $2 WHERE ${key} = $1`, [actor("t1").id, blocked]);
      try {
        await leadDenied();
        await runtimeReject("t1", insertMeasure, params("t1"));
        await runtimeReject("t1", insertPoint, [...params("t1"), m.id, dates.today]);
        if (field === "school_id") {
          const original = sessions.t1;
          try {
            sessions.t1 = await login(server.base, idp, "t1", { email: USERS.t1[2], email_verified: true });
            assert.ok(sessions.t1.cookie);
            await api("t1", "GET", path(plan), 404);
          } finally {
            sessions.t1 = original;
          }
        }
      } finally {
        await admin.query(`UPDATE ${table} SET ${field} = $2 WHERE ${key} = $1`, [actor("t1").id, restored]);
      }
    }
    await asRuntime("t1", async () => {
      assert.equal((await runtime.query("SELECT id FROM support_plan_measures WHERE id = $1", [m.id])).rowCount, 0);
    }, { role: "nurse" });
    await asRuntime("unrelated", async () => {
      const { rows: [row] } = await runtime.query("SELECT eduos_intervention_progress_access($1,$2,$3) AS allowed",
        [ID.s1, actor("t1").id, team]);
      assert.equal(row.allowed, false);
    });
    await asRuntime("pa", async () => {
      const { rows: [row] } = await runtime.query("SELECT eduos_intervention_progress_access($1,$2,NULL) AS allowed",
        [ID.s1, actor("pa").id]);
      assert.equal(row.allowed, false);
    });
  });

  it("enforces immutable definitions, append-only grants and DB-owned timestamps", async () => {
    const m = measures.p1;
    await runtimeReject("t1", insertMeasure.replace("20,25", "25,20"), params("t1"), "23514");
    await reject(admin, insertMeasure.replace("20,25", "25,20"), params("t1"), "23514");
    await reject(admin, insertMeasure.replace("target, direction)", "target, direction, status, retired_by, retired_at, retire_reason)")
      .replace("'increase')", "'increase','retired',$5,now(),'Replaced')"), params("t1"), "23514");
    await reject(admin, insertMeasure, [ID.d1, ID.s2, ID.alice, plan, actor("t1").id], "23503");
    await reject(admin, insertPoint, [...params("t1", draft), m.id, dates.today], "23503");
    await runtimeReject("t1", "UPDATE support_plan_measures SET name = 'Changed' WHERE id = $1", [m.id]);
    await runtimeReject("t1", "DELETE FROM support_plan_measures WHERE id = $1", [m.id]);
    await runtimeReject("t1", "UPDATE support_plan_progress_points SET value = 9 WHERE measure_id = $1", [m.id]);
    await runtimeReject("t1", "DELETE FROM support_plan_progress_points WHERE measure_id = $1", [m.id]);
    for (const [field, changed] of [["name", "Changed"], ["unit", "pages"], ["baseline", 19],
      ["target", 26], ["direction", "decrease"]]) {
      const change = field === "direction" ? "direction = $3, target = 10" : `${field} = $3`;
      await reject(admin, retire.replace("WHERE", `, ${change} WHERE`),
        [m.id, actor("t1").id, changed], "23514");
    }
    const { rows: [privilege] } = await runtime.query(`SELECT
      has_function_privilege(current_user, 'eduos_intervention_progress_insert()', 'EXECUTE') AS attachable`);
    assert.equal(privilege.attachable, false);
    await reject(admin, "UPDATE support_plan_measures SET status = 'active' WHERE id = $1", [m.id], "23514");
    const spoofRetirement = retire.replace("WHERE", ", retired_at = '2000-01-01' WHERE");
    await runtimeReject("t1", spoofRetirement, [m.id, actor("t1").id]);
    await admin.query("BEGIN");
    try {
      const row = (await admin.query(`${spoofRetirement}
        RETURNING retired_at = now() AS server_set`, [m.id, actor("t1").id])).rows[0];
      assert.equal(row.server_set, true);
    } finally {
      await admin.query("ROLLBACK");
    }
    await asRuntime("t1", async () => {
      const row = (await runtime.query(`${insertPoint.replace("observed_on, value)", "observed_on, value, recorded_at)")
        .replace("25)", "25,'2000-01-01')")} RETURNING recorded_at = now() AS server_set`,
      [...params("t1"), m.id, dates.today])).rows[0];
      assert.equal(row.server_set, true);
    });
    await asRuntime("t1", async () => {
      const row = (await runtime.query(`${insertMeasure.replace("target, direction)", "target, direction, created_at)")
        .replace("'increase')", "'increase','2000-01-01')")} RETURNING created_at = now() AS server_set`,
      params("t1"))).rows[0];
      assert.equal(row.server_set, true);
    });
  });

  it("keeps the plan start on or before the earliest observation, including retired history", async () => {
    const url = `/api/interventions/plans/${plan}`;
    const update = "UPDATE student_support_plans SET start_date = $2 WHERE id = $1";
    assert.deepEqual(await api("p1", "PATCH", url, 409, { startDate: dates.yesterday }),
      { error: "plan_start_after_first_observation" });
    await asRuntime("p1", () => assert.rejects(runtime.query(update, [plan, dates.yesterday]),
      { code: "23514", constraint: "plan_start_after_first_observation" }));
    await api("p1", "PATCH", url, 200, { startDate: dates.before });
    assert.equal((await api("p1", "PATCH", url, 200, { startDate: dates.start })).startDate, dates.start);
  });

  it("exports the student's measures and observations alongside sessions", async () => {
    for (const [user, studentId] of [["p1", ID.bob], ["p2", ID.carol]]) {
      const otherPlan = await api(user, "POST", "/api/interventions/plans", 201, {
        studentId, leadUserId: actor(user).id, tier: 2, focusArea: "academic",
        goals: "Practice reading", startDate: dates.start, reviewDate: dates.review, status: "active"
      });
      const otherMeasure = await api(user, "POST", path(otherPlan.id), 201, measureBody);
      await api(user, "POST", `${path(otherPlan.id)}/${otherMeasure.id}/points`, 201,
        { observed_on: dates.today, value: 24 });
    }
    const session = await api("t1", "POST", `/api/interventions/plans/${plan}/sessions`, 201,
      { sessionKind: "session", startedAt: `${dates.yesterday}T12:00:00Z` });
    const exportPath = studentId => `/api/students/${studentId}/records-export`;
    const { otherRecords } = await api("p1", "POST", exportPath(ID.alice), 200, {});
    const { support_plan_sessions: exportedSessions, support_plan_measures: exportedMeasures,
      support_plan_progress_points: exportedPoints } = otherRecords;
    assert.deepEqual(exportedSessions.map(row => row.id), [session.id]);
    assert.ok(Array.isArray(exportedMeasures), "measures are included in otherRecords");
    assert.ok(Array.isArray(exportedPoints), "observations are included in otherRecords");
    const measure = exportedMeasures.find(row => row.id === measures.t1.id);
    assert.ok(measure, "the student's measure is exported");
    assert.equal(measure.plan_id, plan);
    assert.equal(measure.name, measureBody.name);
    const point = exportedPoints.find(row => row.measure_id === measure.id && row.observed_on === dates.today);
    assert.ok(point, "the student's observation is exported");
    assert.equal(point.plan_id, plan);
    assert.equal(point.value, "25");
    for (const row of [...exportedSessions, ...exportedMeasures, ...exportedPoints]) {
      assert.deepEqual([row.district_id, row.school_id, row.student_id], [ID.d1, ID.s1, ID.alice]);
    }
    await api("p1", "POST", exportPath(ID.carol), 404, {});
    await api("supt2", "POST", exportPath(ID.alice), 404, {});
  });

  it("enforces measure and point CHECKs independently of lifecycle triggers", async () => {
    await admin.query(`CREATE TEMP TABLE measure_checks (LIKE support_plan_measures INCLUDING CONSTRAINTS);
      CREATE TEMP TABLE point_checks (LIKE support_plan_progress_points INCLUDING CONSTRAINTS)`);
    const base = `INSERT INTO measure_checks
      SELECT id,district_id,school_id,student_id,plan_id,$2,$3,$4,$5,$6,$7,$8,created_by,created_at,
        $9,$10,$11 FROM support_plan_measures WHERE id = $1`;
    const valid = [measures.p1.id, "Name", "Unit", 10, 15, "increase", "active", 1, null, null, null];
    await admin.query(base, valid);
    for (const [index, values] of [
      [1, ["", "\t", "x".repeat(121)]], [2, ["", "\t", "x".repeat(41)]], [3, ["NaN", -1e9 - 1, 1e9 + 1]],
      [4, [-1e9 - 1, 1e9 + 1, 10, 9]], [5, ["decrease", "other"]], [6, ["draft", "retired"]],
      [7, [0, 6]], [8, [actor("t1").id]], [9, ["2000-01-01"]], [10, ["Present"]]
    ]) {
      for (const value of values) {
        const args = [...valid];
        args[index] = value;
        await reject(admin, base, args, "23514");
      }
    }
    const retired = [...valid];
    retired.splice(6, 5, "retired", 1, actor("t1").id, "infinity", "Replaced");
    await admin.query(base, retired);
    for (const [index, values] of [[6, ["draft"]], [8, [null]], [9, [null, "2000-01-01"]], [10, [null, "\t", "x".repeat(501)]]]) {
      for (const value of values) {
        const args = [...retired];
        args[index] = value;
        await reject(admin, base, args, "23514");
      }
    }
    for (const [baseline, target] of [[10, 10], [1e9 + 1, 15], [10, -1e9 - 1]]) {
      await reject(admin, base, [...valid.slice(0, 3), baseline, target, "decrease", ...valid.slice(6)], "23514");
    }
    const point = `INSERT INTO point_checks
      SELECT id,district_id,school_id,student_id,plan_id,measure_id,observed_on,$1,$2,recorded_by,recorded_at
      FROM support_plan_progress_points WHERE measure_id = $3 LIMIT 1`;
    for (const [value, note] of [["NaN", null], [1e9 + 1, null], [-1e9 - 1, null], [1, "\t"], [1, "x".repeat(501)]]) {
      await reject(admin, point, [value, note, measures.t1.id], "23514");
    }
  });

  async function afterConcurrentWrite(update, values, fn) {
    await admin.query("BEGIN");
    let pending;
    try {
      await admin.query(update, values);
      pending = fn().then(() => null, error => error);
      let blocked = false;
      for (let i = 0; i < 100 && !blocked; i++) {
        const { rows: [row] } = await admin.query(`SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
            AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
        ) AS blocked`);
        blocked = row.blocked;
        if (!blocked) await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.ok(blocked, "concurrent operation waited on the open transaction");
      await admin.query("COMMIT");
    } finally {
      await admin.query("ROLLBACK");
      await pending;
    }
    return pending;
  }

  it("denies both progress inserts waiting on a lead reassignment", async () => {
    const url = `/api/interventions/plans/${draft}`;
    await api("p1", "PATCH", url, 200, { status: "active" });
    const measure = await api("t1", "POST", path(draft), 201, measureBody);
    for (const [insert, args] of [
      [insertMeasure, params("t1", draft)],
      [insertPoint, [...params("t1", draft), measure.id, dates.today]]
    ]) {
      const error = await afterConcurrentWrite(
        "UPDATE student_support_plans SET lead_user_id = $2 WHERE id = $1", [draft, actor("unrelated").id],
        () => asRuntime("t1", () => runtime.query(insert, args)));
      await api("p1", "PATCH", url, 200, { leadUserId: actor("t1").id });
      assert.equal(error?.code, "42501");
      assert.equal(error?.message, "progress plan access changed");
    }
  });

  it("rejects a plan start update waiting on an earlier observation", async () => {
    const measure = await api("t1", "POST", path(draft), 201, measureBody);
    const update = "UPDATE student_support_plans SET start_date = $2 WHERE id = $1";
    const error = await afterConcurrentWrite(insertPoint, [...params("p1", draft), measure.id, dates.start],
      () => asRuntime("p1", () => runtime.query(update, [draft, dates.yesterday])));
    assert.equal(error?.constraint, "plan_start_after_first_observation");
    const stale = await afterConcurrentWrite(insertPoint, [...params("p1", draft), measure.id, dates.yesterday],
      () => asRuntime("p1", () => runtime.query(update, [draft, dates.today]), {}, true));
    assert.equal(stale?.code, "40001");
  });

  it("rechecks lifecycle after a concurrent plan pause or measure retirement", async () => {
    for (const [update, values, insert, args] of [
      ["UPDATE student_support_plans SET status = 'on_hold' WHERE id = $1", [plan],
        insertMeasure, params("t1")],
      [retire, [measures.p1.id, actor("p1").id],
        insertPoint, [...params("t1"), measures.p1.id, dates.today]]
    ]) {
      const error = await afterConcurrentWrite(update, values, () => asRuntime("t1", () => runtime.query(insert, args)));
      assert.equal(error?.code, "23514");
      if (insert === insertMeasure) {
        await api("p1", "PATCH", `/api/interventions/plans/${plan}`, 200, { status: "active" });
      }
    }
    const measureId = measures.member.id;
    const error = await afterConcurrentWrite(retire, [measureId, actor("p1").id], () =>
      api("t1", "POST", `${path(plan)}/${measureId}/retire`, 409, { retire_reason: "Already replaced" }));
    assert.equal(error, null);
  });

  it("keeps the active-measure cap under a stale transaction snapshot", async () => {
    await asRuntime("t1", async () => {
      const { rows: [snapshot] } = await runtime.query(
        "SELECT count(*)::int AS count FROM support_plan_measures WHERE plan_id = $1 AND status = 'active'", [plan]);
      for (let i = snapshot.count; i < 5; i++) await api("p1", "POST", path(plan), 201, measureBody);
      await reject(runtime, insertMeasure, params("t1"), "23505");
    }, {}, true);
  });

  it("keeps active slots and observations scoped to each plan", async () => {
    await api("p1", "PATCH", `/api/interventions/plans/${draft}`, 200, { status: "active" });
    await api("t1", "POST", path(draft), 201, measureBody);
    await api("t1", "POST", `${path(draft)}/${measures.p1.id}/points`, 404,
      { observed_on: dates.today, value: 3 });
    const error = await afterConcurrentWrite(insertMeasure, params("p1", draft),
      () => asRuntime("t1", () => runtime.query(insertMeasure, params("t1", draft))));
    assert.equal(error, null);
    await api("p1", "PATCH", `/api/interventions/plans/${draft}`, 200,
      { leadUserId: actor("unrelated").id, teamId: null });
    const other = await api("p1", "POST", path(draft), 201, measureBody);
    await api("p1", "POST", `${path(draft)}/${other.id}/points`, 201, { observed_on: dates.today, value: 3 });
    await asRuntime("t1", async () => {
      assert.equal((await runtime.query("SELECT id FROM support_plan_measures WHERE plan_id = $1", [draft])).rowCount, 0);
      assert.equal((await runtime.query("SELECT id FROM support_plan_progress_points WHERE plan_id = $1", [draft])).rowCount, 0);
    });
    await admin.query("BEGIN");
    try {
      await assert.doesNotReject(admin.query("DELETE FROM student_support_plans WHERE id = $1", [draft]));
      assert.equal((await admin.query("SELECT id FROM support_plan_measures WHERE plan_id = $1", [draft])).rowCount, 0);
      assert.equal((await admin.query("SELECT id FROM support_plan_progress_points WHERE plan_id = $1", [draft])).rowCount, 0);
    } finally {
      await admin.query("ROLLBACK");
    }
  });

  it("limits one authenticated account without using another account's quota", async () => {
    for (let i = 0; i < 30; i++) await api("limiter", "GET", path(plan), 200);
    await api("limiter", "POST", path(plan), 429, measureBody);
    await api("otherLimiter", "GET", path(plan), 200);
  });
});
