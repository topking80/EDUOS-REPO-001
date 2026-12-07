// OPS-11 slice 2b: fees and waivers for programs and field trips. The school's
// leads set the fee and the waivers; the school reads the fee; only the leads
// and the child's own family read a waiver. Other schools, families and staff
// are refused, and db/258 refuses the same on direct SQL as the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("OPS-11 fees and waivers", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, programId, tripId, clubId;
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const T1 = ["teacher", USERS.t1[0], ID.s1], PA = ["parent", USERS.pa[0], ID.s1], PB = ["parent", USERS.pb[0], ID.s1], P1 = ["principal", USERS.p1[0], ID.s1];
  const activity = async (kind, title) => (await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,description,status,created_by) VALUES($1,$2,$3,$4,'','published',$5) RETURNING id", [ID.d1, ID.s1, kind, title, USERS.p1[0]])).rows[0].id;
  const fee = (who, id, amountCents) => as(who)("PUT", `/api/programs/${id}/fee`, { amountCents });
  const waive = (who, id, body) => as(who)("POST", `/api/programs/${id}/waivers`, body);
  const rowsOf = async id => (await admin.query("SELECT * FROM program_fee_waivers WHERE activity_id=$1 ORDER BY granted_at", [id])).rows;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    programId = await activity("program", "After School Art");
    await admin.query("INSERT INTO school_program_schedules(activity_id,district_id,school_id,days,starts_at,ends_at,capacity,updated_by) VALUES($1,$2,$3,127,'15:00','18:00',20,$4)", [programId, ID.d1, ID.s1, USERS.p1[0]]);
    await admin.query("INSERT INTO program_enrollments(district_id,school_id,activity_id,student_id,status,requested_by,decided_by,decided_at) VALUES($1,$2,$3,$4,'active',$5,$5,now())", [ID.d1, ID.s1, programId, ID.alice, USERS.pa[0]]);
    await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'advisor',$5)", [ID.d1, ID.s1, programId, USERS.t1[0], USERS.p1[0]]);
    tripId = await activity("field_trip", "Museum Day");
    await admin.query("INSERT INTO field_trips(activity_id,district_id,school_id,destination,trip_date,departs_at,returns_at,status,planned_by,decided_by,decided_at) VALUES($1,$2,$3,'Museum','2030-05-01','08:30','15:00','approved',$4,$4,now())", [tripId, ID.d1, ID.s1, USERS.p1[0]]);
    await admin.query("INSERT INTO trip_permissions(district_id,school_id,activity_id,student_id,status,asked_by) VALUES($1,$2,$3,$4,'asked',$5)", [ID.d1, ID.s1, tripId, ID.alice, USERS.p1[0]]);
    clubId = await activity("club", "Chess Club");
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "pa", "pb", "supt1"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the school's leads set the fee; the school reads it; nobody else writes it", async () => {
    assert.equal((await as("pa")("GET", `/api/programs/${programId}/fee`)).body.error, "fee_not_set");
    assert.equal((await fee("p1", programId, 5000)).status, 200);
    for (const who of ["pa", "pb", "t1", "p1", "supt1"]) assert.deepEqual((await as(who)("GET", `/api/programs/${programId}/fee`)).body.data, { amountCents: 5000 }, who);
    assert.equal((await fee("p1", programId, 4000)).status, 200, "changed");
    assert.equal((await as("t1")("GET", `/api/programs/${programId}/fee`)).body.data.amountCents, 4000);
    assert.equal((await fee("supt1", programId, 4500)).status, 200, "the district");
    assert.equal((await admin.query("SELECT updated_by FROM school_program_fees WHERE activity_id=$1", [programId])).rows[0].updated_by, USERS.supt1[0], "the caller is recorded on a change");
    assert.equal((await fee("p1", programId, 0)).status, 200, "no fee");
    assert.equal((await fee("p1", programId, 5000)).status, 200);
    for (const who of ["t1", "pa"]) assert.equal((await fee(who, programId, 1)).status, 403, who);
    assert.equal((await fee("p2", programId, 1)).status, 404, "another school");
    assert.equal((await as("p2")("GET", `/api/programs/${programId}/fee`)).status, 404);
    assert.equal((await fee("p1", clubId, 100)).status, 404, "a club has no fee");
    for (const bad of [-1, 500001, 1.5, "5", null, undefined]) assert.equal((await fee("p1", programId, bad)).status, 400, String(bad));
    assert.equal((await as("p1")("PUT", `/api/programs/${programId}/fee`, { amountCents: 1, extra: 1 })).status, 400);
    assert.equal((await as("p1")("PUT", "/api/programs/x/fee", { amountCents: 1 })).status, 400);
    assert.equal((await admin.query("SELECT amount_cents, updated_by FROM school_program_fees WHERE activity_id=$1", [programId])).rows[0].updated_by, USERS.p1[0]);
    // Direct SQL as the runtime role.
    assert.equal((await asRole(PA, "UPDATE school_program_fees SET amount_cents=1")).rowCount, 0, "a parent changes nothing");
    assert.equal((await asRole(T1, "UPDATE school_program_fees SET amount_cents=1")).rowCount, 0, "a teacher changes nothing");
    await assert.rejects(asRole(P1, "DELETE FROM school_program_fees"), e => e.code === "42501");
    assert.equal((await asRole(["principal", USERS.p2[0], ID.s2], "SELECT 1 FROM school_program_fees")).rowCount, 0, "another school reads no fee");
    assert.equal((await asRole(PA, "SELECT 1 FROM school_program_fees")).rowCount, 1, "this school does");
    await assert.rejects(asRole(P1, "INSERT INTO school_program_fees(activity_id,district_id,school_id,amount_cents,updated_by) VALUES($1,$2,$3,10,$4)", [clubId, ID.d1, ID.s1, USERS.p1[0]]), e => e.code === "23514", "only a program or a trip");
    await assert.rejects(asRole(PA, "INSERT INTO school_program_fees(activity_id,district_id,school_id,amount_cents,updated_by) VALUES($1,$2,$3,10,$4)", [tripId, ID.d1, ID.s1, USERS.pa[0]]), e => e.code === "42501", "a parent sets no fee");
  });

  it("a waiver is for a child with a request or a place, up to the fee, once; ended, never deleted", async () => {
    // A fee exists for the program (5000); not for the trip yet.
    assert.equal((await waive("p1", tripId, { studentId: ID.alice, waivedCents: 100, reason: "other" })).body.error, "waiver_refused", "no fee set on the trip");
    assert.equal((await fee("p1", tripId, 2000)).status, 200);
    assert.equal((await waive("p1", tripId, { studentId: ID.alice, waivedCents: 2000, reason: "district_policy" })).status, 201, "a child who has been asked for a trip permission");
    assert.equal((await waive("p1", tripId, { studentId: ID.bob, waivedCents: 100, reason: "other" })).body.error, "waiver_refused", "no request or place");
    assert.equal((await waive("p1", programId, { studentId: ID.bob, waivedCents: 100, reason: "other" })).body.error, "waiver_refused", "not enrolled");
    assert.equal((await waive("p1", programId, { studentId: ID.alice, waivedCents: 5001, reason: "financial_need" })).body.error, "waiver_refused", "more than the fee");
    const made = await waive("p1", programId, { studentId: ID.alice, waivedCents: 2000, reason: "financial_need" });
    assert.equal(made.status, 201);
    assert.equal((await waive("p1", programId, { studentId: ID.alice, waivedCents: 100, reason: "other" })).body.error, "waiver_exists");
    const [row] = await rowsOf(programId);
    assert.equal(row.granted_by, USERS.p1[0]); assert.equal(row.reason, "financial_need"); assert.equal(row.ended_at, null);
    for (const [who, status] of [["t1", 403], ["pa", 403], ["pb", 403]]) assert.equal((await waive(who, programId, { studentId: ID.alice, waivedCents: 1, reason: "other" })).status, status, who);
    assert.equal((await waive("p2", programId, { studentId: ID.alice, waivedCents: 1, reason: "other" })).status, 404, "another school");
    for (const bad of [{}, { studentId: ID.alice, waivedCents: 0, reason: "other" }, { studentId: ID.alice, waivedCents: 1.5, reason: "other" }, { studentId: ID.alice, waivedCents: 100, reason: "because" },
      { studentId: "x", waivedCents: 100, reason: "other" }, { studentId: ID.alice, waivedCents: 100, reason: "other", note: "x" }]) assert.equal((await waive("p1", programId, bad)).status, 400, JSON.stringify(bad));
    // Who reads what is owed.
    const owed = who => as(who)("GET", `/api/programs/${programId}/waivers`);
    assert.deepEqual((await owed("p1")).body.data.map(w => [w.name, w.feeCents, w.waivedCents, w.owedCents, w.reason]), [["Alice A", 5000, 2000, 3000, "financial_need"]]);
    assert.deepEqual((await owed("pa")).body.data.map(w => w.owedCents), [3000], "the child's own parent");
    assert.deepEqual((await owed("pb")).body.data, [], "another family");
    assert.equal((await owed("t1")).status, 403, "staff do not see who is waived");
    assert.equal((await owed("p2")).status, 404);
    // Direct SQL as the runtime role.
    assert.equal((await asRole(PA, "SELECT 1 FROM program_fee_waivers")).rowCount, 2, "Alice's two");
    assert.equal((await asRole(PB, "SELECT 1 FROM program_fee_waivers")).rowCount, 0);
    assert.equal((await asRole(T1, "SELECT 1 FROM program_fee_waivers")).rowCount, 0, "the activity's staff");
    assert.equal((await asRole(P1, "SELECT 1 FROM program_fee_waivers")).rowCount, 2);
    await assert.rejects(asRole(P1, "DELETE FROM program_fee_waivers"), e => e.code === "42501");
    await assert.rejects(asRole(P1, "UPDATE program_fee_waivers SET waived_cents=1"), e => e.code === "42501", "the amount is not edited");
    assert.equal((await asRole(PA, "UPDATE program_fee_waivers SET ended_at=now()")).rowCount, 0, "a family cannot end its own waiver");
    assert.equal((await asRole(T1, "UPDATE program_fee_waivers SET ended_at=now()")).rowCount, 0);
    // The caller is recorded, whoever is written.
    await admin.query("INSERT INTO program_enrollments(district_id,school_id,activity_id,student_id,status,requested_by) VALUES($1,$2,$3,$4,'requested',$5)", [ID.d1, ID.s1, programId, ID.bob, USERS.pb[0]]);
    await assert.rejects(asRole(PA, "INSERT INTO program_fee_waivers(district_id,school_id,activity_id,student_id,waived_cents,reason,granted_by) VALUES($1,$2,$3,$4,1,'other',$5)",
      [ID.d1, ID.s1, programId, ID.alice, USERS.pa[0]]), e => e.code === "42501", "a parent grants no waiver");
    const forged = await asRole(P1, "INSERT INTO program_fee_waivers(district_id,school_id,activity_id,student_id,waived_cents,reason,granted_by) VALUES($1,$2,$3,$4,100,'other',$5) RETURNING granted_by",
      [ID.d1, ID.s1, programId, ID.bob, USERS.t1[0]]);
    assert.equal(forged.rows[0].granted_by, USERS.p1[0], "recorded as the caller");
    // Ending.
    const id = made.body.data.id;
    for (const who of ["pa", "t1"]) assert.equal((await as(who)("POST", `/api/programs/waivers/${id}/end`, {})).status, 403, who);
    assert.equal((await as("p2")("POST", `/api/programs/waivers/${id}/end`, {})).status, 404, "another school");
    assert.equal((await as("p1")("POST", `/api/programs/waivers/${id}/end`, { extra: 1 })).status, 400);
    assert.equal((await as("p1")("POST", `/api/programs/waivers/${id}/end`, {})).status, 200);
    assert.equal((await as("p1")("POST", `/api/programs/waivers/${id}/end`, {})).status, 404, "once");
    const ended = (await rowsOf(programId))[0];
    assert.equal(ended.ended_by, USERS.p1[0]); assert.ok(ended.ended_at);
    await assert.rejects(asRole(P1, "UPDATE program_fee_waivers SET ended_at=now() WHERE id=$1", [id]), e => e.code === "23514", "an ended waiver stays as it was");
    assert.deepEqual((await owed("p1")).body.data, [], "an ended waiver is no longer owed against");
    assert.equal((await waive("p1", programId, { studentId: ID.alice, waivedCents: 5000, reason: "district_policy" })).status, 201, "a new one after the end");
    assert.equal((await rowsOf(programId)).length, 2, "the ended one is kept");
  });
});
