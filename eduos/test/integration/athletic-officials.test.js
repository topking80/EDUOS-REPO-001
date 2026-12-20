import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const officials = "/api/athletics/officials";
const assignments = "/api/athletics/official-assignments";
const approveSql = "UPDATE athletic_official_assignments SET status='approved', approved_by=$2 WHERE id=$1";
const withdrawSql = `UPDATE athletic_official_assignments SET status='withdrawn', withdrawn_by=$2,
  withdraw_reason=$3 WHERE id=$1`;
const reason = { reason: "Schedule changed" };

describe("ATH-08 officials and contest assignments", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, activityId;
  const sessions = {};
  const as = name => client(server.base, sessions[name]);
  const uid = name => USERS[name][0];
  const post = (name, path, body) => as(name)("POST", path, body);
  const act = (name, path, id, action, body = reason) => post(name, `${path}/${id}/${action}`, body);
  const approve = (id, name = "supt1") => act(name, assignments, id, "approve", {});
  const list = (name, path, filter) => as(name)("GET", `${path}?${filter}`);
  const ok = async (response, status) => {
    const r = await response;
    assert.equal(r.status, status, JSON.stringify(r.body));
    return r.body.data;
  };

  async function context(name, { role, district, school } = {}, connection = runtime) {
    const [d, s, r] = USERS[name][3][0];
    await connection.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true),
      set_config('app.role',$3,true), set_config('app.user_id',$4,true)`,
    [district ?? ID[d], school ?? (s ? ID[s] : ""), role ?? r, uid(name)]);
  }

  async function sql(name, query, args, options = {}) {
    await runtime.query(`BEGIN ISOLATION LEVEL ${options.isolation || "READ COMMITTED"}`);
    try {
      await context(name, options);
      return await runtime.query(query, args);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migration = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migration.code, 0, migration.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    runtime = new pg.Client(db.appUrl);
    await admin.connect();
    await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["vp1", "p1", "p2", "t1", "pa", "pu", "supt1", "supt1b", "supt2"]) {
      sessions[name] = await login(server.base, idp, name, { email_verified: true });
      assert.equal(sessions[name].status, 303);
    }
    for (const [principal, school, director] of [["p1", ID.s1, "vp1"], ["p2", ID.s2, "p2"]]) {
      const r = await as(principal)("POST", `/api/schools/${school}/athletic-directors`, { userId: uid(director) });
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    const sport = await as("p1")("POST", "/api/activities", { kind: "sport", title: "Basketball", status: "published" });
    assert.equal(sport.status, 201, JSON.stringify(sport.body));
    activityId = sport.body.data.id;
  });

  after(async () => {
    await server?.stop();
    await runtime?.end();
    await admin?.end();
    await idp?.close();
    await db?.drop();
  });

  const credential = overrides => ({
    associationRef: "us-tx-uil", registrationRef: randomUUID(), displayName: "Test Official",
    activityScope: [activityId], certifiedFrom: "2020-01-01", certifiedTo: "2099-06-30",
    certificationEvidence: "Association registry entry", ...overrides,
  });
  const record = (overrides, name = "supt1") => ok(post(name, officials, credential(overrides)), 201);
  const request = (contestId, officialId, name = "vp1") =>
    ok(post(name, assignments, { contestId, officialId, role: "referee" }), 201);
  const contest = async (date = "2098-06-01", start = 12, end = 14, kind = "sport") => (await admin.query(
    `INSERT INTO school_events (district_id,school_id,activity_id,title,starts_at,ends_at,created_by,event_kind)
     VALUES ($1,$2,$3,'Test contest',($4::date + make_interval(hours=>$5)) AT TIME ZONE 'UTC',
       ($4::date + make_interval(hours=>$6)) AT TIME ZONE 'UTC',$7,$8) RETURNING id`,
    [ID.d1, ID.s1, activityId, date, start, end, uid("p1"), kind]
  )).rows[0].id;
  const insertOfficial = (name, overrides, district = ID.d1, by = uid(name)) => {
    const b = credential(overrides);
    return sql(name, `INSERT INTO athletic_officials
      (district_id,association_ref,registration_ref,display_name,activity_scope,certified_from,certified_to,
       certification_evidence,recorded_by,staff_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [district,b.associationRef,b.registrationRef,b.displayName,b.activityScope,b.certifiedFrom,b.certifiedTo,
      b.certificationEvidence,by,b.staffUserId]);
  };
  const insertAssignment = (name, contestId, officialId, by = uid(name), school = ID.s1) => sql(name,
    `INSERT INTO athletic_official_assignments (district_id,school_id,contest_id,official_id,role,requested_by)
     VALUES ($1,$2,$3,$4,'referee',$5)`, [ID.d1,school,contestId,officialId,by]);

  async function rejectsApproval(id, error, status = 400) {
    const res = await approve(id);
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.body.error, error);
    await assert.rejects(sql("supt1", approveSql, [id, uid("supt1")]), {
      code: status === 409 ? "23P01" : "23514", constraint: error,
    });
  }

  it("limits district registration and protects immutable credentials", async () => {
    const official = await record({ staffUserId: null });
    assert.equal(official.status, "active");
    assert.equal(official.recordedBy, uid("supt1"));
    assert.ok(!Object.hasOwn(official, "staffUserId"));
    for (const name of ["p1", "vp1", "t1", "pa", "pu"]) {
      assert.equal((await post(name, officials, credential())).status, 403);
      await assert.rejects(insertOfficial(name), { code: "42501" });
    }
    for (const name of ["t1", "pa", "pu"]) {
      assert.equal((await as(name)("GET", officials)).status, 403);
      assert.equal((await sql(name, "SELECT id FROM athletic_officials WHERE id=$1", [official.id])).rowCount, 0);
    }
    assert.ok((await ok(as("p1")("GET", officials), 200)).some(o => o.id === official.id));
    assert.ok(!(await ok(as("supt2")("GET", officials), 200)).some(o => o.id === official.id));
    assert.equal((await sql("supt2", "SELECT id FROM athletic_officials WHERE id=$1", [official.id])).rowCount, 0);
    await assert.rejects(sql("supt1", "DELETE FROM athletic_officials WHERE id=$1", [official.id]), { code: "42501" });
    await assert.rejects(insertOfficial("supt2"), { code: "42501" });
    await assert.rejects(insertOfficial("supt1", {}, ID.d1, uid("p1")), { code: "42501" });
    await assert.rejects(insertOfficial("supt1", { activityScope: [activityId, activityId] }), { constraint: "official_activity_scope" });
    assert.equal((await post("supt1", officials, credential({ staffUserId: uid("pa") }))).status, 400);
    await assert.rejects(insertOfficial("supt1", { staffUserId: uid("supt2") }), { constraint: "official_staff_membership" });
    assert.equal((await act("supt2", officials, official.id, "retire")).status, 404);
    assert.equal((await act("supt1", officials, official.id, "retire", {})).status, 400);
    const retire = "UPDATE athletic_officials SET status='retired', retired_by=$2, retire_reason=$3 WHERE id=$1";
    await assert.rejects(sql("supt1", retire, [official.id, uid("supt1"), null]), { code: "23514" });
    await assert.rejects(sql("supt1", retire.replace(" WHERE", ", display_name='Changed' WHERE"),
      [official.id, uid("supt1"), reason.reason]), { code: "42501" });
    await assert.rejects(admin.query(retire.replace(" WHERE", ", display_name='Changed' WHERE"),
      [official.id, uid("supt1"), reason.reason]), { code: "23514", constraint: "official_immutable" });
    assert.equal((await ok(act("supt1", officials, official.id, "retire"), 200)).status, "retired");
    assert.equal((await act("supt1", officials, official.id, "retire")).status, 409);
  });

  it("scopes requests to the host director and approvals to a different superintendent", async () => {
    const [event, official] = await Promise.all([contest(), record()]);
    const body = { contestId: event, officialId: official.id, role: "judge" };
    for (const [name, status] of [["p1",403],["t1",403],["pa",403],["supt1",403],["p2",404],["supt2",404]]) {
      assert.equal((await post(name, assignments, body)).status, status, name);
      await assert.rejects(insertAssignment(name, event, official.id), { code: "42501" });
    }
    await assert.rejects(insertAssignment("vp1", event, official.id, uid("p1")), { code: "42501" });
    await assert.rejects(insertAssignment("p2", event, official.id, uid("p2"), ID.s2),
      { code: "23503" });
    const other = await record({}, "supt2");
    assert.equal((await post("vp1", assignments, { ...body, officialId: other.id })).status, 404);
    await assert.rejects(insertAssignment("vp1", event, other.id), { code: "23503" });
    const assembly = await contest("2098-06-01", 12, 14, "assembly");
    assert.equal((await post("vp1", assignments, { ...body, contestId: assembly })).status, 404);
    await assert.rejects(insertAssignment("vp1", assembly, official.id), { constraint: "official_contest_not_found" });
    assert.equal((await client(server.base, { cookie: sessions.vp1.cookie, csrf: "invalid" })("POST", assignments, body)).status, 403);
    await admin.query("UPDATE school_events SET starts_at=starts_at + interval '1 microsecond' WHERE id=$1", [event]);
    const a = await request(event, official.id);
    assert.equal(a.requestedBy, uid("vp1"));
    assert.ok((await ok(list("p1", assignments, `contestId=${event}`), 200)).some(entry => entry.id === a.id));
    assert.equal((await list("p1", assignments, `contestId=${event}&unknown=1`)).status, 400);
    await assert.rejects(admin.query(withdrawSql.replace(" WHERE", ", role='line' WHERE"),
      [a.id, uid("vp1"), reason.reason]), { constraint: "official_assignment_immutable" });
    assert.equal((await list("p2", assignments, `contestId=${event}`)).status, 404);
    assert.equal((await list("pa", assignments, `contestId=${event}`)).status, 403);
    assert.equal((await approve(a.id, "supt2")).status, 404);
    assert.equal((await sql("supt2", "SELECT id FROM athletic_official_assignments WHERE id=$1",[a.id])).rowCount, 0);
    await assert.rejects(sql("vp1", approveSql, [a.id, uid("vp1")]), { code: "42501" });
    for (const name of ["p1", "t1", "pa", "supt2"]) {
      assert.equal((await sql(name, approveSql, [a.id, uid(name)])).rowCount, 0, name);
    }
    await assert.rejects(sql("vp1", approveSql, [a.id, uid("vp1")], { role: "superintendent", school: "" }),
      { code: "23514" });
    await assert.rejects(sql("supt1", approveSql, [a.id, uid("supt1b")]), { code: "42501" });
    assert.equal((await approve(a.id, "vp1")).status, 403);
    const suptMembership = await admin.query(`INSERT INTO memberships (district_id,user_id,role,is_default)
      VALUES ($1,$2,'superintendent',false) RETURNING id`, [ID.d1, uid("vp1")]);
    try {
      const switched = await post("vp1", "/api/session/membership", { membershipId: suptMembership.rows[0].id });
      assert.equal(switched.status, 200, JSON.stringify(switched.body));
      const self = client(server.base, { cookie: switched.headers.getSetCookie()[0].split(";")[0],
        csrf: switched.body.csrfToken });
      const denied = await self("POST", `${assignments}/${a.id}/approve`, {});
      assert.equal(denied.status, 403, JSON.stringify(denied.body));
    } finally {
      await admin.query("DELETE FROM memberships WHERE id=$1", [suptMembership.rows[0].id]);
      sessions.vp1 = await login(server.base, idp, "vp1", { email_verified: true });
    }
    const approved = await ok(approve(a.id), 200);
    assert.equal(approved.status, "approved");
    assert.equal(approved.approvedBy, uid("supt1"));
    await ok(as("p1")("PATCH", `/api/events/${event}`, { title: "Updated contest title" }), 200);
    assert.equal((await act("vp1", assignments, a.id, "withdraw", {})).status, 400);
    await assert.rejects(sql("vp1", withdrawSql, [a.id, uid("vp1"), null]), { code: "23514" });
    await assert.rejects(sql("vp1", withdrawSql, [a.id, uid("p1"), reason.reason]), { code: "42501" });
    await assert.rejects(sql("vp1", withdrawSql.replace(" WHERE", ", approved_by=NULL WHERE"),
      [a.id, uid("vp1"), reason.reason]), { constraint: "official_approval_immutable" });
    assert.equal((await act("p1", assignments, a.id, "withdraw")).status, 403);
    assert.equal((await ok(act("vp1", assignments, a.id, "withdraw"), 200)).approvedBy, uid("supt1"));
    assert.equal((await approve(a.id)).status, 409);
    const events = await admin.query(`SELECT action, detail FROM audit_events
      WHERE resource_type IN ('athletic_official','athletic_official_assignment')
      AND resource_id IN ($1,$2) ORDER BY action`, [official.id, a.id]);
    assert.deepEqual(events.rows, ["approve", "record", "request", "withdraw"].map(action => ({ action, detail: null })));
    await assert.rejects(sql("supt1", approveSql, [a.id, uid("supt1")]),
      { constraint: "invalid_official_assignment_transition" });
  });

  it("checks certification, contest date and host staff conflicts at approval", async () => {
    const event = await contest();
    for (const [overrides, error] of [
      [{ activityScope: [randomUUID()] }, "official_activity_uncertified"],
      [{ certifiedTo: "2090-01-01" }, "official_certification_outside_period"],
      [{ certifiedFrom: "2099-01-01" }, "official_certification_outside_period"],
      [{ staffUserId: uid("t1") }, "official_staff_conflict"],
    ]) {
      const o = await record(overrides);
      await rejectsApproval((await request(event, o.id)).id, error);
    }
    const o = await record();
    await rejectsApproval((await request(await contest("2021-06-01"), o.id)).id, "official_contest_past");
    const a = await request(event, o.id);
    await ok(act("supt1", officials, o.id, "retire"), 200);
    await rejectsApproval(a.id, "official_retired");
    const midnight = await contest("2098-06-02", 1, 2);
    const localDay = await record({ certifiedFrom: "2098-06-01", certifiedTo: "2098-06-01" });
    await ok(approve((await request(midnight, localDay.id)).id), 200);
    const otherSchoolStaff = await record({ staffUserId: uid("p2") });
    await ok(approve((await request(event, otherSchoolStaff.id)).id), 200);
    const formerStaff = await record({ staffUserId: uid("t1") });
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [uid("t1")]);
    try {
      await ok(approve((await request(event, formerStaff.id)).id), 200);
    } finally {
      await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1", [uid("t1")]);
    }
  });

  it("clears nullable event text and preserves omitted fields", async () => {
    const path = `/api/events/${await contest()}`;
    const fields = { description: "Season opener", venue: "Gym" };
    await ok(as("p1")("PATCH", path, fields), 200);
    const updated = await ok(as("p1")("PATCH", path, { title: "Opening game" }), 200);
    assert.equal(updated.description, fields.description);
    assert.equal(updated.venue, fields.venue);
    const cleared = await ok(as("p1")("PATCH", path, { description: null, venue: null }), 200);
    assert.equal(cleared.description, "");
    assert.equal(cleared.venue, "");
  });

  it("serializes overlapping approvals and allows adjacent contests", async () => {
    const o = await record();
    const first = await request(await contest(), o.id);
    const second = await request(await contest("2098-06-01", 13, 15), o.id);
    const adjacent = await request(await contest("2098-06-01", 14, 16), o.id);
    const before = await request(await contest("2098-06-01", 10, 12), o.id);
    await assert.rejects(sql("supt1", approveSql, [first.id, uid("supt1")], { isolation: "REPEATABLE READ" }),
      { code: "25000" });
    const other = new pg.Client(db.appUrl);
    await other.connect();
    try {
      await admin.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      await admin.query("SELECT id FROM school_events WHERE id=$1", [first.contestId]);
      await runtime.query("BEGIN");
      await context("supt1");
      await runtime.query(approveSql, [first.id, uid("supt1")]);
      await other.query("BEGIN");
      await context("supt1b", {}, other);
      const attempt = other.query(approveSql, [second.id, uid("supt1b")])
        .then(() => null, e => e);
      const deadline = Date.now() + 5000;
      let blocked;
      while (!blocked && Date.now() < deadline) {
        const state = await admin.query("SELECT pg_blocking_pids($1) AS blockers", [other.processID]);
        blocked = state.rows[0].blockers.includes(runtime.processID);
        if (!blocked) await setTimeout(20);
      }
      await runtime.query("COMMIT");
      const error = await attempt;
      assert.ok(blocked);
      assert.equal(error?.constraint, "official_assignment_overlap");
      await assert.rejects(admin.query("UPDATE school_events SET starts_at=starts_at + interval '1 minute' WHERE id=$1",
        [first.contestId]), { code: "40001" });
    } finally {
      await admin.query("ROLLBACK");
      await runtime.query("ROLLBACK");
      await other.query("ROLLBACK");
      await other.end();
    }
    await rejectsApproval(second.id, "official_assignment_overlap", 409);
    await ok(approve(adjacent.id), 200);
    await ok(approve(before.id), 200);
    const reschedule = await as("p1")("PATCH", `/api/events/${first.contestId}`, { startsAt: "2098-06-01T12:01:00Z" });
    assert.equal(reschedule.status, 409, JSON.stringify(reschedule.body));
    await assert.rejects(admin.query("UPDATE school_events SET starts_at=starts_at + interval '1 minute' WHERE id=$1",
      [first.contestId]), { constraint: "official_contest_schedule_locked" });
    await ok(act("vp1", assignments, first.id, "withdraw"), 200);
    await ok(act("vp1", assignments, adjacent.id, "withdraw"), 200);
    await ok(approve(second.id), 200);
  });

  it("checks overlap across credential rows for the same registration or staff user", async () => {
    const event = await contest("2098-06-03");
    const first = await record({ staffUserId: uid("p2") });
    const recertified = await record({ registrationRef: first.registrationRef });
    const anotherAssociation = await record({ associationRef: "us-ca-cif", staffUserId: uid("p2") });
    await ok(approve((await request(event, first.id)).id), 200);
    for (const official of [recertified, anotherAssociation]) {
      await rejectsApproval((await request(event, official.id)).id, "official_assignment_overlap", 409);
    }
    const separate = await record({ registrationRef: first.registrationRef, associationRef: "us-ca-cif" });
    await ok(approve((await request(event, separate.id)).id), 200);
  });

  it("rejects cancelled assignments and releases the official's time", async () => {
    await ok(post("p1", `/api/schools/${ID.s1}/athletic-directors`, { userId: uid("p1") }), 201);
    const event = await contest();
    const { id: officialId } = await record();
    const pending = await request(event, officialId, "p1");
    const booked = await contest();
    await ok(approve((await request(booked, officialId, "p1")).id), 200);
    const other = await request(await contest(), officialId, "p1");
    await rejectsApproval(other.id, "official_assignment_overlap", 409);
    for (const id of [event, booked]) {
      await ok(as("p1")("PATCH", `/api/events/${id}`, { status: "cancelled" }), 200);
    }
    await ok(post("p1", assignments, { contestId: event, officialId, role: "referee" }), 404);
    await assert.rejects(insertAssignment("p1", event, officialId),
      { code: "23514", constraint: "official_contest_not_found" });
    await rejectsApproval(pending.id, "official_contest_not_found", 404);
    await ok(approve(other.id), 200);
  });

  it("limits accounts independently after session authentication", async () => {
    for (let i = 0; i < 30; i++) await ok(as("supt1b")("GET", officials), 200);
    assert.equal((await as("supt1b")("GET", officials)).status, 429);
    await ok(as("p2")("GET", officials), 200);
  });
});
