// SAFE-08 slice 1 acceptance: a school's leaders record that they verified a
// student's emergency contacts and a linked family member records that they
// confirmed them. Each check is who and when, and no contact data. The rules hold
// on direct SQL as the runtime role (db/267).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("SAFE-08 emergency contact checks", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {};
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], P2 = ["principal", USERS.p2[0], ID.s2], T1 = ["teacher", USERS.t1[0], ID.s1], PA = ["parent", USERS.pa[0], ID.s1], PB = ["parent", USERS.pb[0], ID.s1];
  const INSERT = "INSERT INTO emergency_contact_checks(district_id,student_id,kind) VALUES($1,$2,$3)";
  const verify = (who, student) => as(who)("POST", `/api/students/${student}/emergency-contact-checks/verify`, {});
  const confirm = (who, student) => as(who)("POST", `/api/students/${student}/emergency-contact-checks/confirm`, {});
  const count = async student => +(await admin.query("SELECT count(*) FROM emergency_contact_checks WHERE student_id=$1", [student])).rows[0].count;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "supt1", "t1", "pa", "pb", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a leader verifies and a parent confirms; each is who and when, with no contact data", async () => {
    const none = await as("pa")("GET", `/api/students/${ID.alice}/emergency-contact-checks`);
    assert.equal(none.body.data.staffVerified, null);
    assert.equal(none.body.data.familyConfirmed, null);
    assert.ok(none.body.data.contactsChangedAt === null || Number.isFinite(Date.parse(none.body.data.contactsChangedAt)), "baseline marker is absent or has a valid source-change timestamp from fixture seeding");
    assert.deepEqual([none.body.data.staffVerifiedCurrent, none.body.data.familyConfirmedCurrent, none.body.data.staffVerifiedLapsed, none.body.data.familyConfirmedLapsed], [false, false, false, false]);
    const v = await verify("p1", ID.alice), c = await confirm("pa", ID.alice);
    assert.deepEqual([v.status, v.body.data.kind, c.status, c.body.data.kind], [201, "staff_verified", 201, "family_confirmed"], JSON.stringify([v.body, c.body]));
    assert.deepEqual(Object.keys(v.body.data).sort(), ["checkedAt", "id", "kind"]);
    assert.equal((await verify("vp1", ID.alice)).status, 201, "a vice principal is a school leader too");
    const row = (await admin.query("SELECT checked_by,school_id FROM emergency_contact_checks WHERE id=$1", [v.body.data.id])).rows[0];
    assert.deepEqual([row.checked_by, row.school_id], [USERS.p1[0], ID.s1], "the database set the school and who");
    for (const who of ["p1", "pa"]) {
      const g = await as(who)("GET", `/api/students/${ID.alice}/emergency-contact-checks`);
      assert.deepEqual(Object.keys(g.body.data).sort(), ["contactsChangedAt", "familyConfirmed", "familyConfirmedCurrent", "familyConfirmedLapsed", "staffVerified", "staffVerifiedCurrent", "staffVerifiedLapsed"].sort());
      assert.ok(g.body.data.staffVerified && g.body.data.familyConfirmed, who);
    }
    assert.equal((await verify("supt1", ID.carol)).status, 201, "the superintendent, for any school");
    assert.ok((await admin.query("SELECT 1 FROM audit_events WHERE action IN ('verify','confirm') AND resource_type='emergency_contact_check'")).rowCount >= 3);
  });

  it("nobody else can check, or read the checks of, a student", async () => {
    const before = await count(ID.bob);
    for (const [who, label] of [["t1", "teacher"], ["pu", "pupil"], ["pa", "parent"]]) assert.equal((await verify(who, ID.bob)).status, 403, `verify as ${label}`);
    for (const [who, label] of [["p1", "principal"], ["t1", "teacher"], ["pu", "pupil"]]) assert.equal((await confirm(who, ID.bob)).status, 403, `confirm as ${label}`);
    assert.equal((await confirm("pa", ID.bob)).status, 404, "a parent of another child");
    assert.equal((await verify("p2", ID.bob)).status, 404, "another school's principal");
    assert.equal(await count(ID.bob), before);
    assert.equal((await as("pb")("GET", `/api/students/${ID.alice}/emergency-contact-checks`)).status, 404, "another family");
    assert.equal((await as("p2")("GET", `/api/students/${ID.alice}/emergency-contact-checks`)).status, 404, "another school");
    for (const bad of ["not-an-id"]) assert.equal((await verify("p1", bad)).status, 400);
    assert.equal((await as("p1")("POST", `/api/students/${ID.bob}/emergency-contact-checks/verify`, { kind: "family_confirmed" })).status, 400, "no body keys");
  });

  it("a custody-restricted parent or one whose link ended cannot confirm", async () => {
    await admin.query("INSERT INTO student_custody_restrictions(district_id, school_id, student_id, restricted_user_id, kind, basis, set_by) VALUES ($1,$2,$3,$4,'court_order','Court order on file',$5)",
      [ID.d1, ID.s1, ID.bob, USERS.pb[0], USERS.p1[0]]);
    assert.ok([403, 404].includes((await confirm("pb", ID.bob)).status));
    assert.equal(await count(ID.bob), 0);
    await admin.query("UPDATE student_custody_restrictions SET lifted_at=now(), lifted_by=$2, lift_note='Order lifted' WHERE student_id=$1", [ID.bob, USERS.p1[0]]);
    await admin.query("UPDATE student_user_links SET status='disabled' WHERE student_id=$1 AND user_id=$2", [ID.bob, USERS.pb[0]]);
    assert.ok([403, 404].includes((await confirm("pb", ID.bob)).status), "a disabled link");
    await admin.query("UPDATE student_user_links SET status='active' WHERE student_id=$1 AND user_id=$2", [ID.bob, USERS.pb[0]]);
    assert.equal((await confirm("pb", ID.bob)).status, 201, "an active link and no restriction");
  });

  it("direct SQL as the runtime role does no more than the API", async () => {
    // The kind must match who is asking.
    await assert.rejects(asRole(PA, INSERT, [ID.d1, ID.alice, "staff_verified"]), e => e.code === "42501", "a parent cannot verify");
    await assert.rejects(asRole(P1, INSERT, [ID.d1, ID.alice, "family_confirmed"]), e => e.code === "42501", "a principal cannot confirm");
    await assert.rejects(asRole(T1, INSERT, [ID.d1, ID.alice, "staff_verified"]), e => e.code === "42501", "a teacher");
    await assert.rejects(asRole(P2, INSERT, [ID.d1, ID.alice, "staff_verified"]), e => ["42501", "23514"].includes(e.code), "another school's principal (cannot see the student)");
    await assert.rejects(asRole(PB, INSERT, [ID.d1, ID.alice, "family_confirmed"]), e => ["42501", "23514"].includes(e.code), "a parent of another child");
    // Who and when are set by the database; the columns cannot be named.
    await assert.rejects(asRole(P1, "INSERT INTO emergency_contact_checks(district_id,student_id,kind,checked_by) VALUES($1,$2,'staff_verified',$3)", [ID.d1, ID.alice, USERS.t1[0]]), e => e.code === "42501");
    await assert.rejects(asRole(P1, "INSERT INTO emergency_contact_checks(district_id,student_id,kind,checked_at) VALUES($1,$2,'staff_verified','2020-01-01')", [ID.d1, ID.alice]), e => e.code === "42501");
    const ok = await asRole(P1, `${INSERT} RETURNING checked_by, school_id`, [ID.d1, ID.alice, "staff_verified"]);
    assert.deepEqual([ok.rows[0].checked_by, ok.rows[0].school_id], [USERS.p1[0], ID.s1]);
    // Append-only.
    await assert.rejects(asRole(P1, "UPDATE emergency_contact_checks SET kind='family_confirmed'"), e => e.code === "42501");
    await assert.rejects(asRole(P1, "DELETE FROM emergency_contact_checks"), e => e.code === "42501");
    // Reads: leaders their school's, a family their child's, nobody else.
    assert.ok((await asRole(P1, "SELECT 1 FROM emergency_contact_checks WHERE student_id=$1", [ID.alice])).rowCount >= 2);
    assert.ok((await asRole(PA, "SELECT 1 FROM emergency_contact_checks WHERE student_id=$1", [ID.alice])).rowCount >= 2);
    for (const [who, label] of [[T1, "teacher"], [P2, "another school's principal"], [PB, "another family"]])
      assert.equal((await asRole(who, "SELECT 1 FROM emergency_contact_checks WHERE student_id=$1", [ID.alice])).rowCount, 0, label);
  });
});
