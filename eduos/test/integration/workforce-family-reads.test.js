// LRN-12 reads for the learner and the family (db/412): a linked parent, or the learner themselves,
// sees the live workforce credentials recorded for the learner and nothing else. Negative cases:
// another family, staff, another district, a custody-restricted guardian, a signed-out caller, the
// parent after the student holds their own rights; the runtime role gains no direct table access.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const family = id => `/api/family/children/${id}/workforce-credentials`;
const mine = "/api/my/workforce-credentials";
const attainments = id => `/api/learning/workforce-credentials/${id}/attainments`;

describe("LRN-12 family and learner reads", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime;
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
  const expected = [
    { credential_code: "comptia_a_plus", earned_on: "2025-07-01", expires_on: "2028-07-01", school_year: "2025-2026", category: "information_technology", label: "CompTIA A+" },
    { credential_code: "cpr_first_aid_aed", earned_on: "2025-06-30", school_year: "2024-2025", category: "safety", label: "CPR, First Aid and AED" },
  ];

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); runtime = new pg.Client(db.appUrl);
    await admin.connect(); await runtime.connect();
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    const make = async code => {
      const { rows: [{ id }] } = await admin.query("INSERT INTO workforce_credentials (district_id,credential_code,created_by) VALUES ($1,$2,$3) RETURNING id", [ID.d1, code, USERS.supt1[0]]);
      await admin.query("UPDATE workforce_credentials SET status='published',published_by=$2 WHERE id=$1", [id, USERS.supt1[0]]);
      return id;
    };
    const cpr = await make("cpr_first_aid_aed"), comptia = await make("comptia_a_plus"), osha = await make("osha_10_general_industry");
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "t1", "pa", "pb", "pu", "tp"]) sessions[name] = await login(server.base, idp, name);
    const earn = (id, earned_on, extra = {}) => call("p1", "POST", attainments(id), { student_id: ID.alice, earned_on, verification_code: "issuer_report_received", ...extra });
    assert.equal((await earn(cpr, "2025-06-30")).status, 201);
    assert.equal((await earn(comptia, "2025-07-01", { expires_on: "2028-07-01" })).status, 201);
    const bad = await earn(osha, "2025-07-02"); assert.equal(bad.status, 201);
    assert.equal((await call("p1", "POST", `/api/learning/workforce-credential-attainments/${bad.body.data.id}/void`, { reason_code: "entered_in_error" })).status, 200);
  });
  after(async () => { await runtime?.end(); await admin?.end(); await server?.stop(); await idp?.close(); await db?.drop(); });

  it("a linked parent and the learner both see live credentials, newest first; no recorder, id, verification or void history", async () => {
    for (const [name, path] of [["pa", family(ID.alice)], ["pu", mine]]) {
      const r = await call(name, "GET", path);
      assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.body)}`);
      assert.deepEqual(r.body.data, expected, name);
      assert.equal(r.headers.get("cache-control"), "no-store");
      const text = JSON.stringify(r.body);
      assert.ok(!/recorded_by|voided|void_reason|verification|"id"|osha/i.test(text) && !text.includes(USERS.p1[0]), `${name}: no person, id, verification or voided record`);
    }
  });

  it("nobody else reads it: another family, staff, another district, the wrong route, a signed-out caller; bad input is 400", async () => {
    assert.equal((await read("pb")).status, 404, "another child's parent");
    assert.deepEqual((await read("pb", ID.bob)).body.data, [], "their own child is empty, not an error");
    for (const name of ["pu", "t1", "p1", "supt1", "supt2", "tp"]) assert.equal((await read(name)).status, 404, `${name} is not a guardian`);
    for (const name of ["pa", "pb", "t1", "p1", "supt1", "supt2", "tp"]) assert.equal((await call(name, "GET", mine)).status, 404, `${name} is not a learner`);
    for (const path of [family(ID.alice), mine]) assert.equal((await fetch(`${server.base}${path}`)).status, 401);
    assert.equal((await read("pa", "not-a-uuid")).status, 400);
    for (const path of [`${family(ID.alice)}?all=1`, `${mine}?student=${ID.bob}`]) assert.equal((await call(path === mine ? "pu" : "pa", "GET", path)).status, 400);
  });

  it("a parent's view ends when the student holds their own rights, the learner's does not; a deleted learner has nothing", async () => {
    const tr = await admin.query("INSERT INTO student_rights_transitions(district_id,school_id,student_id,basis,effective_on,recorded_by) VALUES ($1,$2,$3,'age_18',current_date,$4) RETURNING id", [ID.d1, ID.s1, ID.alice, USERS.p1[0]]);
    try {
      assert.equal((await read("pa")).status, 404, "the guardian's view ends at the transfer");
      assert.equal((await call("pu", "GET", mine)).status, 200, "the learner still reads their own list");
      assert.deepEqual(await asRows("pa", "SELECT * FROM eduos_workforce_family_records($1)", [ID.alice]), [], "the function itself stops, not only the route");
    } finally { await admin.query("DELETE FROM student_rights_transitions WHERE id=$1", [tr.rows[0].id]); }
    assert.equal((await read("pa")).status, 200);
    await admin.query("UPDATE students SET records_deleted_at=now() WHERE id=$1", [ID.alice]);
    try { assert.deepEqual(await asRows("pu", "SELECT * FROM eduos_workforce_family_records($1)", [ID.alice]), []); }
    finally { await admin.query("UPDATE students SET records_deleted_at=NULL WHERE id=$1", [ID.alice]); }
  });

  it("a custody restriction closes the parent's view only where the school extends it to the parent app; the learner is unaffected", async () => {
    await admin.query("INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by) VALUES($1,$2,$3,$4,'court_order','Test order',$5)",
      [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    assert.equal((await read("pa")).status, 200, "a restriction alone does not reach the parent app");
    await admin.query("INSERT INTO custody_scope_settings(district_id,school_id,parent_app,updated_by) VALUES($1,$2,true,$3)", [ID.d1, ID.s1, USERS.p1[0]]);
    assert.equal((await read("pa")).status, 404, "the school's choice closes it");
    assert.equal((await call("pu", "GET", mine)).status, 200);
  });

  it("the runtime role gains no direct access: the table stays staff-only, and the function is empty for non-guardians", async () => {
    assert.deepEqual(await asRows("pb", "SELECT * FROM student_credential_attainments"), [], "a parent reads no table rows");
    assert.deepEqual(await asRows("pu", "SELECT * FROM student_credential_attainments"), [], "a learner reads no table rows");
    for (const name of ["pb", "t1", "p1"]) assert.deepEqual(await asRows(name, "SELECT * FROM eduos_workforce_family_records($1)", [ID.alice]), [], name);
    assert.equal((await asRows("pu", "SELECT * FROM eduos_workforce_family_records($1)", [ID.alice])).length, 2, "the learner's own rows");
  });
});
