// OPS-11 slice 5a: the volunteer role. Closed by default like the chief of
// staff (db/259): every table with row security returns nothing to a
// volunteer except their own account, certification and assignments. The
// school's leads certify a volunteer with an expiry (on the school's own date)
// and assign them to an activity; nobody else does, and nobody sees another
// school's volunteers.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("OPS-11 volunteer role", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, vol, vol2, volOther, programId, soon, today;
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const T1 = ["teacher", USERS.t1[0], ID.s1], P1 = ["principal", USERS.p1[0], ID.s1];
  const account = async (who, sub, role, school = undefined) => {
    const made = await as(who)("POST", "/api/users", { displayName: `Vol ${sub}`, email: `${sub}@d1.test`, oidcSubject: sub, role, schoolId: school });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return (await admin.query("SELECT id FROM users WHERE oidc_subject=$1", [sub])).rows[0].id;
  };
  const certify = (who, userId, expiresOn, extra = {}) => as(who)("POST", "/api/volunteers/certifications", { userId, expiresOn, adultIdSeen: true, ...extra });
  const assign = (who, id, userId) => as(who)("POST", `/api/activities/${id}/volunteers`, { userId });

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    const d = (await admin.query("SELECT to_char(now() AT TIME ZONE 'America/New_York','YYYY-MM-DD') AS d, to_char((now() AT TIME ZONE 'America/New_York')::date + 400,'YYYY-MM-DD') AS soon")).rows[0];
    today = d.d; soon = d.soon;
    programId = (await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,description,status,created_by) VALUES($1,$2,'program','After School Art','','published',$3) RETURNING id", [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'advisor',$5)", [ID.d1, ID.s1, programId, USERS.t1[0], USERS.p1[0]]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "tp", "pa", "supt1"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a school's principal makes a volunteer account; it belongs to one school", async () => {
    vol = await account("p1", "vol1", "volunteer", ID.s1);
    vol2 = await account("p1", "vol2", "volunteer", ID.s1);
    volOther = await account("p2", "vol3", "volunteer", ID.s2);
    const rows = (await admin.query("SELECT user_id, school_id, role FROM memberships WHERE user_id=ANY($1)", [[vol, volOther]])).rows;
    assert.deepEqual(rows.map(r => [r.role, r.school_id]).sort(), [["volunteer", ID.s1], ["volunteer", ID.s2]].sort());
    assert.equal((await as("t1")("POST", "/api/users", { displayName: "No", email: "no@d1.test", oidcSubject: "no1", role: "volunteer", schoolId: ID.s1 })).status, 403, "a teacher makes no accounts");
    await assert.rejects(admin.query("INSERT INTO memberships(user_id,district_id,school_id,role) VALUES($1,$2,NULL,'volunteer')", [USERS.pa[0], ID.d1]), e => e.code === "23514", "a volunteer has a school");
  });

  it("the school's leads certify with an expiry on the school's date, and end it; nobody else does", async () => {
    const yesterday = (await admin.query("SELECT to_char((now() AT TIME ZONE 'America/New_York')::date - 1,'YYYY-MM-DD') AS d")).rows[0].d;
    const far = (await admin.query("SELECT to_char((now() AT TIME ZONE 'America/New_York')::date + 1100,'YYYY-MM-DD') AS d")).rows[0].d;
    assert.equal((await certify("p1", vol, yesterday)).body.error, "volunteer_refused", "already expired");
    assert.equal((await certify("p1", vol, today)).body.error, "volunteer_refused", "expires today is not in the future");
    assert.equal((await certify("p1", vol, far)).body.error, "volunteer_refused", "more than three years");
    assert.equal((await certify("p1", USERS.t1[0], soon)).body.error, "volunteer_refused", "not a volunteer");
    assert.equal((await certify("p1", volOther, soon)).body.error, "volunteer_refused", "another school's volunteer");
    assert.equal((await certify("p2", vol, soon)).body.error, "volunteer_refused", "another school's principal");
    for (const who of ["t1", "pa"]) assert.equal((await certify(who, vol, soon)).status, 403, who);
    const yes = { adultIdSeen: true };
    for (const bad of [{ userId: "x", expiresOn: soon, ...yes }, { userId: vol, expiresOn: "2030-02-30", ...yes }, { userId: vol, expiresOn: "soon", ...yes }, { userId: vol, ...yes },
      { userId: vol, expiresOn: soon, note: "x", ...yes }, { userId: vol, expiresOn: soon, schoolId: ID.s1, ...yes },
      // The checked-adult mark (db/426): exactly true, and nothing about the ID or a birth date.
      { userId: vol, expiresOn: soon }, { userId: vol, expiresOn: soon, adultIdSeen: false }, { userId: vol, expiresOn: soon, adultIdSeen: "true" },
      { userId: vol, expiresOn: soon, adultIdSeen: 1 }, { userId: vol, expiresOn: soon, adultIdSeen: null }, { userId: vol, expiresOn: soon, birthDate: "2000-01-01", ...yes }])
      assert.equal((await as("p1")("POST", "/api/volunteers/certifications", bad)).body.error, "invalid_certification", JSON.stringify(bad));
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM volunteer_certifications WHERE user_id=$1", [vol])).rows[0].n, 0, "nothing written");
    await assert.rejects(asRole(P1, "INSERT INTO volunteer_certifications(district_id,school_id,user_id,expires_on,certified_by) VALUES($1,$2,$3,$4,$5)", [ID.d1, ID.s1, vol, soon, USERS.p1[0]]),
      e => e.code === "23514" && /photo ID/.test(e.message), "direct SQL without the mark");
    await assert.rejects(asRole(P1, "INSERT INTO volunteer_certifications(district_id,school_id,user_id,expires_on,certified_by,adult_id_seen) VALUES($1,$2,$3,$4,$5,false)", [ID.d1, ID.s1, vol, soon, USERS.p1[0]]),
      e => e.code === "23514", "direct SQL with the mark false");
    const made = await certify("p1", vol, soon);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await certify("p1", vol, soon)).body.error, "volunteer_exists");
    const row = (await admin.query("SELECT * FROM volunteer_certifications WHERE id=$1", [made.body.data.id])).rows[0];
    assert.equal(row.certified_by, USERS.p1[0]); assert.equal(row.ended_at, null); assert.equal(row.adult_id_seen, true);
    const list = (await as("p1")("GET", "/api/volunteers")).body.data;
    assert.deepEqual(list.map(v => [v.userId, v.expiresOn, v.expired, v.adultIdSeen]), [[vol, soon, false, true]]);
    assert.equal((await as("p2")("GET", "/api/volunteers")).body.data.length, 0, "another school sees none");
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("GET", "/api/volunteers")).status, 403, who);
    // The superintendent names a school.
    assert.equal((await as("supt1")("GET", "/api/volunteers")).status, 400);
    assert.equal((await as("supt1")("GET", `/api/volunteers?schoolId=${ID.s1}`)).body.data.length, 1);
    assert.equal((await certify("supt1", vol2, soon, { schoolId: ID.s1 })).status, 201, "the district");
    // An expiry that has passed shows as expired and cannot take an assignment.
    await admin.query("UPDATE volunteer_certifications SET expires_on = ($2)::date WHERE user_id=$1", [vol2, yesterday]);
    assert.equal((await as("p1")("GET", "/api/volunteers")).body.data.find(v => v.userId === vol2).expired, true);
    assert.equal((await assign("p1", programId, vol2)).body.error, "volunteer_refused", "an expired certification");
    // Ending.
    const id = made.body.data.id;
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("POST", `/api/volunteers/certifications/${id}/end`, {})).status, 403, who);
    assert.equal((await as("p2")("POST", `/api/volunteers/certifications/${id}/end`, {})).status, 404, "another school");
    assert.equal((await as("p1")("POST", `/api/volunteers/certifications/${id}/end`, { x: 1 })).status, 400);
    assert.equal((await as("p1")("POST", `/api/volunteers/certifications/${id}/end`, {})).status, 200);
    assert.equal((await admin.query("SELECT adult_id_seen FROM volunteer_certifications WHERE id=$1", [id])).rows[0].adult_id_seen, true, "ending keeps the mark");
    assert.equal((await as("p1")("POST", `/api/volunteers/certifications/${id}/end`, {})).status, 404, "once");
    assert.equal((await assign("p1", programId, vol)).body.error, "volunteer_refused", "an ended certification");
    await assert.rejects(asRole(P1, "UPDATE volunteer_certifications SET ended_at=now() WHERE id=$1", [id]), e => e.code === "23514", "an ended certification stays as it was");
    assert.equal((await certify("p1", vol, soon)).status, 201, "certified again after the end");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM volunteer_certifications WHERE user_id=$1", [vol])).rows[0].n, 2, "the ended one is kept");
    // A disabled membership cannot be certified (a live one would otherwise answer volunteer_exists).
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [vol]);
    assert.equal((await certify("p1", vol, soon)).body.error, "volunteer_refused", "not an active volunteer");
    await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1", [vol]);
  });

  it("assignments need a live certification and stay apart from the activity's staff", async () => {
    const made = await assign("p1", programId, vol);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await assign("p1", programId, vol)).body.error, "volunteer_exists");
    assert.equal((await assign("p1", programId, USERS.t1[0])).body.error, "volunteer_refused", "a teacher has no certification");
    for (const who of ["t1", "pa"]) assert.equal((await assign(who, programId, vol)).status, 403, who);
    assert.equal((await assign("p2", programId, vol)).status, 404, "another school");
    for (const bad of [{}, { userId: "x" }, { userId: vol, extra: 1 }]) assert.equal((await as("p1")("POST", `/api/activities/${programId}/volunteers`, bad)).status, 400);
    const seen = who => as(who)("GET", `/api/activities/${programId}/volunteers`);
    assert.deepEqual((await seen("p1")).body.data.map(v => v.userId), [vol]);
    assert.deepEqual((await seen("t1")).body.data.map(v => v.userId), [vol], "the activity's own staff");
    assert.equal((await seen("tp")).status, 403, "a teacher not on the activity");
    assert.equal((await seen("pa")).status, 403);
    assert.equal((await seen("p2")).status, 404);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM activity_staff WHERE user_id=$1", [vol])).rows[0].n, 0, "never on the activity's staff list");
    // Direct SQL as the runtime role.
    assert.equal((await asRole(T1, "SELECT 1 FROM volunteer_certifications")).rowCount, 0, "a teacher reads no certification");
    assert.equal((await asRole(T1, "SELECT 1 FROM activity_volunteers")).rowCount, 1, "the activity's staff read its volunteers");
    assert.equal((await asRole(["teacher", USERS.tp[0], ID.s1], "SELECT 1 FROM activity_volunteers")).rowCount, 0);
    await assert.rejects(asRole(["parent", USERS.pa[0], ID.s1], "INSERT INTO activity_volunteers(district_id,school_id,activity_id,user_id,assigned_by) VALUES($1,$2,$3,$4,$5)", [ID.d1, ID.s1, programId, vol, USERS.pa[0]]), e => e.code === "42501" || e.code === "23514", "a parent inserts nothing (the guard reads as the caller, so it refuses first)");
    await assert.rejects(asRole(P1, "DELETE FROM activity_volunteers"), e => e.code === "42501");
    const id = made.body.data.id;
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("POST", `/api/activities/volunteers/${id}/end`, {})).status, 403, who);
    assert.equal((await as("p2")("POST", `/api/activities/volunteers/${id}/end`, {})).status, 404);
    assert.equal((await as("p1")("POST", `/api/activities/volunteers/${id}/end`, {})).status, 200);
    assert.equal((await as("p1")("POST", `/api/activities/volunteers/${id}/end`, {})).status, 404, "once");
    await assert.rejects(asRole(P1, "UPDATE activity_volunteers SET ended_at=now() WHERE id=$1", [id]), e => e.code === "23514", "an ended assignment stays as it was");
    assert.equal((await seen("p1")).body.data.length, 0);
    assert.equal((await assign("p1", programId, vol)).status, 201, "assigned again after the end");
  });

  it("a certification from before the ID check takes no new assignment; the assignments it has stay live", async () => {
    // Backlog 2.11 (a), db/426 (owner, 28 December): rows certified before the column are false.
    const old = await account("p1", "vol4", "volunteer", ID.s1);
    const garden = (await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,description,status,created_by) VALUES($1,$2,'program','Garden Club','','published',$3) RETURNING id", [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    // As the owner, the way a certification and an assignment made before db/426 look now.
    const cert = (await admin.query("INSERT INTO volunteer_certifications(district_id,school_id,user_id,expires_on,certified_by) VALUES($1,$2,$3,($4)::date,$5) RETURNING id, adult_id_seen", [ID.d1, ID.s1, old, soon, USERS.p1[0]])).rows[0];
    assert.equal(cert.adult_id_seen, false, "the column's default for earlier rows");
    const before = (await admin.query("INSERT INTO activity_volunteers(district_id,school_id,activity_id,user_id,assigned_by) VALUES($1,$2,$3,$4,$5) RETURNING id", [ID.d1, ID.s1, garden, old, USERS.p1[0]])).rows[0].id;
    const listed = (await as("p1")("GET", "/api/volunteers")).body.data.find(v => v.userId === old);
    assert.deepEqual([listed.expired, listed.adultIdSeen], [false, false], "the list shows the missing check");
    assert.equal((await assign("p1", programId, old)).body.error, "volunteer_refused", "no new assignment");
    await assert.rejects(asRole(P1, "INSERT INTO activity_volunteers(district_id,school_id,activity_id,user_id,assigned_by) VALUES($1,$2,$3,$4,$5)", [ID.d1, ID.s1, programId, old, USERS.p1[0]]),
      e => e.code === "23514" && /photo ID/.test(e.message), "direct SQL: the guard asks for the ID check");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM activity_volunteers WHERE user_id=$1 AND activity_id=$2", [old, programId])).rows[0].n, 0, "nothing written");
    // The earlier assignment keeps working.
    assert.deepEqual((await as("p1")("GET", `/api/activities/${garden}/volunteers`)).body.data.map(v => v.id), [before]);
    const me = client(server.base, await login(server.base, idp, "vol4", { email_verified: true, email: "vol4@d1.test" }));
    assert.deepEqual((await me("GET", "/api/volunteers/my-activities")).body.data.map(l => l.activityId), [garden], "still theirs");
    // The UPDATE grant is ended_at only, and ending keeps the mark as it was.
    await assert.rejects(asRole(P1, "UPDATE volunteer_certifications SET adult_id_seen=true WHERE id=$1", [cert.id]), e => e.code === "42501", "the mark is never set afterwards");
    assert.equal((await as("p1")("POST", `/api/volunteers/certifications/${cert.id}/end`, {})).status, 200);
    assert.equal((await admin.query("SELECT adult_id_seen FROM volunteer_certifications WHERE id=$1", [cert.id])).rows[0].adult_id_seen, false, "ending keeps an unchecked mark unchecked");
    // Seen and certified again: a new assignment works, and the earlier one is still there.
    assert.equal((await certify("p1", old, soon)).status, 201);
    assert.equal((await assign("p1", programId, old)).status, 201, "checked, so assigned");
    assert.deepEqual((await me("GET", "/api/volunteers/my-activities")).body.data.map(l => l.activityId).sort(), [garden, programId].sort());
    // Leave the program as the later tests expect it.
    await admin.query("UPDATE activity_volunteers SET ended_at=now(), ended_by=$2 WHERE user_id=$1 AND activity_id=$3", [old, USERS.p1[0], programId]);
  });

  it("is closed by default: every table is empty to a volunteer except their own rows", async () => {
    const V = ["volunteer", vol, ID.s1];
    // Every table the runtime role can read that rls-coverage lists as closed to the volunteer (the others are reviewed there).
    const tables = (await admin.query(`SELECT k.relname AS name FROM pg_class k JOIN pg_namespace n ON n.oid=k.relnamespace AND n.nspname='public'
      WHERE k.relkind='r' AND k.relrowsecurity AND has_table_privilege($1, k.oid, 'SELECT')
        AND EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=k.relname AND p.policyname='no_volunteer' AND p.permissive='RESTRICTIVE' AND p.cmd='ALL')
      ORDER BY 1`, [db.names.app])).rows.map(r => r.name);
    assert.ok(tables.length > 100, "the whole schema, not a sample");
    for (const open of ["users", "memberships", "district_users", "audit_events", "volunteer_certifications", "activity_volunteers"]) assert.ok(!tables.includes(open), `${open} is reviewed, not blanket-closed`);
    const leaks = [];
    for (const t of tables) if ((await asRole(V, `SELECT 1 FROM "${t}" LIMIT 1`)).rowCount) leaks.push(t);
    assert.deepEqual(leaks, [], "no table with row security returns a row to a volunteer");
    // What the role may read is only its own.
    for (const [t, col] of [["users", "id"], ["memberships", "user_id"], ["volunteer_certifications", "user_id"], ["activity_volunteers", "user_id"]]) {
      const all = (await asRole(V, `SELECT ${col} FROM ${t}`)).rows;
      assert.ok(all.length >= 1 && all.every(r => r[col] === vol), `${t}: only the volunteer's own`);
    }
    assert.equal((await asRole(V, "SELECT 1 FROM district_users WHERE user_id <> $1", [vol])).rowCount, 0);
    assert.equal((await asRole(V, "SELECT 1 FROM audit_events")).rowCount, 0, "writes the log, never reads it");
    assert.equal((await asRole(V, "UPDATE users SET display_name='x' WHERE id <> $1", [vol])).rowCount, 0, "no one else's account");
    assert.equal((await asRole(V, "UPDATE memberships SET status='disabled'")).rowCount, 0, "no membership changes");
    await assert.rejects(asRole(V, "INSERT INTO volunteer_certifications(district_id,school_id,user_id,expires_on,certified_by,adult_id_seen) VALUES($1,$2,$3,$4,$3,true)", [ID.d1, ID.s1, vol, soon]), e => e.code === "42501", "no self-certification, even with the mark");
    await assert.rejects(asRole(V, "INSERT INTO activity_volunteers(district_id,school_id,activity_id,user_id,assigned_by) VALUES($1,$2,$3,$4,$4)", [ID.d1, ID.s1, programId, vol]), e => e.code === "42501", "no self-assignment");
    // Through the API: no permission, and the session still works.
    const session = await login(server.base, idp, "vol1", { email_verified: true, email: "vol1@d1.test" });
    assert.equal(session.status, 303, JSON.stringify(session));
    const me = client(server.base, session);
    assert.equal((await me("GET", "/api/students")).status, 403);
    assert.equal((await me("GET", "/api/volunteers")).status, 403);
    assert.equal((await me("POST", "/api/volunteers/certifications", { userId: vol, expiresOn: soon, adultIdSeen: true })).status, 403, "a volunteer certifies no one");
    assert.equal((await me("GET", `/api/activities/${programId}/volunteers`)).status, 404, "the activity is not visible to a volunteer");
  });

  it("sees only its own activity's learners: names, grade levels and the forms on file; each read is logged for the district", async () => {
    await admin.query("INSERT INTO school_program_schedules(activity_id,district_id,school_id,days,starts_at,ends_at,capacity,updated_by) VALUES($1,$2,$3,127,'15:00','18:00',20,$4)", [programId, ID.d1, ID.s1, USERS.p1[0]]);
    await admin.query("INSERT INTO program_enrollments(district_id,school_id,activity_id,student_id,status,requested_by,decided_by,decided_at) VALUES($1,$2,$3,$4,'active',$5,$5,now())", [ID.d1, ID.s1, programId, ID.alice, USERS.pa[0]]);
    await admin.query("INSERT INTO program_enrollments(district_id,school_id,activity_id,student_id,status,requested_by) VALUES($1,$2,$3,$4,'requested',$5)", [ID.d1, ID.s1, programId, ID.bob, USERS.pb[0]]);
    await admin.query("INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by) VALUES($1,$2,$3,current_date,current_date+300,$4)", [ID.d1, ID.s1, ID.alice, USERS.p1[0]]);
    await admin.query("INSERT INTO activity_permission_slips(district_id,school_id,activity_id,title,body,due_on,created_by) VALUES($1,$2,$3,'Art supplies','Pigments and clay are used.',current_date+5,$4)", [ID.d1, ID.s1, programId, USERS.p1[0]]);
    await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,added_by) VALUES($1,$2,$3,$4,$5)", [ID.d1, ID.s1, programId, ID.alice, USERS.p1[0]]);
    const slip = (await admin.query("SELECT id, body_sha256 FROM activity_permission_slips WHERE activity_id=$1", [programId])).rows[0];
    const sign = async (decision, at) => { await admin.query("SELECT set_config('app.district_id',$1,false), set_config('app.role','superintendent',false)", [ID.d1]); return admin.query("INSERT INTO activity_permission_slip_signatures(district_id,school_id,slip_id,student_id,guardian_user_id,decision,signed_name,body_sha256,signed_at) VALUES($1,$2,$3,$4,$5,$6,'Parent Alice',$7,$8)", [ID.d1, ID.s1, slip.id, ID.alice, USERS.pa[0], decision, slip.body_sha256, at]); };
    await sign("granted", "2026-01-01T00:00:00Z"); await sign("declined", "2026-01-02T00:00:00Z");
    const me = client(server.base, await login(server.base, idp, "vol1", { email_verified: true, email: "vol1@d1.test" }));
    assert.equal((await me("GET", `/api/activities/${programId}/volunteer-roster`)).body.data[0].slips.granted, 0, "the latest answer counts: declined");
    await sign("granted", "2026-01-03T00:00:00Z");
    const r = await me("GET", `/api/activities/${programId}/volunteer-roster`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.length, 1, "the active enrollment only");
    const [alice] = r.body.data;
    assert.deepEqual(Object.keys(alice).sort(), ["enrollment", "gradeLevel", "name", "physicalOnFile", "slips", "studentId"], "no grades, contacts, health or other keys");
    assert.deepEqual([alice.studentId, alice.enrollment, alice.physicalOnFile, alice.slips], [ID.alice, "active", true, { total: 1, granted: 1 }]);
    // An expired physical is not on file; a learner whose records were deleted is gone.
    await admin.query("UPDATE program_enrollments SET status='active', decided_by=$2, decided_at=now() WHERE student_id=$1 AND activity_id=$3", [ID.bob, USERS.p1[0], programId]);
    await admin.query("INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by) VALUES($1,$2,$3,current_date-400,current_date-10,$4)", [ID.d1, ID.s1, ID.bob, USERS.p1[0]]);
    const both = (await me("GET", `/api/activities/${programId}/volunteer-roster`)).body.data;
    assert.deepEqual(both.map(l => [l.studentId, l.physicalOnFile]).sort(), [[ID.alice, true], [ID.bob, false]].sort());
    await admin.query("UPDATE students SET records_deleted_at=now() WHERE id=$1", [ID.bob]);
    assert.deepEqual((await me("GET", `/api/activities/${programId}/volunteer-roster`)).body.data.map(l => l.studentId), [ID.alice]);
    await admin.query("UPDATE students SET records_deleted_at=NULL WHERE id=$1", [ID.bob]);
    // Not theirs: another activity, the other volunteer, other roles, an ended assignment or an expired certification.
    const other = (await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,description,status,created_by) VALUES($1,$2,'program','Chess','','published',$3) RETURNING id", [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    assert.equal((await me("GET", `/api/activities/${other}/volunteer-roster`)).status, 404, "not assigned to it");
    assert.equal((await me("GET", "/api/activities/not-an-id/volunteer-roster")).status, 400);
    for (const who of ["p1", "t1", "pa"]) assert.equal((await as(who)("GET", `/api/activities/${programId}/volunteer-roster`)).status, 403, who);
    const vol2Session = client(server.base, await login(server.base, idp, "vol2", { email_verified: true, email: "vol2@d1.test" }));
    assert.equal((await vol2Session("GET", `/api/activities/${programId}/volunteer-roster`)).status, 404, "another volunteer, not assigned");
    await assert.rejects(asRole(T1, "SELECT * FROM eduos_volunteer_roster($1)", [programId]), e => e.code === "42501", "direct SQL as staff");
    await assert.rejects(asRole(["volunteer", vol2, ID.s1], "SELECT * FROM eduos_volunteer_roster($1)", [programId]), e => e.code === "42501", "direct SQL, not assigned");
    // The district's log.
    const log = await as("p1")("GET", "/api/volunteers/access-log");
    assert.equal(log.status, 200, JSON.stringify(log.body));
    assert.ok(log.body.data.some(l => l.userId === vol && l.activityId === programId && l.detail === "count=1"), "the read is logged with a count only");
    assert.equal((await as("p2")("GET", "/api/volunteers/access-log")).body.data.length, 0, "another school sees none");
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("GET", "/api/volunteers/access-log")).status, 403, who);
    // A certified volunteer who is not assigned sees nothing.
    await admin.query("UPDATE volunteer_certifications SET ended_at=now(), ended_by=$2 WHERE user_id=$1 AND ended_at IS NULL", [vol2, USERS.p1[0]]);
    assert.equal((await certify("p1", vol2, soon)).status, 201);
    assert.equal((await vol2Session("GET", `/api/activities/${programId}/volunteer-roster`)).status, 404, "certified but not assigned");
    // Ending the assignment or letting the certification lapse closes the window.
    const mine = (await admin.query("SELECT id FROM activity_volunteers WHERE user_id=$1 AND activity_id=$2 AND ended_at IS NULL", [vol, programId])).rows[0].id;
    await admin.query("UPDATE activity_volunteers SET ended_at=now(), ended_by=$2 WHERE id=$1", [mine, USERS.p1[0]]);
    assert.equal((await me("GET", `/api/activities/${programId}/volunteer-roster`)).status, 404, "assignment ended");
    assert.equal((await assign("p1", programId, vol)).status, 201);
    assert.equal((await me("GET", `/api/activities/${programId}/volunteer-roster`)).status, 200, "assigned again");
    await admin.query("UPDATE volunteer_certifications SET expires_on = (now() AT TIME ZONE 'America/New_York')::date - 1 WHERE user_id=$1 AND ended_at IS NULL", [vol]);
    assert.equal((await me("GET", `/api/activities/${programId}/volunteer-roster`)).status, 404, "expired certification");
  });

  it("marks the roll and records drop-offs for its own activity only, today, for children on it", async () => {
    await admin.query("UPDATE volunteer_certifications SET ended_at=now(), ended_by=$2 WHERE user_id=$1 AND ended_at IS NULL", [vol, USERS.p1[0]]);
    assert.equal((await certify("p1", vol, soon)).status, 201);
    const me = client(server.base, await login(server.base, idp, "vol1", { email_verified: true, email: "vol1@d1.test" }));
    const vol2Session = client(server.base, await login(server.base, idp, "vol2", { email_verified: true, email: "vol2@d1.test" }));
    const roll = (who, id, marks) => who("PUT", `/api/activities/${id}/volunteer-roll`, { marks });
    const drop = (who, id, studentIds) => who("POST", `/api/activities/${id}/volunteer-drop-offs`, { studentIds });
    const rolled = async () => (await admin.query("SELECT student_id, status, marked_by FROM activity_day_roll WHERE activity_id=$1", [programId])).rows;
    // Their own list: only live assignments, nothing for another volunteer or for staff.
    const list = async who => (await who("GET", "/api/volunteers/my-activities")).body.data;
    const meets = new Date(`${today}T12:00:00Z`).getUTCDay() || 7;
    assert.deepEqual(await list(me), [{ activityId: programId, title: "After School Art", kind: "program", meetsToday: true }]);
    const days = (await admin.query("SELECT days FROM school_program_schedules WHERE activity_id=$1", [programId])).rows[0].days;
    await admin.query("UPDATE school_program_schedules SET days=$2 WHERE activity_id=$1", [programId, 1 << (meets % 7)]);
    assert.equal((await list(me))[0].meetsToday, false, "it meets tomorrow only");
    await admin.query("UPDATE school_program_schedules SET days=$2 WHERE activity_id=$1", [programId, days]);
    assert.deepEqual(await list(vol2Session), [], "certified, not assigned");
    for (const who of ["p1", "t1", "pa"]) assert.equal((await as(who)("GET", "/api/volunteers/my-activities")).status, 403, who);
    await assert.rejects(asRole(T1, "SELECT * FROM eduos_volunteer_activities()"), e => e.code === "42501", "direct SQL as staff");
    assert.equal((await roll(me, programId, [{ studentId: ID.alice, status: "present" }])).status, 201);
    assert.deepEqual(await rolled(), [{ student_id: ID.alice, status: "present", marked_by: vol }]);
    assert.equal((await roll(me, programId, [{ studentId: ID.alice, status: "late" }])).status, 201, "corrected the same day");
    assert.deepEqual((await rolled()).map(r => r.status), ["late"], "one mark, corrected");
    assert.equal((await roll(me, programId, [{ studentId: ID.carol, status: "present" }])).body.error, "child_not_on_activity_today", "not on the activity");
    assert.equal((await roll(me, programId, [{ studentId: ID.alice, status: "present" }, { studentId: ID.carol, status: "present" }])).status, 409);
    assert.deepEqual((await rolled()).map(r => r.status), ["late"], "all or nothing");
    for (const bad of [[], [{ studentId: ID.alice }], [{ studentId: ID.alice, status: "gone" }], [{ studentId: ID.alice, status: "present", x: 1 }], [{ studentId: ID.alice, status: "present" }, { studentId: ID.alice, status: "late" }]])
      assert.equal((await roll(me, programId, bad)).status, 400, JSON.stringify(bad));
    assert.equal((await me("PUT", `/api/activities/${programId}/volunteer-roll`, { marks: [{ studentId: ID.alice, status: "present" }], x: 1 })).status, 400);
    for (const who of ["p1", "t1", "pa"]) assert.equal((await roll(as(who), programId, [{ studentId: ID.alice, status: "present" }])).status, 403, who);
    const other = (await admin.query("SELECT id FROM school_activities WHERE title='Chess'")).rows[0].id;
    assert.equal((await roll(me, other, [{ studentId: ID.alice, status: "present" }])).status, 404, "not assigned to it");
    assert.equal((await roll(vol2Session, programId, [{ studentId: ID.alice, status: "present" }])).status, 404, "certified, not assigned");
    assert.equal((await drop(me, programId, [ID.alice])).status, 201);
    assert.equal((await drop(me, programId, [ID.alice])).body.error, "already_recorded");
    assert.equal((await drop(me, programId, [ID.carol])).body.error, "child_not_on_activity_today");
    assert.equal((await drop(me, programId, [])).status, 400);
    assert.equal((await drop(vol2Session, programId, [ID.bob])).status, 404);
    for (const who of ["p1", "t1", "pa"]) assert.equal((await drop(as(who), programId, [ID.bob])).status, 403, who);
    const moved = (await admin.query("SELECT student_id, kind, recorded_by FROM activity_movements WHERE activity_id=$1", [programId])).rows;
    assert.deepEqual(moved, [{ student_id: ID.alice, kind: "drop_off", recorded_by: vol }]);
    // No pick-up by a volunteer (owner, 27 December): a child goes only to a guardian or an adult the
    // family named, released by staff. Alice is on today's roll (late) and holds a good pass, yet every
    // pick-up door refuses the assigned, certified volunteer, and nothing is written.
    const V = ["volunteer", vol, ID.s1];
    const adult = (await as("pa")("POST", "/api/pickup/adults", { studentId: ID.alice, fullName: "Rita Gran", relationship: "Grandparent" })).body.data.id;
    assert.equal((await as("p1")("POST", `/api/pickup/adults/${adult}/decision`, { decision: "approve" })).status, 200);
    const code = (await as("pa")("POST", "/api/pickup/tags", { adultId: adult })).body.data.code;
    const pickBody = { code, studentIds: [ID.alice], idChecked: true };
    assert.equal((await me("POST", `/api/activities/${programId}/pickups`, pickBody)).status, 404, "the activity's pick-up: the activity is closed to them");
    const elsewhere = crypto.randomUUID();
    for (const [method, path, body] of [["GET", "/api/pickup/queue"], ["POST", "/api/pickup/verify", { code }], ["POST", "/api/pickup/release", pickBody],
      ["POST", "/api/pickup/deny", { code, studentIds: [ID.alice], reason: "x" }], ["POST", `/api/reunification/records/${elsewhere}/release`, {}],
      ["POST", `/api/transport/handoffs/${elsewhere}/release`, {}]])
      assert.equal((await me(method, path, body)).status, 403, path);
    assert.deepEqual((await admin.query("SELECT event FROM pickup_events WHERE student_id=$1", [ID.alice])).rows, [], "no release, no verify");
    assert.deepEqual((await admin.query("SELECT kind FROM activity_movements WHERE activity_id=$1", [programId])).rows, [{ kind: "drop_off" }]);
    const tag = (await admin.query("SELECT id FROM pickup_tags WHERE adult_id=$1", [adult])).rows[0].id;
    await assert.rejects(asRole(V, `INSERT INTO pickup_events(district_id,school_id,student_id,adult_id,tag_id,event,id_checked,recorded_by,service_date)
      VALUES($1,$2,$3,$4,$5,'released',true,$6,current_date)`, [ID.d1, ID.s1, ID.alice, adult, tag, vol]), e => e.code === "42501", "direct SQL: no release");
    await assert.rejects(asRole(V, `INSERT INTO activity_movements(district_id,school_id,activity_id,movement_date,student_id,kind,recorded_by)
      VALUES($1,$2,$3,current_date,$4,'pick_up',$5)`, [ID.d1, ID.s1, programId, ID.alice, vol]), e => e.code === "42501" || e.code === "23514" || e.code === "23502", "direct SQL: no pick-up record");
    // The same pass works for the activity's staff, so the refusals above are the volunteer's alone.
    assert.equal((await as("t1")("POST", `/api/activities/${programId}/pickups`, pickBody)).status, 201);
    // Direct SQL: the volunteer reads and writes no roll table; no one else may call the definers.
    assert.equal((await asRole(V, "SELECT 1 FROM activity_day_roll")).rowCount, 0);
    assert.equal((await asRole(V, "SELECT 1 FROM activity_movements")).rowCount, 0);
    await assert.rejects(asRole(V, "INSERT INTO activity_day_roll(district_id,school_id,activity_id,roll_date,student_id,status,marked_by) VALUES($1,$2,$3,current_date,$4,'present',$5)", [ID.d1, ID.s1, programId, ID.bob, vol]), e => e.code === "42501" || e.code === "23514", "refused by the table's guard or its policy");
    await assert.rejects(asRole(T1, "SELECT eduos_volunteer_mark($1,$2,'present')", [programId, ID.alice]), e => e.code === "42501", "staff do not use the volunteer's door");
    await assert.rejects(asRole(["volunteer", vol2, ID.s1], "SELECT eduos_volunteer_drop_off($1,$2)", [programId, ID.bob]), e => e.code === "42501", "not assigned");
    // The log holds counts only.
    const logged = (await admin.query("SELECT action, detail FROM audit_events WHERE actor_user_id=$1 AND resource_type='volunteer_activity' ORDER BY occurred_at", [vol])).rows;
    assert.ok(logged.length >= 3 && logged.every(l => /^count=\d+$/.test(l.detail)), JSON.stringify(logged));
    // A correction is recorded as the volunteer's, not the earlier marker's.
    assert.equal((await as("t1")("PUT", `/api/activities/${programId}/roll`, { marks: [{ studentId: ID.bob, status: "absent" }] })).status, 200);
    assert.equal((await roll(me, programId, [{ studentId: ID.bob, status: "late" }])).status, 201);
    assert.deepEqual((await admin.query("SELECT status, marked_by FROM activity_day_roll WHERE student_id=$1 AND activity_id=$2", [ID.bob, programId])).rows, [{ status: "late", marked_by: vol }]);
    // A lapsed certification stops the writes.
    await admin.query("UPDATE volunteer_certifications SET expires_on = (now() AT TIME ZONE 'America/New_York')::date - 1 WHERE user_id=$1 AND ended_at IS NULL", [vol]);
    assert.equal((await roll(me, programId, [{ studentId: ID.bob, status: "present" }])).status, 404, "expired certification");
    assert.deepEqual(await list(me), [], "an expired certification lists nothing");
  });
});
