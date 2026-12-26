// LRN-06 follow-ups (db/374, db/376) against real PostgreSQL, as the runtime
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
// The per-learner, per-assignment query courseGradeData ran before db/376.
const OLD_DUES = `SELECT x.id AS assignment_id,s.id AS student_id,v.due_at FROM unnest($1::uuid[]) x(id) CROSS JOIN unnest($2::uuid[]) s(id)
  CROSS JOIN LATERAL eduos_learner_version_of(x.id,s.id,false) v WHERE v.due_at IS NOT NULL`;
const NEW_DUES = "SELECT assignment_id,student_id,due_at FROM eduos_course_version_dues($1,$2::uuid[])";
const key = rows => rows.map(r => `${r.assignment_id}:${r.student_id}:${new Date(r.due_at).toISOString()}`).sort();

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
      // Owner, 23 Dec 2026 ("Leave them out"): an export can reach the family, so group memberships and their ids never go in it.
      assert.ok(!("course_group_members" in (out.otherRecords || {})) && !("course_groups" in (out.otherRecords || {})), `${officer} export: group memberships`);
      for (const x of [groupA.id, groupB.id]) assert.ok(!t.includes(x), `${officer} export: leaks a group id`);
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

  it("the gradebook's set-based due dates are the same as the per-learner function's, for every role", async () => {
    // More variety: a quiz whose group B version moves its due date, work whose A version does, a draft.
    const quiz2 = ok(await as("t1")("POST", "/api/learning/assignments", { courseId: course.id, kind: "quiz", title: "Exit ticket", dueAt: baseDue, items: [
      { kind: "mc", prompt: "Q", choices: ["a", "b"], key: { index: 0 } }] }), 201);
    ok(await as("t1")("POST", `/api/learning/assignments/${quiz2.id}/versions`, { groupId: groupB.id, dueAt: iso(5) }), 201);
    const work2 = ok(await as("t1")("POST", "/api/learning/assignments", { courseId: course.id, title: "Poem", instructions: "Write a poem", dueAt: iso(-2), pointsPossible: 5 }), 201);
    ok(await as("t1")("POST", `/api/learning/assignments/${work2.id}/versions`, { groupId: groupB.id, dueAt: iso(4) }), 201);
    const groupC = ok(await as("t1")("POST", `/api/learning/courses/${course.id}/groups`, { name: "Third" }), 201);
    ok(await as("t1")("PUT", `/api/learning/groups/${groupC.id}/members`, { studentIds: [ID.bob] }));
    const ids = (await admin.query("SELECT id FROM assignments WHERE course_id=$1 AND status IN ('published','closed')", [course.id])).rows.map(r => r.id);
    const learners = [ID.alice, ID.bob, ID.carol];
    const roles = [["teacher", USERS.t1[0], ID.s1], ["principal", USERS.p1[0], ID.s1], ["superintendent", USERS.supt1[0], null], ["pupil", USERS.pu[0], ID.s1],
      ["parent", USERS.pa[0], ID.s1], ["parent", USERS.pb[0], ID.s1], ["teacher", USERS.tp[0], ID.s1], ["principal", USERS.p2[0], ID.s2], ["superintendent", USERS.supt2[0], null, ID.d2]];
    let nonEmpty = 0;
    for (const [role, user, school, district] of roles) {
      const before = key(await asRole(role, user, school, OLD_DUES, [ids, learners], district));
      const now = key(await asRole(role, user, school, NEW_DUES, [course.id, learners], district));
      assert.deepEqual(now, before, `${role} ${user}`);
      if (before.length) nonEmpty++;
    }
    assert.ok(nonEmpty >= 4, "staff and families get due dates; the test isn't comparing empty sets");
    assert.deepEqual(key(await asRole("pupil", USERS.pu[0], ID.s1, NEW_DUES, [course.id, [ID.bob]])), [], "a learner never gets a classmate's due dates");
    assert.deepEqual(key(await asRole("teacher", USERS.tp[0], ID.s1, NEW_DUES, [course.id, learners])), [], "another course's teacher gets nothing");
    // The gradebook itself: every cell's due date is the old function's, or the base assignment's.
    const old = new Map((await asRole("teacher", USERS.t1[0], ID.s1, OLD_DUES, [ids, [ID.alice, ID.bob]])).map(r => [`${r.assignment_id}:${r.student_id}`, new Date(r.due_at).toISOString()]));
    const base = new Map((await admin.query("SELECT id,due_at FROM assignments WHERE course_id=$1", [course.id])).rows.map(r => [r.id, r.due_at && r.due_at.toISOString()]));
    const gb = ok(await as("t1")("GET", `/api/learning/courses/${course.id}/gradebook`));
    let cells = 0;
    for (const st of gb.students) for (const c of st.cells) {
      cells++;
      assert.equal(c.dueAt && new Date(c.dueAt).toISOString(), old.get(`${c.assignmentId}:${st.id}`) ?? base.get(c.assignmentId), `${st.id} ${c.assignmentId}`);
    }
    assert.ok(cells >= 8);
    const bobPoem = gb.students.find(x => x.id === ID.bob).cells.find(c => c.assignmentId === work2.id);
    assert.equal(bobPoem.missing, true, "Bob's group C has no version: the base date has passed");
    const prog = ok(await as("pa")("GET", `/api/learning/progress?studentId=${ID.alice}`));
    const alicePoem = prog.courses.find(c => c.id === course.id).work.find(x => x.id === work2.id);
    assert.equal(new Date(alicePoem.dueAt).toISOString(), old.get(`${work2.id}:${ID.alice}`), "Alice is in B: B's later date, for her family too");
    assert.notEqual(old.get(`${work2.id}:${ID.alice}`), base.get(work2.id));
  });

  it("a learner's extra time applies to their own version of a timed quiz, and only to them", async () => {
    ok(await as("t1")("PUT", `/api/learning/groups/${groupA.id}/members`, { studentIds: [ID.alice] })); // an earlier test moved her
    const timed = ok(await as("t1")("POST", "/api/learning/assignments", { courseId: course.id, kind: "quiz", title: "Timed check", timeLimitMinutes: 20, items: [
      { kind: "mc", prompt: "Base timed question", choices: ["yes", "no"], key: { index: 0 } }] }), 201);
    ok(await as("t1")("POST", `/api/learning/assignments/${timed.id}/versions`, { groupId: groupA.id, items: [
      { kind: "mc", prompt: "A-timed question", choices: ["yes", "no"], key: { index: 0 } }] }), 201);
    ok(await as("t1")("PUT", `/api/learning/accommodations/${ID.alice}`, { extraTimePct: 50, readAloud: true }));
    assert.equal(ok(await as("pu")("GET", `/api/learning/assignments/${timed.id}`)).effectiveMinutes, 30, "told before starting");
    const { attempt } = ok(await as("pu")("POST", `/api/learning/quizzes/${timed.id}/attempts`), 201);
    assert.deepEqual(attempt.items.map(i => i.prompt), ["A-timed question"], "her group's version");
    assert.equal(attempt.extraTimePct, 50); assert.equal(attempt.readAloud, true);
    const minutes = (await admin.query("SELECT extract(epoch FROM deadline_at-started_at)/60 AS m FROM quiz_attempts WHERE id=$1", [attempt.id])).rows[0].m;
    assert.equal(Number(minutes), 30, "20 minutes and half as much again");
    const plan = ok(await as("t1")("GET", `/api/learning/accommodations?courseId=${course.id}`));
    assert.equal(plan.find(x => x.student_id === ID.bob).extra_time_pct, 0, "Bob's time is unchanged");
  });

  it("on a course of 30 learners and 40 assignments the set-based query matches, and is timed", async t => {
    const big = ok(await as("t1")("POST", "/api/learning/courses", { title: "Big class", subject: "Math", gradeLevel: "3" }), 201);
    await admin.query("BEGIN");
    await admin.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);   // the submission stamp reads the district's groups
    const kids = (await admin.query(`INSERT INTO students(district_id,school_id,local_student_number,display_name,grade_level)
        SELECT $1,$2,'BIG-'||n,'Learner '||n,'3' FROM generate_series(1,30) n RETURNING id`, [ID.d1, ID.s1])).rows.map(r => r.id);
    await admin.query("INSERT INTO course_enrollments(course_id,district_id,student_id) SELECT $1,$2,unnest($3::uuid[])", [big.id, ID.d1, kids]);
    const groups = (await admin.query("INSERT INTO course_groups(district_id,course_id,name,created_by) SELECT $1,$2,'G'||n,$3 FROM generate_series(1,3) n RETURNING id",
      [ID.d1, big.id, USERS.t1[0]])).rows.map(r => r.id);
    // 10 learners in each group.
    await admin.query("INSERT INTO course_group_members(course_id,student_id,group_id,district_id,added_by) SELECT $1,k,($2::uuid[])[1 + (i % 3)],$3,$4 FROM unnest($5::uuid[]) WITH ORDINALITY x(k,i)",
      [big.id, groups, ID.d1, USERS.t1[0], kids]);
    const work = (await admin.query(`INSERT INTO assignments(district_id,school_id,created_by,title,instructions,due_at,status,course_id,kind,points_possible)
        SELECT $1,$2,$3,'Task '||n,'Do task '||n,now() + (n - 20) * interval '1 day','published',$4,CASE WHEN n % 4 = 0 THEN 'quiz' ELSE 'work' END,10
          FROM generate_series(1,40) n RETURNING id,kind`, [ID.d1, ID.s1, USERS.t1[0], big.id])).rows;
    // Two of three groups get a version with its own due date on each assignment.
    await admin.query(`INSERT INTO assignment_versions(district_id,assignment_id,group_id,due_at,created_by)
        SELECT $1,a,g,now() + (gi * 3) * interval '1 day',$2 FROM unnest($3::uuid[]) a CROSS JOIN unnest($4::uuid[]) WITH ORDINALITY y(g,gi) WHERE gi <= 2`,
      [ID.d1, USERS.t1[0], work.map(w => w.id), groups]);
    // A third of the learners submitted half the classwork, then a tenth of them moved group.
    const workIds = work.filter(w => w.kind === "work").map(w => w.id);
    await admin.query("INSERT INTO assignment_submissions(district_id,assignment_id,student_id,response_text) SELECT $1,a,k,'done' FROM unnest($2::uuid[]) a CROSS JOIN unnest($3::uuid[]) k",
      [ID.d1, workIds.slice(0, workIds.length / 2), kids.slice(0, 10)]);
    await admin.query("UPDATE course_group_members SET group_id=$1 WHERE course_id=$2 AND student_id=ANY($3::uuid[])", [groups[2], big.id, kids.slice(0, 3)]);
    await admin.query("COMMIT");

    const ids = work.map(w => w.id);
    const before = key(await asRole("teacher", USERS.t1[0], ID.s1, OLD_DUES, [ids, kids]));
    assert.deepEqual(key(await asRole("teacher", USERS.t1[0], ID.s1, NEW_DUES, [big.id, kids])), before);
    assert.ok(before.length > 500, `due dates to compare: ${before.length}`);
    const time = async (sql, params, runs = 5) => {
      const ms = [];
      for (let i = 0; i < runs; i++) { const t0 = process.hrtime.bigint(); await asRole("teacher", USERS.t1[0], ID.s1, sql, params); ms.push(Number(process.hrtime.bigint() - t0) / 1e6); }
      return ms.sort((x, y) => x - y)[Math.floor(runs / 2)].toFixed(1);
    };
    const oldMs = await time(OLD_DUES, [ids, kids]), newMs = await time(NEW_DUES, [big.id, kids]);
    const t0 = Date.now(); ok(await as("t1")("GET", `/api/learning/courses/${big.id}/gradebook`)); const gbMs = Date.now() - t0;
    t.diagnostic(`30 learners x 40 assignments: per-learner function ${oldMs} ms, set-based ${newMs} ms (median of 5); gradebook request ${gbMs} ms`);
  });
});
