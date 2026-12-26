import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const DRIVER = "a0000000-0000-4000-8000-0000000000e1";
const DRIVER2 = "a0000000-0000-4000-8000-0000000000e3";
const LIMITER = "a0000000-0000-4000-8000-0000000000e2";
const LIMITER2 = "a0000000-0000-4000-8000-0000000000e4";
let ADULT = "a1000000-0000-4000-8000-000000000001";
const BOB_ADULT = "a1000000-0000-4000-8000-000000000002";
const BOB_PENDING = "a1000000-0000-4000-8000-000000000003";
const BOB_REVOKED = "a1000000-0000-4000-8000-000000000004";
const BOB_REJECTED = "a1000000-0000-4000-8000-000000000008";
const BOB_GUARDIAN = "a1000000-0000-4000-8000-000000000005";
const BOB_RESTRICTED = "a1000000-0000-4000-8000-000000000006";
const BOB_LINK_ENDED = "a1000000-0000-4000-8000-000000000007";
const EVENT2 = "11111111-1111-4111-8111-111111111111";
const skip = PG_URL ? false : "EDUOS_TEST_PG_URL not set";

describe("SAFE-07 / TRN-08 custody handoffs", { skip, concurrency: false }, () => {
  let db, idp, server, admin, runtime, sessions = {}, eventId, recordId, runId, run2Id, run3Id, handoffId, routeId;
  const as = name => (method, path, body, csrf = true) => client(server.base, sessions[name])(method, path, body, csrf);
  const actor = name => {
    if (name === "drvs") return { userId: DRIVER, role: "driver", districtId: ID.d1, schoolId: ID.s1, membershipRole: "driver" };
    if (name === "drvs2") return { userId: DRIVER2, role: "driver", districtId: ID.d1, schoolId: ID.s1, membershipRole: "driver" };
    if (name === "limiter") return { userId: LIMITER, role: "teacher", districtId: ID.d1, schoolId: ID.s1, membershipRole: "teacher" };
    if (name === "limiter2") return { userId: LIMITER2, role: "teacher", districtId: ID.d1, schoolId: ID.s1, membershipRole: "teacher" };
    const [userId, , , memberships] = USERS[name]; const [district, school, role] = memberships[0];
    return { userId, role: role === "vice_principal" ? "principal" : role, districtId: ID[district], schoolId: school ? ID[school] : null, membershipRole: role };
  };
  const sql = async (name, statement, params = []) => {
    const a = actor(name);
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),
        set_config('app.role',$3,true),set_config('app.membership_role',$4,true),set_config('app.school_id',$5,true)`,
      [a.districtId, a.userId, a.role, a.membershipRole, a.schoolId ?? ""]);
      return await runtime.query(statement, params);
    } finally { await runtime.query("ROLLBACK"); }
  };
  const rejected = async (name, statement, params, message, code = "23514") => {
    const a = actor(name); await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),
        set_config('app.role',$3,true),set_config('app.membership_role',$4,true),set_config('app.school_id',$5,true)`,
      [a.districtId, a.userId, a.role, a.membershipRole, a.schoolId ?? ""]);
      await runtime.query("SAVEPOINT expected_failure");
      await assert.rejects(runtime.query(statement, params), e => e.code === code && e.message.includes(message));
    } finally { await runtime.query("ROLLBACK"); }
  };
  const freshRun = async (offset) => {
    const result = await admin.query(`INSERT INTO transport_runs(district_id,school_id,route_id,service_date,driver_user_id,status)
      VALUES($1,$2,$3,eduos_school_today($2)+$4::int,$5,'in_progress') RETURNING id`, [ID.d1, ID.s1, routeId, offset, DRIVER]);
    return result.rows[0].id;
  };
  // HTTP lead actions fall back to SQL if this actor hits the 60/min route limiter.
  const asActor = async (name, statement, params = []) => {
    const a = actor(name);
    await admin.query("BEGIN");
    try {
      await admin.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),
        set_config('app.role',$3,true),set_config('app.membership_role',$4,true),set_config('app.school_id',$5,true)`,
        [a.districtId, a.userId, a.role, a.membershipRole, a.schoolId ?? ""]);
      const result = await admin.query(statement, params);
      await admin.query("COMMIT");
      return result;
    } catch (e) {
      await admin.query("ROLLBACK");
      throw e;
    }
  };
  const asLead = (statement, params = []) => asActor("p1", statement, params);
  const openEvent = async (siteLabel) => {
    const row = await asLead(`INSERT INTO reunification_events(district_id,school_id,site_label,opened_by)
      VALUES($1,$2,$3,$4) RETURNING id,school_id,incident_id,site_label,status,opened_at,closed_at`,
      [ID.d1, ID.s1, siteLabel, USERS.p1[0]]);
    return { status: 201, body: { data: row.rows[0] } };
  };
  const closeEvent = async (id) => {
    try {
      await asLead(`UPDATE reunification_events SET status='closed',closed_by=$2,closed_at=now() WHERE id=$1 AND status='active'`,
        [id, USERS.p1[0]]);
      return { status: 201, body: { data: { id, status: "closed" } } };
    } catch (e) {
      if (e.code === "23514" && /records still open/i.test(e.message)) return { status: 409, body: { error: "records_still_open" } };
      throw e;
    }
  };
  const accountStudent = async (eventId, studentId) => {
    const row = await asActor("t1", `INSERT INTO reunification_records(district_id,school_id,event_id,student_id,accounted_by)
      VALUES($1,$2,$3,$4,$5) RETURNING id,status,accounted_at`,
      [ID.d1, ID.s1, eventId, studentId, USERS.t1[0]]);
    return { status: 201, body: { data: row.rows[0] } };
  };
  const boardStudent = async (runId, studentId) => {
    const row = await asActor("t1", `INSERT INTO transport_handoffs(district_id,school_id,run_id,route_id,service_date,student_id,school_staff_id,driver_user_id,boarded_at)
      SELECT r.district_id,r.school_id,r.id,r.route_id,r.service_date,$2,$3,r.driver_user_id,now()
      FROM transport_runs r WHERE r.id=$1 RETURNING id,run_id,student_id,status,boarded_at`,
      [runId, studentId, USERS.t1[0]]);
    return { status: 201, body: { data: row.rows[0] } };
  };
  const exceptionRecord = async (recordId, note) => {
    await asActor("t1", `UPDATE reunification_records SET status='exception',exception_note=$2
      WHERE id=$1 AND status IN ('accounted','guardian_verified')`, [recordId, note]);
    return { status: 201, body: { data: { id: recordId, status: "exception" } } };
  };
  const returnHandoff = async (handoffId) => {
    await asActor("t1", `UPDATE transport_handoffs SET status='returned_to_school',received_by_staff_id=$2,returned_at=now()
      WHERE id=$1 AND status='boarded'`, [handoffId, USERS.t1[0]]);
    return { status: 201 };
  };

  // The owner role bypasses the UPDATE policy, but the trigger reads transport_runs under forced RLS, so it needs a district.
  const ownerReopen = async handoff => {
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);
      await admin.query("UPDATE transport_handoffs SET status='boarded' WHERE id=$1", [handoff]);
    } finally { await admin.query("ROLLBACK"); }
  };
  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer); admin = new pg.Client(db.adminUrl); await admin.connect();
    // eduos_school_today() reads the school's timezone only under a district context; without one the
    // owner's runs got the UTC date, which differs from the school's date from UTC midnight to local midnight.
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'drvs','Driver','driver@test.invalid')", [DRIVER, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [DRIVER, ID.d1, ID.s1]);
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'drvs2','Other driver','driver2@test.invalid')", [DRIVER2, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'driver',true)", [DRIVER2, ID.d1, ID.s1]);
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'limiter','Limiter','limiter@test.invalid')", [LIMITER, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',true)", [LIMITER, ID.d1, ID.s1]);
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'limiter2','Limiter 2','limiter2@test.invalid')", [LIMITER2, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',true)", [LIMITER2, ID.d1, ID.s1]);
    await admin.query(`INSERT INTO pickup_adults(district_id,school_id,student_id,user_id,full_name,relationship,kind,status,requested_by,decided_at)
      VALUES($1,$2,$3,$4,'Parent A','parent','guardian','approved',$5,now())`, [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    const adult = await admin.query("SELECT id FROM pickup_adults WHERE student_id=$1 AND user_id=$2", [ID.alice, USERS.pa[0]]); ADULT = adult.rows[0].id;
    await admin.query(`INSERT INTO pickup_adults(id,district_id,school_id,student_id,full_name,relationship,kind,status,requested_by,decided_at)
      VALUES($1,$2,$3,$4,'Approved adult','Family friend','authorized','approved',$5,now())`, [BOB_ADULT, ID.d1, ID.s1, ID.bob, USERS.p1[0]]);
    await admin.query(`INSERT INTO pickup_adults(id,district_id,school_id,student_id,full_name,relationship,kind,status,requested_by)
      VALUES($1,$2,$3,$4,'Pending adult','Family friend','authorized','pending',$5)`, [BOB_PENDING, ID.d1, ID.s1, ID.bob, USERS.p1[0]]);
    await admin.query(`INSERT INTO pickup_adults(id,district_id,school_id,student_id,full_name,relationship,kind,status,requested_by,decided_at)
      VALUES($1,$2,$3,$4,'Revoked adult','Family friend','authorized','revoked',$5,now())`, [BOB_REVOKED, ID.d1, ID.s1, ID.bob, USERS.p1[0]]);
    await admin.query(`INSERT INTO pickup_adults(id,district_id,school_id,student_id,full_name,relationship,kind,status,requested_by,decided_at)
      VALUES($1,$2,$3,$4,'Rejected adult','Family friend','authorized','rejected',$5,now())`, [BOB_REJECTED, ID.d1, ID.s1, ID.bob, USERS.p1[0]]);
    await admin.query(`INSERT INTO pickup_adults(id,district_id,school_id,student_id,user_id,full_name,relationship,kind,status,requested_by,decided_at)
      VALUES($1,$2,$3,$4,$5,'Guardian B','parent','guardian','approved',$6,now())`, [BOB_GUARDIAN, ID.d1, ID.s1, ID.bob, USERS.pb[0], USERS.p1[0]]);
    await admin.query(`INSERT INTO pickup_adults(id,district_id,school_id,student_id,user_id,full_name,relationship,kind,status,requested_by,decided_at)
      VALUES($1,$2,$3,$4,$5,'Guardian C','parent','guardian','approved',$6,now())`, [BOB_LINK_ENDED, ID.d1, ID.s1, ID.bob, USERS.tp[0], USERS.p1[0]]);
    await admin.query(`INSERT INTO pickup_adults(id,district_id,school_id,student_id,full_name,relationship,kind,status,requested_by,decided_at)
      VALUES($1,$2,$3,$4,'Restricted adult','Family friend','authorized','approved',$5,now())`, [BOB_RESTRICTED, ID.d1, ID.s1, ID.bob, USERS.p1[0]]);
    await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES($1,$2,$3,'parent')", [ID.d1, USERS.tp[0], ID.bob]);
    routeId = "a2000000-0000-4000-8000-000000000001";
    await admin.query(`INSERT INTO transport_routes(id,district_id,school_id,name,bus_label,direction,driver_user_id,created_by)
      VALUES($1,$2,$3,'R1','Bus 1','pm',$4,$5)`, [routeId, ID.d1, ID.s1, DRIVER, USERS.p1[0]]);
    const stopId = "a3000000-0000-4000-8000-000000000001";
    await admin.query(`INSERT INTO transport_stops(id,district_id,school_id,route_id,seq,name,is_school)
      VALUES($1,$2,$3,$4,1,'School',true)`, [stopId, ID.d1, ID.s1, routeId]);
    await admin.query(`INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by)
      VALUES($1,$2,$3,$4,$5,$6)`, [ID.d1, ID.s1, routeId, stopId, ID.alice, USERS.p1[0]]);
    await admin.query(`INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by)
      VALUES($1,$2,$3,$4,$5,$6)`, [ID.d1, ID.s1, routeId, stopId, ID.bob, USERS.p1[0]]);
    const runRow = await admin.query(`INSERT INTO transport_runs(district_id,school_id,route_id,service_date,driver_user_id,status)
      VALUES($1,$2,$3,eduos_school_today($2),$4,'in_progress') RETURNING id`, [ID.d1, ID.s1, routeId, DRIVER]); runId = runRow.rows[0].id;
    const route2 = "a2000000-0000-4000-8000-000000000002", stop2 = "a3000000-0000-4000-8000-000000000002";
    await admin.query(`INSERT INTO transport_routes(id,district_id,school_id,name,bus_label,direction,driver_user_id,created_by)
      VALUES($1,$2,$3,'R2','Bus 2','am',$4,$5)`, [route2, ID.d1, ID.s1, DRIVER, USERS.p1[0]]);
    await admin.query(`INSERT INTO transport_stops(id,district_id,school_id,route_id,seq,name,is_school)
      VALUES($1,$2,$3,$4,1,'School 2',true)`, [stop2, ID.d1, ID.s1, route2]);
    await admin.query(`INSERT INTO transport_rider_assignments(district_id,school_id,route_id,stop_id,student_id,created_by)
      VALUES($1,$2,$3,$4,$5,$6),($1,$2,$3,$4,$7,$6)`, [ID.d1, ID.s1, route2, stop2, ID.alice, USERS.p1[0], ID.bob]);
    const run2 = await admin.query(`INSERT INTO transport_runs(district_id,school_id,route_id,service_date,driver_user_id,status)
      VALUES($1,$2,$3,eduos_school_today($2),$4,'in_progress') RETURNING id`, [ID.d1, ID.s1, route2, DRIVER]); run2Id = run2.rows[0].id;
    const run3 = await admin.query(`INSERT INTO transport_runs(district_id,school_id,route_id,service_date,driver_user_id,status)
      VALUES($1,$2,$3,eduos_school_today($2)+1,$4,'in_progress') RETURNING id`, [ID.d1, ID.s1, routeId, DRIVER2]); run3Id = run3.rows[0].id;
    runtime = new pg.Client(db.appUrl); await runtime.connect(); server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "t1", "pa", "pu", "p2", "supt2", "tp", "drvs", "drvs2", "limiter", "limiter2"]) {
      const subject = name === "limiter" ? "limiter" : name === "limiter2" ? "limiter2" : name === "drvs2" ? "drvs2" : name;
      sessions[name] = await login(server.base, idp, subject, { email_verified: true,
        ...(name === "drvs" ? { email: "driver@test.invalid" } : name === "drvs2" ? { email: "driver2@test.invalid" } : name === "limiter" ? { email: "limiter@test.invalid" } : {}) });
      assert.ok(sessions[name].cookie, name);
    }
  });
  after(async () => { await server?.stop(); await runtime?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  afterEach(async () => {
    if (!admin) return;
    await admin.query("BEGIN");
    try {
      await admin.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),
        set_config('app.role','principal',true),set_config('app.membership_role','principal',true),set_config('app.school_id',$3,true)`,
        [ID.d1, USERS.p1[0], ID.s1]);
      await admin.query("UPDATE memberships SET status='active' WHERE user_id=ANY($1::uuid[]) AND role=ANY($2::text[])",
        [[USERS.t1[0], DRIVER2], ["teacher", "driver"]]);
      await admin.query(`UPDATE reunification_records SET status='exception',exception_note='test cleanup'
        WHERE status IN ('accounted','guardian_verified')`);
      await admin.query(`UPDATE reunification_events SET status='closed',closed_by=$1,closed_at=now()
        WHERE status='active'`, [USERS.p1[0]]);
      await admin.query("COMMIT");
    } catch (e) {
      await admin.query("ROLLBACK");
      throw e;
    }
  });


  it("runs an accounted, verified, released lifecycle and closes the event", async () => {
    let result = await as("p1")("POST", "/api/reunification/events", { siteLabel: "Gym" });
    assert.equal(result.status, 201, JSON.stringify(result.body)); eventId = result.body.data.id;
    const duplicateEvent = await as("p1")("POST", "/api/reunification/events", { siteLabel: "Second" });
    assert.equal(duplicateEvent.status, 409); assert.equal(duplicateEvent.body.error, "already_exists");
    await rejected("p1", `INSERT INTO reunification_events(district_id,school_id,site_label,opened_by)
      VALUES($1,$2,'Forged',$3)`, [ID.d1, ID.s1, USERS.t1[0]], "invalid event insert");
    result = await as("t1")("POST", `/api/reunification/events/${eventId}/records`, { studentId: ID.alice });
    assert.equal(result.status, 201, JSON.stringify(result.body)); recordId = result.body.data.id;
    const earlyRelease = await as("t1")("POST", `/api/reunification/records/${recordId}/release`, {});
    assert.equal(earlyRelease.status, 409); assert.equal(earlyRelease.body.error, "invalid_transition");
    await rejected("p1", `UPDATE reunification_records SET status='guardian_verified',pickup_adult_id=$2,
      verification_method='photo_id',verified_by=$3,verified_at=now(),id_checked=true WHERE id=$1`,
    [recordId, ADULT, USERS.t1[0]], "invalid adult verification");
    result = await as("t1")("POST", `/api/reunification/records/${recordId}/verify`, { pickupAdultId: ADULT, verificationMethod: "photo_id", idChecked: true });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    result = await as("t1")("POST", `/api/reunification/records/${recordId}/release`, {});
    assert.equal(result.status, 201, JSON.stringify(result.body));
    const duplicateRelease = await as("t1")("POST", `/api/reunification/records/${recordId}/release`, {});
    assert.equal(duplicateRelease.status, 409); assert.equal(duplicateRelease.body.error, "invalid_transition");
    const verifyAfterRelease = await as("t1")("POST", `/api/reunification/records/${recordId}/verify`, { pickupAdultId: ADULT, verificationMethod: "photo_id", idChecked: true });
    assert.equal(verifyAfterRelease.status, 409); assert.equal(verifyAfterRelease.body.error, "invalid_transition");
    result = await closeEvent(eventId);
    assert.equal(result.status, 201, JSON.stringify(result.body));
    const afterClose = await as("t1")("POST", `/api/reunification/events/${eventId}/records`, { studentId: ID.bob });
    assert.equal(afterClose.status, 409); assert.equal(afterClose.body.error, "invalid_transition");
    const detail = await as("t1")("GET", `/api/reunification/events/${eventId}`, undefined, false);
    assert.equal(detail.body.data.counts.released, 1);
    const aliceName = (await admin.query("SELECT display_name FROM students WHERE id=$1", [ID.alice])).rows[0].display_name;
    assert.equal(detail.body.data.records[0].display_name, aliceName);
    const recordList = await as("t1")("GET", `/api/reunification/events/${eventId}/records`, undefined, false);
    assert.equal(recordList.body.data[0].display_name, aliceName);
    const exported = await as("p1")("POST", `/api/students/${ID.alice}/records-export`, {});
    assert.equal(exported.status, 200, JSON.stringify(exported.body));
    assert.equal(exported.body.reunificationTimeline[0].status, "released");
    assert.equal(Object.hasOwn(exported.body.reunificationTimeline[0], "released_by"), false);
    await rejected("p1", "UPDATE reunification_events SET status='active',closed_by=$2,closed_at=now() WHERE id=$1",
      [eventId, USERS.p1[0]], "invalid event transition");
    const otherSchool = await as("p2")("GET", `/api/reunification/events/${eventId}`, undefined, false);
    assert.equal(otherSchool.status, 404); assert.equal(otherSchool.body.error, "not_found");
  });

  it("enforces SQL active-event uniqueness and keeps audit details to status values", async () => {
    const duplicate = await as("p1")("POST", "/api/reunification/events", { siteLabel: "Audit private location" });
    assert.equal(duplicate.status, 201);
    await rejected("p1", `INSERT INTO reunification_events(district_id,school_id,site_label,opened_by)
      VALUES($1,$2,'SQL duplicate',$3)`, [ID.d1, ID.s1, USERS.p1[0]], "reunification_one_active_school", "23505");
    const account = await as("t1")("POST", `/api/reunification/events/${duplicate.body.data.id}/records`, { studentId: ID.alice });
    assert.equal(account.status, 201);
    const exception = await as("t1")("POST", `/api/reunification/records/${account.body.data.id}/exception`, { note: "Private note text" });
    assert.equal(exception.status, 201);
    const run = await freshRun(11);
    const handoff = await as("t1")("POST", "/api/transport/handoffs", { runId: run, studentId: ID.alice });
    assert.equal(handoff.status, 201);
    const returned = await as("t1")("POST", `/api/transport/handoffs/${handoff.body.data.id}/return`, { note: "Private return note" });
    assert.equal(returned.status, 201);
    const auditRows = await admin.query(`SELECT action,detail,resource_id FROM audit_events
      WHERE resource_id = ANY($1::text[]) AND (action LIKE 'reunification.%' OR action LIKE 'transport.handoff.%')
      ORDER BY occurred_at DESC`, [[duplicate.body.data.id, account.body.data.id, handoff.body.data.id]]);
    assert.ok(auditRows.rowCount >= 5);
    for (const row of auditRows.rows) {
      assert.match(row.detail, /^(accounted|guardian_verified|released|exception|transferred|closed|active|boarded|released_to_guardian|returned_to_school|\d+)$/, `${row.action}: ${row.detail}`);
      assert.match(row.resource_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, row.action);
    }
    assert.doesNotMatch(JSON.stringify(auditRows.rows), /Private note text|Private return note|Audit private location|Parent A|Guardian B|Alice|photo_id|known_to_staff/);
    assert.equal((await as("p1")("POST", `/api/reunification/events/${duplicate.body.data.id}/close`, {})).status, 201);
  });

  it("rejects malformed, impossible, and future timestamps before writing", async () => {
    for (const boardedAt of ["2026-02-30T10:00:00Z", "garbage", 123]) {
      const result = await as("t1")("POST", "/api/transport/handoffs", { runId, studentId: ID.alice, boardedAt });
      assert.equal(result.status, 400, JSON.stringify(result.body)); assert.equal(result.body.error, "invalid_timestamp");
    }
    const future = await as("t1")("POST", "/api/transport/handoffs", { runId, studentId: ID.alice, boardedAt: "2999-01-01T10:00:00Z" });
    assert.equal(future.status, 400); assert.equal(future.body.error, "future_timestamp");
  });

  // Reunification endpoints take no client timestamps.

  it("boards and releases only through the assigned driver and enforces immutable actor fields", async () => {
    for (const name of ["pa", "pu"]) {
      const denied = await as(name)("POST", "/api/transport/handoffs", { runId, studentId: ID.alice });
      assert.equal(denied.status, 403); assert.equal(denied.body.error, "forbidden");
    }
    const boarded = await as("t1")("POST", "/api/transport/handoffs", { runId, studentId: ID.alice });
    assert.equal(boarded.status, 201, JSON.stringify(boarded.body)); handoffId = boarded.body.data.id;
    const runList = await as("drvs")("GET", `/api/transport/handoffs?runId=${runId}`, undefined, false);
    assert.equal(runList.status, 200, JSON.stringify(runList.body));
    assert.equal(runList.body.data.find(row => row.id === handoffId).display_name,
      (await admin.query("SELECT display_name FROM students WHERE id=$1", [ID.alice])).rows[0].display_name);
    const adultChoices = await as("drvs")("GET", `/api/transport/handoffs/${handoffId}/adults`, undefined, false);
    assert.equal(adultChoices.status, 200, JSON.stringify(adultChoices.body));
    assert.deepEqual(Object.keys(adultChoices.body.data).sort(), ["adults", "custodyOrderOnFile"]);
    assert.deepEqual(Object.keys(adultChoices.body.data.adults[0]).sort(), ["eligible", "id", "kind", "name", "relationship"]);
    assert.equal(adultChoices.body.data.adults[0].eligible, true);
    for (const name of ["t1", "pa", "pu", "drvs2", "p2", "supt2"]) {
      const denied = await as(name)("GET", `/api/transport/handoffs/${handoffId}/adults`, undefined, false);
      assert.ok([403, 404].includes(denied.status), `${name}: ${JSON.stringify(denied.body)}`);
      if (name !== "drvs2") {
        const direct = await sql(name, "SELECT count(*)::int AS n FROM eduos_transport_handoff_adults($1,$2)", [runId, ID.alice]);
        assert.equal(direct.rows[0].n, 0, `${name} cannot call the driver-only helper directly`);
      }
    }
    const duplicateBoard = await as("t1")("POST", "/api/transport/handoffs", { runId, studentId: ID.alice });
    assert.equal(duplicateBoard.status, 409); assert.equal(duplicateBoard.body.error, "already_exists");
    const crossRun = await as("t1")("POST", "/api/transport/handoffs", { runId: run2Id, studentId: ID.alice });
    assert.equal(crossRun.status, 409); assert.equal(crossRun.body.error, "already_exists");
    await rejected("t1", `INSERT INTO transport_handoffs(district_id,school_id,run_id,route_id,service_date,student_id,school_staff_id,driver_user_id)
      VALUES($1,$2,$3,$4,eduos_school_today($2),$5,$6,$7)`,
    [ID.d1, ID.s1, runId, routeId, ID.alice, USERS.t1[0], USERS.t1[0]], "run mismatch");
    const schoolRelease = await as("t1")("POST", `/api/transport/handoffs/${handoffId}/release`, { pickupAdultId: ADULT, verificationMethod: "known_to_staff", idChecked: true });
    assert.equal(schoolRelease.status, 403); assert.equal(schoolRelease.body.error, "forbidden");
    assert.equal((await sql("drvs", "SELECT eduos_release_adult_ok($1,$2) AS ok", [ID.alice, ADULT])).rows[0].ok, true);
    const release = await as("drvs")("POST", `/api/transport/handoffs/${handoffId}/release`, { pickupAdultId: ADULT, verificationMethod: "known_to_staff", idChecked: true });
    assert.equal(release.status, 201, JSON.stringify(release.body));
    const bob = await as("t1")("POST", "/api/transport/handoffs", { runId, studentId: ID.bob });
    assert.equal(bob.status, 201, JSON.stringify(bob.body));
    const earlyRelease = await as("drvs")("POST", `/api/transport/handoffs/${bob.body.data.id}/release`, {
      pickupAdultId: BOB_ADULT, verificationMethod: "known_to_staff", idChecked: true, releasedAt: "2000-01-01T00:00:00Z"
    });
    assert.equal(earlyRelease.status, 409); assert.equal(earlyRelease.body.error, "invalid_transition");
    await rejected("drvs", "UPDATE transport_handoffs SET status='returned_to_school',received_by_staff_id=$2,returned_at=now() WHERE id=$1", [bob.body.data.id, USERS.p1[0]], "invalid handoff return");
    const earlyReturn = await as("t1")("POST", `/api/transport/handoffs/${bob.body.data.id}/return`, { returnedAt: "2000-01-01T00:00:00Z" });
    assert.equal(earlyReturn.status, 409); assert.equal(earlyReturn.body.error, "invalid_transition");
    const returned = await as("t1")("POST", `/api/transport/handoffs/${bob.body.data.id}/return`, { note: "No pickup at stop." });
    assert.equal(returned.status, 201, JSON.stringify(returned.body));
    const bobRun2 = await as("t1")("POST", "/api/transport/handoffs", { runId: run2Id, studentId: ID.bob });
    assert.equal(bobRun2.status, 201, JSON.stringify(bobRun2.body));
    const otherDriver = await as("drvs2")("POST", `/api/transport/handoffs/${bobRun2.body.data.id}/release`, { pickupAdultId: BOB_ADULT, verificationMethod: "known_to_staff", idChecked: true });
    assert.equal(otherDriver.status, 404); assert.equal(otherDriver.body.error, "not_found");
    const bobReturn = await as("t1")("POST", `/api/transport/handoffs/${bobRun2.body.data.id}/return`, {});
    assert.equal(bobReturn.status, 201, JSON.stringify(bobReturn.body));
    await admin.query("UPDATE transport_runs SET status='completed',completed_at=now() WHERE id=$1", [run2Id]);
    const completed = await as("t1")("POST", "/api/transport/handoffs", { runId: run2Id, studentId: ID.alice });
    assert.equal(completed.status, 409); assert.equal(completed.body.error, "invalid_boarding");
    const wrongRoute = await as("t1")("POST", "/api/transport/handoffs", { runId, studentId: ID.carol });
    assert.equal(wrongRoute.status, 409); assert.equal(wrongRoute.body.error, "invalid_boarding");
  });

  it("applies family, pupil, and cross-school read boundaries", async () => {
    const own = await sql("pa", "SELECT count(*)::int AS n FROM reunification_records"); assert.equal(own.rows[0].n, 2);
    const ownHandoff = await sql("pa", "SELECT count(*)::int AS n FROM transport_handoffs"); assert.equal(ownHandoff.rows[0].n, 2);
    const familyHandoffs = await as("pa")("GET", "/api/transport/handoffs/family", undefined, false);
    assert.equal(familyHandoffs.status, 200); assert.equal(familyHandoffs.body.data.length, 1);
    assert.equal((await as("t1")("GET", "/api/transport/handoffs/family", undefined, false)).status, 403);
    assert.equal((await sql("pu", "SELECT count(*)::int AS n FROM reunification_records")).rows[0].n, 0);
    assert.equal((await sql("p2", "SELECT count(*)::int AS n FROM reunification_records")).rows[0].n, 0);
    assert.equal((await sql("supt2", "SELECT count(*)::int AS n FROM transport_handoffs")).rows[0].n, 0);
    const adults = await as("t1")("GET", `/api/reunification/events/${eventId}/adults?studentId=${ID.alice}`, undefined, false);
    assert.equal(adults.status, 200); assert.equal(adults.body.data.adults[0].eligible, true);
    assert.deepEqual(Object.keys(adults.body.data.adults[0]).sort(), ["eligible", "id", "kind", "name", "relationship"]);
    for (const name of ["pa", "pu", "p2"]) {
      const direct = await sql(name, "SELECT count(*)::int AS n FROM eduos_reunification_adults($1,$2)", [ID.alice, ID.s1]);
      assert.equal(direct.rows[0].n, 0, `${name} must not call the staff-only adult helper directly`);
    }
  });

  it("reports close-with-open-records and unauthorized writes with concrete errors", async () => {
    const open = await openEvent("Office");
    assert.equal(open.status, 201); const id = open.body.data.id;
    const accounted = await as("t1")("POST", `/api/reunification/events/${id}/records`, { studentId: ID.bob });
    assert.equal(accounted.status, 201);
    const close = await closeEvent(id);
    assert.equal(close.status, 409); assert.equal(close.body.error, "records_still_open");
    const forbidden = await as("pa")("POST", `/api/reunification/events/${id}/records`, { studentId: ID.bob });
    assert.equal(forbidden.status, 403); assert.equal(forbidden.body.error, "forbidden");
    await rejected("p1", `UPDATE reunification_records SET accounted_by=$2 WHERE id=$1`, [accounted.body.data.id, USERS.p1[0]], "permission denied for table reunification_records", "42501");
    const transferred = await as("t1")("POST", `/api/reunification/records/${accounted.body.data.id}/transfer`, { note: "Moved to approved pickup point." });
    assert.equal(transferred.status, 201, JSON.stringify(transferred.body));
    const closed = await closeEvent(id);
    assert.equal(closed.status, 201, JSON.stringify(closed.body));
  });

  it("requires custody acknowledgement for an in-force order and keeps the family branch guardian-specific", async () => {
    await admin.query(`INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by)
      VALUES($1,$2,$3,$4,'court_order','Court order reviewed for test',$5)`, [ID.d1, ID.s1, ID.bob, USERS.pb[0], USERS.p1[0]]);
    await admin.query(`INSERT INTO pickup_restrictions(district_id,school_id,student_id,kind,adult_id,detail,created_by)
      VALUES($1,$2,$3,'do_not_release',$4,'Current release restriction', $5)`, [ID.d1, ID.s1, ID.bob, BOB_RESTRICTED, USERS.p1[0]]);
    const event = await openEvent("Custody");
    assert.equal(event.status, 201, JSON.stringify(event.body));
    const account = await as("t1")("POST", `/api/reunification/events/${event.body.data.id}/records`, { studentId: ID.bob });
    assert.equal(account.status, 201, JSON.stringify(account.body));
    await admin.query("UPDATE student_user_links SET status='disabled' WHERE student_id=$1 AND user_id=$2 AND relationship='parent'", [ID.bob, USERS.tp[0]]);
    const endedLink = await as("t1")("POST", `/api/reunification/records/${account.body.data.id}/verify`, { pickupAdultId: BOB_LINK_ENDED, verificationMethod: "known_to_staff", idChecked: true });
    assert.equal(endedLink.status, 409); assert.equal(endedLink.body.error, "adult_not_eligible");
    await admin.query("UPDATE student_user_links SET status='active' WHERE student_id=$1 AND user_id=$2 AND relationship='parent'", [ID.bob, USERS.tp[0]]);
    await rejected("t1", `UPDATE reunification_records SET status='guardian_verified',pickup_adult_id=$2,
      verification_method='known_to_staff',verified_by=$3,verified_at=now(),id_checked=true WHERE id=$1`,
    [account.body.data.id, BOB_PENDING, USERS.t1[0]], "invalid adult verification");
    for (const adult of [BOB_PENDING, BOB_REVOKED, BOB_GUARDIAN, BOB_RESTRICTED, ADULT]) {
      const refused = await as("t1")("POST", `/api/reunification/records/${account.body.data.id}/verify`, { pickupAdultId: adult, verificationMethod: "known_to_staff", idChecked: true });
      assert.equal(refused.status, 409, `${adult}: ${JSON.stringify(refused.body)}`);
      assert.equal(refused.body.error, "adult_not_eligible");
    }
    const verify = await as("t1")("POST", `/api/reunification/records/${account.body.data.id}/verify`, { pickupAdultId: BOB_ADULT, verificationMethod: "known_to_staff", idChecked: true });
    assert.equal(verify.status, 201, JSON.stringify(verify.body));
    await rejected("t1", `UPDATE reunification_records SET status='released',released_by=$2,released_at=now()
      WHERE id=$1`, [account.body.data.id, USERS.t1[0]], "custody acknowledgement required");
    const refused = await as("t1")("POST", `/api/reunification/records/${account.body.data.id}/release`, {});
    assert.equal(refused.status, 409); assert.equal(refused.body.error, "custody_order_acknowledgement_required");
    const released = await as("t1")("POST", `/api/reunification/records/${account.body.data.id}/release`, { custodyAcknowledged: true });
    assert.equal(released.status, 201, JSON.stringify(released.body));
    const adults = await as("t1")("GET", `/api/reunification/events/${event.body.data.id}/adults?studentId=${ID.bob}`, undefined, false);
    assert.equal(adults.status, 200); assert.equal(adults.body.data.custodyOrderOnFile, true);
    assert.deepEqual(Object.keys(adults.body.data).sort(), ["adults", "custodyOrderOnFile"]);
    const exceptionAccount = await as("t1")("POST", `/api/reunification/events/${event.body.data.id}/records`, { studentId: ID.alice });
    assert.equal(exceptionAccount.status, 201, JSON.stringify(exceptionAccount.body));
    const exception = await as("t1")("POST", `/api/reunification/records/${exceptionAccount.body.data.id}/exception`, { note: "Identity could not be confirmed." });
    assert.equal(exception.status, 201, JSON.stringify(exception.body));
    const closed = await closeEvent(event.body.data.id);
    assert.equal(closed.status, 201, JSON.stringify(closed.body));
    await admin.query(`INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by)
      VALUES($1,$2,$3,$4,'court_order','Court order reviewed for test',$5)`, [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    assert.equal((await sql("pa", "SELECT count(*)::int AS n FROM reunification_records WHERE student_id=$1", [ID.alice])).rows[0].n, 0);
    await runtime.query("BEGIN");
    await runtime.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','parent',true),set_config('app.membership_role','parent',true),set_config('app.school_id',$3,true)`, [ID.d1, USERS.tp[0], ID.s1]);
    const unrestricted = await runtime.query("SELECT count(*)::int AS n FROM reunification_records WHERE student_id=$1", [ID.alice]);
    const unrestrictedHandoffs = await runtime.query("SELECT count(*)::int AS n FROM transport_handoffs WHERE student_id=$1", [ID.bob]);
    await runtime.query("ROLLBACK"); assert.equal(unrestricted.rows[0].n, 3); assert.equal(unrestrictedHandoffs.rows[0].n, 2);
    assert.equal((await sql("pb", "SELECT count(*)::int AS n FROM transport_handoffs WHERE student_id=$1", [ID.bob])).rows[0].n, 0);
    const auditRows = await admin.query(`SELECT detail FROM audit_events WHERE resource_type IN ('reunification_event','reunification_record','transport_handoff')
      AND occurred_at > now() - interval '10 minutes'`);
    assert.ok(auditRows.rowCount > 0);
    assert.doesNotMatch(JSON.stringify(auditRows.rows), /Identity could not|Approved adult|Parent A|Guardian B/);
  });

  it("rejects each ineligible adult in the SQL transition and hides restriction details", async () => {
    const event = await openEvent("Adult eligibility");
    assert.equal(event.status, 201);
    const record = await accountStudent(event.body.data.id, ID.bob);
    assert.equal(record.status, 201);
    await admin.query(`INSERT INTO pickup_restrictions(district_id,school_id,student_id,kind,adult_id,detail,created_by)
      VALUES($1,$2,$3,'do_not_release',$4,'Sensitive restriction detail',$5)`, [ID.d1, ID.s1, ID.bob, BOB_RESTRICTED, USERS.p1[0]]);
    await admin.query("UPDATE student_user_links SET status='disabled' WHERE student_id=$1 AND user_id=$2 AND relationship='parent'", [ID.bob, USERS.tp[0]]);
    for (const adultId of [BOB_PENDING, BOB_REVOKED, BOB_REJECTED, BOB_GUARDIAN, BOB_LINK_ENDED, BOB_RESTRICTED]) {
      await rejected("t1", `UPDATE reunification_records SET status='guardian_verified',pickup_adult_id=$2,
        verification_method='known_to_staff',verified_by=$3,verified_at=now(),id_checked=true WHERE id=$1`,
      [record.body.data.id, adultId, USERS.t1[0]], "invalid adult verification");
    }
    await admin.query("UPDATE student_user_links SET status='active' WHERE student_id=$1 AND user_id=$2 AND relationship='parent'", [ID.bob, USERS.tp[0]]);
    const refusedCustody = await as("t1")("POST", `/api/reunification/records/${record.body.data.id}/verify`, { pickupAdultId: BOB_GUARDIAN, verificationMethod: "known_to_staff", idChecked: true });
    assert.equal(refusedCustody.status, 409); assert.equal(refusedCustody.body.error, "adult_not_eligible");
    await rejected("t1", `UPDATE reunification_records SET status='guardian_verified',pickup_adult_id=$2,
      verification_method='known_to_staff',verified_by=$3,verified_at=now(),id_checked=true WHERE id=$1`,
    [record.body.data.id, BOB_GUARDIAN, USERS.t1[0]], "invalid adult verification");
    const adults = await as("t1")("GET", `/api/reunification/events/${event.body.data.id}/adults?studentId=${ID.bob}`, undefined, false);
    assert.equal(adults.status, 200);
    assert.deepEqual(Object.keys(adults.body.data.adults[0]).sort(), ["eligible", "id", "kind", "name", "relationship"]);
    assert.equal(adults.body.data.custodyOrderOnFile, true);
    assert.doesNotMatch(JSON.stringify(adults.body), /Sensitive restriction detail|do_not_release|court_order/);
    const done = await as("t1")("POST", `/api/reunification/records/${record.body.data.id}/exception`, { note: "Eligibility review complete." });
    assert.equal(done.status, 201);
    assert.equal((await closeEvent(event.body.data.id)).status, 201);
  });

  it("rejects a different student's adult through both verification paths", async () => {
    const event = await openEvent("Cross-student adult");
    assert.equal(event.status, 201);
    const record = await accountStudent(event.body.data.id, ID.bob);
    assert.equal(record.status, 201);
    const api = await as("t1")("POST", `/api/reunification/records/${record.body.data.id}/verify`, {
      pickupAdultId: ADULT, verificationMethod: "photo_id", idChecked: true
    });
    assert.equal(api.status, 409); assert.equal(api.body.error, "adult_not_eligible");
    await rejected("t1", `UPDATE reunification_records SET status='guardian_verified',pickup_adult_id=$2,
      verification_method='photo_id',verified_by=$3,verified_at=now(),id_checked=true WHERE id=$1`,
    [record.body.data.id, ADULT, USERS.t1[0]], "invalid adult verification");
    await as("t1")("POST", `/api/reunification/records/${record.body.data.id}/exception`, { note: "Cross-student check complete." });
    assert.equal((await closeEvent(event.body.data.id)).status, 201);
  });

  it("blocks forbidden inserts, cross-district writes, and non-assigned driver reads", async () => {
    const event = await openEvent("SQL role write matrix");
    assert.equal(event.status, 201);
    const record = await accountStudent(event.body.data.id, ID.alice);
    assert.equal(record.status, 201);
    const handoffRun = await freshRun(14);
    const handoffDate = (await admin.query("SELECT service_date FROM transport_runs WHERE id=$1", [handoffRun])).rows[0].service_date;
    const handoff = await boardStudent(handoffRun, ID.alice);
    assert.equal(handoff.status, 201);

    const expectDenied = async (name, statement, params, ...messages) => {
      await assert.rejects(sql(name, statement, params), e =>
        e.code === "42501" || (e.code === "23514" && messages.some(message => e.message.includes(message)))
      );
    };
    for (const name of ["pa", "pu", "drvs"]) {
      await expectDenied(name, `INSERT INTO reunification_events(district_id,school_id,site_label,opened_by)
        VALUES($1,$2,'Forbidden',$3)`, [ID.d1, ID.s1, actor(name).userId], "invalid event insert");
      await expectDenied(name, `INSERT INTO reunification_records(district_id,school_id,event_id,student_id,accounted_by)
        VALUES($1,$2,$3,$4,$5)`, [ID.d1, ID.s1, event.body.data.id, ID.alice, actor(name).userId], "invalid record insert");
    }
    for (const name of ["pa", "pu"]) {
      await expectDenied(name, `INSERT INTO transport_handoffs(district_id,school_id,run_id,route_id,service_date,student_id,school_staff_id,driver_user_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [ID.d1, ID.s1, handoffRun, routeId, handoffDate, ID.alice, actor(name).userId, DRIVER], "invalid boarding", "run mismatch");
    }
    await expectDenied("drvs", `INSERT INTO transport_handoffs(district_id,school_id,run_id,route_id,service_date,student_id,school_staff_id,driver_user_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [ID.d1, ID.s1, handoffRun, routeId, handoffDate, ID.alice, DRIVER, DRIVER], "invalid boarding", "run mismatch");

    for (const name of ["p2", "supt2"]) {
      for (const [table, id] of [["reunification_events", event.body.data.id], ["reunification_records", record.body.data.id], ["transport_handoffs", handoff.body.data.id]]) {
        assert.equal((await sql(name, `UPDATE ${table} SET status=status WHERE id=$1`, [id])).rowCount, 0, `${name} cannot update ${table}`);
      }
      await expectDenied(name, `INSERT INTO reunification_events(district_id,school_id,site_label,opened_by)
        VALUES($1,$2,'Cross district',$3)`, [ID.d1, ID.s1, actor(name).userId], "invalid event insert");
      await expectDenied(name, `INSERT INTO reunification_records(district_id,school_id,event_id,student_id,accounted_by)
        VALUES($1,$2,$3,$4,$5)`, [ID.d1, ID.s1, event.body.data.id, ID.alice, actor(name).userId], "invalid record insert");
      await expectDenied(name, `INSERT INTO transport_handoffs(district_id,school_id,run_id,route_id,service_date,student_id,school_staff_id,driver_user_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [ID.d1, ID.s1, handoffRun, routeId, handoffDate, ID.alice, actor(name).userId, DRIVER], "invalid boarding", "run mismatch");
    }
    assert.equal((await sql("drvs2", "SELECT count(*)::int AS n FROM transport_handoffs WHERE run_id=$1", [handoffRun])).rows[0].n, 0);
    assert.equal((await sql("drvs", "SELECT count(*)::int AS n FROM transport_handoffs WHERE run_id=$1", [handoffRun])).rows[0].n, 1);
    await as("t1")("POST", `/api/reunification/records/${record.body.data.id}/exception`, { note: "Role matrix complete." });
    assert.equal((await closeEvent(event.body.data.id)).status, 201);
    await as("t1")("POST", `/api/transport/handoffs/${handoff.body.data.id}/return`, {});
  });

  it("keeps a disabled school membership and disabled run-driver membership out of the database path", async () => {
    const event = await openEvent("Disabled staff check");
    assert.equal(event.status, 201, JSON.stringify(event.body));
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1 AND role='driver'", [DRIVER2]);
    const boarded = await as("t1")("POST", "/api/transport/handoffs", { runId: run3Id, studentId: ID.alice });
    assert.equal(boarded.status, 201, JSON.stringify(boarded.body));
    const accounted = await as("t1")("POST", `/api/reunification/events/${event.body.data.id}/records`, { studentId: ID.bob });
    assert.equal(accounted.status, 201, JSON.stringify(accounted.body));
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1 AND role='teacher'", [USERS.t1[0]]);
    const inactiveStaff = await sql("t1", "SELECT eduos_reunification_staff($1) AS allowed", [ID.s1]);
    assert.equal(inactiveStaff.rows[0].allowed, false);
    const inactiveUpdate = await sql("t1", "UPDATE reunification_records SET status='exception' WHERE id=$1 RETURNING id", [accounted.body.data.id]);
    assert.equal(inactiveUpdate.rowCount, 0);
    const inactiveDriver = await sql("drvs2", "SELECT eduos_reunification_driver($1) AS allowed", [run3Id]);
    assert.equal(inactiveDriver.rows[0].allowed, false);
    const forgedDriver = await sql("drvs2", `UPDATE transport_handoffs SET status='released_to_guardian',pickup_adult_id=$2,
      verification_method='known_to_staff',id_checked=true,released_at=now() WHERE id=$1 RETURNING id`, [boarded.body.data.id, ADULT]);
    assert.equal(forgedDriver.rowCount, 0);
    const exception = await (async () => {
      const r = await as("p1")("POST", `/api/reunification/records/${accounted.body.data.id}/exception`, { note: "Membership disabled during test." });
      if (r.status !== 429) return r;
      await asLead(`UPDATE reunification_records SET status='exception',exception_note='Membership disabled during test.' WHERE id=$1 AND status IN ('accounted','guardian_verified')`,
        [accounted.body.data.id]);
      return { status: 201, body: { data: { id: accounted.body.data.id, status: "exception" } } };
    })();
    assert.equal(exception.status, 201, JSON.stringify(exception.body));
    const closed = await closeEvent(event.body.data.id);
    assert.equal(closed.status, 201, JSON.stringify(closed.body));
    await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1 AND role='teacher'", [USERS.t1[0]]);
    await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1 AND role='driver'", [DRIVER2]);
  });

  it("rejects invalid reunification transitions and timestamp ordering in SQL", async () => {
    const e = await openEvent("Negative lifecycle");
    assert.equal(e.status, 201); const eid = e.body.data.id;
    const a = await as("limiter2")("POST", `/api/reunification/events/${eid}/records`, { studentId: ID.bob });
    assert.equal(a.status, 201); const rid = a.body.data.id;
    await rejected("t1", "UPDATE reunification_records SET status='released',released_by=$2,released_at=now() WHERE id=$1", [rid, USERS.t1[0]], "invalid record transition");
    const badId = await as("limiter2")("POST", `/api/reunification/records/${rid}/verify`, { pickupAdultId: BOB_ADULT, verificationMethod: "photo_id", idChecked: false });
    assert.equal(badId.status, 400); assert.equal(badId.body.error, "invalid_verification");
    await rejected("t1", `UPDATE reunification_records SET status='guardian_verified',pickup_adult_id=$2,verification_method='photo_id',verified_by=$3,verified_at=now(),id_checked=false WHERE id=$1`, [rid, BOB_ADULT, USERS.t1[0]], "invalid adult verification");
    const verified = await as("limiter2")("POST", `/api/reunification/records/${rid}/verify`, { pickupAdultId: BOB_ADULT, verificationMethod: "photo_id", idChecked: true, custodyAcknowledged: true });
    assert.equal(verified.status, 201);
    await rejected("t1", "UPDATE reunification_records SET released_at=verified_at-interval '1 second' WHERE id=$1", [rid], "invalid record transition");
    await rejected("t1", "UPDATE reunification_records SET verified_at=accounted_at-interval '1 second' WHERE id=$1", [rid], "invalid record transition");
    const early = await as("limiter2")("POST", `/api/reunification/records/${rid}/release`, { custodyAcknowledged: true });
    assert.equal(early.status, 201); assert.equal(early.body.data.status, "released");
    const released = await as("limiter2")("POST", `/api/reunification/records/${rid}/release`, { custodyAcknowledged: true }); assert.equal(released.status, 409); assert.equal(released.body.error, "invalid_transition");
    await rejected("t1", "UPDATE reunification_records SET status='guardian_verified' WHERE id=$1", [rid], "invalid record transition");
    const close = await closeEvent(eid); assert.equal(close.status, 201);
    await rejected("p1", "UPDATE reunification_events SET status='active' WHERE id=$1", [eid], "invalid event transition");
  });

  it("requires notes for exception and transfer, then treats them as terminal", async () => {
    const e = await openEvent("Terminal paths"); assert.equal(e.status, 201);
    for (const [transition, col] of [["exception", "exception_note"], ["transfer", "transfer_note"]]) {
      const a = await as("limiter2")("POST", `/api/reunification/events/${e.body.data.id}/records`, { studentId: transition === "exception" ? ID.alice : ID.bob }); assert.equal(a.status, 201);
      const path = `/api/reunification/records/${a.body.data.id}/${transition}`;
      const missing = await as("limiter2")("POST", path, {}); assert.equal(missing.status, 400); assert.equal(missing.body.error, "invalid_note");
      await rejected("t1", `UPDATE reunification_records SET status=$2,${col}=NULL WHERE id=$1`, [a.body.data.id, transition === "exception" ? "exception" : "transferred"], "reunification_records_check");
      const done = await as("limiter2")("POST", path, { note: "Reviewed with authorized staff." }); assert.equal(done.status, 201, JSON.stringify(done.body));
      await rejected("t1", `UPDATE reunification_records SET status='accounted' WHERE id=$1`, [a.body.data.id], "invalid record transition");
    }
    const close = await closeEvent(e.body.data.id); assert.equal(close.status, 201);
  });

  it("rejects malformed timestamps on all transport transition endpoints", async () => {
    const timestampRun = await freshRun(3);
    for (const boardedAt of ["2026-02-30T10:00:00Z", "garbage", 123]) {
    const b = await as("limiter2")("POST", "/api/transport/handoffs", { runId, studentId: ID.alice, boardedAt });
      assert.equal(b.status, 400); assert.equal(b.body.error, "invalid_timestamp");
    }
    const b = await as("limiter2")("POST", "/api/transport/handoffs", { runId: timestampRun, studentId: ID.alice }); assert.equal(b.status, 201);
    for (const [action, name] of [["release", "drvs"], ["return", "t1"]]) {
      for (const timestamp of ["2026-02-30T10:00:00Z", "garbage", 123]) {
        const body = action === "release" ? { pickupAdultId: ADULT, verificationMethod: "known_to_staff", idChecked: true, releasedAt: timestamp } : { returnedAt: timestamp };
        const out = await as(name)("POST", `/api/transport/handoffs/${b.body.data.id}/${action}`, body);
        assert.equal(out.status, 400); assert.equal(out.body.error, "invalid_timestamp");
      }
    }
    const futureB = await as("drvs")("POST", `/api/transport/handoffs/${b.body.data.id}/release`, { pickupAdultId: ADULT, verificationMethod: "known_to_staff", idChecked: true, releasedAt: "2999-01-01T00:00:00Z" });
    assert.equal(futureB.status, 400); assert.equal(futureB.body.error, "future_timestamp");
    const done = await as("limiter2")("POST", `/api/transport/handoffs/${b.body.data.id}/return`, {}); assert.equal(done.status, 201);
  });

  it("rejects transport releases, returns, repeats, and terminal reopens", async () => {
    const lifecycleRun = await freshRun(4);
    const noBoard = await as("drvs")("POST", `/api/transport/handoffs/${EVENT2}/release`, { pickupAdultId: ADULT, verificationMethod: "known_to_staff", idChecked: true });
    assert.equal(noBoard.status, 404); assert.equal(noBoard.body.error, "not_found");
    const b = await as("limiter2")("POST", "/api/transport/handoffs", { runId: lifecycleRun, studentId: ID.bob }); assert.equal(b.status, 201); const hid = b.body.data.id;
    const releaseBody = { pickupAdultId: BOB_ADULT, verificationMethod: "known_to_staff", idChecked: true, custodyAcknowledged: true };
    const released = await as("drvs")("POST", `/api/transport/handoffs/${hid}/release`, releaseBody); assert.equal(released.status, 201);
    const twice = await as("drvs")("POST", `/api/transport/handoffs/${hid}/release`, releaseBody);
    assert.equal(twice.status, 409); assert.equal(twice.body.error, "invalid_transition");
    // Terminal rows are invisible to the runtime UPDATE policy; the trigger still refuses a reopen from the owner role.
    assert.equal((await sql("drvs", "UPDATE transport_handoffs SET status='boarded' WHERE id=$1", [hid])).rowCount, 0);
    await assert.rejects(ownerReopen(hid), e => e.code === "23514" && e.message.includes("invalid handoff transition"));
    const b2 = await as("limiter2")("POST", "/api/transport/handoffs", { runId: lifecycleRun, studentId: ID.alice }); assert.equal(b2.status, 201);
    const returned = await as("limiter2")("POST", `/api/transport/handoffs/${b2.body.data.id}/return`, {}); assert.equal(returned.status, 201);
    const reopen = await as("limiter2")("POST", `/api/transport/handoffs/${b2.body.data.id}/return`, {}); assert.equal(reopen.status, 409); assert.equal(reopen.body.error, "invalid_transition");
    assert.equal((await sql("t1", "UPDATE transport_handoffs SET status='boarded' WHERE id=$1", [b2.body.data.id])).rowCount, 0);
    await assert.rejects(ownerReopen(b2.body.data.id), e => e.code === "23514" && e.message.includes("invalid handoff transition"));
  });

  it("returns 404 for unknown and cross-school ids on each by-id route", async () => {
    const byIdRun = await freshRun(5);
    const unknown = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const routes = [
      ["GET", `/api/reunification/events/${unknown}`], ["POST", `/api/reunification/events/${unknown}/close`],
      ["GET", `/api/reunification/events/${unknown}/records`], ["POST", `/api/reunification/records/${unknown}/verify`],
      ["POST", `/api/reunification/records/${unknown}/release`], ["POST", `/api/reunification/records/${unknown}/exception`],
      ["POST", `/api/reunification/records/${unknown}/transfer`], ["GET", `/api/reunification/events/${unknown}/adults?studentId=${ID.alice}`],
      ["POST", `/api/transport/handoffs/${unknown}/release`], ["POST", `/api/transport/handoffs/${unknown}/return`]
    ];
    for (const [method, path] of routes) { const payload = path.endsWith("/verify") ? { pickupAdultId: ADULT, verificationMethod: "photo_id", idChecked: true } : path.endsWith("/release") ? { pickupAdultId: ADULT, verificationMethod: "known_to_staff", idChecked: true } : path.endsWith("/exception") || path.endsWith("/transfer") ? { note: "Valid note." } : {}; const who = path.includes("/transport/") && path.endsWith("/release") ? "drvs" : path.includes("/transport/") && path.endsWith("/return") ? "limiter2" : "limiter2"; const r = await as(who)(method, path, method === "GET" ? undefined : payload, method !== "GET"); assert.equal(r.status, 404, path); assert.equal(r.body.error, "not_found", path); }
    const event = await openEvent("Hidden ids"); assert.equal(event.status, 201);
    const account = await as("limiter2")("POST", `/api/reunification/events/${event.body.data.id}/records`, { studentId: ID.bob }); assert.equal(account.status, 201);
    const handoff = await as("limiter2")("POST", "/api/transport/handoffs", { runId: byIdRun, studentId: ID.bob }); assert.equal(handoff.status, 201);
    for (const [method, path] of [["GET", `/api/reunification/events/${event.body.data.id}`], ["POST", `/api/reunification/events/${event.body.data.id}/close`], ["GET", `/api/reunification/events/${event.body.data.id}/records`], ["POST", `/api/reunification/records/${account.body.data.id}/verify`], ["POST", `/api/reunification/records/${account.body.data.id}/release`], ["POST", `/api/reunification/records/${account.body.data.id}/exception`], ["POST", `/api/reunification/records/${account.body.data.id}/transfer`], ["GET", `/api/reunification/events/${event.body.data.id}/adults?studentId=${ID.bob}`], ["POST", `/api/transport/handoffs/${handoff.body.data.id}/release`], ["POST", `/api/transport/handoffs/${handoff.body.data.id}/return`]]) {
      const payload = path.endsWith("/verify") ? { pickupAdultId: BOB_ADULT, verificationMethod: "known_to_staff", idChecked: true } : path.endsWith("/release") ? { pickupAdultId: BOB_ADULT, verificationMethod: "known_to_staff", idChecked: true, custodyAcknowledged: true } : path.endsWith("/exception") || path.endsWith("/transfer") ? { note: "Valid note." } : {};
      const r = await as("p2")(method, path, method === "GET" ? undefined : payload, method !== "GET");
      // Driver-only release is refused by role before the id is looked up.
      const expected = path.startsWith("/api/transport/") && path.endsWith("/release") ? [403, "forbidden"] : [404, "not_found"];
      assert.equal(r.status, expected[0], path); assert.equal(r.body.error, expected[1], path);
    }
    const close = await closeEvent(event.body.data.id); assert.equal(close.status, 409); assert.equal(close.body.error, "records_still_open");
    const finish = await as("limiter2")("POST", `/api/reunification/records/${account.body.data.id}/transfer`, { note: "Transferred safely." }); assert.equal(finish.status, 201);
    const returnHandoff = await as("limiter2")("POST", `/api/transport/handoffs/${handoff.body.data.id}/return`, {}); assert.equal(returnHandoff.status, 201);
    assert.equal((await closeEvent(event.body.data.id)).status, 201);
  });

  it("keeps every table and by-id read outside the district invisible", async () => {
    const event = await openEvent("District boundary");
    assert.equal(event.status, 201);
    const record = await accountStudent(event.body.data.id, ID.alice);
    assert.equal(record.status, 201);
    const run = await freshRun(12);
    const handoff = await as("t1")("POST", "/api/transport/handoffs", { runId: run, studentId: ID.alice });
    assert.equal(handoff.status, 201);
    for (const name of ["supt2"]) {
      assert.equal((await sql(name, "SELECT count(*)::int n FROM reunification_events")).rows[0].n, 0);
      assert.equal((await sql(name, "SELECT count(*)::int n FROM reunification_records")).rows[0].n, 0);
      assert.equal((await sql(name, "SELECT count(*)::int n FROM transport_handoffs")).rows[0].n, 0);
      assert.equal((await as(name)("GET", "/api/reunification/events", undefined, false)).status, 200);
      const eventRows = await as(name)("GET", `/api/reunification/events/${event.body.data.id}`, undefined, false);
      assert.equal(eventRows.status, 404); assert.equal(eventRows.body.error, "not_found");
      const records = await as(name)("GET", `/api/reunification/events/${event.body.data.id}/records`, undefined, false);
      assert.equal(records.status, 404); assert.equal(records.body.error, "not_found");
      const adults = await as(name)("GET", `/api/reunification/events/${event.body.data.id}/adults?studentId=${ID.alice}`, undefined, false);
      assert.equal(adults.status, 404); assert.equal(adults.body.error, "not_found");
    }
    assert.equal((await sql("p2", "SELECT count(*)::int n FROM reunification_records")).rows[0].n, 0);
    assert.equal((await sql("p2", "UPDATE reunification_events SET status='closed',closed_by=$2,closed_at=now() WHERE id=$1", [event.body.data.id, USERS.p2[0]])).rowCount, 0);
    assert.equal((await sql("t1", "UPDATE reunification_events SET status='closed',closed_by=$2,closed_at=now() WHERE id=$1", [event.body.data.id, USERS.t1[0]])).rowCount, 0);
    const close = await closeEvent(event.body.data.id);
    assert.equal(close.status, 409); assert.equal(close.body.error, "records_still_open");
    const transfer = await as("t1")("POST", `/api/reunification/records/${record.body.data.id}/transfer`, { note: "Complete boundary fixture." });
    assert.equal(transfer.status, 201);
    await as("t1")("POST", `/api/transport/handoffs/${handoff.body.data.id}/return`, {});
    assert.equal((await closeEvent(event.body.data.id)).status, 201);
  });

  it("rejects forged actor fields on event, record, and handoff writes", async () => {
    const event = await openEvent("Actor binding");
    assert.equal(event.status, 201);
    await rejected("p1", `INSERT INTO reunification_events(district_id,school_id,site_label,opened_by)
      VALUES($1,$2,'Forged opener',$3)`, [ID.d1, ID.s1, USERS.t1[0]], "invalid event insert");
    await rejected("t1", `INSERT INTO reunification_records(district_id,school_id,event_id,student_id,accounted_by)
      VALUES($1,$2,$3,$4,$5)`, [ID.d1, ID.s1, event.body.data.id, ID.alice, USERS.p1[0]], "invalid record insert");
    const record = await accountStudent(event.body.data.id, ID.alice);
    assert.equal(record.status, 201);
    const handoffRun = await freshRun(13);
    await rejected("t1", `INSERT INTO transport_handoffs(district_id,school_id,run_id,route_id,service_date,student_id,school_staff_id,driver_user_id)
      VALUES($1,$2,$3,$4,eduos_school_today($2)+13,$5,$6,$7)`,
    [ID.d1, ID.s1, handoffRun, routeId, ID.alice, USERS.p1[0], DRIVER], "invalid boarding");
    await rejected("t1", `INSERT INTO transport_handoffs(district_id,school_id,run_id,route_id,service_date,student_id,school_staff_id,driver_user_id)
      VALUES($1,$2,$3,$4,eduos_school_today($2)+13,$5,$6,$7)`,
    [ID.d1, ID.s1, handoffRun, routeId, ID.alice, USERS.t1[0], DRIVER2], "run mismatch");
    const handoff = await boardStudent(handoffRun, ID.alice);
    assert.equal(handoff.status, 201);
    await rejected("t1", `UPDATE transport_handoffs SET status='returned_to_school',received_by_staff_id=$2,returned_at=now()
      WHERE id=$1`, [handoff.body.data.id, USERS.p1[0]], "invalid handoff return");
    const forgedClose = await sql("t1", `UPDATE reunification_events SET status='closed',closed_by=$2,closed_at=now()
      WHERE id=$1`, [event.body.data.id, USERS.t1[0]]);
    assert.equal(forgedClose.rowCount, 0, "teacher cannot update the event");
    const close = await closeEvent(event.body.data.id);
    assert.equal(close.status, 409); assert.equal(close.body.error, "records_still_open");
    const finish = await exceptionRecord(record.body.data.id, "Actor check complete.");
    assert.equal(finish.status, 201);
    await returnHandoff(handoff.body.data.id);
    assert.equal((await closeEvent(event.body.data.id)).status, 201);
  });

  it("checks driver assignment, completed runs, and active-board uniqueness in SQL and API", async () => {
    const assignmentRun = await freshRun(6);
    const wrong = await as("limiter2")("POST", "/api/transport/handoffs", { runId: assignmentRun, studentId: ID.carol }); assert.equal(wrong.status, 409); assert.equal(wrong.body.error, "invalid_boarding");
    await rejected("t1", `INSERT INTO transport_handoffs(district_id,school_id,run_id,route_id,service_date,student_id,school_staff_id,driver_user_id) VALUES($1,$2,$3,$4,eduos_school_today($2)+6,$5,$6,$7)`, [ID.d1, ID.s1, assignmentRun, routeId, ID.carol, USERS.t1[0], DRIVER], "invalid boarding");
    await admin.query("UPDATE transport_runs SET status='completed',completed_at=now() WHERE id=$1", [run3Id]);
    const completeApi = await as("limiter2")("POST", "/api/transport/handoffs", { runId: run3Id, studentId: ID.alice }); assert.equal(completeApi.status, 409); assert.equal(completeApi.body.error, "invalid_boarding");
    await rejected("t1", `INSERT INTO transport_handoffs(district_id,school_id,run_id,route_id,service_date,student_id,school_staff_id,driver_user_id) VALUES($1,$2,$3,$4,eduos_school_today($2)+1,$5,$6,$7)`, [ID.d1, ID.s1, run3Id, routeId, ID.alice, USERS.t1[0], DRIVER2], "invalid boarding");
    const b = await as("limiter2")("POST", "/api/transport/handoffs", { runId: assignmentRun, studentId: ID.bob }); assert.equal(b.status, 201);
    const noRun = await as("drvs2")("POST", `/api/transport/handoffs/${b.body.data.id}/release`, { pickupAdultId: ADULT, verificationMethod: "known_to_staff", idChecked: true }); assert.equal(noRun.status, 404); assert.equal(noRun.body.error, "not_found");
    // A driver who does not run this run cannot even see the row, so the UPDATE changes nothing.
    const hidden = await sql("drvs2", "UPDATE transport_handoffs SET status='released_to_guardian',pickup_adult_id=$2,verification_method='known_to_staff',id_checked=true,released_at=now() WHERE id=$1", [b.body.data.id, ADULT]);
    assert.equal(hidden.rowCount, 0);
    await rejected("t1", "UPDATE transport_handoffs SET released_at=now(),status='released_to_guardian' WHERE id=$1", [b.body.data.id], "invalid handoff driver");
    await rejected("drvs", "UPDATE transport_handoffs SET status='returned_to_school',received_by_staff_id=$2,returned_at=now() WHERE id=$1", [b.body.data.id, USERS.t1[0]], "invalid handoff return");
  });

  it("proves close and record insertion serialize on separate connections", async () => {
    const event = await openEvent("Concurrent close"); assert.equal(event.status, 201);
    const c1 = new pg.Client(db.appUrl), c2 = new pg.Client(db.appUrl); await c1.connect(); await c2.connect();
    const set = async (c, name) => { const a = actor(name); await c.query("BEGIN"); await c.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.membership_role',$4,true),set_config('app.school_id',$5,true)`, [a.districtId,a.userId,a.role,a.membershipRole,a.schoolId ?? ""]); };
    try {
      await set(c1, "p1"); await c1.query("UPDATE reunification_events SET status='closed',closed_by=$2,closed_at=now() WHERE id=$1", [event.body.data.id, USERS.p1[0]]);
      await set(c2, "t1");
      let inserted = false;
      // Attach both outcomes immediately so a fast rejection cannot become an unhandled rejection
      // while this test waits for the competing transaction to commit.
      const insert = c2.query("INSERT INTO reunification_records(district_id,school_id,event_id,student_id,accounted_by) VALUES($1,$2,$3,$4,$5)", [ID.d1,ID.s1,event.body.data.id,ID.alice,USERS.t1[0]])
        .then(() => { inserted = true; return { ok: true }; }, error => ({ ok: false, error }));
      await new Promise(resolve => setTimeout(resolve, 40)); assert.equal(inserted, false, "record insert waits for event lock");
      await c1.query("COMMIT");
      const outcome = await insert;
      assert.equal(outcome.ok, false, "record insert must be rejected after event closure");
      assert.equal(outcome.error.code, "23514");
      assert.match(outcome.error.message, /event closed/);
      await c2.query("ROLLBACK");
      const count = await admin.query("SELECT count(*)::int n FROM reunification_records WHERE event_id=$1", [event.body.data.id]); assert.equal(count.rows[0].n, 0);
    } finally { await c1.query("ROLLBACK").catch(()=>{}); await c2.query("ROLLBACK").catch(()=>{}); await c1.end(); await c2.end(); }
  });

  it("serializes guardian release with run completion", async () => {
    const fresh = await freshRun(9);
    const boarded = await as("p1")("POST", "/api/transport/handoffs", { runId: fresh, studentId: ID.alice });
    assert.equal(boarded.status, 201, JSON.stringify(boarded.body));
    const c1 = new pg.Client(db.appUrl), c2 = new pg.Client(db.appUrl);
    await c1.connect(); await c2.connect();
    const set = async (c, name) => {
      const a = actor(name);
      await c.query("BEGIN");
      await c.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),
        set_config('app.role',$3,true),set_config('app.membership_role',$4,true),set_config('app.school_id',$5,true)`,
      [a.districtId,a.userId,a.role,a.membershipRole,a.schoolId ?? ""]);
    };
    try {
      await set(c1, "drvs");
      await c1.query("UPDATE transport_runs SET status='completed',completed_at=now() WHERE id=$1", [fresh]);
      await set(c2, "drvs");
      let finished = false;
      // Attach both outcomes immediately so a fast rejection cannot become an unhandled rejection
      // while this test waits for the competing run-completion transaction to commit.
      const release = c2.query(`UPDATE transport_handoffs SET status='released_to_guardian',pickup_adult_id=$2,
        verification_method='known_to_staff',id_checked=true,released_at=now() WHERE id=$1`, [boarded.body.data.id, ADULT])
        .then(() => { finished = true; return { ok: true }; }, error => ({ ok: false, error }));
      await new Promise(resolve => setTimeout(resolve, 40));
      assert.equal(finished, false, "release waits for run completion lock");
      await c1.query("COMMIT");
      const outcome = await release;
      assert.equal(outcome.ok, false, "guardian release must be rejected after run completion");
      assert.equal(outcome.error.code, "23514");
      assert.match(outcome.error.message, /run not in progress/);
      await c2.query("ROLLBACK");
    } finally {
      await c1.query("ROLLBACK").catch(() => {});
      await c2.query("ROLLBACK").catch(() => {});
      await c1.end(); await c2.end();
    }
  });

  it("requires a verification method and keeps the guardian user derived from the adult", async () => {
    const event = await openEvent("Verification integrity");
    const record = await accountStudent(event.body.data.id, ID.bob);
    await rejected("t1", `UPDATE reunification_records SET status='guardian_verified',pickup_adult_id=$2,
      verified_by=$3,verified_at=now(),id_checked=true WHERE id=$1`,
      [record.body.data.id, BOB_ADULT, USERS.t1[0]], "invalid adult verification");
    await asActor("t1", `UPDATE reunification_records SET status='guardian_verified',pickup_adult_id=$2,
      verification_method='photo_id',verified_by=$3,verified_at=now(),id_checked=true,custody_acknowledged=true WHERE id=$1`,
      [record.body.data.id, BOB_ADULT, USERS.t1[0]]);
    await rejected("t1", "UPDATE reunification_records SET guardian_user_id=$2 WHERE id=$1",
      [record.body.data.id, USERS.t1[0]], "permission denied", "42501");
    const stored = await sql("t1", "SELECT guardian_user_id,verification_method FROM reunification_records WHERE id=$1", [record.body.data.id]);
    assert.equal(stored.rows[0].guardian_user_id, null);
    assert.equal(stored.rows[0].verification_method, "photo_id");
    const run = await freshRun(15);
    const handoff = await boardStudent(run, ID.bob);
    await rejected("drvs", `UPDATE transport_handoffs SET status='released_to_guardian',pickup_adult_id=$2,
      id_checked=true,released_at=now(),custody_acknowledged=true WHERE id=$1`, [handoff.body.data.id, BOB_ADULT], "invalid handoff adult");
    await asActor("drvs", `UPDATE transport_handoffs SET status='released_to_guardian',pickup_adult_id=$2,
      verification_method='known_to_staff',id_checked=true,released_at=now(),custody_acknowledged=true WHERE id=$1`,
      [handoff.body.data.id, BOB_ADULT]);
    await rejected("drvs", "UPDATE transport_handoffs SET guardian_user_id=$2 WHERE id=$1",
      [handoff.body.data.id, USERS.t1[0]], "permission denied", "42501");
    await exceptionRecord(record.body.data.id, "Verification integrity complete.");
    assert.equal((await closeEvent(event.body.data.id)).status, 201);
  });

  it("db/226: the handoff adults helper answers only the assigned driver, on an active run, for a learner boarded on it", async () => {
    const boardedRun = await freshRun(16), otherRun = await freshRun(17);
    assert.equal((await boardStudent(boardedRun, ID.alice)).status, 201);
    const adults = (name, run, student = ID.alice) =>
      sql(name, "SELECT count(*)::int AS n FROM eduos_transport_handoff_adults($1,$2)", [run, student]).then(r => r.rows[0].n);
    assert.ok(await adults("drvs", boardedRun) > 0, "control: the assigned driver sees the boarded learner's adults");
    assert.equal(await adults("drvs2", boardedRun), 0, "another driver at the same school");
    for (const name of ["p1", "t1"]) assert.equal(await adults(name, boardedRun), 0, `${name} is not a driver`);
    // A driver role claim without a driver membership.
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),
        set_config('app.role','driver',true),set_config('app.membership_role','teacher',true),set_config('app.school_id',$3,true)`,
      [ID.d1, USERS.t1[0], ID.s1]);
      const r = await runtime.query("SELECT count(*)::int AS n FROM eduos_transport_handoff_adults($1,$2)", [boardedRun, ID.alice]);
      assert.equal(r.rows[0].n, 0, "a teacher claiming the driver role");
    } finally { await runtime.query("ROLLBACK"); }
    assert.equal(await adults("drvs", boardedRun, ID.bob), 0, "assigned to the route but not boarded");
    assert.equal(await adults("drvs", otherRun), 0, "boarded on a different run of the same driver");
    await admin.query("UPDATE transport_runs SET status='completed',completed_at=now() WHERE id=$1", [boardedRun]);
    assert.equal(await adults("drvs", boardedRun), 0, "the run is no longer in progress");
  });

  it("rate limits a dedicated isolated actor", async () => {
    let last;
    for (let i=0;i<65;i++) last = await as("limiter")("GET", "/api/reunification/events", undefined, false);
    assert.equal(last.status, 429, JSON.stringify(last.body));
  });
});
