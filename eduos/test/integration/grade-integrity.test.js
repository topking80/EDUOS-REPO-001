// db/196, against real PostgreSQL as the runtime role:
//  - only those who manage an assignment (its teacher or the course teacher,
//    a school leader, the superintendent) grade or change it; a colleague who
//    also teaches the learner reads it but can't;
//  - every replaced or cleared grade is kept (assignment_submission_versions,
//    append-only), and the audit says what the grade was and became;
//  - a learner's resubmission clears the whole grade, and the earlier graded
//    version is kept;
//  - teacher rosters are written only by school leaders, district IT and the SIS sync.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("grade integrity", { skip }, () => {
  let db, idp, server, admin, appDb; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = r => r.body?.error;
  const asRuntime = async (role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school ?? ""]);
      return (await appDb.query(sql, params)).rows;
    } finally { await appDb.query("ROLLBACK"); }
  };
  const row = async id => (await admin.query("SELECT score::float8 AS score, feedback, points_earned, rubric_scores, graded_at, returned_at, held_at FROM assignment_submissions WHERE id=$1", [id])).rows[0];
  const versions = async id => (await admin.query("SELECT reason, version->>'score' AS score, version->>'feedback' AS feedback, changed_role FROM assignment_submission_versions WHERE submission_id=$1 ORDER BY changed_at", [id])).rows;
  let a, sub;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    // Two teachers at the school both teach Alice.
    for (const t of [USERS.t1[0], USERS.tp[0]])
      await admin.query("INSERT INTO teacher_student_rosters(district_id,school_id,teacher_user_id,student_id,created_by) VALUES ($1,$2,$3,$4,$5)", [ID.d1, ID.s1, t, ID.alice, USERS.p1[0]]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["p1", "t1", "tp", "pu"]) s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n][2] });
    a = ok(await as("t1")("POST", "/api/assignments", { title: "Persuasive essay", instructions: "Write", dueAt: new Date(Date.now() + 3 * 86400e3).toISOString() }), 201);
    sub = ok(await as("pu")("POST", `/api/assignments/${a.id}/submit`, { studentId: ID.alice, responseText: "My essay" }));
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the assignment's teacher grades; a colleague who also teaches the learner reads it but can't grade or change it", async () => {
    ok(await as("t1")("POST", `/api/assignments/${a.id}/submissions/${sub.id}/grade`, { score: 92, feedback: "Strong thesis" }));
    assert.ok(ok(await as("tp")("GET", `/api/assignments/${a.id}/submissions`)).some(x => x.id === sub.id), "the colleague still reads it");
    assert.equal(err(await as("tp")("POST", `/api/assignments/${a.id}/submissions/${sub.id}/grade`, { score: 15, feedback: "overwritten" })), "not_your_assignment");
    assert.equal(err(await as("tp")("PATCH", `/api/assignments/${a.id}`, { status: "closed", title: "Renamed" })), "not_your_assignment");
    const r = await row(sub.id);
    assert.deepEqual([r.score, r.feedback], [92, "Strong thesis"]);
    await admin.query("UPDATE assignment_submissions SET returned_at=now() WHERE id=$1", [sub.id]);
    await assert.rejects(asRuntime("teacher", USERS.tp[0], ID.s1, "UPDATE assignment_submissions SET feedback='changed' WHERE id=$1", [sub.id]), /only_the_assignment_teacher_grades/);
    await assert.rejects(asRuntime("teacher", USERS.t1[0], ID.s1, "DELETE FROM assignment_submissions WHERE id=$1", [sub.id]), /permission denied/);
    assert.equal((await admin.query("SELECT title, status FROM assignments WHERE id=$1", [a.id])).rows[0].status, "published");
    // Underneath, the database refuses it too, whatever route a colleague came through.
    await assert.rejects(asRuntime("teacher", USERS.tp[0], ID.s1, "UPDATE assignment_submissions SET score=1 WHERE id=$1", [sub.id]), /only_the_assignment_teacher_grades/);
    await assert.rejects(asRuntime("pupil", USERS.pu[0], ID.s1, "UPDATE assignment_submissions SET score=100 WHERE id=$1", [sub.id]), /cannot grade/);
  });

  it("a school leader may regrade; the audit says what it was and became, and the earlier version is kept", async () => {
    ok(await as("p1")("POST", `/api/assignments/${a.id}/submissions/${sub.id}/grade`, { score: 88, feedback: "Strong thesis; cite sources" }));
    const audit = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='assignment_submission' AND action='grade' AND resource_id IS NULL ORDER BY occurred_at")).rows.map(r => JSON.parse(r.detail));
    assert.deepEqual(audit.slice(-2), [{ grades: 1 }, { grades: 1 }]);
    assert.deepEqual(await versions(sub.id), [{ reason: "regraded", score: "92.00", feedback: "Strong thesis", changed_role: "principal" }]);
    // Staff who may see the work read its history; the learner and family don't, and nobody edits it.
    assert.equal((await asRuntime("teacher", USERS.tp[0], ID.s1, "SELECT reason FROM assignment_submission_versions WHERE submission_id=$1", [sub.id])).length, 1);
    assert.equal((await asRuntime("pupil", USERS.pu[0], ID.s1, "SELECT reason FROM assignment_submission_versions WHERE submission_id=$1", [sub.id])).length, 0);
    await assert.rejects(asRuntime("principal", USERS.p1[0], ID.s1, "INSERT INTO assignment_submission_versions(district_id,submission_id,assignment_id,student_id,version,reason) VALUES ($1,$2,$3,$4,'{}','regraded')", [ID.d1, sub.id, a.id, ID.alice]), /permission denied/);
    await assert.rejects(admin.query("UPDATE assignment_submission_versions SET reason='resubmitted'"), /append-only/);
  });

  it("a resubmission clears the whole grade for regrading, and keeps the graded version", async () => {
    // Points and a return date as the newer grading path would leave them (set as the superintendent).
    await admin.query("BEGIN"); await admin.query("SELECT set_config('app.role','superintendent',true)");
    await admin.query("UPDATE assignment_submissions SET points_earned=8.8, returned_at=now() WHERE id=$1", [sub.id]); await admin.query("COMMIT");
    ok(await as("pu")("POST", `/api/assignments/${a.id}/submit`, { studentId: ID.alice, responseText: "My essay, revised" }));
    const r = await row(sub.id);
    assert.deepEqual([r.score, r.feedback, r.points_earned, r.rubric_scores, r.graded_at, r.returned_at, r.held_at], [null, null, null, null, null, null, null]);
    const v = await versions(sub.id);
    assert.deepEqual(v.at(-1), { reason: "resubmitted", score: "88.00", feedback: "Strong thesis; cite sources", changed_role: "pupil" });
    ok(await as("t1")("POST", `/api/assignments/${a.id}/submissions/${sub.id}/grade`, { score: 95, feedback: "Much better" }));
    assert.equal((await row(sub.id)).score, 95);
  });

  it("teacher rosters are written only by school leaders, district IT and the SIS sync", async () => {
    await assert.rejects(asRuntime("teacher", USERS.t1[0], ID.s1, "INSERT INTO teacher_student_rosters(district_id,school_id,teacher_user_id,student_id,created_by) VALUES ($1,$2,$3,$4,$3)", [ID.d1, ID.s1, USERS.t1[0], ID.bob]), /row-level security/);
    assert.equal((await asRuntime("teacher", USERS.t1[0], ID.s1, "DELETE FROM teacher_student_rosters WHERE teacher_user_id=$1 RETURNING 1", [USERS.tp[0]])).length, 0);
    assert.equal((await asRuntime("principal", USERS.p1[0], ID.s1, "INSERT INTO teacher_student_rosters(district_id,school_id,teacher_user_id,student_id,created_by) VALUES ($1,$2,$3,$4,$5) RETURNING 1", [ID.d1, ID.s1, USERS.t1[0], ID.bob, USERS.p1[0]])).length, 1);
    assert.equal((await as("t1")("POST", "/api/rosters", { teacherUserId: USERS.t1[0], studentId: ID.bob })).status, 403);
    ok(await { status: (await as("p1")("POST", "/api/rosters", { teacherUserId: USERS.t1[0], studentId: ID.bob })).status, body: { data: true } }, 201);
  });

  it("course classwork requires active enrollment at submission and resubmission", async () => {
    const course = ok(await as("t1")("POST", "/api/learning/courses", {
      title: "Storyboard reflection", subject: "Art", gradeLevel: "3"
    }), 201);
    const work = ok(await as("t1")("POST", "/api/learning/assignments", {
      courseId: course.id, title: "Three frames", instructions: "Describe three beats", pointsPossible: 10
    }), 201);
    const submit = responseText => as("pu")("POST", `/api/assignments/${work.id}/submit`, { studentId: ID.alice, responseText });
    const stored = async () => (await admin.query(
      "SELECT response_text, score::float8 AS score, feedback FROM assignment_submissions WHERE assignment_id=$1 AND student_id=$2",
      [work.id, ID.alice])).rows;

    assert.equal((await submit("first draft")).status, 404, "not enrolled in this course");
    assert.deepEqual(await stored(), [], "denied submission creates no work");
    ok(await as("t1")("POST", `/api/learning/courses/${course.id}/enrollments`, { studentIds: [ID.alice] }));
    const handedIn = ok(await submit("three beats"));
    ok(await as("t1")("POST", `/api/learning/assignments/${work.id}/grade`, {
      studentId: ID.alice, points: 8, feedback: "Clear progression"
    }));
    assert.deepEqual(await stored(), [{ response_text: "three beats", score: 80, feedback: "Clear progression" }]);
    await admin.query("UPDATE course_enrollments SET status='dropped' WHERE course_id=$1 AND student_id=$2", [course.id, ID.alice]);
    assert.equal((await submit("after withdrawal")).status, 404);
    assert.deepEqual(await stored(), [{ response_text: "three beats", score: 80, feedback: "Clear progression" }], "denied resubmission cannot replace work or grade");
    const submits = (await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE action='submit' AND resource_id=$1", [handedIn.id])).rows[0].n;
    assert.equal(submits, 1, "no successful submit audit for a denied resubmission");

    ok(await as("t1")("POST", `/api/learning/courses/${course.id}/enrollments`, { studentIds: [ID.alice] }));
    assert.equal(ok(await submit("re-enrolled reflection")).id, handedIn.id);
    assert.deepEqual(await stored(), [{ response_text: "re-enrolled reflection", score: null, feedback: null }]);
  });

  it("IMP-06: the owner names a co-teacher, who then grades; co-teachers don't change the list", async () => {
    const grade = who => as(who)("POST", `/api/assignments/${a.id}/submissions/${sub.id}/grade`, { score: 90, feedback: "Co-taught" });
    assert.equal(err(await grade("tp")), "not_your_assignment", "before: a colleague can't");
    assert.equal(err(await as("tp")("POST", `/api/assignments/${a.id}/co-teachers`, { userId: USERS.tp[0] })), "assignment_not_found", "nor add themselves");
    assert.equal(err(await as("t1")("POST", `/api/assignments/${a.id}/co-teachers`, { userId: USERS.pu[0] })), "not_a_teacher_at_this_school");
    const list = ok(await as("t1")("POST", `/api/assignments/${a.id}/co-teachers`, { userId: USERS.tp[0] }), 201);
    assert.deepEqual(list.map(x => x.userId), [USERS.tp[0]]);
    ok(await grade("tp"));
    assert.equal((await row(sub.id)).score, 90);
    assert.deepEqual(ok(await as("tp")("GET", `/api/assignments/${a.id}/co-teachers`)).map(x => x.userId), [USERS.tp[0]], "a co-teacher sees the list");
    assert.equal(err(await as("tp")("DELETE", `/api/assignments/${a.id}/co-teachers/${USERS.tp[0]}`)), "assignment_owner_only");
    // The database holds the same line: a co-teacher can't add anyone.
    await assert.rejects(asRuntime("teacher", USERS.tp[0], ID.s1, "INSERT INTO assignment_co_teachers(district_id,school_id,assignment_id,user_id,added_by) VALUES ($1,$2,$3,$4,$4)", [ID.d1, ID.s1, a.id, USERS.t1[0]]), /row-level security/);
    await assert.rejects(asRuntime("teacher", USERS.t1[0], ID.s1, "INSERT INTO assignment_co_teachers(district_id,school_id,assignment_id,user_id,added_by) VALUES ($1,$2,$3,$4,$5)", [ID.d1, ID.s2, a.id, USERS.tp[0], USERS.t1[0]]), /row-level security/);
    await assert.rejects(asRuntime("teacher", USERS.t1[0], ID.s1, "INSERT INTO assignment_co_teachers(district_id,school_id,assignment_id,user_id,added_by) VALUES ($1,$2,$3,$4,$5)", [ID.d2, ID.s1, a.id, USERS.tp[0], USERS.t1[0]]), /row-level security/);
    ok(await as("t1")("DELETE", `/api/assignments/${a.id}/co-teachers/${USERS.tp[0]}`));
    assert.equal(err(await grade("tp")), "not_your_assignment", "after removal");
    const audit = (await admin.query("SELECT action FROM audit_events WHERE resource_type='assignment' AND resource_id=$1 AND action LIKE '%co_teacher' ORDER BY occurred_at", [a.id])).rows.map(r => r.action);
    assert.deepEqual(audit, ["add_co_teacher", "remove_co_teacher"]);
  });
});
