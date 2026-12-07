// SAFE-10 slice 1 acceptance: a school's leaders schedule a drill, cancel it, or
// complete it with the closed drill incident that was run; nobody else can even
// read the schedule (an unannounced drill stays unannounced). The rules hold on
// direct SQL as the runtime role (db/266). The report carries counts and dates.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("SAFE-10 drill schedule", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, today;
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], T1 = ["teacher", USERS.t1[0], ID.s1], P2 = ["principal", USERS.p2[0], ID.s2], PA = ["parent", USERS.pa[0], ID.s1];
  const refused = code => e => e.code === code;
  const day = async n => (await admin.query("SELECT ($1::date + $2::int)::text AS d", [today, n])).rows[0].d;
  const schedule = async (who, kind, n, extra = {}) => as(who)("POST", "/api/safety/drills", { kind, scheduledFor: await day(n), ...extra });
  const drill = async (school, kind, { isDrill = true, status = "closed", agoMinutes = 0 } = {}) => (await admin.query(
    `INSERT INTO safety_incidents(district_id,school_id,kind,is_drill,status,initiated_by,initiated_at,confirmed_by,confirmed_at,closed_by,closed_at)
     VALUES($1,$2,$3,$4,$5::text,$6::uuid,now()+interval '1 second',$6::uuid,now()+interval '1 second',CASE WHEN $5::text='closed' THEN $6::uuid END,CASE WHEN $5::text='closed' THEN now()+interval '2 second' END) RETURNING id`,
    [ID.d1, school, kind, isDrill, status, USERS.p1[0]])).rows[0].id;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("UPDATE schools SET timezone='America/New_York' WHERE id=ANY($1)", [[ID.s1, ID.s2]]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    today = (await asRole(P1, "SELECT eduos_school_today($1)::text AS d", [ID.s1])).rows[0].d;
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "supt1", "supt2", "t1", "pa"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a principal, a vice principal and the superintendent schedule drills; the date and kind are checked", async () => {
    const made = await schedule("p1", "lockdown", 7);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.deepEqual([made.body.data.kind, made.body.data.status, made.body.data.scheduledFor, made.body.data.schoolId], ["lockdown", "scheduled", await day(7), ID.s1]);
    assert.equal((await schedule("vp1", "evacuate", 8)).status, 201);
    assert.equal((await schedule("p1", "hold", 0)).status, 201, "today is allowed");
    const noSchool = await schedule("supt1", "shelter", 9);
    assert.deepEqual([noSchool.status, noSchool.body.error], [400, "invalid_drill"], "the superintendent names the school");
    assert.equal((await schedule("supt1", "shelter", 9, { schoolId: ID.s2 })).status, 201);
    assert.equal((await schedule("supt1", "shelter", 9, { schoolId: "a0000000-0000-4000-8000-00000000dead" })).status, 404);
    for (const body of [{ kind: "fire", scheduledFor: await day(5) }, { kind: "lockdown", scheduledFor: "2026-02-30" }, { kind: "lockdown", scheduledFor: "tomorrow" }, { kind: "lockdown" },
      { kind: "lockdown", scheduledFor: await day(5), x: 1 }, { kind: "lockdown", scheduledFor: await day(5), schoolId: ID.s2 }]) {
      const r = await as("p1")("POST", "/api/safety/drills", body);
      assert.deepEqual([r.status, r.body.error], [400, "invalid_drill"], JSON.stringify(body));
    }
    for (const n of [-1, 401]) assert.deepEqual([(await schedule("p1", "hold", n)).status, (await schedule("p1", "hold", n)).body.error], [409, "drill_change_refused"], `day ${n}`);
  });

  it("only leaders can read or change the schedule: teachers, families, another school's principal", async () => {
    const mine = (await as("p1")("GET", "/api/safety/drills")).body.data;
    assert.ok(mine.length >= 3 && mine.every(d => d.schoolId === ID.s1));
    const all = (await as("supt1")("GET", "/api/safety/drills")).body.data;
    assert.ok(all.some(d => d.schoolId === ID.s2) && all.some(d => d.schoolId === ID.s1));
    assert.deepEqual((await as("p2")("GET", "/api/safety/drills")).body.data.map(d => d.schoolId), [ID.s2]);
    assert.equal((await as("p1")("GET", "/api/safety/drills?status=bogus")).status, 400);
    for (const name of ["t1", "pa"]) {
      assert.equal((await as(name)("GET", "/api/safety/drills")).status, 403, name);
      assert.equal((await schedule(name, "lockdown", 3)).status, 403, name);
      assert.equal((await as(name)("GET", "/api/safety/drills/report?from=2026-01-01&to=2026-12-31")).status, 403, name);
    }
    const id = mine[0].id;
    assert.equal((await as("p2")("POST", `/api/safety/drills/${id}/cancel`, {})).status, 404, "another school's principal");
    assert.equal((await as("t1")("POST", `/api/safety/drills/${id}/cancel`, {})).status, 403);
    // Direct SQL: the schedule is invisible and unchangeable to everyone but its leaders.
    for (const [who, label] of [[T1, "teacher"], [PA, "parent"], [P2, "another school's principal"]]) {
      assert.equal((await asRole(who, "SELECT * FROM safety_drill_schedules")).rowCount, (label === "another school's principal" ? 1 : 0), label);
      assert.equal((await asRole(who, "UPDATE safety_drill_schedules SET status='cancelled' WHERE id=$1", [id])).rowCount, 0, label);
    }
    await assert.rejects(asRole(T1, "INSERT INTO safety_drill_schedules(district_id,school_id,kind,scheduled_for) VALUES($1,$2,'hold',current_date)", [ID.d1, ID.s1]), refused("42501"));
    await assert.rejects(asRole(P2, "INSERT INTO safety_drill_schedules(district_id,school_id,kind,scheduled_for) VALUES($1,$2,'hold',current_date)", [ID.d1, ID.s1]), refused("42501"), "another school, direct");
  });

  it("a leader can only schedule, cancel or complete: columns, dates and who are not theirs to set", async () => {
    const id = (await as("p1")("GET", "/api/safety/drills")).body.data[0].id;
    await assert.rejects(asRole(P1, "UPDATE safety_drill_schedules SET kind='hold' WHERE id=$1", [id]), refused("42501"));
    await assert.rejects(asRole(P1, "UPDATE safety_drill_schedules SET scheduled_for=scheduled_for+1 WHERE id=$1", [id]), refused("42501"));
    await assert.rejects(asRole(P1, "UPDATE safety_drill_schedules SET ended_by=$2 WHERE id=$1", [id, USERS.p2[0]]), refused("42501"));
    await assert.rejects(asRole(P1, "DELETE FROM safety_drill_schedules"), refused("42501"));
    await assert.rejects(asRole(P1, "INSERT INTO safety_drill_schedules(district_id,school_id,kind,scheduled_for,status) VALUES($1,$2,'hold',current_date,'completed')", [ID.d1, ID.s1]), refused("42501"));
    await assert.rejects(asRole(P1, "INSERT INTO safety_drill_schedules(district_id,school_id,kind,scheduled_for,created_by) VALUES($1,$2,'hold',current_date,$3)", [ID.d1, ID.s1, USERS.p2[0]]), refused("42501"));
    await assert.rejects(asRole(P1, "INSERT INTO safety_drill_schedules(district_id,school_id,kind,scheduled_for) VALUES($1,$2,'hold',$3)", [ID.d1, ID.s1, "2020-01-01"]), refused("23514"), "a past date, direct");
    const made = await asRole(P1, "INSERT INTO safety_drill_schedules(district_id,school_id,kind,scheduled_for) VALUES($1,$2,'hold',$3) RETURNING created_by,status", [ID.d1, ID.s1, today]);
    assert.deepEqual(made.rows, [{ created_by: USERS.p1[0], status: "scheduled" }], "who made it is the session's user");
  });

  it("completes a drill with the closed drill incident of the same kind at the school, once", async () => {
    const d = (await schedule("p1", "evacuate", 20)).body.data;
    const url = `/api/safety/drills/${d.id}/complete`;
    const bad = async (incidentId, label) => { const r = await as("p1")("POST", url, { incidentId }); assert.deepEqual([r.status, r.body.error], [409, "drill_change_refused"], label); };
    await bad(await drill(ID.s1, "lockdown"), "another kind");
    await bad(await drill(ID.s1, "evacuate", { isDrill: false }), "a real incident, not a drill");
    await bad(await drill(ID.s2, "evacuate"), "another school's drill");
    await bad(await drill(ID.s1, "evacuate", { status: "active" }), "a drill still running");
    const old = await drill(ID.s1, "evacuate");
    await admin.query("UPDATE safety_incidents SET initiated_at=now()-interval '2 days', confirmed_at=now()-interval '2 days', closed_at=now()-interval '2 days' WHERE id=$1", [old]);
    await bad(old, "a drill run before the schedule was made");
    assert.deepEqual([(await as("p1")("POST", url, {})).status, (await as("p1")("POST", url, { incidentId: "nope" })).status, (await as("p1")("POST", url, { incidentId: old, x: 1 })).status], [400, 400, 400]);
    assert.equal((await as("t1")("POST", url, { incidentId: old })).status, 403);
    const sup = await as("supt1")("POST", url, { incidentId: await drill(ID.s2, "evacuate") });
    assert.deepEqual([sup.status, sup.body.error], [409, "drill_change_refused"], "the superintendent, too: another school's drill is no evidence");
    const good = await drill(ID.s1, "evacuate");
    const done = await as("p1")("POST", url, { incidentId: good });
    assert.deepEqual([done.status, done.body.data], [200, { id: d.id, status: "completed" }], JSON.stringify(done.body));
    assert.deepEqual((await admin.query("SELECT status,incident_id,ended_by FROM safety_drill_schedules WHERE id=$1", [d.id])).rows, [{ status: "completed", incident_id: good, ended_by: USERS.p1[0] }]);
    assert.equal((await as("p1")("POST", url, { incidentId: good })).status, 404, "once");
    assert.equal((await as("p1")("POST", `/api/safety/drills/${d.id}/cancel`, {})).status, 404, "a completed drill can't be cancelled");
    const other = (await schedule("p1", "evacuate", 21)).body.data;
    const reuse = await as("p1")("POST", `/api/safety/drills/${other.id}/complete`, { incidentId: good });
    assert.deepEqual([reuse.status, reuse.body.error], [409, "incident_already_used"], "one drill completes one schedule");
    await assert.rejects(asRole(P1, "UPDATE safety_drill_schedules SET status='completed', incident_id=$2 WHERE id=$1", [other.id, good]), e => e.code === "23505" || e.code === "23514", "direct SQL, too");
    await assert.rejects(asRole(P1, "UPDATE safety_drill_schedules SET status='scheduled', incident_id=NULL WHERE id=$1", [d.id]), refused("23514"), "an ended drill stays ended");
    await assert.rejects(asRole(P1, "UPDATE safety_drill_schedules SET status='completed' WHERE id=$1", [other.id]), refused("23514"), "no evidence, no completion");
  });

  it("cancels a scheduled drill once, and reports completed drills by school and kind with overdue schedules", async () => {
    const d = (await schedule("p1", "shelter", 30)).body.data;
    const cancelled = await as("p1")("POST", `/api/safety/drills/${d.id}/cancel`, {});
    assert.deepEqual([cancelled.status, cancelled.body.data], [200, { id: d.id, status: "cancelled" }]);
    assert.equal((await as("p1")("POST", `/api/safety/drills/${d.id}/cancel`, {})).status, 404, "once");
    assert.equal((await as("p1")("POST", `/api/safety/drills/${d.id}/cancel`, { x: 1 })).status, 400);
    await assert.rejects(asRole(P1, "UPDATE safety_drill_schedules SET status='completed', incident_id=$2 WHERE id=$1", [d.id, await drill(ID.s1, "shelter")]), refused("23514"), "a cancelled drill stays cancelled");
    await admin.query("INSERT INTO safety_drill_schedules(district_id,school_id,kind,scheduled_for,created_by) VALUES($1,$2,'hold',$3::date-3,$4)", [ID.d1, ID.s1, today, USERS.p1[0]]);
    await drill(ID.s2, "lockdown");
    const range = `from=${await day(-30)}&to=${await day(30)}`;
    const mine = (await as("p1")("GET", `/api/safety/drills/report?${range}`)).body.data;
    assert.ok(mine.completed.length >= 1 && mine.completed.every(c => c.schoolId === ID.s1 && c.completed >= 1 && /^\d{4}-\d{2}-\d{2}$/.test(c.lastOn)));
    assert.deepEqual(mine.overdue.map(o => [o.schoolId, o.kind, o.overdue]), [[ID.s1, "hold", 1]], "the past-dated scheduled drill is overdue");
    const district = (await as("supt1")("GET", `/api/safety/drills/report?${range}`)).body.data;
    assert.ok(district.completed.some(c => c.schoolId === ID.s2 && c.kind === "lockdown") && district.completed.some(c => c.schoolId === ID.s1));
    assert.ok(!(await as("p2")("GET", `/api/safety/drills/report?${range}`)).body.data.completed.some(c => c.schoolId === ID.s1), "another school's principal");
    assert.equal(JSON.stringify(district).match(/complian|pass|fail/i), null, "counts and dates, never a verdict");
    for (const q of ["", "from=2026-01-01", `from=${await day(5)}&to=${await day(-5)}`, "from=2026-01-01&to=2028-01-01", "from=x&to=y"])
      assert.equal((await as("p1")("GET", `/api/safety/drills/report?${q}`)).status, 400, q);
    const logged = (await admin.query("SELECT detail FROM audit_events WHERE resource_type IN ('safety_drill','safety_drill_report')")).rows;
    assert.ok(logged.length > 5 && logged.every(l => l.detail === null || /^(kind=\w+|count=\d+|rows=\d+|incident=[0-9a-f-]{36})$/.test(l.detail)), JSON.stringify(logged));
  });
});
