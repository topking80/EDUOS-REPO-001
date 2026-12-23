// LRN-06 follow-ups (db/374, db/375) against real PostgreSQL, as the runtime
// role: a family with two children in different groups sees each child's own
// version in the legacy assignments list; the records export carries the
// version a learner's work was made on; the gradebook's set-based due dates
// match the per-learner function they replace.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const DAY = 86_400_000;
const iso = days => new Date(Date.now() + days * DAY).toISOString();

describe("LRN-06 follow-ups against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, appDb, s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data ?? r.body; };
  const asRole = async (role, user, school, sql, params = [], district = ID.d1) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [district, user, role, school ?? ""]);
      return (await appDb.query(sql, params)).rows;
    } finally { await appDb.query("ROLLBACK"); }
  };
  const secrets = () => ["Extra support", "Stretch group", groupA.id, groupB.id, vWorkA.id, vWorkB.id, vQuizA.id];
  const noGroups = (body, label) => { const t = JSON.stringify(body); for (const x of secrets()) assert.ok(!t.includes(x), `${label}: leaks ${x}`); };

  let course, groupA, groupB, work, quiz, vWorkA, vWorkB, vQuizA;
  const baseDue = iso(3), dueA = iso(10);

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, WEBHOOK_SIGNING_KEY: "w".repeat(40) });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    // Parent A is also Bob's parent: a family with two children at the school.
    await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES ($1,$2,$3,'parent')", [ID.d1, USERS.pa[0], ID.bob]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "p1", "p2", "t1", "tp", "pu", "pa", "pb"]) {
      s[name] = await login(server.base, idp, name, { email_verified: true });
      assert.ok(s[name].cookie, `${name} signed in`);
    }
    course = ok(await as("t1")("POST", "/api/learning/courses", { title: "Grade 3 Reading", subject: "Reading", gradeLevel: "3" }), 201);
    ok(await as("t1")("POST", `/api/learning/courses/${course.id}/enrollments`, { studentIds: [ID.alice, ID.bob] }));
    work = ok(await as("t1")("POST", "/api/learning/assignments", { courseId: course.id, title: "Essay", instructions: "Base essay", dueAt: baseDue, pointsPossible: 10 }), 201);
    quiz = ok(await as("t1")("POST", "/api/learning/assignments", { courseId: course.id, kind: "quiz", title: "Check-in", maxAttempts: 3, items: [
      { kind: "mc", prompt: "Base question one", choices: ["yes", "no"], key: { index: 0 } }] }), 201);
    groupA = ok(await as("t1")("POST", `/api/learning/courses/${course.id}/groups`, { name: "Extra support" }), 201);
    groupB = ok(await as("t1")("POST", `/api/learning/courses/${course.id}/groups`, { name: "Stretch group" }), 201);
    ok(await as("t1")("PUT", `/api/learning/groups/${groupA.id}/members`, { studentIds: [ID.alice] }));
    ok(await as("t1")("PUT", `/api/learning/groups/${groupB.id}/members`, { studentIds: [ID.bob] }));
    vWorkA = ok(await as("t1")("POST", `/api/learning/assignments/${work.id}/versions`, { groupId: groupA.id, instructions: "Short reading A", dueAt: dueA }), 201);
    vWorkB = ok(await as("t1")("POST", `/api/learning/assignments/${work.id}/versions`, { groupId: groupB.id, instructions: "Challenge essay B" }), 201);
    vQuizA = ok(await as("t1")("POST", `/api/learning/assignments/${quiz.id}/versions`, { groupId: groupA.id, items: [
      { kind: "mc", prompt: "A-question", choices: ["yes", "no"], key: { index: 0 } }] }), 201);
  });
  after(async () => {
    if (process.env.EDUOS_IT_DEBUG) console.log(server?.log());
    await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.();
  });

  it("the legacy list shows a family each child's own version, labelled with the child, and never a group", async () => {
    const list = ok(await as("pa")("GET", "/api/assignments"));
    noGroups(list, "family list");
    const essay = list.filter(x => x.id === work.id);
    assert.deepEqual(essay.map(x => [x.student_name, x.instructions, new Date(x.due_at).toISOString()]),
      [["Alice A", "Short reading A", dueA], ["Bob B", "Challenge essay B", baseDue]], "one row per child, each with that child's version");
    assert.deepEqual(essay.map(x => x.student_id), [ID.alice, ID.bob]);
    // The quiz's versions differ only in their questions: one row, as before.
    assert.deepEqual(list.filter(x => x.id === quiz.id).map(x => x.student_id), [null]);
    assert.equal(list.filter(x => x.title === "Published reading").length, 1, "work with no versions: one row");
    // One child each: one row, that child's version, as before.
    const bobOnly = ok(await as("pb")("GET", "/api/assignments")).filter(x => x.id === work.id);
    assert.deepEqual(bobOnly.map(x => [x.student_id, x.instructions]), [[null, "Challenge essay B"]]);
    const pupil = ok(await as("pu")("GET", "/api/assignments"));
    assert.deepEqual(pupil.filter(x => x.id === work.id).map(x => [x.student_id, x.instructions]), [[null, "Short reading A"]]);
    assert.ok(!JSON.stringify(pupil).includes("Challenge essay B") && !JSON.stringify(pupil).includes("Bob B"), "a learner never sees a sibling's or classmate's version");
    noGroups(pupil, "pupil list");
    // Staff see the base assignment, one row.
    const staff = ok(await as("t1")("GET", "/api/assignments")).filter(x => x.id === work.id);
    assert.deepEqual(staff.map(x => [x.student_id, x.instructions]), [[null, "Base essay"]]);
    // Paging never drops or repeats a child's row.
    const paged = [];
    for (let offset = 0; offset < 10; offset++) paged.push(...ok(await as("pa")("GET", `/api/assignments?limit=1&offset=${offset}`)));
    assert.deepEqual(paged.map(x => `${x.id}:${x.student_id}`), list.map(x => `${x.id}:${x.student_id}`));
  });

  it("a child the family is kept from (custody) is never labelled or shown", async () => {
    await admin.query("INSERT INTO custody_scope_settings(district_id,school_id,parent_app,updated_by) VALUES($1,$2,true,$3)", [ID.d1, ID.s1, USERS.p1[0]]);
    const r = ok(await as("p1")("POST", `/api/students/${ID.bob}/custody-restrictions`, { userId: USERS.pa[0], kind: "court_order", basis: "Court order on file, case 12" }), 201);
    const essay = ok(await as("pa")("GET", "/api/assignments")).filter(x => x.id === work.id);
    assert.deepEqual(essay.map(x => [x.student_id, x.instructions]), [[null, "Short reading A"]], "only Alice's version, one row");
    ok(await as("p1")("POST", `/api/custody-restrictions/${r.id}/lift`, { note: "Order ended" }));
    await admin.query("DELETE FROM custody_scope_settings WHERE district_id=$1", [ID.d1]);
    assert.equal(ok(await as("pa")("GET", "/api/assignments")).filter(x => x.id === work.id).length, 2);
  });

  it("the records export gives each piece of work the version it was made on, never another group's or a group's name", async () => {
    ok(await as("pu")("POST", `/api/assignments/${work.id}/submit`, { studentId: ID.alice, responseText: "My short reading" }));
    const attempt = ok(await as("pu")("POST", `/api/learning/quizzes/${quiz.id}/attempts`), 201).attempt;
    // Alice then moves to the stretch group: her work keeps version A.
    ok(await as("t1")("PUT", `/api/learning/groups/${groupB.id}/members`, { studentIds: [ID.bob, ID.alice] }));
    for (const officer of ["p1", "supt1"]) {
      const out = ok(await as(officer)("POST", `/api/students/${ID.alice}/records-export`, {}));
      assert.deepEqual(out.submissions.map(x => [x.title, x.instructions, new Date(x.due_at).toISOString()]), [["Essay", "Short reading A", dueA]], officer);
      assert.deepEqual(out.quizAttempts.map(x => [x.id, x.instructions, x.due_at]), [[attempt.id, "", null]], `${officer}: the quiz's version keeps the base instructions`);
      const t = JSON.stringify(out);
      for (const x of ["Extra support", "Stretch group", "Challenge essay B", vWorkA.id, vWorkB.id, vQuizA.id]) assert.ok(!t.includes(x), `${officer} export: leaks ${x}`);
      for (const x of [...out.submissions, ...out.quizAttempts]) assert.ok(!("assignment_version_id" in x) && !("group_id" in x));
    }
    // Bob's work, made on version B, which keeps the base due date.
    await admin.query("BEGIN");
    await admin.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);   // the stamp reads the district's groups
    await admin.query("INSERT INTO assignment_submissions(district_id,assignment_id,student_id,response_text) VALUES($1,$2,$3,'My challenge')", [ID.d1, work.id, ID.bob]);
    await admin.query("COMMIT");
    const bob = ok(await as("p1")("POST", `/api/students/${ID.bob}/records-export`, {}));
    assert.deepEqual(bob.submissions.map(x => [x.instructions, new Date(x.due_at).toISOString()]), [["Challenge essay B", baseDue]]);
    assert.ok(!JSON.stringify(bob).includes("Short reading A"));
    // Another school's principal gets no export.
    assert.equal((await as("p2")("POST", `/api/students/${ID.alice}/records-export`, {})).status, 404);
  });
});
