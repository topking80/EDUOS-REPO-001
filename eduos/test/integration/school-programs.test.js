// OPS-11 slice 1 acceptance: before- and after-school programs (owner
// decisions, 6 December). The school's leads create a program with days, times
// and a capacity; a parent asks to enroll their own child; the leads approve or
// decline; the lead or the family withdraws; a full program refuses approval.
// Other families, schools, roles and districts are refused, and db/246 refuses
// the same on direct SQL as the runtime role.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("OPS-11 programs and enrollment", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {};
  const as = name => client(server.base, sessions[name]);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const asRole = async ([role, user, school, district = ID.d1], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),
        set_config('app.school_id',$4,true)`, [district, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const refuses = (who, sql, params, codes = "42501") => assert.rejects(asRole(who, sql, params), e => [codes].flat().includes(e.code), `${who[0]}: ${sql}`);
  const PA = ["parent", USERS.pa[0], ID.s1], PB = ["parent", USERS.pb[0], ID.s1], P1 = ["principal", USERS.p1[0], ID.s1],
    P2 = ["principal", USERS.p2[0], ID.s2], T1 = ["teacher", USERS.t1[0], ID.s1], SUPT = ["superintendent", USERS.supt1[0], null];
  const base = { title: "After Care", days: ["mon", "wed", "fri"], startsAt: "15:00", endsAt: "17:30", capacity: 2, publish: true };
  const create = async (body = {}) => expect(await as("p1")("POST", "/api/programs", { ...base, ...body }), 201);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "t1", "pa", "pb", "pu", "p2s", "supt1", "supt2"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  afterEach(async () => {
    await admin.query("DELETE FROM student_custody_restrictions");
    await admin.query("DELETE FROM program_enrollments"); await admin.query("DELETE FROM school_program_schedules");
    await admin.query("DELETE FROM school_activities WHERE kind='program'");
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("leads create programs; a parent asks for their own child; leads approve or decline; a full program refuses", async () => {
    const prog = await create();
    assert.deepEqual({ ...prog, id: undefined }, { id: undefined, school_id: ID.s1, title: "After Care", status: "published", days: ["mon", "wed", "fri"],
      starts_at: "15:00", ends_at: "17:30", capacity: 2, enrolled: 0 });
    const vpProg = expect(await as("vp1")("POST", "/api/programs", { ...base, title: "Before Care", startsAt: "07:00", endsAt: "08:15", publish: false }), 201);
    assert.equal(vpProg.status, "draft");
    expect(await as("supt1")("POST", "/api/programs", { ...base, title: "District Care", schoolId: ID.s2 }), 201);

    // Families see published programs at their school; leads see drafts too.
    assert.deepEqual((await as("pa")("GET", "/api/programs")).body.data.map(p => p.title), ["After Care"]);
    assert.deepEqual((await as("p1")("GET", "/api/programs")).body.data.map(p => p.title).sort(), ["After Care", "Before Care"]);
    assert.equal((await as("supt1")("GET", "/api/programs")).body.data.length, 3);
    assert.deepEqual((await as("supt1")("GET", `/api/programs?schoolId=${ID.s2}`)).body.data.map(p => p.title), ["District Care"]);
    assert.deepEqual((await as("supt2")("GET", "/api/programs")).body.data, []);

    const alice = expect(await as("pa")("POST", `/api/programs/${prog.id}/enrollments`, { studentId: ID.alice }), 201);
    assert.equal(alice.status, "requested");
    expect(await as("pa")("POST", `/api/programs/${prog.id}/enrollments`, { studentId: ID.alice }), 409, "enrollment_exists");
    const bob = expect(await as("pb")("POST", `/api/programs/${prog.id}/enrollments`, { studentId: ID.bob }), 201);

    // A family sees only their own child; leads see everyone.
    assert.deepEqual((await as("pa")("GET", `/api/programs/${prog.id}/enrollments`)).body.data.map(e => e.student_id), [ID.alice]);
    assert.equal((await as("p1")("GET", `/api/programs/${prog.id}/enrollments`)).body.data.length, 2);

    assert.equal(expect(await as("p1")("POST", `/api/programs/enrollments/${alice.id}/decision`, { decision: "approve" }), 200).status, "active");
    assert.equal(expect(await as("vp1")("POST", `/api/programs/enrollments/${bob.id}/decision`, { decision: "decline" }), 200).status, "declined");
    expect(await as("p1")("POST", `/api/programs/enrollments/${bob.id}/decision`, { decision: "approve" }), 409, "enrollment_already_decided");
    // Asking again after a decline opens a new request.
    const bob2 = expect(await as("pb")("POST", `/api/programs/${prog.id}/enrollments`, { studentId: ID.bob }), 201);
    expect(await as("p1")("PATCH", `/api/programs/${prog.id}/schedule`, { capacity: 1 }), 200);
    expect(await as("p1")("POST", `/api/programs/enrollments/${bob2.id}/decision`, { decision: "approve" }), 409, "program_full");
    expect(await as("p1")("PATCH", `/api/programs/${prog.id}/schedule`, { capacity: 0 }), 400);
    const moved = expect(await as("p1")("PATCH", `/api/programs/${prog.id}/schedule`, { days: ["tue"], startsAt: "14:30", capacity: 3 }), 200);
    assert.deepEqual([moved.days, moved.starts_at, moved.capacity, moved.enrolled], [["tue"], "14:30", 3, 1]);
    expect(await as("p1")("PATCH", `/api/programs/${prog.id}/schedule`, { endsAt: "14:00" }), 400, "invalid_program_schedule");

    // The family withdraws; a withdrawn place doesn't come back.
    assert.equal(expect(await as("pa")("POST", `/api/programs/enrollments/${alice.id}/withdraw`), 200).status, "withdrawn");
    expect(await as("pa")("POST", `/api/programs/enrollments/${alice.id}/withdraw`), 409, "enrollment_already_decided");
    assert.equal(expect(await as("p1")("POST", `/api/programs/enrollments/${bob2.id}/withdraw`), 200).status, "withdrawn");

    // A custody restriction closes that parent's view and requests (db/118, db/200).
    expect(await as("p1")("POST", `/api/students/${ID.alice}/custody-restrictions`, { userId: USERS.pa[0], kind: "court_order", basis: "Court order on file" }), 201);
    assert.deepEqual((await as("pa")("GET", `/api/programs/${prog.id}/enrollments`)).body.data, []);
    expect(await as("pa")("POST", `/api/programs/${prog.id}/enrollments`, { studentId: ID.alice }), 403, "family_link_required");
  });

  it("refuses other families, other schools, other roles and bad input", async () => {
    const prog = await create(), draft = await create({ title: "Draft", publish: false });
    const s2 = expect(await as("p2")("POST", "/api/programs", { ...base, title: "S2 Care" }), 201);
    expect(await as("pa")("POST", `/api/programs/${prog.id}/enrollments`, { studentId: ID.bob }), 403, "family_link_required");
    expect(await as("pa")("POST", `/api/programs/${draft.id}/enrollments`, { studentId: ID.alice }), 404, "program_not_found");
    expect(await as("pa")("POST", `/api/programs/${s2.id}/enrollments`, { studentId: ID.alice }), 404, "program_not_found");
    for (const who of ["p1", "t1", "pu"]) expect(await as(who)("POST", `/api/programs/${prog.id}/enrollments`, { studentId: ID.alice }), 403, "family_request_only");
    for (const who of ["t1", "pa", "pu"]) expect(await as(who)("POST", "/api/programs", base), 403, "program_lead_required");
    expect(await as("p2")("PATCH", `/api/programs/${prog.id}/schedule`, { capacity: 5 }), 404, "program_not_found");

    const req = expect(await as("pa")("POST", `/api/programs/${prog.id}/enrollments`, { studentId: ID.alice }), 201);
    expect(await as("pb")("POST", `/api/programs/enrollments/${req.id}/withdraw`), 404, "enrollment_not_found");
    expect(await as("p2")("POST", `/api/programs/enrollments/${req.id}/decision`, { decision: "approve" }), 404, "enrollment_not_found");
    for (const who of ["pa", "t1"]) expect(await as(who)("POST", `/api/programs/enrollments/${req.id}/decision`, { decision: "approve" }), 403, "program_lead_required");
    expect(await as("t1")("GET", `/api/programs/${prog.id}/enrollments`), 403, "program_enrollments_forbidden");
    expect(await as("pb")("GET", `/api/programs/${prog.id}/enrollments`), 200);
    assert.deepEqual((await as("pb")("GET", `/api/programs/${prog.id}/enrollments`)).body.data, [], "another family sees nothing");
    // A pupil can't join a program the way they join a club.
    expect(await as("pu")("POST", `/api/activities/${prog.id}/join`), 409, "program_enrollment_by_family");

    for (const body of [{}, { ...base, title: "x" }, { ...base, days: [] }, { ...base, days: ["mon", "mon"] }, { ...base, days: ["funday"] }, { ...base, startsAt: "25:00" },
      { ...base, endsAt: "14:00" }, { ...base, capacity: 0 }, { ...base, capacity: 1.5 }, { ...base, gradeMin: 5, gradeMax: 2 }, { ...base, publish: "yes" }])
      expect(await as("p1")("POST", "/api/programs", body), 400, "invalid_program");
    for (const body of [{}, { capacity: 0 }, { days: "mon" }, { startsAt: "7am" }, { title: "Renamed" }])
      expect(await as("p1")("PATCH", `/api/programs/${prog.id}/schedule`, body), 400, "invalid_program_schedule");
    for (const body of [{}, { studentId: "nope" }, { studentId: ID.alice, extra: 1 }])
      expect(await as("pa")("POST", `/api/programs/${prog.id}/enrollments`, body), 400, "invalid_enrollment");
    for (const body of [{}, { decision: "maybe" }, { decision: "approve", extra: 1 }])
      expect(await as("p1")("POST", `/api/programs/enrollments/${req.id}/decision`, body), 400, "invalid_decision");
    expect(await as("p1")("GET", `/api/programs?schoolId=${ID.s2}`), 400, "invalid_program_query");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM program_enrollments")).rows[0].n, 1, "refused requests leave nothing behind");
  });

  it("writes are rate-limited per account, after the session check", async () => {
    // p2s writes nowhere else in this file, so its counter starts empty.
    const codes = [];
    for (let i = 0; i < 121; i++) codes.push((await as("p2s")("POST", "/api/programs/enrollments/not-an-id/withdraw")).status);
    assert.equal(codes.filter(c => c === 400).length, 120);
    assert.equal(codes.at(-1), 429);
    assert.equal((await as("pb")("POST", "/api/programs/enrollments/not-an-id/withdraw")).status, 400, "another account keeps its own counter");
  });

  it("the database refuses the same on direct SQL as the runtime role", async () => {
    const prog = await create({ capacity: 1 }), s2 = expect(await as("p2")("POST", "/api/programs", { ...base, title: "S2 Care" }), 201);
    const enroll = (student, status, by) => admin.query(`INSERT INTO program_enrollments(district_id,school_id,activity_id,student_id,requested_by,status,decided_by,decided_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $6='requested' THEN NULL ELSE now() END) RETURNING id`, [ID.d1, ID.s1, prog.id, student, by, status, status === "requested" ? null : USERS.p1[0]]).then(r => r.rows[0].id);
    const alice = await enroll(ID.alice, "requested", USERS.pa[0]), bob = await enroll(ID.bob, "requested", USERS.pb[0]);
    const read = async who => (await asRole(who, "SELECT student_id FROM program_enrollments ORDER BY student_id")).rows.map(r => r.student_id);
    assert.deepEqual(await read(PA), [ID.alice]);
    assert.deepEqual(await read(PB), [ID.bob]);
    assert.equal((await read(P1)).length, 2);
    assert.equal((await read(SUPT)).length, 2);
    for (const who of [P2, T1, ["it_admin", USERS.supt1[0], null], ["pupil", USERS.pu[0], ID.s1], ["superintendent", USERS.supt2[0], null, ID.d2]]) assert.deepEqual(await read(who), [], who[0]);
    // The program's staff read its enrollments.
    await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'advisor',$5)", [ID.d1, ID.s1, prog.id, USERS.t1[0], USERS.p1[0]]);
    assert.equal((await read(T1)).length, 2);

    const ask = "INSERT INTO program_enrollments(district_id,school_id,activity_id,student_id,requested_by) VALUES($1,$2,$3,$4,$5)";
    // Another family's child: the guard can't see the learner (23514) before the policy refuses (42501).
    await refuses(PA, ask, [ID.d1, ID.s1, prog.id, ID.bob, USERS.pa[0]], ["42501", "23514"]);
    for (const [who, student, by] of [[PA, ID.alice, USERS.pb[0]], [P1, ID.alice, USERS.p1[0]], [T1, ID.alice, USERS.t1[0]]])
      await refuses(who, ask, [ID.d1, ID.s1, prog.id, student, by]);
    await refuses(PA, ask, [ID.d1, ID.s2, s2.id, ID.alice, USERS.pa[0]], ["42501", "23514"]);
    await refuses(PA, "INSERT INTO program_enrollments(district_id,school_id,activity_id,student_id,requested_by,status) VALUES($1,$2,$3,$4,$5,'active')", [ID.d1, ID.s1, prog.id, ID.alice, USERS.pa[0]]);
    // The guard: an open program, and a learner at its school.
    const draft = (await admin.query("UPDATE school_activities SET status='draft' WHERE id=$1 RETURNING id", [prog.id])).rows[0].id;
    await refuses(PA, ask, [ID.d1, ID.s1, draft, ID.alice, USERS.pa[0]], "23514");
    await admin.query("UPDATE school_activities SET status='published' WHERE id=$1", [prog.id]);
    await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES($1,$2,$3,'parent')", [ID.d1, USERS.pa[0], ID.carol]);
    await refuses(PA, ask, [ID.d1, ID.s1, prog.id, ID.carol, USERS.pa[0]], "23514"); // Carol is at school 2
    await admin.query("DELETE FROM student_user_links WHERE user_id=$1 AND student_id=$2", [USERS.pa[0], ID.carol]);
    // A custody-restricted parent still sees their child, so the policy is what refuses them.
    await admin.query(`INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by)
      VALUES($1,$2,$3,$4,'court_order','Court order on file',$5)`, [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    await admin.query("UPDATE program_enrollments SET status='withdrawn',decided_by=$2,decided_at=now() WHERE id=$1", [alice, USERS.pa[0]]);
    await refuses(PA, ask, [ID.d1, ID.s1, prog.id, ID.alice, USERS.pa[0]]);
    await admin.query("DELETE FROM student_custody_restrictions");
    await admin.query("UPDATE program_enrollments SET status='requested',decided_by=NULL,decided_at=NULL WHERE id=$1", [alice]);

    // Moves: only the allowed ones, by the right people, with the capacity held.
    const set = (who, id, status, by) => asRole(who, "UPDATE program_enrollments SET status=$2,decided_by=$3 WHERE id=$1", [id, status, by]);
    await refuses(PA, "UPDATE program_enrollments SET status='active',decided_by=$2 WHERE id=$1", [alice, USERS.pa[0]]);
    assert.equal((await set(PA, alice, "withdrawn", USERS.pa[0])).rowCount, 1);
    assert.equal((await set(PB, alice, "withdrawn", USERS.pb[0])).rowCount, 0, "another family matches no row");
    assert.equal((await set(P2, alice, "active", USERS.p2[0])).rowCount, 0, "another school's principal matches no row");
    await refuses(P1, "UPDATE program_enrollments SET status='active',decided_by=$2 WHERE id=$1", [alice, USERS.p2[0]]);
    assert.equal((await set(P1, alice, "active", USERS.p1[0])).rowCount, 1);
    await admin.query("UPDATE program_enrollments SET status='active',decided_by=$2,decided_at=now() WHERE id=$1", [alice, USERS.p1[0]]);
    await refuses(P1, "UPDATE program_enrollments SET status='active',decided_by=$2 WHERE id=$1", [bob, USERS.p1[0]], "23514"); // full
    await refuses(P1, "UPDATE program_enrollments SET status='requested',decided_by=$2 WHERE id=$1", [alice, USERS.p1[0]], "23514");
    await admin.query("UPDATE program_enrollments SET status='declined',decided_by=$2,decided_at=now() WHERE id=$1", [bob, USERS.p1[0]]);
    await refuses(P1, "UPDATE program_enrollments SET status='withdrawn',decided_by=$2 WHERE id=$1", [bob, USERS.p1[0]], "23514"); // declined is final
    await refuses(P1, "UPDATE program_enrollments SET student_id=$2 WHERE id=$1", [alice, ID.bob]);
    await refuses(P1, "DELETE FROM program_enrollments WHERE id=$1", [alice]);

    // Schedules: the school's leads and the superintendent change them; everyone at the school reads them.
    for (const who of [PA, T1, P2]) assert.equal((await asRole(who, "UPDATE school_program_schedules SET capacity=9,updated_by=$2 WHERE activity_id=$1", [prog.id, who[1]])).rowCount, 0, who[0]);
    assert.equal((await asRole(P1, "UPDATE school_program_schedules SET capacity=9,updated_by=$2 WHERE activity_id=$1", [prog.id, USERS.p1[0]])).rowCount, 1);
    assert.equal((await asRole(PA, "SELECT 1 FROM school_program_schedules")).rowCount, 1);
    assert.equal((await asRole(P2, "SELECT 1 FROM school_program_schedules")).rowCount, 1, "s2's own program only");
    const club = (await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,created_by) VALUES($1,$2,'club','Chess',$3) RETURNING id", [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    await refuses(P1, "INSERT INTO school_program_schedules(activity_id,district_id,school_id,days,starts_at,ends_at,capacity,updated_by) VALUES($1,$2,$3,1,'15:00','16:00',5,$4)", [club, ID.d1, ID.s1, USERS.p1[0]], "23514");
    const bare = (await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,created_by) VALUES($1,$2,'program','No schedule',$3) RETURNING id", [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    // Another school's principal can't see the activity, so the guard refuses first (23514).
    for (const [who, by, codes] of [[T1, USERS.t1[0], "42501"], [PA, USERS.pa[0], "42501"], [P2, USERS.p2[0], ["42501", "23514"]], [P1, USERS.p2[0], "42501"]])
      await refuses(who, "INSERT INTO school_program_schedules(activity_id,district_id,school_id,days,starts_at,ends_at,capacity,updated_by) VALUES($1,$2,$3,1,'15:00','16:00',5,$4)", [bare, ID.d1, ID.s1, by], codes);
  });
});
