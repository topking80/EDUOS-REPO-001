// APP-13 (1.3a) acceptance: facilities inspections. The school's maintenance
// staff and principals record a check; needs work opens a facilities work
// order. The district reads every school; other schools, roles and districts
// are refused, and the database (db/242) refuses the same on direct SQL.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const MAINT1 = "a0000000-0000-4000-8000-0000000007a1"; // maintenance at school 1
const MAINT2 = "a0000000-0000-4000-8000-0000000007a2"; // maintenance at school 2

describe("APP-13 facilities inspections", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {};
  const as = name => client(server.base, sessions[name]);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const record = (name, body) => as(name)("POST", "/api/facilities/inspections", body);
  const list = async (name, query = "") => expect(await as(name)("GET", `/api/facilities/inspections${query}`), 200);
  // Direct SQL as the runtime role in someone's context, rolled back.
  const asRole = async ([role, user, school, district = ID.d1], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),
        set_config('app.school_id',$4,true)`, [district, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const M1 = ["maintenance", MAINT1, ID.s1], P2 = ["principal", USERS.p2[0], ID.s2], SUPT = ["superintendent", USERS.supt1[0], null],
    TEACH = ["teacher", USERS.t1[0], ID.s1], PARENT = ["parent", USERS.pa[0], null];
  const refuses = async (who, sql, params, codes) => assert.rejects(asRole(who, sql, params), e => [codes].flat().includes(e.code), `${who[0]}: ${sql}`);
  const insertSql = "INSERT INTO facility_inspections(district_id,school_id,area,result,inspected_by,work_id) VALUES($1,$2,$3,$4,$5,$6)";
  const work = async (school, domain) => (await admin.query(`INSERT INTO school_service_work(district_id,school_id,domain,kind,summary,created_by)
    VALUES($1,$2,$3,'other','Fixture',$4) RETURNING id`, [ID.d1, school, domain, USERS.p1[0]])).rows[0].id;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, school] of [[MAINT1, "inspect-m1", ID.s1], [MAINT2, "inspect-m2", ID.s2]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,$3,$3,$4,'active')", [id, idp.issuer, sub, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'maintenance',true)", [id, ID.d1, school]);
    }
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "t1", "pa", "supt1", "supt2"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    for (const sub of ["inspect-m1", "inspect-m2"]) sessions[sub] = await login(server.base, idp, sub, { email: `${sub}@test.invalid`, email_verified: true });
  });
  afterEach(async () => {
    await admin.query("DELETE FROM facility_inspections");
    await admin.query("DELETE FROM school_service_work WHERE district_id=$1", [ID.d1]);
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a pass is a record; needs work opens the school's facilities work order; the school and district read them", async () => {
    const pass = expect(await record("inspect-m1", { area: "  Gym doors  ", result: "pass" }), 201);
    assert.equal(pass.area, "Gym doors");
    assert.equal(pass.school_id, ID.s1);
    assert.equal(pass.inspected_by, MAINT1);
    assert.ok(!("note" in pass) && !("work_id" in pass), "null optional keys are omitted");
    const today = (await admin.query("SELECT (now() AT TIME ZONE (SELECT timezone FROM schools WHERE id=$1))::date::text AS d", [ID.s1])).rows[0].d;
    assert.equal((await admin.query("SELECT inspected_on::text AS d FROM facility_inspections WHERE id=$1", [pass.id])).rows[0].d, today);

    const needs = expect(await record("p1", { area: "Boiler room", result: "needs_work", note: "Pressure gauge reads high", priority: "high" }), 201);
    const order = (await admin.query("SELECT school_id,domain,kind,priority,summary,details,created_by,status FROM school_service_work WHERE id=$1", [needs.work_id])).rows[0];
    assert.deepEqual(order, { school_id: ID.s1, domain: "facilities", kind: "inspection", priority: "high", summary: "Inspection: Boiler room",
      details: "Pressure gauge reads high", created_by: USERS.p1[0], status: "open" });
    expect(await record("vp1", { area: "Stairwell B", result: "needs_work" }), 201);
    assert.equal((await admin.query("SELECT priority FROM school_service_work WHERE kind='inspection' AND summary='Inspection: Stairwell B'")).rows[0].priority, "normal");
    expect(await record("inspect-m2", { area: "Roof", result: "pass" }), 201);

    assert.deepEqual((await list("inspect-m1")).map(r => r.area), ["Stairwell B", "Boiler room", "Gym doors"]);
    assert.equal((await list("p1")).length, 3);
    assert.deepEqual((await list("p2")).map(r => r.area), ["Roof"]);
    assert.equal((await list("supt1")).length, 4);
    assert.deepEqual((await list("supt1", `?schoolId=${ID.s2}`)).map(r => r.area), ["Roof"]);
    assert.equal((await list("supt2")).length, 0, "another district sees nothing");
  });

  it("other roles, schools and bad input are refused through the API", async () => {
    for (const who of ["t1", "pa", "supt1"]) expect(await record(who, { area: "Hall", result: "pass" }), 403, "inspections_forbidden");
    for (const who of ["t1", "pa"]) expect(await as(who)("GET", "/api/facilities/inspections"), 403, "inspections_forbidden");
    expect(await as("p1")("GET", `/api/facilities/inspections?schoolId=${ID.s2}`), 403, "inspections_forbidden");
    expect(await as("supt1")("GET", "/api/facilities/inspections?schoolId=x"), 400, "invalid_school_id");
    for (const body of [{ result: "pass" }, { area: "  ", result: "pass" }, { area: "x".repeat(121), result: "pass" }, { area: "Hall", result: "fail" },
      { area: "Hall", result: "pass", note: 5 }, { area: "Hall", result: "pass", note: " " }, { area: "Hall", result: "pass", note: "x".repeat(501) },
      { area: "Hall", result: "pass", priority: "high" }, { area: "Hall", result: "needs_work", priority: "soon" }, { area: 7, result: "pass" }])
      expect(await record("inspect-m1", body), 400, "invalid_inspection");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM facility_inspections")).rows[0].n, 0);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM school_service_work WHERE kind='inspection'")).rows[0].n, 0);
  });

  it("the database holds the same scope, the link to a work order and the record on direct SQL", async () => {
    const s1Order = await work(ID.s1, "facilities"), s2Order = await work(ID.s2, "facilities"), counseling = await work(ID.s1, "counseling");
    // Allowed: the school's own maintenance staff, as themselves.
    assert.equal((await asRole(M1, `${insertSql} RETURNING id`, [ID.d1, ID.s1, "Hall", "needs_work", MAINT1, s1Order])).rowCount, 1);
    for (const [who, params] of [[TEACH, [ID.d1, ID.s1, "Hall", "pass", USERS.t1[0], null]], [PARENT, [ID.d1, ID.s1, "Hall", "pass", USERS.pa[0], null]],
      [P2, [ID.d1, ID.s1, "Hall", "pass", USERS.p2[0], null]], [SUPT, [ID.d1, ID.s1, "Hall", "pass", USERS.supt1[0], null]],
      [M1, [ID.d1, ID.s1, "Hall", "pass", USERS.p1[0], null]]])
      await refuses(who, insertSql, params, "42501");
    for (const order of [s2Order, counseling]) await refuses(M1, insertSql, [ID.d1, ID.s1, "Hall", "needs_work", MAINT1, order], "23514");
    await refuses(M1, insertSql, [ID.d1, ID.s1, "Hall", "needs_work", MAINT1, null], "23514");
    await refuses(M1, insertSql, [ID.d1, ID.s1, "Hall", "pass", MAINT1, s1Order], "23514");
    // The date and the time are the database's, never the caller's.
    await refuses(M1, "INSERT INTO facility_inspections(district_id,school_id,area,result,inspected_by,inspected_on) VALUES($1,$2,'Hall','pass',$3,'2020-01-01')", [ID.d1, ID.s1, MAINT1], "42501");
    await refuses(M1, "INSERT INTO facility_inspections(district_id,school_id,area,result,inspected_by,created_at) VALUES($1,$2,'Hall','pass',$3,now())", [ID.d1, ID.s1, MAINT1], "42501");

    await admin.query("INSERT INTO facility_inspections(district_id,school_id,area,result,inspected_on,inspected_by) VALUES($1,$2,'Hall','pass',current_date,$3),($1,$4,'Roof','pass',current_date,$5)",
      [ID.d1, ID.s1, MAINT1, ID.s2, MAINT2]);
    for (const sql of ["UPDATE facility_inspections SET result='pass'", "DELETE FROM facility_inspections"]) await refuses(M1, sql, [], "42501");
    for (const [who, count] of [[M1, 1], [P2, 1], [SUPT, 2], [TEACH, 0], [PARENT, 0], [["superintendent", USERS.supt2[0], null, ID.d2], 0]])
      assert.equal((await asRole(who, "SELECT id FROM facility_inspections")).rowCount, count, `${who[0]} ${who[2]}`);
  });
});
