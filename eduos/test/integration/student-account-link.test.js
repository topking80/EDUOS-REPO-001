// A principal or superintendent links a student account to its own record: the
// learner then sees that record and no other, and unlinking ends the view.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("student account link", { skip }, () => {
  let db, idp, server, admin, s = {}, bobAccount, other, elsewhere;
  const as = name => client(server.base, s[name]);
  const create = async (by, sub, schoolId) => {
    const r = await as(by)("POST", "/api/users", { displayName: sub, email: `${sub}@d1.test`, oidcSubject: sub, role: "pupil", schoolId });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.data.id;
  };
  const link = (by, studentId, userId) => as(by)("POST", `/api/students/${studentId}/account`, { userId });

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["p1", "p2", "t1", "pa", "vp1", "supt1", "supt2"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    bobAccount = await create("p1", "bob-account", ID.s1);
    other = await create("p1", "other-account", ID.s1);
    elsewhere = await create("p2", "s2-account", ID.s2);
    s.bob = await login(server.base, idp, "bob-account", { email: "bob-account@d1.test", email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("a student account sees no record before it is linked", async () => {
    assert.equal((await as("bob")("GET", `/api/students/${ID.bob}`)).status, 404);
  });

  it("only the student's principal or the superintendent can link it", async () => {
    for (const n of ["t1", "pa", "vp1", "bob"]) assert.equal((await link(n, ID.bob, bobAccount)).status, 403, n);
    assert.equal((await link("p2", ID.bob, bobAccount)).status, 404, "another school");
    assert.equal((await link("supt2", ID.bob, bobAccount)).status, 404, "another district");
    assert.equal((await as("t1")("GET", "/api/student-accounts")).status, 403);
  });

  it("refuses an account that is not a student account at that school", async () => {
    for (const userId of [elsewhere, USERS.t1[0], USERS.pa[0]])
      assert.equal((await link("p1", ID.bob, userId)).body.error, "student_account_not_at_school", userId);
    assert.equal((await link("supt1", ID.bob, elsewhere)).body.error, "student_account_not_at_school");
  });

  it("linking lets the learner see their own record and nobody else's", async () => {
    const r = await link("p1", ID.bob, bobAccount);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await link("p1", ID.bob, bobAccount)).status, 200, "linking again changes nothing");
    assert.equal((await as("bob")("GET", `/api/students/${ID.bob}`)).status, 200);
    assert.equal((await as("bob")("GET", `/api/students/${ID.alice}`)).status, 404);
    assert.ok((await as("p1")("GET", "/api/student-accounts")).body.data.some(l => l.user_id === bobAccount && l.student_id === ID.bob));
    assert.ok(!(await as("p2")("GET", "/api/student-accounts")).body.data.length, "another school sees none");
    assert.ok(!(await as("supt2")("GET", "/api/student-accounts")).body.data.length, "another district sees none");
    const filter = `/api/student-accounts?schoolId=${ID.s1}&ids=${bobAccount}&q=bob-account&limit=1`;
    const matching = await as("supt1")("GET", filter);
    assert.deepEqual(matching.body.data.map(row => row.student_id), [ID.bob]);
    assert.equal(matching.body.page.nextOffset, null);
    for (const who of ["p2", "supt2"])
      assert.deepEqual((await as(who)("GET", filter)).body.data, []);
    assert.equal((await as("t1")("GET", filter)).status, 403);
    assert.deepEqual((await as("p1")("GET", filter.replace(ID.s1, ID.s2))).body.data, []);
    assert.deepEqual((await as("p1")("GET", filter.replace("bob-account", "unmatched"))).body.data, []);
    assert.equal((await as("p1")("GET", "/api/student-accounts?ids=bad")).status, 400);
    const audit = await admin.query("SELECT 1 FROM audit_events WHERE action='link_student_account' AND resource_id=$1", [ID.bob]);
    assert.equal(audit.rowCount, 1);
  });

  it("keeps one account per student and one student per account", async () => {
    assert.equal((await link("p1", ID.bob, other)).body.error, "student_already_linked");
    assert.equal((await link("p1", ID.alice, bobAccount)).body.error, "account_already_linked");
    const rivals = [await create("p2", "carol-one", ID.s2), await create("p2", "carol-two", ID.s2)];
    const raced = await Promise.all(rivals.map(userId => link("p2", ID.carol, userId)));
    assert.deepEqual(raced.map(r => r.status).sort(), [200, 409], "two at once: one wins");
  });

  it("unlinking needs a reason and ends the view at once; linking again restores it", async () => {
    const unlink = body => as("p1")("POST", `/api/students/${ID.bob}/account/${bobAccount}/unlink`, body);
    assert.equal((await as("vp1")("POST", `/api/students/${ID.bob}/account/${bobAccount}/unlink`, { reason: "test" })).body.error, "principal_only");
    for (const n of ["t1", "pa", "bob"])
      assert.equal((await as(n)("POST", `/api/students/${ID.bob}/account/${bobAccount}/unlink`, { reason: "test" })).body.error, "school_leaders_only", n);
    for (const n of ["p2", "supt2"])
      assert.equal((await as(n)("POST", `/api/students/${ID.bob}/account/${bobAccount}/unlink`, { reason: "test" })).status, 404, n);
    assert.equal((await as("bob")("GET", `/api/students/${ID.bob}`)).status, 200, "refused unlinks change nothing");
    // A vice principal can't link or unlink, but can read their school's list.
    const seen = await as("vp1")("GET", "/api/student-accounts");
    assert.equal(seen.status, 200, JSON.stringify(seen.body));
    assert.ok(seen.body.data.some(l => l.user_id === bobAccount && l.student_id === ID.bob), "a vice principal reads the list");
    assert.equal((await unlink({})).body.error, "reason_required");
    assert.equal((await unlink({ reason: "Linked to the wrong child" })).status, 200);
    assert.equal((await as("bob")("GET", `/api/students/${ID.bob}`)).status, 404);
    assert.equal((await unlink({ reason: "again" })).body.error, "no_active_student_account");
    assert.equal((await link("p1", ID.bob, bobAccount)).status, 200);
    assert.equal((await as("bob")("GET", `/api/students/${ID.bob}`)).status, 200);
  });
});
