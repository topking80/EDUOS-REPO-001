// OPS-11 slice 2a acceptance: field trips (owner decision 6, 6 December). The
// school's leads plan and approve a trip and ask a parent for each child; the
// parent grants or declines; a child goes only with a granted permission.
// Other families, schools and roles are refused, and db/247 refuses the same
// on direct SQL as the runtime role.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
// Dates are far from today so a run near midnight UTC can't flip them.
const ahead = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

describe("OPS-11 field trips and parent permission", { skip, concurrency: false }, () => {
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
    P2 = ["principal", USERS.p2[0], ID.s2], T1 = ["teacher", USERS.t1[0], ID.s1];
  const base = { title: "Science Museum", destination: "City Science Museum", tripDate: ahead(40), departsAt: "08:30", returnsAt: "15:00" };
  const create = async (body = {}, who = "p1") => expect(await as(who)("POST", "/api/field-trips", { ...base, ...body }), 201);
  const approved = async (body = {}) => {
    const t = await create(body);
    expect(await as("p1")("POST", `/api/field-trips/${t.id}/decision`, { decision: "approve" }), 200);
    return t;
  };
  const ask = async (trip, studentIds) => expect(await as("p1")("POST", `/api/field-trips/${trip.id}/permissions`, { studentIds }), 201);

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
    await admin.query("DELETE FROM trip_permissions"); await admin.query("DELETE FROM field_trips");
    await admin.query("DELETE FROM students WHERE local_student_number='S1-D'");
    await admin.query("DELETE FROM activity_staff WHERE activity_id IN (SELECT id FROM school_activities WHERE kind='field_trip')");
    await admin.query("DELETE FROM school_activities WHERE kind='field_trip'");
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("leads plan and approve; parents grant or decline per child; a cancelled trip closes", async () => {
    const trip = await create();
    assert.deepEqual({ ...trip, id: undefined }, { id: undefined, school_id: ID.s1, title: "Science Museum", destination: "City Science Museum", trip_date: ahead(40),
      departs_at: "08:30", returns_at: "15:00", status: "planned", granted: 0, asked: 0, declined: 0 });
    const vp = expect(await as("vp1")("POST", "/api/field-trips", { ...base, title: "Zoo", description: "Bring a lunch" }), 201);
    const district = expect(await as("supt1")("POST", "/api/field-trips", { ...base, title: "Capitol", schoolId: ID.s2 }), 201);

    // Until a lead approves, only leads see it, and nothing can be asked.
    assert.deepEqual((await as("pa")("GET", "/api/field-trips")).body.data, []);
    assert.deepEqual((await as("p1")("GET", "/api/field-trips")).body.data.map(t => t.title).sort(), ["Science Museum", "Zoo"]);
    assert.equal((await as("supt1")("GET", "/api/field-trips")).body.data.length, 3);
    assert.deepEqual((await as("supt1")("GET", `/api/field-trips?schoolId=${ID.s2}`)).body.data.map(t => t.id), [district.id]);
    assert.deepEqual((await as("supt2")("GET", "/api/field-trips")).body.data, []);
    expect(await as("p1")("POST", `/api/field-trips/${trip.id}/permissions`, { studentIds: [ID.alice] }), 409, "trip_not_open");

    assert.equal(expect(await as("p1")("POST", `/api/field-trips/${trip.id}/decision`, { decision: "approve" }), 200).status, "approved");
    expect(await as("p1")("POST", `/api/field-trips/${trip.id}/decision`, { decision: "approve" }), 409, "trip_already_decided");
    assert.deepEqual((await as("pa")("GET", "/api/field-trips")).body.data.map(t => t.id), [trip.id]);

    const asked = await ask(trip, [ID.alice, ID.bob]);
    assert.deepEqual(asked.map(p => p.status), ["asked", "asked"]);
    expect(await as("p1")("POST", `/api/field-trips/${trip.id}/permissions`, { studentIds: [ID.alice] }), 409, "permission_exists");
    const [alice, bob] = [asked.find(p => p.student_id === ID.alice), asked.find(p => p.student_id === ID.bob)];

    // A family sees only their own child; leads see everyone.
    assert.deepEqual((await as("pa")("GET", `/api/field-trips/${trip.id}/permissions`)).body.data.map(p => p.student_id), [ID.alice]);
    assert.equal((await as("p1")("GET", `/api/field-trips/${trip.id}/permissions`)).body.data.length, 2);

    assert.equal(expect(await as("pa")("POST", `/api/field-trips/permissions/${alice.id}/answer`, { answer: "grant" }), 200).status, "granted");
    assert.equal(expect(await as("pb")("POST", `/api/field-trips/permissions/${bob.id}/answer`, { answer: "decline" }), 200).status, "declined");
    const counts = (await as("p1")("GET", "/api/field-trips")).body.data.find(t => t.id === trip.id);
    assert.deepEqual([counts.granted, counts.asked, counts.declined], [1, 0, 1]);
    // A family can change its answer until the trip.
    assert.equal(expect(await as("pb")("POST", `/api/field-trips/permissions/${bob.id}/answer`, { answer: "grant" }), 200).status, "granted");
    assert.equal(expect(await as("pa")("POST", `/api/field-trips/permissions/${alice.id}/answer`, { answer: "decline" }), 200).status, "declined");

    // Cancelling closes the trip: no more answers, no more requests.
    assert.equal(expect(await as("vp1")("POST", `/api/field-trips/${trip.id}/decision`, { decision: "cancel" }), 200).status, "cancelled");
    expect(await as("pa")("POST", `/api/field-trips/permissions/${alice.id}/answer`, { answer: "grant" }), 409, "trip_not_open");
    expect(await as("p1")("POST", `/api/field-trips/${trip.id}/decision`, { decision: "approve" }), 409, "trip_already_decided");
    assert.deepEqual((await as("pa")("GET", "/api/field-trips")).body.data, []);
    // A planned trip can be cancelled too.
    assert.equal(expect(await as("p1")("POST", `/api/field-trips/${vp.id}/decision`, { decision: "cancel" }), 200).status, "cancelled");
  });

  it("refuses other families, schools, roles, past dates and bad input", async () => {
    const trip = await approved(), planned = await create({ title: "Planned" });
    const asked = await ask(trip, [ID.alice]);
    for (const who of ["t1", "pa", "pu"]) expect(await as(who)("POST", "/api/field-trips", base), 403, "trip_lead_required");
    for (const who of ["t1", "pa", "pu"]) expect(await as(who)("POST", `/api/field-trips/${trip.id}/decision`, { decision: "cancel" }), 403, "trip_lead_required");
    for (const who of ["t1", "pa", "pu"]) expect(await as(who)("POST", `/api/field-trips/${trip.id}/permissions`, { studentIds: [ID.alice] }), 403, "trip_lead_required");
    for (const who of ["p1", "t1", "pu"]) expect(await as(who)("POST", `/api/field-trips/permissions/${asked[0].id}/answer`, { answer: "grant" }), 403, "family_answer_only");
    expect(await as("pa")("GET", `/api/field-trips/${planned.id}/permissions`), 404, "trip_not_found");
    expect(await as("pa")("GET", `/api/field-trips/${trip.id}/permissions`), 200);
    expect(await as("t1")("GET", `/api/field-trips/${trip.id}/permissions`), 403, "trip_permissions_forbidden");
    expect(await as("pu")("GET", `/api/field-trips/${trip.id}/permissions`), 403, "trip_permissions_forbidden");
    // Another school's principal can't see, decide or ask.
    expect(await as("p2")("POST", `/api/field-trips/${planned.id}/decision`, { decision: "approve" }), 404, "trip_not_found");
    expect(await as("p2")("POST", `/api/field-trips/${trip.id}/permissions`, { studentIds: [ID.alice] }), 404, "trip_not_found");
    // Another family, and another school's child.
    expect(await as("pb")("POST", `/api/field-trips/permissions/${asked[0].id}/answer`, { answer: "grant" }), 404, "permission_not_found");
    assert.deepEqual((await as("pb")("GET", `/api/field-trips/${trip.id}/permissions`)).body.data, [], "another family sees nothing");
    expect(await as("p1")("POST", `/api/field-trips/${trip.id}/permissions`, { studentIds: [ID.carol] }), 404, "student_not_found_in_school");
    // A custody restriction closes that parent's answer.
    expect(await as("p1")("POST", `/api/students/${ID.alice}/custody-restrictions`, { userId: USERS.pa[0], kind: "court_order", basis: "Court order on file" }), 201);
    expect(await as("pa")("POST", `/api/field-trips/permissions/${asked[0].id}/answer`, { answer: "grant" }), 404, "permission_not_found");
    // A pupil can't join a trip the way they join a club, even if it's published.
    await admin.query("UPDATE school_activities SET status='published' WHERE id=$1", [trip.id]);
    expect(await as("pu")("POST", `/api/activities/${trip.id}/join`), 409, "trip_permission_by_family");
    // A trip whose day has passed takes no more answers or requests.
    await admin.query("DELETE FROM student_custody_restrictions");
    await admin.query("UPDATE field_trips SET trip_date=$2 WHERE activity_id=$1", [trip.id, ahead(-3)]);
    expect(await as("pa")("POST", `/api/field-trips/permissions/${asked[0].id}/answer`, { answer: "grant" }), 409, "trip_not_open");
    expect(await as("p1")("POST", `/api/field-trips/${trip.id}/permissions`, { studentIds: [ID.bob] }), 409, "trip_not_open");
    await admin.query("UPDATE field_trips SET trip_date=$2 WHERE activity_id=$1", [planned.id, ahead(-3)]);
    expect(await as("p1")("POST", `/api/field-trips/${planned.id}/decision`, { decision: "approve" }), 409, "trip_already_decided");

    for (const body of [{}, { ...base, title: "x" }, { ...base, destination: "" }, { ...base, tripDate: ahead(-1) }, { ...base, tripDate: "2030-02-30" }, { ...base, tripDate: "soon" },
      { ...base, departsAt: "25:00" }, { ...base, returnsAt: "08:00" }, { ...base, description: 5 }])
      expect(await as("p1")("POST", "/api/field-trips", body), 400, "invalid_field_trip");
    expect(await as("supt1")("POST", "/api/field-trips", base), 400, "invalid_field_trip");
    for (const body of [{}, { decision: "maybe" }, { decision: "cancel", extra: 1 }]) expect(await as("p1")("POST", `/api/field-trips/${trip.id}/decision`, body), 400, "invalid_decision");
    for (const body of [{}, { studentIds: [] }, { studentIds: "x" }, { studentIds: [ID.bob, ID.bob] }, { studentIds: ["nope"] }, { studentIds: [ID.bob], extra: 1 }])
      expect(await as("p1")("POST", `/api/field-trips/${trip.id}/permissions`, body), 400, "invalid_permission_request");
    for (const body of [{}, { answer: "maybe" }, { answer: "grant", extra: 1 }]) expect(await as("pa")("POST", `/api/field-trips/permissions/${asked[0].id}/answer`, body), 400, "invalid_answer");
    expect(await as("p1")("GET", `/api/field-trips?schoolId=${ID.s2}`), 400, "invalid_trip_query");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM trip_permissions")).rows[0].n, 1, "refused requests leave nothing behind");
  });

  it("writes are rate-limited per account, after the session check", async () => {
    // p2s writes nowhere else in this file, so its counter starts empty.
    const codes = [];
    for (let i = 0; i < 121; i++) codes.push((await as("p2s")("POST", "/api/field-trips/permissions/not-an-id/answer")).status);
    assert.equal(codes.filter(c => c === 403).length, 0);
    assert.equal(codes.filter(c => c === 400).length, 120);
    assert.equal(codes.at(-1), 429);
    assert.equal((await as("pb")("POST", "/api/field-trips/permissions/not-an-id/answer")).status, 400, "another account keeps its own counter");
  });

  it("the database refuses the same on direct SQL as the runtime role", async () => {
    const trip = await approved(), s2 = expect(await as("p2")("POST", "/api/field-trips", { ...base, title: "S2 Trip" }), 201);
    const planned = await create({ title: "Planned" });
    const insertPerm = (student, by, status = "asked") => admin.query(`INSERT INTO trip_permissions(district_id,school_id,activity_id,student_id,asked_by,status,answered_by,answered_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $6='asked' THEN NULL ELSE now() END) RETURNING id`, [ID.d1, ID.s1, trip.id, student, by, status, status === "asked" ? null : USERS.pa[0]]).then(r => r.rows[0].id);
    const dana = (await admin.query("INSERT INTO students(district_id,school_id,local_student_number,display_name,grade_level) VALUES($1,$2,'S1-D','Dana D','3') RETURNING id", [ID.d1, ID.s1])).rows[0].id;
    const alice = await insertPerm(ID.alice, USERS.p1[0]), bob = await insertPerm(ID.bob, USERS.p1[0]);
    const read = async who => (await asRole(who, "SELECT student_id FROM trip_permissions ORDER BY student_id")).rows.map(r => r.student_id);
    assert.deepEqual(await read(PA), [ID.alice]);
    assert.deepEqual(await read(PB), [ID.bob]);
    assert.equal((await read(P1)).length, 2);
    assert.equal((await read(["superintendent", USERS.supt1[0], null])).length, 2);
    for (const who of [P2, T1, ["pupil", USERS.pu[0], ID.s1], ["it_admin", USERS.supt1[0], null], ["superintendent", USERS.supt2[0], null, ID.d2]]) assert.deepEqual(await read(who), [], who[0]);
    await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'advisor',$5)", [ID.d1, ID.s1, trip.id, USERS.t1[0], USERS.p1[0]]);
    assert.equal((await read(T1)).length, 2, "the trip's staff read its permissions");

    // Ask: only a lead, as themselves, for an approved trip and a learner at its school.
    const ask = "INSERT INTO trip_permissions(district_id,school_id,activity_id,student_id,asked_by) VALUES($1,$2,$3,$4,$5)";
    await refuses(PA, ask, [ID.d1, ID.s1, trip.id, ID.alice, USERS.pa[0]]);
    await refuses(T1, ask, [ID.d1, ID.s1, trip.id, ID.alice, USERS.t1[0]]);
    await refuses(P1, ask, [ID.d1, ID.s1, trip.id, dana, USERS.p2[0]]);
    await refuses(P1, ask, [ID.d1, ID.s1, trip.id, ID.carol, USERS.p1[0]], "23514"); // Carol is at school 2
    await refuses(P1, "INSERT INTO trip_permissions(district_id,school_id,activity_id,student_id,asked_by,status) VALUES($1,$2,$3,$4,$5,'granted')", [ID.d1, ID.s1, trip.id, dana, USERS.p1[0]], ["42501", "23514"]);
    await refuses(P1, ask, [ID.d1, ID.s1, planned.id, dana, USERS.p1[0]], "23514"); // not approved
    await refuses(P2, ask, [ID.d1, ID.s2, s2.id, ID.carol, USERS.p2[0]], "23514"); // s2's trip is only planned
    await admin.query("UPDATE field_trips SET trip_date=$2 WHERE activity_id=$1", [trip.id, ahead(-2)]);
    await refuses(P1, ask, [ID.d1, ID.s1, trip.id, dana, USERS.p1[0]], "23514"); // passed
    await admin.query("UPDATE field_trips SET trip_date=$2 WHERE activity_id=$1", [trip.id, ahead(40)]);

    // Answer: only the learner's family, as themselves; never back to asked.
    const answer = (who, id, status, by) => asRole(who, "UPDATE trip_permissions SET status=$2,answered_by=$3 WHERE id=$1", [id, status, by]);
    assert.equal((await answer(PA, alice, "granted", USERS.pa[0])).rowCount, 1);
    assert.equal((await answer(PB, alice, "granted", USERS.pb[0])).rowCount, 0, "another family matches no row");
    for (const [who, by] of [[P1, USERS.p1[0]], [T1, USERS.t1[0]], [P2, USERS.p2[0]]]) assert.equal((await answer(who, alice, "granted", by)).rowCount, 0, `${who[0]} can't answer for a family`);
    await refuses(PA, "UPDATE trip_permissions SET status='granted',answered_by=$2 WHERE id=$1", [alice, USERS.pb[0]]);
    await refuses(PA, "UPDATE trip_permissions SET status='asked',answered_by=NULL WHERE id=$1", [alice], ["42501", "23514", "23502"]);
    await refuses(PA, "UPDATE trip_permissions SET student_id=$2 WHERE id=$1", [alice, ID.bob]);
    await refuses(P1, "DELETE FROM trip_permissions WHERE id=$1", [alice]);
    // A custody-restricted parent still sees the row, so the policy is what refuses the answer.
    await admin.query(`INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by)
      VALUES($1,$2,$3,$4,'court_order','Court order on file',$5)`, [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    assert.equal((await answer(PA, alice, "declined", USERS.pa[0])).rowCount, 0);
    await admin.query("DELETE FROM student_custody_restrictions");
    // Once the trip is cancelled or has passed, nothing moves.
    await admin.query("UPDATE field_trips SET status='cancelled',decided_by=$2,decided_at=now() WHERE activity_id=$1", [trip.id, USERS.p1[0]]);
    await refuses(PB, "UPDATE trip_permissions SET status='granted',answered_by=$2 WHERE id=$1", [bob, USERS.pb[0]], "23514");
    await refuses(P1, "UPDATE field_trips SET status='approved',decided_by=$2 WHERE activity_id=$1", [trip.id, USERS.p1[0]], "23514"); // cancelled is final
    await admin.query("UPDATE field_trips SET status='approved' WHERE activity_id=$1", [trip.id]);
    await admin.query("UPDATE field_trips SET trip_date=$2 WHERE activity_id=$1", [trip.id, ahead(-2)]);
    await refuses(PB, "UPDATE trip_permissions SET status='granted',answered_by=$2 WHERE id=$1", [bob, USERS.pb[0]], "23514");
    await admin.query("UPDATE field_trips SET trip_date=$2 WHERE activity_id=$1", [trip.id, ahead(40)]);

    // Trips: the school's leads plan and decide; everyone at the school reads; the guard keeps the rules.
    const plan = "INSERT INTO field_trips(activity_id,district_id,school_id,destination,trip_date,departs_at,returns_at,planned_by) VALUES($1,$2,$3,'Museum',$4,'08:00','14:00',$5)";
    const act = async (kind, school = ID.s1) => (await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,created_by) VALUES($1,$2,$3,'Test activity',$4) RETURNING id", [ID.d1, school, kind, USERS.p1[0]])).rows[0].id;
    const club = await act("club"), bare = await act("field_trip");
    await refuses(P1, plan, [club, ID.d1, ID.s1, ahead(30), USERS.p1[0]], "23514"); // not a field trip
    await refuses(P1, plan, [bare, ID.d1, ID.s1, ahead(-1), USERS.p1[0]], "23514"); // in the past
    await refuses(P1, "INSERT INTO field_trips(activity_id,district_id,school_id,destination,trip_date,departs_at,returns_at,planned_by) VALUES($1,$2,$3,'Museum',$4,'14:00','08:00',$5)", [bare, ID.d1, ID.s1, ahead(30), USERS.p1[0]], "23514");
    for (const [who, by] of [[T1, USERS.t1[0]], [PA, USERS.pa[0]]]) await refuses(who, plan, [bare, ID.d1, ID.s1, ahead(30), by]);
    await refuses(P1, plan, [bare, ID.d1, ID.s1, ahead(30), USERS.p2[0]]);
    await refuses(P2, plan, [bare, ID.d1, ID.s1, ahead(30), USERS.p2[0]], ["42501", "23514"]);
    const decide = (who, id, status, by) => asRole(who, "UPDATE field_trips SET status=$2,decided_by=$3 WHERE activity_id=$1", [id, status, by]);
    for (const who of [PA, T1, P2]) assert.equal((await decide(who, planned.id, "approved", who[1])).rowCount, 0, who[0]);
    await refuses(P1, "UPDATE field_trips SET status='approved',decided_by=$2 WHERE activity_id=$1", [planned.id, USERS.p2[0]]);
    assert.equal((await decide(P1, planned.id, "approved", USERS.p1[0])).rowCount, 1);
    await refuses(P1, "UPDATE field_trips SET status='planned',decided_by=$2 WHERE activity_id=$1", [trip.id, USERS.p1[0]], "23514");
    await refuses(P1, "UPDATE field_trips SET destination='Elsewhere' WHERE activity_id=$1", [trip.id]);
    await refuses(P1, "DELETE FROM field_trips WHERE activity_id=$1", [trip.id]);
    assert.equal((await asRole(PA, "SELECT 1 FROM field_trips")).rowCount, 2, "everyone at the school reads its trips");
    assert.equal((await asRole(P2, "SELECT 1 FROM field_trips")).rowCount, 1, "s2's own trip only");
  });
});
