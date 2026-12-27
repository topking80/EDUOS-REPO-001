// LRN-11 family read (db/411): a linked parent sees their own child's live completed milestones and
// nothing else. Negative cases: another family, the learner, staff, another district, a custody-restricted
// guardian where the school extends the restriction, a signed-out caller; the runtime role gains no direct access.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const family = id => `/api/family/children/${id}/readiness`;
const records = id => `/api/learning/readiness-milestones/${id}/records`;

describe("LRN-11 family read", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, graduation, fair, voided;
  const sessions = {};
  const call = (name, method, path, body) => client(server.base, sessions[name])(method, path, body);
  const asRows = async (name, sql, params = []) => {
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true), set_config('app.user_id',$3,true), set_config('app.role',$4,true), set_config('app.membership_role',$4,true)",
        [ID.d1, ID.s1, USERS[name][0], USERS[name][3][0][2]]);
      return (await runtime.query(sql, params)).rows;
    } finally { await runtime.query("ROLLBACK"); }
  };
  const read = (name, id = ID.alice) => call(name, "GET", family(id));

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); runtime = new pg.Client(db.appUrl);
    await admin.connect(); await runtime.connect();
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    const make = async code => {
      const { rows: [{ id }] } = await admin.query("INSERT INTO readiness_milestones (district_id,code,grade_min,grade_max,created_by) VALUES ($1,$2,'K','3',$3) RETURNING id", [ID.d1, code, USERS.supt1[0]]);
      await admin.query("UPDATE readiness_milestones SET status='published',published_by=$2 WHERE id=$1", [id, USERS.supt1[0]]);
      return id;
    };
    graduation = await make("graduation_plan_meeting"); fair = await make("career_fair_attended"); voided = await make("job_shadow_completed");
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "t1", "pa", "pb", "pu", "tp"]) sessions[name] = await login(server.base, idp, name);
    for (const [milestone, completed_on] of [[graduation, "2025-06-30"], [fair, "2025-07-01"], [voided, "2025-07-02"]]) {
      assert.equal((await call("p1", "POST", records(milestone), { student_id: ID.alice, completed_on })).status, 201);
    }
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    const { rows: [{ id }] } = await admin.query("SELECT id FROM student_readiness_records WHERE milestone_id=$1", [voided]);
    assert.equal((await call("p1", "POST", `/api/learning/readiness-records/${id}/void`, { reason: "duplicate" })).status, 200);
  });
  after(async () => { await runtime?.end(); await admin?.end(); await server?.stop(); await idp?.close(); await db?.drop(); });

  it("a linked parent sees live completions, newest first, with the fixed label; no recorder, id or void history", async () => {
    const r = await read("pa");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data, [
      { code: "career_fair_attended", completed_on: "2025-07-01", school_year: "2025-2026", category: "career_exploration", label: "Attended a career fair" },
      { code: "graduation_plan_meeting", completed_on: "2025-06-30", school_year: "2024-2025", category: "academic", label: "Completed a graduation plan meeting" },
    ]);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const text = JSON.stringify(r.body);
    assert.ok(!/recorded_by|voided|void_reason|"id"|job_shadow/i.test(text) && !text.includes(USERS.p1[0]), "no person, id or voided record");
  });

  it("nobody else reads it: another family, the learner, staff, another district, a signed-out caller; bad input is 400", async () => {
    assert.equal((await read("pb")).status, 404, "another child's parent");
    assert.equal((await read("pb", ID.bob)).status, 200, "their own child is empty, not an error");
    assert.deepEqual((await read("pb", ID.bob)).body.data, []);
    for (const name of ["pu", "t1", "p1", "supt1", "supt2"]) assert.equal((await read(name)).status, 404, `${name} is not a guardian`);
    assert.equal((await fetch(`${server.base}${family(ID.alice)}`)).status, 401);
    assert.equal((await read("pa", "not-a-uuid")).status, 400);
    assert.equal((await call("pa", "GET", `${family(ID.alice)}?all=1`)).status, 400);
  });

  it("it stops once the student holds their own rights, and for a student whose records were deleted", async () => {
    const tr = await admin.query("INSERT INTO student_rights_transitions(district_id,school_id,student_id,basis,effective_on,recorded_by) VALUES ($1,$2,$3,'age_18',current_date,$4) RETURNING id", [ID.d1, ID.s1, ID.alice, USERS.p1[0]]);
    try {
      assert.equal((await read("pa")).status, 404, "the guardian's view ends at the transfer");
      assert.deepEqual(await asRows("pa", "SELECT * FROM eduos_readiness_family_records($1)", [ID.alice]), []);
    } finally { await admin.query("DELETE FROM student_rights_transitions WHERE id=$1", [tr.rows[0].id]); }
    assert.equal((await read("pa")).status, 200, "and returns when the transfer is gone");
    await admin.query("UPDATE students SET records_deleted_at=now() WHERE id=$1", [ID.alice]);
    try { assert.deepEqual(await asRows("pa", "SELECT * FROM eduos_readiness_family_records($1)", [ID.alice]), [], "a deleted learner has nothing to read"); }
    finally { await admin.query("UPDATE students SET records_deleted_at=NULL WHERE id=$1", [ID.alice]); }
  });

  it("a teacher who is also a linked parent reads as the parent, not as staff", async () => {
    const linked = await admin.query("SELECT 1 FROM student_user_links WHERE user_id=$1 AND student_id=$2 AND status='active'", [USERS.tp[0], ID.alice]);
    assert.equal(linked.rowCount, 1, "the seed links this teacher-parent to Alice");
    assert.equal((await read("tp")).status, 404, "the staff session is refused although the link is active");
  });

  it("a custody restriction closes it only where the school extends it to the parent app", async () => {
    await admin.query("INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by) VALUES($1,$2,$3,$4,'court_order','Test order',$5)",
      [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    assert.equal((await read("pa")).status, 200, "a restriction alone does not reach the parent app");
    await admin.query("INSERT INTO custody_scope_settings(district_id,school_id,parent_app,updated_by) VALUES($1,$2,true,$3)", [ID.d1, ID.s1, USERS.p1[0]]);
    assert.equal((await read("pa")).status, 404, "the school's choice closes it");
  });

  it("the runtime role gains no direct access: a parent still sees no table rows, and the function is empty for others", async () => {
    assert.deepEqual(await asRows("pb", "SELECT * FROM student_readiness_records"), [], "the table stays staff-only");
    assert.deepEqual(await asRows("pb", "SELECT * FROM eduos_readiness_family_records($1)", [ID.alice]), [], "not Alice's parent");
    assert.deepEqual(await asRows("t1", "SELECT * FROM eduos_readiness_family_records($1)", [ID.alice]), [], "a teacher is not a parent");
    assert.deepEqual(await asRows("pu", "SELECT * FROM eduos_readiness_family_records($1)", [ID.alice]), [], "the pupil is not a parent");
  });
});
