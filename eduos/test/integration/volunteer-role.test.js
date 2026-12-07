// OPS-11 slice 5a: the volunteer role. Closed by default like the chief of
// staff (db/259): every table with row security returns nothing to a
// volunteer except their own account, certification and assignments. The
// school's leads certify a volunteer with an expiry (on the school's own date)
// and assign them to an activity; nobody else does, and nobody sees another
// school's volunteers.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("OPS-11 volunteer role", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, vol, vol2, volOther, programId, soon, today;
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const T1 = ["teacher", USERS.t1[0], ID.s1], P1 = ["principal", USERS.p1[0], ID.s1];
  const account = async (who, sub, role, school = undefined) => {
    const made = await as(who)("POST", "/api/users", { displayName: `Vol ${sub}`, email: `${sub}@d1.test`, oidcSubject: sub, role, schoolId: school });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return (await admin.query("SELECT id FROM users WHERE oidc_subject=$1", [sub])).rows[0].id;
  };
  const certify = (who, userId, expiresOn, extra = {}) => as(who)("POST", "/api/volunteers/certifications", { userId, expiresOn, ...extra });
  const assign = (who, id, userId) => as(who)("POST", `/api/activities/${id}/volunteers`, { userId });

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    const d = (await admin.query("SELECT to_char(now() AT TIME ZONE 'America/New_York','YYYY-MM-DD') AS d, to_char((now() AT TIME ZONE 'America/New_York')::date + 400,'YYYY-MM-DD') AS soon")).rows[0];
    today = d.d; soon = d.soon;
    programId = (await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,description,status,created_by) VALUES($1,$2,'program','After School Art','','published',$3) RETURNING id", [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'advisor',$5)", [ID.d1, ID.s1, programId, USERS.t1[0], USERS.p1[0]]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "tp", "pa", "supt1"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a school's principal makes a volunteer account; it belongs to one school", async () => {
    vol = await account("p1", "vol1", "volunteer", ID.s1);
    vol2 = await account("p1", "vol2", "volunteer", ID.s1);
    volOther = await account("p2", "vol3", "volunteer", ID.s2);
    const rows = (await admin.query("SELECT user_id, school_id, role FROM memberships WHERE user_id=ANY($1)", [[vol, volOther]])).rows;
    assert.deepEqual(rows.map(r => [r.role, r.school_id]).sort(), [["volunteer", ID.s1], ["volunteer", ID.s2]].sort());
    assert.equal((await as("t1")("POST", "/api/users", { displayName: "No", email: "no@d1.test", oidcSubject: "no1", role: "volunteer", schoolId: ID.s1 })).status, 403, "a teacher makes no accounts");
    await assert.rejects(admin.query("INSERT INTO memberships(user_id,district_id,school_id,role) VALUES($1,$2,NULL,'volunteer')", [USERS.pa[0], ID.d1]), e => e.code === "23514", "a volunteer has a school");
  });

  it("the school's leads certify with an expiry on the school's date, and end it; nobody else does", async () => {
    const yesterday = (await admin.query("SELECT to_char((now() AT TIME ZONE 'America/New_York')::date - 1,'YYYY-MM-DD') AS d")).rows[0].d;
    const far = (await admin.query("SELECT to_char((now() AT TIME ZONE 'America/New_York')::date + 1100,'YYYY-MM-DD') AS d")).rows[0].d;
    assert.equal((await certify("p1", vol, yesterday)).body.error, "volunteer_refused", "already expired");
    assert.equal((await certify("p1", vol, today)).body.error, "volunteer_refused", "expires today is not in the future");
    assert.equal((await certify("p1", vol, far)).body.error, "volunteer_refused", "more than three years");
    assert.equal((await certify("p1", USERS.t1[0], soon)).body.error, "volunteer_refused", "not a volunteer");
    assert.equal((await certify("p1", volOther, soon)).body.error, "volunteer_refused", "another school's volunteer");
    assert.equal((await certify("p2", vol, soon)).body.error, "volunteer_refused", "another school's principal");
    for (const who of ["t1", "pa"]) assert.equal((await certify(who, vol, soon)).status, 403, who);
    for (const bad of [{ userId: "x", expiresOn: soon }, { userId: vol, expiresOn: "2030-02-30" }, { userId: vol, expiresOn: "soon" }, { userId: vol }, { userId: vol, expiresOn: soon, note: "x" }, { userId: vol, expiresOn: soon, schoolId: ID.s1 }])
      assert.equal((await as("p1")("POST", "/api/volunteers/certifications", bad)).status, 400, JSON.stringify(bad));
    const made = await certify("p1", vol, soon);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await certify("p1", vol, soon)).body.error, "volunteer_exists");
    const row = (await admin.query("SELECT * FROM volunteer_certifications WHERE id=$1", [made.body.data.id])).rows[0];
    assert.equal(row.certified_by, USERS.p1[0]); assert.equal(row.ended_at, null);
    const list = (await as("p1")("GET", "/api/volunteers")).body.data;
    assert.deepEqual(list.map(v => [v.userId, v.expiresOn, v.expired]), [[vol, soon, false]]);
    assert.equal((await as("p2")("GET", "/api/volunteers")).body.data.length, 0, "another school sees none");
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("GET", "/api/volunteers")).status, 403, who);
    // The superintendent names a school.
    assert.equal((await as("supt1")("GET", "/api/volunteers")).status, 400);
    assert.equal((await as("supt1")("GET", `/api/volunteers?schoolId=${ID.s1}`)).body.data.length, 1);
    assert.equal((await certify("supt1", vol2, soon, { schoolId: ID.s1 })).status, 201, "the district");
    // An expiry that has passed shows as expired and cannot take an assignment.
    await admin.query("UPDATE volunteer_certifications SET expires_on = ($2)::date WHERE user_id=$1", [vol2, yesterday]);
    assert.equal((await as("p1")("GET", "/api/volunteers")).body.data.find(v => v.userId === vol2).expired, true);
    assert.equal((await assign("p1", programId, vol2)).body.error, "volunteer_refused", "an expired certification");
    // Ending.
    const id = made.body.data.id;
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("POST", `/api/volunteers/certifications/${id}/end`, {})).status, 403, who);
    assert.equal((await as("p2")("POST", `/api/volunteers/certifications/${id}/end`, {})).status, 404, "another school");
    assert.equal((await as("p1")("POST", `/api/volunteers/certifications/${id}/end`, { x: 1 })).status, 400);
    assert.equal((await as("p1")("POST", `/api/volunteers/certifications/${id}/end`, {})).status, 200);
    assert.equal((await as("p1")("POST", `/api/volunteers/certifications/${id}/end`, {})).status, 404, "once");
    assert.equal((await assign("p1", programId, vol)).body.error, "volunteer_refused", "an ended certification");
    await assert.rejects(asRole(P1, "UPDATE volunteer_certifications SET ended_at=now() WHERE id=$1", [id]), e => e.code === "23514", "an ended certification stays as it was");
    assert.equal((await certify("p1", vol, soon)).status, 201, "certified again after the end");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM volunteer_certifications WHERE user_id=$1", [vol])).rows[0].n, 2, "the ended one is kept");
    // A disabled membership cannot be certified (a live one would otherwise answer volunteer_exists).
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [vol]);
    assert.equal((await certify("p1", vol, soon)).body.error, "volunteer_refused", "not an active volunteer");
    await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1", [vol]);
  });

  it("assignments need a live certification and stay apart from the activity's staff", async () => {
    const made = await assign("p1", programId, vol);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await assign("p1", programId, vol)).body.error, "volunteer_exists");
    assert.equal((await assign("p1", programId, USERS.t1[0])).body.error, "volunteer_refused", "a teacher has no certification");
    for (const who of ["t1", "pa"]) assert.equal((await assign(who, programId, vol)).status, 403, who);
    assert.equal((await assign("p2", programId, vol)).status, 404, "another school");
    for (const bad of [{}, { userId: "x" }, { userId: vol, extra: 1 }]) assert.equal((await as("p1")("POST", `/api/activities/${programId}/volunteers`, bad)).status, 400);
    const seen = who => as(who)("GET", `/api/activities/${programId}/volunteers`);
    assert.deepEqual((await seen("p1")).body.data.map(v => v.userId), [vol]);
    assert.deepEqual((await seen("t1")).body.data.map(v => v.userId), [vol], "the activity's own staff");
    assert.equal((await seen("tp")).status, 403, "a teacher not on the activity");
    assert.equal((await seen("pa")).status, 403);
    assert.equal((await seen("p2")).status, 404);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM activity_staff WHERE user_id=$1", [vol])).rows[0].n, 0, "never on the activity's staff list");
    // Direct SQL as the runtime role.
    assert.equal((await asRole(T1, "SELECT 1 FROM volunteer_certifications")).rowCount, 0, "a teacher reads no certification");
    assert.equal((await asRole(T1, "SELECT 1 FROM activity_volunteers")).rowCount, 1, "the activity's staff read its volunteers");
    assert.equal((await asRole(["teacher", USERS.tp[0], ID.s1], "SELECT 1 FROM activity_volunteers")).rowCount, 0);
    await assert.rejects(asRole(["parent", USERS.pa[0], ID.s1], "INSERT INTO activity_volunteers(district_id,school_id,activity_id,user_id,assigned_by) VALUES($1,$2,$3,$4,$5)", [ID.d1, ID.s1, programId, vol, USERS.pa[0]]), e => e.code === "42501" || e.code === "23514", "a parent inserts nothing (the guard reads as the caller, so it refuses first)");
    await assert.rejects(asRole(P1, "DELETE FROM activity_volunteers"), e => e.code === "42501");
    const id = made.body.data.id;
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("POST", `/api/activities/volunteers/${id}/end`, {})).status, 403, who);
    assert.equal((await as("p2")("POST", `/api/activities/volunteers/${id}/end`, {})).status, 404);
    assert.equal((await as("p1")("POST", `/api/activities/volunteers/${id}/end`, {})).status, 200);
    assert.equal((await as("p1")("POST", `/api/activities/volunteers/${id}/end`, {})).status, 404, "once");
    await assert.rejects(asRole(P1, "UPDATE activity_volunteers SET ended_at=now() WHERE id=$1", [id]), e => e.code === "23514", "an ended assignment stays as it was");
    assert.equal((await seen("p1")).body.data.length, 0);
    assert.equal((await assign("p1", programId, vol)).status, 201, "assigned again after the end");
  });

  it("is closed by default: every table is empty to a volunteer except their own rows", async () => {
    const V = ["volunteer", vol, ID.s1];
    // Every table the runtime role can read that rls-coverage lists as closed to the volunteer (the others are reviewed there).
    const tables = (await admin.query(`SELECT k.relname AS name FROM pg_class k JOIN pg_namespace n ON n.oid=k.relnamespace AND n.nspname='public'
      WHERE k.relkind='r' AND k.relrowsecurity AND has_table_privilege($1, k.oid, 'SELECT')
        AND EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=k.relname AND p.policyname='no_volunteer' AND p.permissive='RESTRICTIVE' AND p.cmd='ALL')
      ORDER BY 1`, [db.names.app])).rows.map(r => r.name);
    assert.ok(tables.length > 100, "the whole schema, not a sample");
    for (const open of ["users", "memberships", "district_users", "audit_events", "volunteer_certifications", "activity_volunteers"]) assert.ok(!tables.includes(open), `${open} is reviewed, not blanket-closed`);
    const leaks = [];
    for (const t of tables) if ((await asRole(V, `SELECT 1 FROM "${t}" LIMIT 1`)).rowCount) leaks.push(t);
    assert.deepEqual(leaks, [], "no table with row security returns a row to a volunteer");
    // What the role may read is only its own.
    for (const [t, col] of [["users", "id"], ["memberships", "user_id"], ["volunteer_certifications", "user_id"], ["activity_volunteers", "user_id"]]) {
      const all = (await asRole(V, `SELECT ${col} FROM ${t}`)).rows;
      assert.ok(all.length >= 1 && all.every(r => r[col] === vol), `${t}: only the volunteer's own`);
    }
    assert.equal((await asRole(V, "SELECT 1 FROM district_users WHERE user_id <> $1", [vol])).rowCount, 0);
    assert.equal((await asRole(V, "SELECT 1 FROM audit_events")).rowCount, 0, "writes the log, never reads it");
    assert.equal((await asRole(V, "UPDATE users SET display_name='x' WHERE id <> $1", [vol])).rowCount, 0, "no one else's account");
    assert.equal((await asRole(V, "UPDATE memberships SET status='disabled'")).rowCount, 0, "no membership changes");
    await assert.rejects(asRole(V, "INSERT INTO volunteer_certifications(district_id,school_id,user_id,expires_on,certified_by) VALUES($1,$2,$3,$4,$3)", [ID.d1, ID.s1, vol, soon]), e => e.code === "42501", "no self-certification");
    await assert.rejects(asRole(V, "INSERT INTO activity_volunteers(district_id,school_id,activity_id,user_id,assigned_by) VALUES($1,$2,$3,$4,$4)", [ID.d1, ID.s1, programId, vol]), e => e.code === "42501", "no self-assignment");
    // Through the API: no permission, and the session still works.
    const session = await login(server.base, idp, "vol1", { email_verified: true, email: "vol1@d1.test" });
    assert.equal(session.status, 303, JSON.stringify(session));
    const me = client(server.base, session);
    assert.equal((await me("GET", "/api/students")).status, 403);
    assert.equal((await me("GET", "/api/volunteers")).status, 403);
    assert.equal((await me("GET", `/api/activities/${programId}/volunteers`)).status, 404, "the activity is not visible to a volunteer");
  });
});
