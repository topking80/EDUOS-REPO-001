// IMP-08: in a school with more families than one page of contacts, staff
// find every family by name, and can message any of them: starting a thread
// checks the guardians of the learner it's about, not the first page.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("staff contacts in a large school (IMP-08)", { skip }, () => {
  let db, idp, server, admin; const s = {};
  const as = name => client(server.base, s[name]);
  let last, otherSchool;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    const student = (await admin.query(`INSERT INTO students(district_id,school_id,local_student_number,display_name,grade_level)
      VALUES ($1,$2,'S2-COMMS','School Two Reachability Check','4') RETURNING id`, [ID.d1, ID.s2])).rows[0].id;
    const guardian = (await admin.query(`INSERT INTO users(oidc_issuer,oidc_subject,display_name,email)
      VALUES ($1,'comms-school-two','School Two Unique Guardian','school.two.comms@d1.test') RETURNING id`, [idp.issuer])).rows[0].id;
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,'parent',true)", [guardian, ID.d1, ID.s2]);
    await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES ($1,$2,$3,'parent')", [ID.d1, guardian, student]);
    otherSchool = { student, guardian };
    // 501 more families at school 1; the last learner sorts after every other.
    await admin.query(`WITH n AS (SELECT g FROM generate_series(1, 501) g),
        st AS (INSERT INTO students(district_id,school_id,local_student_number,display_name,grade_level)
               SELECT $1,$2,'BIG-'||g,'Learner '||lpad(g::text,3,'0'),'3' FROM n RETURNING id, local_student_number),
        us AS (INSERT INTO users(oidc_issuer,oidc_subject,display_name,email)
               SELECT 'https://idp.big.test','big-'||g,'Guardian '||lpad(g::text,3,'0'),'big'||g||'@d1.test' FROM n RETURNING id, oidc_subject),
        ms AS (INSERT INTO memberships(user_id,district_id,school_id,role,is_default) SELECT id,$1,$2,'parent',true FROM us RETURNING user_id)
      INSERT INTO student_user_links(district_id,user_id,student_id,relationship)
      SELECT $1, us.id, st.id, 'parent' FROM us JOIN st ON substr(us.oidc_subject,5) = substr(st.local_student_number,5)`, [ID.d1, ID.s1]);
    last = (await admin.query("SELECT s.id AS student, l.user_id AS guardian FROM students s JOIN student_user_links l ON l.student_id=s.id WHERE s.local_student_number='BIG-501'")).rows[0];
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    s.p1 = await login(server.base, idp, "p1", { email_verified: true });
    s.p2 = await login(server.base, idp, "p2", { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the list says there are more; a search finds any family", async () => {
    const all = (await as("p1")("GET", "/api/comms/contacts")).body;
    assert.equal(all.more, true);
    assert.equal(all.data.filter(c => c.role === "parent").length, 500);
    assert.ok(!all.data.some(c => c.user_id === last.guardian), "the last family isn't on the first page");
    const found = (await as("p1")("GET", "/api/comms/contacts?q=Learner%20501")).body;
    assert.deepEqual([found.more, found.data.filter(c => c.role === "parent").map(c => c.user_id)], [false, [last.guardian]]);
    assert.deepEqual((await as("p1")("GET", "/api/comms/contacts?q=Guardian%20501")).body.data.filter(c => c.role === "parent").map(c => c.user_id), [last.guardian]);
    assert.deepEqual((await as("p1")("GET", `/api/comms/contacts?studentId=${last.student}`)).body.data.filter(c => c.role === "parent").map(c => c.user_id), [last.guardian]);
    assert.equal((await as("p1")("GET", "/api/comms/contacts?q=%25")).body.data.filter(c => c.role === "parent").length, 0, "% is a character, not a wildcard");
    assert.equal((await as("p1")("GET", "/api/comms/contacts?q=Learner_501")).body.data.filter(c => c.role === "parent").length, 0, "_ is a character, not a wildcard");
    assert.equal((await as("p1")("GET", "/api/comms/contacts?studentId=nope")).status, 400);
  });

  it("a principal can message a family beyond the first page", async () => {
    const r = await as("p1")("POST", "/api/comms/threads", { kind: "family", subject: "Field trip", studentId: last.student, participantIds: [last.guardian], body: "Hello" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    // Still only that learner's guardians: Alice's parent isn't one.
    const wrong = await as("p1")("POST", "/api/comms/threads", { kind: "family", subject: "x", studentId: last.student, participantIds: [USERS.pa[0]], body: "x" });
    assert.equal(wrong.body.error, "participant_not_allowed");
  });

  it("keeps family search, student lookup, and thread creation inside the school", async () => {
    const byName = await as("p1")("GET", "/api/comms/contacts?q=School%20Two%20Unique%20Guardian");
    assert.equal(byName.status, 200);
    assert.ok(!byName.body.data.some(c => c.user_id === otherSchool.guardian));
    const byStudent = await as("p1")("GET", `/api/comms/contacts?studentId=${otherSchool.student}`);
    assert.equal(byStudent.status, 200);
    assert.ok(!byStudent.body.data.some(c => c.user_id === otherSchool.guardian));
    const thread = await as("p1")("POST", "/api/comms/threads", {
      kind: "family", subject: "x", studentId: otherSchool.student,
      participantIds: [otherSchool.guardian], body: "x"
    });
    assert.equal(thread.status, 403);
    assert.equal(thread.body.error, "participant_not_allowed");

    const control = await as("p2")("GET", "/api/comms/contacts?q=School%20Two%20Unique%20Guardian");
    assert.ok(control.body.data.some(c => c.user_id === otherSchool.guardian));
  });
});
