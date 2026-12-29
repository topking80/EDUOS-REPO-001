// db/202, against real PostgreSQL as the runtime role:
//  - a family thread about a learner is open to a parent only while they may
//    see that learner: a parent whose link ended doesn't read, write or hear;
//  - how far a custody restriction reaches beyond History, the Health Office
//    and pick-up is the district's choice (off by default), the minimum for
//    every school; a school may extend it for itself, never less: the rest of
//    the parent app, and emergency notices.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("custody restriction reach and family threads", { skip }, () => {
  let db, idp, server, admin; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = r => r.body?.error;
  const notes = async (user, kind, since) => (await admin.query(
    "SELECT title FROM notification_outbox WHERE recipient_user_id=$1 AND kind=$2 AND created_at>=$3 AND channel='in_app'", [user, kind, since])).rows.map(r => r.title);
  // What the parent app shows a parent about Alice.
  const sees = async who => ({
    children: ok(await as(who)("GET", "/api/family/children")).map(k => k.id).includes(ID.alice),
    summary: (await as(who)("GET", `/api/family/children/${ID.alice}/summary`)).status,
    attendance: (await as(who)("GET", `/api/learning/attendance?studentId=${ID.alice}`)).status,
    thread: (await as(who)("GET", `/api/comms/threads/${thread}`)).status });
  let thread;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await admin.query("INSERT INTO teacher_student_rosters(district_id,school_id,teacher_user_id,student_id,created_by) VALUES ($1,$2,$3,$4,$5)", [ID.d1, ID.s1, USERS.t1[0], ID.alice, USERS.p1[0]]);
    await admin.query("UPDATE memberships SET is_default = (role = 'parent') WHERE user_id=$1", [USERS.tp[0]]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "p1", "t1", "pa", "tp"]) s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n][2] });
    thread = ok(await as("t1")("POST", "/api/comms/threads", { kind: "family", subject: "Alice this week", studentId: ID.alice,
      participantIds: [USERS.pa[0], USERS.tp[0]], body: "Hello both" }), 201).id;
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a parent whose link ended no longer reads, writes or hears about the family thread; restoring the link restores it", async () => {
    ok(await as("p1")("POST", `/api/students/${ID.alice}/guardians/${USERS.pa[0]}/disable`, { reason: "Court order on file" }));
    const since = new Date();
    ok(await as("t1")("POST", `/api/comms/threads/${thread}/messages`, { body: "Field trip bus leaves at 3pm" }), 201);
    assert.equal((await as("pa")("GET", `/api/comms/threads/${thread}`)).status, 404);
    assert.equal((await as("pa")("POST", `/api/comms/threads/${thread}/messages`, { body: "I'll be there" })).status, 404);
    assert.ok(!ok(await as("pa")("GET", "/api/comms/threads")).some(t => t.id === thread));
    assert.deepEqual(await notes(USERS.pa[0], "message", since), [], "no notice of the reply");
    assert.ok((await notes(USERS.tp[0], "message", since)).length >= 1, "the other parent still hears");
    assert.ok(ok(await as("tp")("GET", `/api/comms/threads/${thread}`)).messages.some(m => m.body === "Field trip bus leaves at 3pm"));
    ok(await as("p1")("POST", `/api/students/${ID.alice}/guardians/${USERS.pa[0]}/enable`, { reason: "Order lifted" }));
    assert.equal((await as("pa")("GET", `/api/comms/threads/${thread}`)).status, 200);
  });

  it("by default a custody restriction stops at History, the health office and pick-up; the office is told what it covers", async () => {
    const r = ok(await as("p1")("POST", `/api/students/${ID.alice}/custody-restrictions`, { userId: USERS.pa[0], kind: "court_order", basis: "Court order on file, case 77" }), 201);
    // Pick-up is covered only where db/200 (SEC-07A) is installed; never claimed before.
    const pickup = (await admin.query("SELECT to_regprocedure('eduos_pickup_family(uuid)') IS NOT NULL AS ok")).rows[0].ok;
    assert.deepEqual(r.covers, { studentHistory: true, timeCapsules: true, healthOffice: true, pickup, parentApp: false, safetyAlerts: false });
    assert.deepEqual(await sees("pa"), { children: true, summary: 200, attendance: 200, thread: 200 });
    const scope = ok(await as("p1")("GET", "/api/custody-scope"));
    assert.deepEqual([scope.district.parentApp, scope.district.safetyAlerts, scope.school.parentApp, scope.effective.parentApp], [false, false, null, false]);
  });

  it("only the superintendent sets the district's choice; only that school's leaders (or the superintendent) extend it", async () => {
    assert.equal((await as("p1")("PUT", "/api/custody-scope", { level: "district", parentApp: true, safetyAlerts: true })).status, 403);
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("PUT", "/api/custody-scope", { level: "school", parentApp: true })).status, 403, who);
    assert.equal(err(await as("supt1")("PUT", "/api/custody-scope", { level: "district", parentApp: true })), "district_choice_required");
    assert.equal(err(await as("supt1")("PUT", "/api/custody-scope", { level: "school", schoolId: "00000000-0000-4000-8000-000000000000", parentApp: true })), "school_not_found");
    // Nothing reached the table directly.
    await assert.rejects(admin.query("SET ROLE " + db.names.app + "; SELECT * FROM custody_scope_settings").finally(() => admin.query("RESET ROLE")), /permission denied/);
  });

  it("when the district extends it to the parent app, the child disappears from that guardian's family views, and only theirs", async () => {
    ok(await as("supt1")("PUT", "/api/custody-scope", { level: "district", parentApp: true, safetyAlerts: false }));
    assert.deepEqual(await sees("pa"), { children: false, summary: 404, attendance: 403, thread: 404 });
    assert.deepEqual(await sees("tp"), { children: true, summary: 200, attendance: 200, thread: 200 }, "the other parent is unaffected");
    const since = new Date();
    ok(await as("t1")("POST", `/api/comms/threads/${thread}/messages`, { body: "Reminder: picture day" }), 201);
    assert.deepEqual(await notes(USERS.pa[0], "message", since), []);
    // The district's choice is the minimum: a school can't set less.
    assert.equal(err(await as("p1")("PUT", "/api/custody-scope", { level: "school", parentApp: false, safetyAlerts: null })), "schools_can_only_add");
    assert.equal(err(await as("supt1")("PUT", "/api/custody-scope", { level: "school", schoolId: ID.s1, parentApp: false })), "schools_can_only_add");
    await assert.rejects(admin.query("INSERT INTO custody_scope_settings(district_id,school_id,parent_app,updated_by) VALUES ($1,$2,false,$3)", [ID.d1, ID.s1, USERS.p1[0]]), /check constraint/);
    assert.equal((await sees("pa")).children, false);
    // With the district off, a school may still go further for itself, and back to following the district.
    ok(await as("supt1")("PUT", "/api/custody-scope", { level: "district", parentApp: false, safetyAlerts: false }));
    assert.equal((await sees("pa")).children, true);
    const mine = ok(await as("p1")("PUT", "/api/custody-scope", { level: "school", parentApp: true, safetyAlerts: null }));
    assert.deepEqual([mine.effective.parentApp, mine.effective.safetyAlerts], [true, false]);
    assert.equal((await sees("pa")).children, false, "this school extends it");
    ok(await as("p1")("PUT", "/api/custody-scope", { level: "school", parentApp: null, safetyAlerts: null }));
    assert.equal((await sees("pa")).children, true, "following the district again");
    const audit = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='custody_scope' ORDER BY occurred_at")).rows.map(r => r.detail);
    assert.deepEqual(audit, ["level=district;parent_app=true;safety_alerts=false", "level=district;parent_app=false;safety_alerts=false",
      "level=school;parent_app=true;safety_alerts=district", "level=school;parent_app=district;safety_alerts=district"]);
  });

  it("APP-02: extended to the parent app, the restriction also covers family messages, class notices, events, club consent and history submissions", async () => {
    ok(await as("p1")("POST", "/api/activities", { kind: "club", title: "Chess Club", status: "published" }), 201);
    const clubId = (await admin.query("SELECT id FROM school_activities WHERE title='Chess Club'")).rows[0].id;
    for (const n of ["pu", "tp"]) s[n] ||= await login(server.base, idp, n, { email_verified: true, email: USERS[n][2] });
    const membership = ok(await as("pu")("POST", `/api/activities/${clubId}/join`), 201);
    const old = ok(await as("t1")("POST", "/api/family/messages", { studentId: ID.alice, recipientUserId: USERS.pa[0], body: "Before the choice" }), 201);
    assert.ok(old);
    ok(await as("supt1")("PUT", "/api/custody-scope", { level: "district", parentApp: true, safetyAlerts: false }));
    const mine = async who => (await as(who)("GET", "/api/family/messages")).body.data.map(m => m.body);
    assert.deepEqual(await mine("pa"), [], "no earlier message about the child");
    assert.equal((await as("pa")("GET", `/api/family/messages?studentId=${ID.alice}`)).status, 404);
    assert.equal((await as("t1")("POST", "/api/family/messages", { studentId: ID.alice, recipientUserId: USERS.pa[0], body: "New" })).status, 403);
    const contacts = ok(await as("t1")("GET", `/api/family/contacts?studentId=${ID.alice}`)).map(x => x.id);
    assert.ok(!contacts.includes(USERS.pa[0]) && contacts.includes(USERS.tp[0]));

    const since = new Date();
    ok(await as("t1")("POST", "/api/comms/announcements", { scope: "class", title: "Fractions Monday", body: "Bring a ruler.", audience: ["parent"] }), 201);
    assert.deepEqual(await notes(USERS.pa[0], "announcement", since), []);
    assert.equal((await notes(USERS.tp[0], "announcement", since)).length, 1, "the other parent still hears");

    ok(await as("t1")("POST", "/api/attendance", { studentId: ID.alice, eventDate: new Date(Date.now() - 864e5).toISOString().slice(0, 10), status: "present" }), 201);
    const seen = async who => ok(await as(who)("GET", "/api/flow-events")).filter(e => e.event_type === "attendance.recorded").length;
    assert.equal(await seen("pa"), 0);
    assert.ok(await seen("tp") >= 1);

    assert.equal((await as("pa")("POST", `/api/activity-memberships/${membership.id}/consent`, { decision: "declined" })).status, 404);
    ok(await as("tp")("POST", `/api/activity-memberships/${membership.id}/consent`, { decision: "active" }));

    // History is always covered by a restriction, whatever the parent app choice says.
    ok(await as("supt1")("PUT", "/api/custody-scope", { level: "district", parentApp: false, safetyAlerts: false }));
    const entry = { title: "A day", body: "Note", occurredAt: new Date().toISOString() };
    assert.equal((await as("pa")("POST", `/api/family/children/${ID.alice}/history-contributions`, entry)).status, 404);
    assert.equal((await as("pa")("GET", `/api/family/children/${ID.alice}/history-contributions`)).status, 404);
    ok(await as("tp")("POST", `/api/family/children/${ID.alice}/history-contributions`, entry), 201);
  });

  it("emergency notices leave out the restricted guardian only where the choice says so", async () => {
    const run = async () => {
      const since = new Date();
      const inc = ok(await as("p1")("POST", "/api/safety/incidents", { kind: "lockdown", isDrill: true }), 201);
      ok(await as("p1")("POST", `/api/safety/incidents/${inc.id}/confirm`, { kind: "lockdown", isDrill: true }));
      const got = { pa: (await notes(USERS.pa[0], "safety", since)).length > 0, tp: (await notes(USERS.tp[0], "safety", since)).length > 0 };
      await admin.query("UPDATE safety_incidents SET status='closed', closed_at=now() WHERE id=$1", [inc.id]);
      return got;
    };
    assert.deepEqual(await run(), { pa: true, tp: true }, "off: every guardian hears");
    ok(await as("p1")("PUT", "/api/custody-scope", { level: "school", parentApp: null, safetyAlerts: true }));
    assert.deepEqual(await run(), { pa: false, tp: true }, "the school goes further for itself");
    ok(await as("p1")("PUT", "/api/custody-scope", { level: "school", parentApp: null, safetyAlerts: null }));
    ok(await as("supt1")("PUT", "/api/custody-scope", { level: "district", parentApp: false, safetyAlerts: true }));
    assert.deepEqual(await run(), { pa: false, tp: true }, "the district's choice holds at every school");
    assert.equal(err(await as("p1")("PUT", "/api/custody-scope", { level: "school", safetyAlerts: false })), "schools_can_only_add");
  });
});
