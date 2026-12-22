// ATH-14 part C step A (db/347): the athletic trainer role. Closed by default
// like the volunteer: every table with row security returns nothing to a
// trainer except their own account rows and notifications, until the
// traveling-team action cards open on purpose. A trainer belongs to one
// school; the school's principal (or the district) makes the account.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("ATH-14C athletic trainer role", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, trainer;
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "pa", "supt1"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the school's principal makes a trainer account at their school; it needs a school; others can't", async () => {
    const body = (sub, school) => ({ displayName: `Trainer ${sub}`, email: `${sub}@d1.test`, oidcSubject: sub, role: "athletic_trainer", schoolId: school });
    const made = await as("p1")("POST", "/api/users", body("at1", ID.s1));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    trainer = (await admin.query("SELECT id FROM users WHERE oidc_subject='at1'")).rows[0].id;
    assert.deepEqual((await admin.query("SELECT role, school_id FROM memberships WHERE user_id=$1", [trainer])).rows, [{ role: "athletic_trainer", school_id: ID.s1 }]);
    assert.equal((await as("p2")("POST", "/api/users", body("at2", ID.s1))).status, 403, "another school's principal");
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("POST", "/api/users", body(`at-${who}`, ID.s1))).status, 403, who);
    assert.equal((await as("supt1")("POST", "/api/users", body("at3", undefined))).body.error, "school_required");
    await assert.rejects(admin.query("INSERT INTO memberships(user_id,district_id,school_id,role) VALUES($1,$2,NULL,'athletic_trainer')", [USERS.pa[0], ID.d1]),
      e => e.code === "23514", "a trainer has a school");
  });

  it("is closed by default: every table is empty to a trainer except their own rows", async () => {
    const A = ["athletic_trainer", trainer, ID.s1];
    const tables = (await admin.query(`SELECT k.relname AS name FROM pg_class k JOIN pg_namespace n ON n.oid=k.relnamespace AND n.nspname='public'
      WHERE k.relkind='r' AND k.relrowsecurity AND has_table_privilege($1, k.oid, 'SELECT')
        AND EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=k.relname AND p.policyname='no_athletic_trainer' AND p.permissive='RESTRICTIVE' AND p.cmd='ALL')
      ORDER BY 1`, [db.names.app])).rows.map(r => r.name);
    assert.ok(tables.length > 100, "the whole schema, not a sample");
    for (const t of ["students", "school_activities", "student_physical_clearances", "activity_roster_entries", "athletic_cross_district_games"]) assert.ok(tables.includes(t), `${t} is closed`);
    const leaks = [];
    for (const t of tables) if ((await asRole(A, `SELECT 1 FROM "${t}" LIMIT 1`)).rowCount) leaks.push(t);
    assert.deepEqual(leaks, [], "no table with row security returns a row to a trainer");
    for (const [t, col] of [["users", "id"], ["memberships", "user_id"]]) {
      const all = (await asRole(A, `SELECT ${col} FROM ${t}`)).rows;
      assert.ok(all.length >= 1 && all.every(r => r[col] === trainer), `${t}: only the trainer's own`);
    }
    assert.equal((await asRole(A, "SELECT 1 FROM district_users WHERE user_id <> $1", [trainer])).rowCount, 0);
    assert.equal((await asRole(A, "SELECT 1 FROM audit_events")).rowCount, 0, "writes the log, never reads it");
    assert.equal((await asRole(A, "UPDATE users SET display_name='x' WHERE id <> $1", [trainer])).rowCount, 0, "no one else's account");
    assert.equal((await asRole(A, "UPDATE memberships SET status='disabled'")).rowCount, 0, "no membership changes");
    // No Health Office reader: the definers answer nothing for the role.
    assert.equal((await asRole(A, "SELECT * FROM eduos_ho_cards(ARRAY[$1]::uuid[], false)", [ID.alice])).rowCount, 0, "no action card");
    assert.equal((await asRole(A, "SELECT * FROM eduos_ho_care_plans($1)", [ID.alice])).rowCount, 0, "no care plan");
    assert.deepEqual((await asRole(A, "SELECT eduos_ho_school_students() AS s")).rows[0].s, [], "no school roster");
  });

  it("signs in to notifications and the scoped sports list, never the general directory", async () => {
    const session = await login(server.base, idp, "at1", { email_verified: true, email: "at1@d1.test" });
    assert.equal(session.status, 303, JSON.stringify(session));
    const me = client(server.base, session);
    const who = await me("GET", "/api/me");
    assert.equal(who.body.role, "athletic_trainer", JSON.stringify(who.body));
    assert.equal((await me("GET", "/api/notifications")).status, 200);
    assert.equal((await me("GET", "/api/sports/physical-teams")).status, 200);
    for (const path of ["/api/students", "/api/health/visits", "/api/health/school/cards", "/api/activities", "/api/athletics/cross-district-games"]) {
      const r = await me("GET", path);
      assert.ok([403, 404].includes(r.status) || (r.status === 200 && (r.body.data ?? []).length === 0), `${path}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
    }
  });
});
