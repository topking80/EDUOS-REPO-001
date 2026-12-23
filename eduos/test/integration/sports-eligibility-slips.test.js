// 37.6.0 sports additions against real PostgreSQL (runtime role): eligibility
// pass/fail by rule for the coach and athletic director only, the athletic
// director role, guardian e-sign permission slips bound to the slip text, the
// database-level roster scoping (db/060), and the student-deletion hook.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import crypto from "node:crypto";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client, verifySigning } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("37.6.0 sports eligibility, athletic directors and permission slips against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, s = {}, team, t2Id, nurseId, slip;
  const as = name => client(server.base, s[name]);
  const asApp = async (role, user, school, fn) => {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await app.query("BEGIN");
      for (const [k, v] of [["app.district_id", ID.d1], ["app.user_id", user], ["app.role", role], ["app.school_id", school || ""]]) await app.query("SELECT set_config($1,$2,true)", [k, v]);
      return await fn(app);
    } finally { await app.query("ROLLBACK").catch(() => {}); await app.end(); }
  };

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    t2Id = (await admin.query("INSERT INTO users(oidc_issuer,oidc_subject,display_name,email) VALUES($1,'t2','Teacher Two','t2@d1.test') RETURNING id", [idp.issuer])).rows[0].id;
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',true)", [t2Id, ID.d1, ID.s1]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "t2", "vp1", "pa", "pb", "pu", "supt1"]) s[name] = await login(server.base, idp, name, { email_verified: true, ...(name === "t2" ? { email: "t2@d1.test" } : {}) });
    const nurse = await as("p1")("POST", "/api/users", { displayName: "Nurse", email: "ns1@d1.test", oidcSubject: "ns1", role: "nurse", schoolId: ID.s1 });
    assert.equal(nurse.status, 201);
    nurseId = nurse.body.data.id;
    s.ns1 = await login(server.base, idp, "ns1", { email_verified: true, email: "ns1@d1.test" });

    // A published sport with t1 as coach; Alice (via her pupil account) joins and is rostered.
    team = (await as("p1")("POST", "/api/activities", { kind: "sport", title: "Falcons Basketball", status: "published" })).body.data;
    assert.ok(team?.id);
    assert.equal((await as("p1")("POST", `/api/activities/${team.id}/staff`, { userId: USERS.t1[0], staffRole: "coach" })).status, 201);
    assert.equal((await as("pu")("POST", `/api/activities/${team.id}/join`)).status, 201);
    const added = await as("t1")("POST", `/api/activities/${team.id}/roster`, { studentId: ID.alice, jerseyNumber: 7, position: "Guard" });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    // Bob has no pupil account in the fixture; the school adds him directly.
    await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,jersey_number,added_by) VALUES($1,$2,$3,$4,12,$5)", [ID.d1, ID.s1, team.id, ID.bob, USERS.p1[0]]);

    // Records: Alice 10 days present, 95 in her course; Bob 5 of 10 days absent, 40 in his course.
    const course = (await admin.query(`INSERT INTO courses(district_id,school_id,teacher_user_id,title,subject,grade_level,status) VALUES($1,$2,$3,'Math 3','Math','3','active') RETURNING id`, [ID.d1, ID.s1, USERS.t1[0]])).rows[0].id;
    for (const st of [ID.alice, ID.bob]) await admin.query("INSERT INTO course_enrollments(district_id,course_id,student_id) VALUES($1,$2,$3)", [ID.d1, course, st]);
    const asg = (await admin.query(`INSERT INTO assignments(district_id,school_id,created_by,title,instructions,status,course_id,points_possible,category,due_at)
      VALUES($1,$2,$3,'Unit test','Fractions','published',$4,100,'Classwork',now()-interval '3 days') RETURNING id`, [ID.d1, ID.s1, USERS.t1[0], course])).rows[0].id;
    for (const [st, pts] of [[ID.alice, 95], [ID.bob, 40]])
      await admin.query("INSERT INTO assignment_submissions(district_id,assignment_id,student_id,score,points_earned,graded_by,graded_at) VALUES($1,$2,$3,$4,$4,$5,now())", [ID.d1, asg, st, pts, USERS.t1[0]]);
    for (let i = 1; i <= 10; i++) {
      await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES($1,$2,current_date-$3::int,'present')", [ID.d1, ID.alice, i]);
      await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES($1,$2,current_date-$3::int,$4)", [ID.d1, ID.bob, i, i <= 5 ? "absent" : "present"]);
    }
    // ATH-07: both have a current physical, so these cases are about grades and attendance (block is the default).
    for (const st of [ID.alice, ID.bob])
      await admin.query("INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by) VALUES($1,$2,$3,current_date-10,current_date+300,$4)", [ID.d1, ID.s1, st, nurseId]);
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("the coach sees pass/fail by rule for the roster, never a score", async () => {
    const r = await as("t1")("GET", `/api/activities/${team.id}/eligibility`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const byName = Object.fromEntries(r.body.data.students.map(x => [x.name, x]));
    assert.equal(byName["Alice A"].status, "eligible");
    assert.equal(byName["Bob B"].status, "not_eligible");
    assert.deepEqual(byName["Bob B"].reasons.map(x => x.rule).sort(), ["attendance", "grades"]);
    for (const st of r.body.data.students) assert.deepEqual(Object.keys(st).sort(), ["grade", "jersey", "name", "reasons", "status", "studentId", "warnings"]);
    assert.doesNotMatch(JSON.stringify(r.body.data.students), /\b(95|40|50)\b/, "no percentages or scores leave the server");
    const a = await admin.query("SELECT detail FROM audit_events WHERE action='view' AND resource_type='sports_eligibility' ORDER BY occurred_at DESC LIMIT 1");
    assert.match(String(a.rows[0].detail), /eligible=1;not_eligible=1/);
  });

  it("sports eligibility counts a corrected attendance day once", async () => {
    const learner = "b0000000-0000-4000-8000-0000000000fe";
    await admin.query("INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level) VALUES($1,$2,$3,'S1-C','Correction Case','3')", [learner, ID.d1, ID.s1]);
    await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,jersey_number,added_by) VALUES($1,$2,$3,$4,3,$5)", [ID.d1, ID.s1, team.id, learner, USERS.p1[0]]);
    await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status,observed_at) VALUES($1,$2,current_date,'absent',now()-interval '1 minute'),($1,$2,current_date,'present',now())", [ID.d1, learner]);
    const inputs = await asApp("teacher", USERS.t1[0], ID.s1, async c => (await c.query("SELECT eduos_sports_eligibility_inputs($1) AS j", [team.id])).rows[0].j);
    assert.deepEqual(inputs.students.find(x => x.studentId === learner).attendance, { present: 1, absent: 0, tardy: 0, excused: 0, records: 1 });
    await admin.query("DELETE FROM attendance_events WHERE student_id=$1", [learner]);
    await admin.query("DELETE FROM activity_roster_entries WHERE student_id=$1", [learner]);
    await admin.query("DELETE FROM students WHERE id=$1", [learner]);
  });

  it("nobody else sees eligibility: principal, other teachers, families, superintendent get 404", async () => {
    for (const who of ["p1", "t2", "vp1", "pa", "pu", "supt1", "p2"]) assert.equal((await as(who)("GET", `/api/activities/${team.id}/eligibility`)).status, 404, who);
    // Straight from SQL too: the inputs function refuses anyone but the coach / athletic director.
    await assert.rejects(asApp("principal", USERS.p1[0], ID.s1, c => c.query("SELECT eduos_sports_eligibility_inputs($1)", [team.id])), /coach and athletic director only/);
  });

  it("the principal names an athletic director, who then sees eligibility until revoked", async () => {
    assert.equal((await as("t1")("POST", `/api/schools/${ID.s1}/athletic-directors`, { userId: USERS.vp1[0] })).status, 403);
    assert.equal((await as("p2")("POST", `/api/schools/${ID.s1}/athletic-directors`, { userId: USERS.vp1[0] })).status, 403, "other school's principal");
    assert.equal((await as("p1")("POST", `/api/schools/${ID.s1}/athletic-directors`, { userId: USERS.pa[0] })).status, 400, "a parent can't be athletic director");
    const g = await as("p1")("POST", `/api/schools/${ID.s1}/athletic-directors`, { userId: USERS.vp1[0] });
    assert.equal(g.status, 201, JSON.stringify(g.body));
    assert.equal((await as("vp1")("GET", "/api/sports/my-roles")).body.data.athleticDirector, true);
    assert.equal((await as("vp1")("GET", `/api/activities/${team.id}/eligibility`)).status, 200);
    assert.equal((await as("vp1")("GET", `/api/activities/${team.id}/roster`)).status, 200, "athletic director manages the school's teams");
    const list = (await as("p1")("GET", `/api/schools/${ID.s1}/athletic-directors`)).body.data;
    assert.deepEqual(list.directors.map(d => d.userId), [USERS.vp1[0]]);
    assert.ok(list.candidates.some(x => x.userId === USERS.t1[0]) && !list.candidates.some(x => x.userId === USERS.pa[0]), "staff only");
    assert.equal((await as("t1")("GET", `/api/schools/${ID.s1}/athletic-directors`)).status, 403);
    assert.equal((await as("p1")("POST", `/api/athletic-directors/${g.body.data.id}/revoke`)).status, 200);
    assert.equal((await as("vp1")("GET", `/api/activities/${team.id}/eligibility`)).status, 404);
  });

  it("only the superintendent sets the district rules, and they change the outcome", async () => {
    assert.equal((await as("p1")("PUT", "/api/sports/eligibility-policy", { minCoursePercent: 50, minAttendancePercent: 40, windowDays: 30, minRecords: 5 })).status, 403);
    assert.equal((await as("supt1")("PUT", "/api/sports/eligibility-policy", { minCoursePercent: 150, minAttendancePercent: 40, windowDays: 30, minRecords: 5 })).status, 400);
    assert.equal((await as("supt1")("PUT", "/api/sports/eligibility-policy", { minCoursePercent: 60, minAttendancePercent: 40, windowDays: 30, minRecords: 5 })).status, 200);
    assert.equal((await as("t1")("GET", "/api/sports/eligibility-policy")).body.data.minAttendancePercent, 40);
    const bob = (await as("t1")("GET", `/api/activities/${team.id}/eligibility`)).body.data.students.find(x => x.name === "Bob B");
    assert.deepEqual(bob.reasons.map(x => x.rule), ["grades"], "attendance now meets the district rule");
    await assert.rejects(asApp("principal", USERS.p1[0], ID.s1, c => c.query("UPDATE sports_eligibility_policy SET min_records=1")).then(r => { if (r.rowCount === 0) throw new Error("row-level security"); }), /row-level security/);
  });

  describe("ATH-07 slice 1: the physical counts in eligibility", () => {
    const view = async () => (await as("t1")("GET", `/api/activities/${team.id}/eligibility`)).body.data;
    const alice = async () => (await view()).students.find(x => x.name === "Alice A");
    const policy = extra => ({ minCoursePercent: 60, minAttendancePercent: 40, windowDays: 30, minRecords: 5, ...extra });
    const physical = (from, to) => admin.query(`INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by)
      VALUES($1,$2,$3,current_date+$4::int,current_date+$5::int,$6)`, [ID.d1, ID.s1, ID.alice, from, to, nurseId]);

    it("only the superintendent sets the physical rule and length; a coach, teacher or principal can't", async () => {
      const before = (await as("t1")("GET", "/api/sports/eligibility-policy")).body.data;
      assert.deepEqual([before.physicalRule, before.physicalDays], ["block", 365], "the owner's defaults");
      for (const who of ["t1", "t2", "p1", "vp1", "pa"]) assert.equal((await as(who)("PUT", "/api/sports/eligibility-policy", policy({ physicalRule: "off" }))).status, 403, who);
      for (const bad of [{ physicalRule: "sometimes" }, { physicalDays: 29 }, { physicalDays: 801 }, { physicalDays: 365.5 }])
        assert.equal((await as("supt1")("PUT", "/api/sports/eligibility-policy", policy(bad))).status, 400, JSON.stringify(bad));
      await assert.rejects(asApp("teacher", USERS.t1[0], ID.s1, c => c.query("UPDATE sports_eligibility_policy SET physical_rule='off'")).then(r => { if (r.rowCount === 0) throw new Error("row-level security"); }), /row-level security/);
      await assert.rejects(asApp("superintendent", USERS.supt1[0], null, c => c.query("UPDATE sports_eligibility_policy SET physical_days=10")), /check constraint/);
      assert.equal((await as("t1")("GET", "/api/sports/eligibility-policy")).body.data.physicalRule, "block");
    });

    it("block, warn and off change the coach's result; the words name no condition", async () => {
      // Three days past, not one: the database's current_date is UTC, and eligibility uses the district's own date, which can still be yesterday.
      await physical(-400, -3);
      let a = await alice();
      assert.deepEqual([a.status, a.reasons, a.warnings], ["not_eligible", [{ rule: "physical", text: "Physical expired" }], []]);
      const audit = await admin.query("SELECT detail FROM audit_events WHERE action='view' AND resource_type='sports_eligibility' ORDER BY occurred_at DESC LIMIT 1");
      assert.doesNotMatch(String(audit.rows[0].detail), /physical|expired/i, "the audit keeps counts only");
      const ws = (await as("t1")("GET", "/api/coach/teams")).body.data.teams.find(t => t.id === team.id);
      assert.equal(ws.roster.find(r => r.studentId === ID.alice).eligibility, "not_eligible", "the coach workspace uses the same rule");
      assert.equal((await as("supt1")("PUT", "/api/sports/eligibility-policy", policy({ physicalRule: "warn" }))).status, 200);
      a = await alice();
      assert.deepEqual([a.status, a.reasons, a.warnings], ["eligible", [], [{ rule: "physical", text: "Physical expired" }]]);
      assert.equal((await as("supt1")("PUT", "/api/sports/eligibility-policy", policy({ physicalRule: "off" }))).status, 200);
      a = await alice();
      assert.deepEqual([a.status, a.reasons, a.warnings], ["eligible", [], []]);
      // Back to block; a physical expiring within 30 days warns and still lets the athlete play.
      assert.equal((await as("supt1")("PUT", "/api/sports/eligibility-policy", policy({ physicalRule: "block" }))).status, 200);
      await physical(-300, 20);
      a = await alice();
      assert.equal(a.status, "eligible");
      assert.equal(a.warnings.length, 1);
      assert.match(a.warnings[0].text, /^Physical expires on \d{1,2} [A-Z][a-z]{2} \d{4}$/);
      assert.doesNotMatch(JSON.stringify(await view()), /injur|concuss|diagnos|condition|cleared_on|clearedOn|recorded_by/i);
      const d = await admin.query("SELECT detail FROM audit_events WHERE resource_type='sports_eligibility_policy' ORDER BY occurred_at DESC LIMIT 1");
      assert.match(String(d.rows[0].detail), /;physical=block;physical_days=365$/);
    });

    it("a recorder who leaves the expiry empty gets the district's physical length", async () => {
      assert.equal((await as("supt1")("PUT", "/api/sports/eligibility-policy", policy({ physicalDays: 400 }))).status, 200);
      assert.equal((await as("t1")("GET", "/api/sports/eligibility-policy")).body.data.physicalRule, "block", "left out keeps the rule");
      const day = (await admin.query("SELECT (current_date-5)::text AS d, (current_date-5+400)::text AS e")).rows[0];
      const r = await as("ns1")("POST", `/api/students/${ID.alice}/physical-clearance`, { clearedOn: day.d });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.data.expiresOn, day.e);
      assert.equal((await as("ns1")("POST", `/api/students/${ID.alice}/physical-clearance`, { clearedOn: day.d, expiresOn: "not-a-day" })).status, 400);
      assert.equal((await as("t1")("POST", `/api/students/${ID.alice}/physical-clearance`, { clearedOn: day.d })).status, 403, "a coach doesn't record");
      assert.equal((await alice()).warnings.length, 0);
      assert.equal((await as("supt1")("PUT", "/api/sports/eligibility-policy", policy({ physicalDays: 365 }))).status, 200);
    });

    it("a district already on EduOS at the upgrade starts on warn; a new district starts on block", async () => {
      const fresh = (await admin.query("INSERT INTO districts(name) VALUES('Fresh district') RETURNING physical_rule_start")).rows[0];
      assert.equal(fresh.physical_rule_start, "block", "districts made after db/364 block");
      const saved = (await admin.query("DELETE FROM sports_eligibility_policy WHERE district_id=$1 RETURNING *", [ID.d1])).rows[0];
      await admin.query("UPDATE districts SET physical_rule_start='warn' WHERE id=$1", [ID.d1]);
      try {
        const read = (await as("t1")("GET", "/api/sports/eligibility-policy")).body.data;
        assert.deepEqual([read.physicalRule, read.set], ["warn", false]);
        assert.equal((await as("supt1")("PUT", "/api/sports/eligibility-policy", policy())).body.data.physicalRule, "warn", "saving other rules keeps warn");
      } finally {
        await admin.query("UPDATE districts SET physical_rule_start='block' WHERE id=$1", [ID.d1]);
        await admin.query("UPDATE sports_eligibility_policy SET physical_rule=$2 WHERE district_id=$1", [ID.d1, saved?.physical_rule || "block"]);
      }
    });
  });

  it("roster rows are scoped in the database, not only in the routes", async () => {
    const count = (role, user, school) => asApp(role, user, school, async c => (await c.query("SELECT student_id FROM activity_roster_entries")).rows.map(r => r.student_id).sort());
    assert.deepEqual(await count("teacher", USERS.t1[0], ID.s1), [ID.alice, ID.bob].sort(), "coach");
    assert.deepEqual(await count("principal", USERS.p1[0], ID.s1), [ID.alice, ID.bob].sort(), "principal");
    assert.deepEqual(await count("teacher", t2Id, ID.s1), [], "a teacher who is not on the activity");
    assert.deepEqual(await count("vice_principal", USERS.vp1[0], ID.s1), [], "vice principal without the athletic director role");
    assert.deepEqual(await count("pupil", USERS.pu[0], ID.s1), [ID.alice], "learner sees own row");
    assert.deepEqual(await count("parent", USERS.pb[0], ID.s1), [ID.bob], "guardian sees own child's row");
    await assert.rejects(asApp("teacher", t2Id, ID.s1, c => c.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,added_by) VALUES($1,$2,$3,$4,$5)",
      [ID.d1, ID.s1, team.id, ID.carol, t2Id])), /row-level security/);
    assert.equal((await as("t2")("GET", `/api/activities/${team.id}/roster`)).status, 403);
  });

  it("guardians e-sign the exact slip text; answers are append-only and the latest wins", async () => {
    assert.equal((await as("t2")("POST", `/api/activities/${team.id}/permission-slips`, { title: "Away game", body: "Bus to Central HS on Friday.", dueOn: "2099-01-01" })).status, 403);
    const made = await as("t1")("POST", `/api/activities/${team.id}/permission-slips`, { title: "Away game at Central", body: "The team rides the school bus to Central HS on Friday at 4 PM and returns by 9 PM.", dueOn: "2099-01-01" });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    slip = made.body.data;
    assert.match(slip.bodySha256, /^[a-f0-9]{64}$/);
    const mine = (await as("pa")("GET", "/api/my/permission-slips")).body.data;
    assert.equal(mine.length, 1); assert.equal(mine[0].studentName, "Alice A"); assert.equal(mine[0].decision, "pending"); assert.equal(mine[0].canSign, true);
    // SIGN-01: every signature carries a fresh sign-in made for this slip, learner and decision.
    const sign = async (who, body) => {
      const v = await verifySigning(server.base, idp, s[who], who, { kind: "permission_slip", subject: { slipId: slip.id, studentId: body.studentId, decision: body.decision } });
      return as(who)("POST", `/api/permission-slips/${slip.id}/sign`, { consent: true, signedName: "Parent A", bodySha256: slip.bodySha256, verificationId: v.id ?? crypto.randomUUID(), ...body });
    };
    assert.equal((await sign("pa", { studentId: ID.bob, decision: "granted" })).status, 404, "not their child");
    assert.equal((await sign("pa", { studentId: ID.alice, decision: "granted", bodySha256: "0".repeat(64) })).status, 409, "text they did not see");
    assert.equal((await sign("pu", { studentId: ID.alice, decision: "granted" })).status, 403, "learners don't sign");
    assert.equal((await sign("pa", { studentId: ID.alice, decision: "granted", consent: false })).status, 400);
    assert.equal((await sign("pa", { studentId: ID.alice, decision: "granted" })).status, 201);
    let list = (await as("t1")("GET", `/api/activities/${team.id}/permission-slips`)).body.data;
    assert.deepEqual(list[0].summary, { granted: 1, declined: 0, pending: 1 });
    assert.equal((await sign("pa", { studentId: ID.alice, decision: "declined" })).status, 201);
    list = (await as("t1")("GET", `/api/activities/${team.id}/permission-slips`)).body.data;
    assert.deepEqual(list[0].summary, { granted: 0, declined: 1, pending: 1 });
    assert.equal((await as("t2")("GET", `/api/activities/${team.id}/permission-slips`)).status, 404);
    await assert.rejects(admin.query("UPDATE activity_permission_slip_signatures SET decision='granted'"), /append-only/);
    await assert.rejects(admin.query("UPDATE activity_permission_slips SET body='changed text for everyone' WHERE id=$1", [slip.id]), /text is fixed/);
    // Other families don't see the slip rows at all.
    assert.equal((await asApp("parent", USERS.pb[0], ID.s1, c => c.query("SELECT id FROM activity_permission_slip_signatures"))).rowCount, 0);
    assert.equal((await as("t1")("POST", `/api/permission-slips/${slip.id}/close`)).status, 200);
    assert.equal((await sign("pa", { studentId: ID.alice, decision: "granted" })).status, 409);
  });

  it("SIGN-01: a signature needs a fresh sign-in for exactly this agreement, once, on this session", async () => {
    const own = (await as("t1")("POST", `/api/activities/${team.id}/permission-slips`, { title: "Tournament", body: "The team travels to the tournament on Saturday by bus.", dueOn: "2099-01-01" })).body.data;
    const req = (decision = "granted", studentId = ID.bob) => ({ kind: "permission_slip", subject: { slipId: own.id, studentId, decision } });
    const body = (verificationId, extra = {}) => ({ consent: true, signedName: "Parent A", bodySha256: own.bodySha256, studentId: ID.bob, decision: "granted", verificationId, ...extra });
    const post = (who, payload) => as(who)("POST", `/api/permission-slips/${own.id}/sign`, payload);
    const before = (await admin.query("SELECT count(*)::int n FROM activity_permission_slip_signatures")).rows[0].n;
    const verifs = async () => (await admin.query("SELECT count(*)::int n FROM signing_verifications")).rows[0].n, v0 = await verifs();

    // The request: parents only, for their own child, a known kind, nothing extra.
    for (const [who, r, status] of [["p1", req(), 403], ["t1", req(), 403], ["pa", req(), 404], ["pb", req("granted", ID.alice), 404],
      ["pb", { ...req(), kind: "other" }, 400], ["pb", { kind: "permission_slip" }, 400], ["pb", { ...req(), extra: 1 }, 400], ["pb", { ...req(), next: "//evil.test" }, 400],
      ["pb", req("maybe"), 400], ["pb", { ...req(), subject: { ...req().subject, slipId: crypto.randomUUID() } }, 404]])
      assert.equal((await as(who)("POST", "/api/signing/verifications", r)).status, status, JSON.stringify([who, r]));
    assert.equal((await fetch(`${server.base}/api/signing/verifications`, { method: "POST" })).status, 401, "a session is required");

    // The sign-in is asked for again, and the person must be the signed-in user.
    const ok = await verifySigning(server.base, idp, s.pb, "pb", req());
    assert.deepEqual([ok.status, ok.callback], [201, 303]);
    assert.equal(ok.authorize.searchParams.get("prompt"), "login");
    assert.equal(ok.authorize.searchParams.get("max_age"), "0");
    assert.match(ok.id, /^[0-9a-f-]{36}$/);
    const stranger = await verifySigning(server.base, idp, s.pb, "pb", req(), { as: "pa" });
    assert.equal(stranger.callback, 403, "another person's sign-in is refused");
    for (const authTime of [null, Math.floor(Date.now() / 1000) - 3600, Math.floor(Date.now() / 1000) + 3600]) {
      const stale = await verifySigning(server.base, idp, s.pb, "pb", req(), { authTime });
      assert.equal(stale.callback, 401, `auth_time ${authTime}`);
      assert.equal(stale.id, null);
    }
    assert.equal(await verifs() - v0, 1, "only the good sign-in left a verification");

    // The signature: the verification must be for these terms, this person and this session.
    assert.equal((await post("pb", body(undefined))).status, 400, "no verification");
    assert.equal((await post("pb", body("nope"))).status, 400);
    assert.equal((await post("pb", body(crypto.randomUUID()))).body.error, "signing_verification_required");
    assert.equal((await post("pb", body(ok.id, { decision: "declined" }))).body.error, "signing_verification_required", "made for another decision");
    assert.equal((await post("pb", body(ok.id, { signedName: "Parent A" }))).status, 201);
    const row = (await admin.query("SELECT v.method, v.used_at, v.user_id, v.kind FROM activity_permission_slip_signatures x JOIN signing_verifications v ON v.id=x.signing_verification_id WHERE x.signing_verification_id=$1", [ok.id])).rows[0];
    assert.deepEqual([row.method, row.kind, row.user_id, row.used_at !== null], ["oidc_reauth", "permission_slip", USERS.pb[0], true], "the signature keeps its proof");
    assert.equal((await post("pb", body(ok.id))).body.error, "signing_verification_required", "a verification is used once");

    // Another person's verification, another session of the same person, an expired one.
    const pbV = await verifySigning(server.base, idp, s.pa, "pa", { ...req(), subject: { ...req().subject, studentId: ID.alice } });
    assert.equal((await post("pb", body(pbV.id))).body.error, "signing_verification_required", "someone else's proof");
    const mine = await verifySigning(server.base, idp, s.pb, "pb", req());
    const other = await login(server.base, idp, "pb", { email_verified: true });
    assert.equal((await client(server.base, other)("POST", `/api/permission-slips/${own.id}/sign`, body(mine.id))).body.error, "signing_verification_required", "another session of the same person");
    await admin.query("UPDATE signing_verifications SET verified_at=now()-interval '11 minutes', expires_at=now()-interval '1 minute' WHERE id=$1", [mine.id]);
    assert.equal((await post("pb", body(mine.id))).body.error, "signing_verification_required", "expired");
    // A verification made before the slip text changes can't sign the new text: the hash covers it.
    assert.equal((await admin.query("SELECT count(*)::int n FROM activity_permission_slip_signatures")).rows[0].n, before + 1);

    // Direct SQL as the runtime role: the database refuses a signature without the proof.
    const fresh = await verifySigning(server.base, idp, s.pb, "pb", req("declined"));
    const sql = (role, user, session, q, params) => asApp(role, user, ID.s1, async app => { await app.query("SELECT set_config('app.session_id',$1,true)", [session]); return app.query(q, params); });
    const insert = "INSERT INTO activity_permission_slip_signatures(district_id,school_id,slip_id,student_id,guardian_user_id,decision,signed_name,body_sha256,signing_verification_id) VALUES($1,$2,$3,$4,$5,'declined','Parent A',$6,$7)";
    const args = v => [ID.d1, ID.s1, own.id, ID.bob, USERS.pb[0], own.bodySha256, v];
    const sid = (await admin.query("SELECT id FROM sessions WHERE user_id=$1 AND revoked_at IS NULL ORDER BY created_at LIMIT 1", [USERS.pb[0]])).rows[0].id;
    await assert.rejects(sql("parent", USERS.pb[0], sid, insert, args(null)), e => e.code === "23514");
    await assert.rejects(sql("parent", USERS.pb[0], sid, insert, args(pbV.id)), e => e.code === "23514");
    await assert.rejects(sql("parent", USERS.pb[0], crypto.randomUUID(), insert, args(fresh.id)), e => e.code === "23514", "a different session");
    await assert.rejects(sql("parent", USERS.pb[0], "", insert, args(fresh.id)), e => e.code === "23514", "no session at all");
    const mineCount = async u => (await admin.query("SELECT count(*)::int n FROM signing_verifications WHERE user_id=$1", [u])).rows[0].n;
    assert.equal((await sql("parent", USERS.pb[0], sid, "SELECT count(*)::int n FROM signing_verifications")).rows[0].n, await mineCount(USERS.pb[0]), "a person reads only their own verifications");
    assert.equal((await sql("parent", USERS.pa[0], sid, "SELECT count(*)::int n FROM signing_verifications")).rows[0].n, await mineCount(USERS.pa[0]));
    assert.equal((await sql("principal", USERS.p1[0], sid, "SELECT count(*)::int n FROM signing_verifications")).rows[0].n, 0);
    for (const q of ["UPDATE signing_verifications SET used_at=NULL", "DELETE FROM signing_verifications", "UPDATE signing_verifications SET expires_at=now()+interval '1 day'"])
      await assert.rejects(sql("parent", USERS.pb[0], sid, q), e => e.code === "42501", q);
    const mint = "INSERT INTO signing_verifications(district_id,user_id,session_id,kind,agreement_sha256,authenticated_at) VALUES($1,$2,$3,'permission_slip',repeat('a',64),now())";
    await assert.rejects(sql("parent", USERS.pb[0], sid, mint, [ID.d1, USERS.pa[0], sid]), e => ["42501", "23514"].includes(e.code), "not for someone else");
    // A live session of someone else, so the guard passes and the policy is what refuses.
    const sidA = (await admin.query("SELECT id FROM sessions WHERE user_id=$1 AND revoked_at IS NULL LIMIT 1", [USERS.pa[0]])).rows[0].id;
    await assert.rejects(sql("parent", USERS.pb[0], sid, mint, [ID.d1, USERS.pa[0], sidA]), e => e.code === "42501", "the policy refuses a verification for someone else");
    // An ended session can't take a verification.
    await admin.query("UPDATE sessions SET revoked_at=now() WHERE id=$1", [sidA]);
    await assert.rejects(sql("parent", USERS.pa[0], sidA, mint, [ID.d1, USERS.pa[0], sidA]), e => e.code === "23514", "a revoked session");
    await assert.rejects(sql("parent", USERS.pb[0], sid, mint, [ID.d1, USERS.pb[0], crypto.randomUUID()]), e => e.code === "23514", "not for a session that isn't live");
    assert.equal((await sql("parent", USERS.pb[0], sid, insert, args(fresh.id))).rowCount, 1, "the right proof passes");
    // The route's own limiter, on an isolated actor.
    const codes = [];
    for (let i = 0; i < 31; i++) codes.push((await as("p2")("POST", "/api/signing/verifications", req())).status);
    assert.equal(codes.filter(c => c === 403).length, 30);
    assert.equal(codes.at(-1), 429);
    assert.equal((await as("pb")("POST", "/api/signing/verifications", req())).status, 201, "another account keeps its own counter");
  });

  it("deleting a student record removes their roster and slip rows", async () => {
    await admin.query("INSERT INTO activity_permission_slips(district_id,school_id,activity_id,title,body,body_sha256,due_on,created_by) VALUES($1,$2,$3,'Second slip','A second trip for the team on Saturday.',repeat('0',64),'2099-02-01',$4)", [ID.d1, ID.s1, team.id, USERS.t1[0]]);
    const r = await as("supt1")("POST", `/api/students/${ID.alice}/records-delete`, { confirmLocalStudentNumber: "S1-A", reason: "Family requested deletion under district policy." });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.counts.activity_roster_entries, 1);
    assert.equal(r.body.counts.permission_slip_signatures, 2);
    assert.equal((await admin.query("SELECT count(*)::int n FROM activity_roster_entries WHERE student_id=$1", [ID.alice])).rows[0].n, 0);
  });

  it("retention removes slips long past their due date with their signatures", async () => {
    await admin.query("UPDATE activity_permission_slips SET due_on=current_date-800 WHERE id=$1", [slip.id]);
    const c = new pg.Client(db.ownerUrl); await c.connect();
    try {
      await c.query("BEGIN"); await c.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);
      const out = (await c.query("SELECT eduos_retention_feature_activities('{}'::jsonb) AS counts")).rows[0].counts;
      await c.query("COMMIT");
      assert.equal(out.activity_permission_slips, 1);
    } finally { await c.end(); }
  });
});
