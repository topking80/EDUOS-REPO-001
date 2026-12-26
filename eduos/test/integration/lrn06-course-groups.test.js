// LRN-06 slice 1 (db/374): course groups and assignment versions against real
// PostgreSQL, as the runtime role. The course's teacher places learners by
// hand; every learner and family read path shows only the learner's own
// version, and no learner or family route returns a group, its name or its id.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const PUB = "a0000000-0000-4000-8000-0000000000b6"; // a pupil account for Bob
const DAY = 86_400_000;
const iso = days => new Date(Date.now() + days * DAY).toISOString();

describe("LRN-06 course groups and assignment versions against real PostgreSQL", { skip }, () => {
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
  // Nothing about groups in what a learner or family is sent.
  const secrets = () => ["Extra support", "Stretch group", groupA.id, groupB.id, vWorkA.id, vWorkB.id, vQuizA.id];
  const noGroups = (body, label) => { const t = JSON.stringify(body); for (const x of secrets()) assert.ok(!t.includes(x), `${label}: leaks ${x}`); };

  let course, otherCourse, groupA, groupB, otherGroup, lesson, work, quiz, vWorkA, vWorkB, vQuizA, attemptA;
  const baseDue = iso(3), dueA = iso(10);

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, WEBHOOK_SIGNING_KEY: "w".repeat(40) });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,'pubob','Pupil Bob','pupil.bob@d1.test')", [PUB, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,'pupil',true)", [PUB, ID.d1, ID.s1]);
    await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES ($1,$2,$3,'pupil')", [ID.d1, PUB, ID.bob]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "p1", "p2", "vp1", "t1", "tp", "pu", "pa", "pb", "supt2"]) {
      s[name] = await login(server.base, idp, name, { email_verified: true });
      assert.ok(s[name].cookie, `${name} signed in`);
    }
    s.pubob = await login(server.base, idp, "pubob", { email: "pupil.bob@d1.test", email_verified: true });
    assert.ok(s.pubob.cookie);

    course = ok(await as("t1")("POST", "/api/learning/courses", { title: "Grade 3 Reading", subject: "Reading", gradeLevel: "3" }), 201);
    ok(await as("t1")("POST", `/api/learning/courses/${course.id}/enrollments`, { studentIds: [ID.alice, ID.bob] }));
    otherCourse = ok(await as("tp")("POST", "/api/learning/courses", { title: "Grade 3 Art", subject: "Art", gradeLevel: "3" }), 201);
    ok(await as("tp")("POST", `/api/learning/courses/${otherCourse.id}/enrollments`, { studentIds: [ID.alice] }));
    const unit = ok(await as("t1")("POST", `/api/learning/courses/${course.id}/units`, { title: "Accounts" }), 201);
    lesson = ok(await as("t1")("POST", "/api/learning/lessons", { courseId: course.id, unitId: unit.id, title: "Firsthand accounts", objective: "I can compare accounts.",
      content: "Read two accounts of the same day and compare them.", status: "published" }), 201);
    work = ok(await as("t1")("POST", "/api/learning/assignments", { courseId: course.id, lessonId: lesson.id, title: "Essay", instructions: "Base essay", dueAt: baseDue, pointsPossible: 10 }), 201);
    quiz = ok(await as("t1")("POST", "/api/learning/assignments", { courseId: course.id, kind: "quiz", title: "Check-in", maxAttempts: 3, items: [
      { kind: "mc", prompt: "Base question one", choices: ["yes", "no"], key: { index: 0 } },
      { kind: "numeric", prompt: "Base question two: 2+2", key: { value: "4" } }] }), 201);
  });
  after(async () => {
    if (process.env.EDUOS_IT_DEBUG) console.log(server?.log());
    await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.();
  });

  it("only the course's teacher makes groups; staff who may read them do, and no one else", async () => {
    assert.equal((await as("t1")("POST", `/api/learning/courses/${course.id}/groups`, { name: "  " })).status, 400);
    groupA = ok(await as("t1")("POST", `/api/learning/courses/${course.id}/groups`, { name: "Extra support" }), 201);
    groupB = ok(await as("t1")("POST", `/api/learning/courses/${course.id}/groups`, { name: "Stretch group" }), 201);
    assert.equal((await as("t1")("POST", `/api/learning/courses/${course.id}/groups`, { name: "extra support" })).status, 409, "names are unique in a course");
    otherGroup = ok(await as("tp")("POST", `/api/learning/courses/${otherCourse.id}/groups`, { name: "Art table" }), 201);
    assert.equal((await as("tp")("POST", `/api/learning/courses/${course.id}/groups`, { name: "Mine" })).status, 404, "another course's teacher");
    assert.equal((await as("p1")("POST", `/api/learning/courses/${course.id}/groups`, { name: "Lead's" })).status, 403, "the principal reads but doesn't place");
    assert.equal((await as("pu")("POST", `/api/learning/courses/${course.id}/groups`, { name: "x" })).status, 403);

    assert.deepEqual(ok(await as("t1")("GET", `/api/learning/courses/${course.id}/groups`)).groups.map(g => g.name), ["Extra support", "Stretch group"]);
    assert.equal(ok(await as("p1")("GET", `/api/learning/courses/${course.id}/groups`)).groups.length, 2, "the school's principal reads");
    assert.equal(ok(await as("vp1")("GET", `/api/learning/courses/${course.id}/groups`)).groups.length, 2, "the vice principal reads");
    for (const who of ["tp", "p2", "supt1", "supt2", "pu", "pa", "pubob"])
      assert.equal((await as(who)("GET", `/api/learning/courses/${course.id}/groups`)).status, 404, `${who} gets nothing`);
    // As the runtime role: learners, families, another course's teacher, another school, another district read no group rows.
    for (const [role, user, school, district] of [["pupil", USERS.pu[0], ID.s1], ["parent", USERS.pa[0], ID.s1], ["teacher", USERS.tp[0], ID.s1],
      ["principal", USERS.p2[0], ID.s2], ["superintendent", USERS.supt2[0], null, ID.d2]]) {
      assert.equal((await asRole(role, user, school, "SELECT * FROM course_groups WHERE course_id=$1", [course.id], district)).length, 0, `${role} ${user}`);
      assert.equal((await asRole(role, user, school, "SELECT * FROM assignment_versions", [], district)).length, 0, `${role} versions`);
    }
  });

  it("learners are placed by hand, one group per course, enrolled learners only", async () => {
    assert.equal((await as("t1")("PUT", `/api/learning/groups/${groupA.id}/members`, { studentIds: [ID.carol] })).status, 400, "not enrolled");
    assert.equal((await as("t1")("PUT", `/api/learning/groups/${groupA.id}/members`, { studentIds: [ID.alice, ID.alice] })).status, 400);
    assert.equal((await as("tp")("PUT", `/api/learning/groups/${groupA.id}/members`, { studentIds: [ID.alice] })).status, 404, "another course's teacher");
    assert.equal((await as("p1")("PUT", `/api/learning/groups/${groupA.id}/members`, { studentIds: [ID.alice] })).status, 404, "the principal doesn't place");
    ok(await as("t1")("PUT", `/api/learning/groups/${groupA.id}/members`, { studentIds: [ID.alice] }));
    ok(await as("t1")("PUT", `/api/learning/groups/${groupB.id}/members`, { studentIds: [ID.bob] }));
    const g = ok(await as("t1")("GET", `/api/learning/courses/${course.id}/groups`)).groups;
    assert.deepEqual(g.map(x => x.members.map(m => m.name)), [["Alice A"], ["Bob B"]]);
    await assert.rejects(asRole("teacher", USERS.t1[0], ID.s1, "INSERT INTO course_group_members(course_id,student_id,group_id,district_id,added_by) VALUES($1,$2,$3,$4,$5)",
      [course.id, ID.carol, groupA.id, ID.d1, USERS.t1[0]]), /row-level security|foreign key/, "the database refuses a learner who isn't enrolled");
    await assert.rejects(asRole("pupil", USERS.pu[0], ID.s1, "INSERT INTO course_group_members(course_id,student_id,group_id,district_id,added_by) VALUES($1,$2,$3,$4,$5)",
      [course.id, ID.alice, groupB.id, ID.d1, USERS.pu[0]]), /row-level security|permission denied/);
    assert.equal((await asRole("pupil", USERS.pu[0], ID.s1, "SELECT * FROM course_group_members")).length, 0);
    assert.equal((await asRole("parent", USERS.pa[0], ID.s1, "SELECT * FROM course_group_members")).length, 0);
    // The other course's group can't take this course's learners.
    assert.equal((await as("tp")("PUT", `/api/learning/groups/${otherGroup.id}/members`, { studentIds: [ID.bob] })).status, 400, "Bob isn't in Art");
  });

  it("assignment managers make versions; points and category stay the base assignment's", async () => {
    assert.equal((await as("t1")("POST", `/api/learning/assignments/${work.id}/versions`, { groupId: groupA.id, dueAt: "soon" })).status, 400);
    assert.equal((await as("t1")("POST", `/api/learning/assignments/${work.id}/versions`, { groupId: otherGroup.id, instructions: "x" })).status, 400, "another course's group");
    assert.equal((await as("tp")("POST", `/api/learning/assignments/${work.id}/versions`, { groupId: groupA.id, instructions: "x" })).status, 404, "another course's teacher");
    assert.equal((await as("p2")("POST", `/api/learning/assignments/${work.id}/versions`, { groupId: groupA.id, instructions: "x" })).status, 404, "another school");
    assert.equal((await as("t1")("POST", `/api/learning/assignments/${work.id}/versions`, { groupId: groupA.id, items: [] })).status, 400, "work has no questions");
    vWorkA = ok(await as("t1")("POST", `/api/learning/assignments/${work.id}/versions`, { groupId: groupA.id, instructions: "Short reading A", dueAt: dueA }), 201);
    vWorkB = ok(await as("t1")("POST", `/api/learning/assignments/${work.id}/versions`, { groupId: groupB.id, instructions: "Challenge essay B" }), 201);
    assert.equal((await as("t1")("POST", `/api/learning/assignments/${work.id}/versions`, { groupId: groupA.id, instructions: "again" })).status, 409, "one version per group");
    vQuizA = ok(await as("t1")("POST", `/api/learning/assignments/${quiz.id}/versions`, { groupId: groupA.id, items: [
      { kind: "mc", prompt: "A-question: is 1/2 the same as 2/4?", choices: ["yes", "no"], key: { index: 0 } }] }), 201);
    const t = ok(await as("t1")("GET", `/api/learning/assignments/${work.id}`));
    assert.equal(t.points, 10); assert.equal(t.category, "Classwork");
    assert.deepEqual(t.versions.map(v => [v.groupName, v.instructions]), [["Extra support", "Short reading A"], ["Stretch group", "Challenge essay B"]]);
    const q = ok(await as("t1")("GET", `/api/learning/assignments/${quiz.id}`));
    assert.equal(q.items.length, 2, "the base questions"); assert.equal(q.versions[0].items.length, 1); assert.ok(q.versions[0].items[0].answerKey);
    assert.equal(ok(await as("p1")("GET", `/api/learning/assignments/${work.id}`)).versions.length, 2, "the principal reads versions");
    assert.equal(ok(await as("supt1")("GET", `/api/learning/assignments/${work.id}`)).versions[0].groupName, null, "the superintendent manages versions but reads no group names");
  });

  it("each learner and family sees only the learner's own version, by id, list and quiz", async () => {
    const a = ok(await as("pu")("GET", `/api/learning/assignments/${work.id}`));
    assert.equal(a.instructions, "Short reading A"); assert.equal(new Date(a.dueAt).toISOString(), dueA);
    noGroups(a, "pupil A"); assert.ok(!JSON.stringify(a).includes("Challenge essay B") && !JSON.stringify(a).includes("versions"));
    const b = ok(await as("pubob")("GET", `/api/learning/assignments/${work.id}`));
    assert.equal(b.instructions, "Challenge essay B"); assert.equal(new Date(b.dueAt).toISOString(), baseDue, "B keeps the base due date");
    assert.ok(!JSON.stringify(b).includes("Short reading A")); noGroups(b, "pupil B");
    assert.equal(ok(await as("pa")("GET", `/api/learning/assignments/${work.id}?studentId=${ID.alice}`)).instructions, "Short reading A", "Alice's parent");
    assert.equal(ok(await as("pb")("GET", `/api/learning/assignments/${work.id}?studentId=${ID.bob}`)).instructions, "Challenge essay B", "Bob's parent");
    assert.equal((await as("pb")("GET", `/api/learning/assignments/${work.id}?studentId=${ID.alice}`)).status, 403, "not their child");
    // Another district and another school get nothing.
    assert.equal((await as("supt2")("GET", `/api/learning/assignments/${work.id}`)).status, 404);
    assert.equal((await as("p2")("GET", `/api/learning/assignments/${work.id}`)).status, 404);

    // Quiz: A's own question for Alice; the base questions for Bob (B has none of its own).
    assert.equal(ok(await as("pu")("GET", `/api/learning/assignments/${quiz.id}`)).itemCount, 1);
    assert.equal(ok(await as("pubob")("GET", `/api/learning/assignments/${quiz.id}`)).itemCount, 2);
    const seenA = await asRole("pupil", USERS.pu[0], ID.s1, "SELECT prompt FROM quiz_items WHERE assignment_id=$1", [quiz.id]);
    assert.deepEqual(seenA.map(r => r.prompt), ["A-question: is 1/2 the same as 2/4?"], "the database shows Alice only her version's question");
    assert.deepEqual((await asRole("parent", USERS.pa[0], ID.s1, "SELECT prompt FROM quiz_items WHERE assignment_id=$1", [quiz.id])).length, 1, "and her family");
    assert.deepEqual((await asRole("pupil", PUB, ID.s1, "SELECT prompt FROM quiz_items WHERE assignment_id=$1 ORDER BY seq", [quiz.id])).map(r => r.prompt),
      ["Base question one", "Base question two: 2+2"], "Bob never reads A's question");
    assert.equal((await asRole("parent", USERS.pb[0], ID.s1, "SELECT 1 FROM quiz_items WHERE assignment_id=$1 AND assignment_version_id IS NOT NULL", [quiz.id])).length, 0);
    const started = ok(await as("pu")("POST", `/api/learning/quizzes/${quiz.id}/attempts`), 201);
    attemptA = started.attempt;
    assert.deepEqual(attemptA.items.map(i => i.prompt), ["A-question: is 1/2 the same as 2/4?"]); noGroups(started, "attempt");
    const bob = ok(await as("pubob")("POST", `/api/learning/quizzes/${quiz.id}/attempts`), 201).attempt;
    assert.equal(bob.items.length, 2);
    assert.equal((await as("pu")("PUT", `/api/learning/attempts/${attemptA.id}/responses/${bob.items[0].id}`, { response: "0" })).status, 404, "Alice can't answer a base question");
    assert.equal((await as("pu")("GET", `/api/learning/attempts/${bob.id}`)).status, 404, "nor read Bob's attempt");
    ok(await as("pu")("PUT", `/api/learning/attempts/${attemptA.id}/responses/${attemptA.items[0].id}`, { response: "0" }));
    const done = ok(await as("pu")("POST", `/api/learning/attempts/${attemptA.id}/submit`));
    assert.equal(done.attempt.status, "scored"); assert.equal(done.attempt.possiblePoints, 1);
    assert.equal((await asRole("pupil", USERS.pu[0], ID.s1, "SELECT * FROM eduos_quiz_keys($1)", [attemptA.id])).length, 1, "keys for her own questions only");
    assert.equal((await as("t1")("PATCH", `/api/learning/versions/${vQuizA.id}`, { items: [] })).status, 409, "questions are fixed once work is made on them");
    assert.equal((await as("t1")("DELETE", `/api/learning/versions/${vQuizA.id}`)).status, 409);

    // Lists: course, lesson, progress, gradebook, legacy list, family summary, Student 360, home.
    const cd = ok(await as("pu")("GET", `/api/learning/courses/${course.id}`));
    assert.equal(new Date(cd.assignments.find(x => x.id === work.id).due_at).toISOString(), dueA); noGroups(cd, "course detail");
    const cdb = ok(await as("pb")("GET", `/api/learning/courses/${course.id}?studentId=${ID.bob}`));
    assert.equal(new Date(cdb.assignments.find(x => x.id === work.id).due_at).toISOString(), baseDue); noGroups(cdb, "course detail B");
    const ls = ok(await as("pu")("GET", `/api/learning/lessons/${lesson.id}`));
    assert.equal(new Date(ls.assignments[0].due_at).toISOString(), dueA, "lesson");
    const pr = ok(await as("pa")("GET", `/api/learning/progress?studentId=${ID.alice}`));
    assert.equal(new Date(pr.courses.find(c => c.id === course.id).work.find(x => x.id === work.id).dueAt).toISOString(), dueA); noGroups(pr, "progress");
    const gb = ok(await as("t1")("GET", `/api/learning/courses/${course.id}/gradebook`));
    const cell = (sid) => gb.students.find(x => x.id === sid).cells.find(c => c.assignmentId === work.id);
    assert.equal(new Date(cell(ID.alice).dueAt).toISOString(), dueA); assert.equal(new Date(cell(ID.bob).dueAt).toISOString(), baseDue);
    const legacyA = (await as("pu")("GET", "/api/assignments")).body;
    const rowA = (legacyA.data || legacyA).find(x => x.id === work.id);
    assert.equal(rowA.instructions, "Short reading A"); noGroups(legacyA, "legacy list");
    const legacyB = (await as("pubob")("GET", "/api/assignments")).body;
    assert.equal((legacyB.data || legacyB).find(x => x.id === work.id).instructions, "Challenge essay B");
    assert.ok(!JSON.stringify(legacyB).includes("Short reading A"));
    const fam = ok(await as("pa")("GET", `/api/family/children/${ID.alice}/summary`));
    assert.equal(new Date(fam.assignments.find(x => x.id === work.id).due_at).toISOString(), dueA); noGroups(fam, "family summary");
    const famB = ok(await as("pb")("GET", `/api/family/children/${ID.bob}/summary`));
    assert.equal(new Date(famB.assignments.find(x => x.id === work.id).due_at).toISOString(), baseDue);
    const s360 = ok(await as("pa")("GET", `/api/student-360/${ID.alice}`));
    assert.equal(new Date(s360.academics.find(x => x.id === work.id).due_at).toISOString(), dueA); noGroups(s360, "Student 360");
    assert.equal(new Date(ok(await as("p1")("GET", `/api/student-360/${ID.bob}`)).academics.find(x => x.id === work.id).due_at).toISOString(), baseDue);
    const homeA = ok(await as("pu")("GET", "/api/home")); noGroups(homeA, "home");
    const homeB = ok(await as("pubob")("GET", "/api/home"));
    assert.equal(homeA.children[0].due_7d + 1, homeB.children[0].due_7d, "Alice's essay is due in 10 days, Bob's in 3");
  });

  it("submitted work stays on its version; unsubmitted work follows the learner", async () => {
    ok(await as("pu")("POST", `/api/assignments/${work.id}/submit`, { studentId: ID.alice, responseText: "My short reading" }));
    assert.equal((await admin.query("SELECT assignment_version_id FROM assignment_submissions WHERE assignment_id=$1 AND student_id=$2", [work.id, ID.alice])).rows[0].assignment_version_id, vWorkA.id);
    const forced = await asRole("pupil", USERS.pu[0], ID.s1, "UPDATE assignment_submissions SET assignment_version_id=$2 WHERE assignment_id=$1 RETURNING assignment_version_id", [work.id, vWorkB.id]);
    assert.deepEqual(forced.map(r => r.assignment_version_id), [vWorkA.id], "a learner can't move their work to another version");
    // Alice moves to the stretch group.
    ok(await as("t1")("PUT", `/api/learning/groups/${groupB.id}/members`, { studentIds: [ID.bob, ID.alice] }));
    assert.deepEqual(ok(await as("t1")("GET", `/api/learning/courses/${course.id}/groups`)).groups.map(g => g.members.length), [0, 2], "moved, not copied");
    assert.equal(ok(await as("pu")("GET", `/api/learning/assignments/${work.id}`)).instructions, "Short reading A", "her submitted essay keeps version A");
    assert.equal(ok(await as("pu")("GET", `/api/learning/assignments/${quiz.id}`)).itemCount, 2, "the quiz follows her to B (the base questions)");
    assert.deepEqual(ok(await as("pu")("GET", `/api/learning/attempts/${attemptA.id}`)).items.map(i => i.prompt), ["A-question: is 1/2 the same as 2/4?"], "her finished attempt keeps A");
    const second = ok(await as("pu")("POST", `/api/learning/quizzes/${quiz.id}/attempts`), 201).attempt;
    assert.equal(second.items.length, 2, "a new attempt takes her current version");
    // Grading keeps the version; resubmitting takes the current one.
    ok(await as("t1")("POST", `/api/learning/assignments/${work.id}/grade`, { studentId: ID.alice, points: 8 }));
    assert.equal((await admin.query("SELECT assignment_version_id FROM assignment_submissions WHERE assignment_id=$1 AND student_id=$2", [work.id, ID.alice])).rows[0].assignment_version_id, vWorkA.id);
    assert.equal(ok(await as("t1")("GET", `/api/learning/courses/${course.id}/gradebook`)).students.find(x => x.id === ID.alice).cells.find(c => c.assignmentId === work.id).earned, 8, "the gradebook counts her version's work");
    ok(await as("pu")("POST", `/api/assignments/${work.id}/submit`, { studentId: ID.alice, responseText: "Now the challenge" }));
    assert.equal(ok(await as("pu")("GET", `/api/learning/assignments/${work.id}`)).instructions, "Challenge essay B");
    assert.equal((await as("t1")("DELETE", `/api/learning/versions/${vWorkB.id}`)).status, 409, "a version with work stays");
  });

  it("archiving a group sends its learners back to the base; course end deletes groups and keeps work", async () => {
    assert.equal((await as("tp")("PATCH", `/api/learning/groups/${groupB.id}`, { archived: true })).status, 404);
    ok(await as("t1")("PATCH", `/api/learning/groups/${groupA.id}`, { name: "Reading support" }));
    ok(await as("t1")("PATCH", `/api/learning/groups/${groupB.id}`, { archived: true }));
    assert.equal(ok(await as("pubob")("GET", `/api/learning/assignments/${work.id}`)).instructions, "Base essay", "Bob had submitted nothing: back to the base");
    assert.equal(ok(await as("pu")("GET", `/api/learning/assignments/${work.id}`)).instructions, "Challenge essay B", "Alice's submitted work stays on B");
    assert.equal((await as("t1")("PUT", `/api/learning/groups/${groupB.id}/members`, { studentIds: [ID.bob] })).status, 409, "archived");
    assert.equal((await as("t1")("POST", `/api/learning/assignments/${quiz.id}/versions`, { groupId: groupB.id })).status, 400, "no new versions for an archived group");
    // Course end.
    assert.equal((await as("p1")("DELETE", `/api/learning/courses/${course.id}/groups`)).status, 403);
    assert.equal(ok(await as("t1")("DELETE", `/api/learning/courses/${course.id}/groups`)).deleted, 2);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM course_groups WHERE course_id=$1", [course.id])).rows[0].n, 0);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM assignment_versions WHERE assignment_id=$1 AND group_id IS NULL", [work.id])).rows[0].n, 2, "versions stay for their work");
    assert.equal(ok(await as("pu")("GET", `/api/learning/assignments/${work.id}`)).instructions, "Challenge essay B", "submitted work still shows its version");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM assignment_submissions")).rows[0].n >= 1, true);
    const acts = (await admin.query(`SELECT action||':'||resource_type AS a FROM audit_events WHERE resource_type IN ('course_group','course_groups','assignment_version')`)).rows.map(r => r.a);
    for (const a of ["create:course_group", "set_members:course_group", "rename:course_group", "archive:course_group", "delete:course_groups", "create:assignment_version"])
      assert.ok(acts.includes(a), `audit ${a}`);
  });

  it("a learner's memberships are deleted with their records", async () => {
    const g = ok(await as("tp")("GET", `/api/learning/courses/${otherCourse.id}/groups`)).groups[0];
    ok(await as("tp")("PUT", `/api/learning/groups/${g.id}/members`, { studentIds: [ID.alice] }));
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT set_config('app.district_id',$1,true),set_config('app.role','superintendent',true),set_config('app.user_id',$2,true)", [ID.d1, USERS.supt1[0]]);
      await admin.query("SELECT eduos_purge_student($1,true)", [ID.alice]);
      assert.equal((await admin.query("SELECT count(*)::int AS n FROM course_group_members WHERE student_id=$1", [ID.alice])).rows[0].n, 0);
    } finally { await admin.query("ROLLBACK"); }
  });
});
