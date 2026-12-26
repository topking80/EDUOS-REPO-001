// Notification preferences, phone verification and due-work notices: each
// failed on every request (or for every recipient but the sender).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("notification routes", { skip }, () => {
  let db, idp, server, admin, runtime, remind, s = {};
  const as = name => client(server.base, s[name]);
  const one = async (sql, params) => (await admin.query(sql, params)).rows[0];
  const uid = name => USERS[name][0];
  const refused = async (names, method, path, body) => {
    for (const who of names) assert.equal((await as(who)(method, path, body)).status, 403, `${who} ${method} ${path}`);
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    // Twilio Verify answered inside the server process: every code is approved.
    const twilio = "data:text/javascript,const real=fetch;globalThis.fetch=(u,o)=>String(u).startsWith('https://verify.twilio.com/')?Promise.resolve(Response.json({status:'approved'})):real(u,o)";
    const env = baseEnv({ NODE_OPTIONS: `--import "${twilio}"`, TWILIO_ACCOUNT_SID: "AC0", TWILIO_AUTH_TOKEN: "t", TWILIO_VERIFY_SERVICE_SID: "VA0", OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, WEBHOOK_SIGNING_KEY: "w".repeat(40) });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "t1", "pa", "pb"]) s[name] = await login(server.base, idp, name, { email_verified: true });
    runtime = new pg.Pool({ connectionString: db.appUrl, max: 1 }); // one connection, so a leaked setting would show
    // The module reads its configuration when it loads.
    Object.assign(process.env, env, { NODE_OPTIONS: "", DATABASE_URL: db.appUrl });
    const { runSchoolOperationsReminders } = await import("../../src/school-operations-notification-routes.js");
    remind = async () => (await runSchoolOperationsReminders({ db: runtime })).created;
  });
  after(async () => { await runtime?.end(); await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("due-work notices go once, in app, to the school's leads, and only a lead dispatches them", async () => {
    await admin.query(`INSERT INTO school_service_work(district_id,school_id,domain,kind,summary,created_by,due_at)
      VALUES($1,$2,'health_office','visit','PRIVATE summary',$3,now()-interval '1 hour')`, [ID.d1, ID.s1, uid("p1")]);
    const path = "/api/school-operations/notifications/dispatch-due";
    await refused(["t1", "pa"], "POST", path, {});
    assert.equal((await as("p2")("POST", path, {})).body.data.checked, 0, "another school sees none of it");
    const first = await as("p1")("POST", path, {});
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data.created, 2, "principal and vice principal");
    assert.equal((await as("p1")("POST", path, {})).body.data.created, 0, "not twice");
    const bodies = (await admin.query("SELECT title,body FROM notification_outbox WHERE kind='school_operations'")).rows;
    assert.ok(!JSON.stringify(bodies).includes("PRIVATE"), "no work detail in the notice");
  });

  const work = async (due, { school = ID.s1, district = ID.d1, by = "p1", to = null, status = "open", escalated = null } = {}) => (await one(`INSERT INTO school_service_work
      (district_id,school_id,domain,kind,summary,created_by,due_at,assigned_to,status,escalation_level,escalated_at)
    VALUES($1,$2,'health_office','visit','PRIVATE summary',$3,now()+$4::interval,$5,$6,CASE WHEN $7::text IS NULL THEN 0 ELSE 1 END,now()+$7::interval) RETURNING id`,
    [district, school, uid(by), due, to && uid(to), status, escalated])).id;
  const told = async id => (await admin.query("SELECT recipient_user_id AS u,title FROM notification_outbox WHERE ref_type='school_service_work' AND ref_id=$1 AND channel='in_app' ORDER BY 1,2", [id])).rows
    .map(x => `${Object.keys(USERS).find(n => uid(n) === x.u)}: ${x.title}`).sort();
  const turn = (who, change) => as(who)("PUT", "/api/school-operations/notification-preferences",
    { in_app_enabled: true, due_soon_enabled: true, overdue_enabled: true, escalation_enabled: true, ...change });

  it("a leader's dispatch leaves out a colleague who turned the reminder off", async () => {
    assert.equal((await turn("vp1", { overdue_enabled: false })).status, 200);
    const late = await work("-1 hour"), soon = await work("2 hours");
    const sent = await as("p1")("POST", "/api/school-operations/notifications/dispatch-due", {});
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.deepEqual(await told(late), ["p1: School task overdue"]);
    assert.deepEqual(await told(soon), ["p1: School task due soon", "vp1: School task due soon"], "only the kind they turned off");
    const trail = await one("SELECT actor_user_id AS u FROM audit_events WHERE resource_type='school_operations_notifications' ORDER BY occurred_at DESC LIMIT 1");
    assert.equal(trail.u, uid("p1"), "the dispatch is still recorded as the leader's");
    assert.equal((await turn("vp1", {})).status, 200);
  });

  it("the API's own run reminds each school's leads or the assigned person, once, and honors what they turned off", async () => {
    await admin.query("DELETE FROM school_service_work"); await admin.query("DELETE FROM notification_outbox");
    assert.equal((await turn("p2", { in_app_enabled: false })).status, 200);
    const mine = await work("-1 hour"), assigned = await work("3 hours", { to: "t1" }), off = await work("-1 hour", { school: ID.s2, by: "p2" });
    const escalated = await work("-30 days", { to: "t1", escalated: "-1 hour" });
    const quiet = [await work("-8 days"), await work("2 days"), await work("-1 hour", { status: "completed" }),
      await work("-1 hour", { school: ID.sd2, district: ID.d2, by: "supt2" })];
    assert.equal(await remind(), 4);
    assert.deepEqual(await told(mine), ["p1: School task overdue", "vp1: School task overdue"]);
    assert.deepEqual(await told(assigned), ["t1: School task due soon"], "the person it is assigned to, not the leads");
    assert.deepEqual(await told(escalated), ["t1: School operations escalation"], "old work, escalated today");
    assert.deepEqual(await told(off), [], "the other school's principal turned reminders off");
    for (const id of quiet) assert.deepEqual(await told(id), [], "a week-old backlog, not due yet, finished, or a school with no lead");
    assert.equal(await remind(), 0, "a second run repeats nothing");
    assert.equal((await runtime.query("SELECT coalesce(current_setting('app.user_id',true),'')||coalesce(current_setting('app.role',true),'') AS left")).rows[0].left, "", "no role or person stays on the connection");
  });

  it("notification preferences are a person's own, and SMS needs a verified phone", async () => {
    const path = "/api/me/notification-preferences";
    assert.equal((await as("pa")("PUT", path, { emailEnabled: "yes" })).status, 400);
    assert.equal((await as("pa")("PUT", path, { userId: uid("pb"), emailEnabled: true })).status, 400);
    assert.equal((await as("pa")("PUT", path, { smsEnabled: true })).status, 409);
    assert.equal((await as("pa")("PUT", path, { emailEnabled: true })).status, 200);
    assert.equal((await as("pa")("GET", path)).body.data.emailEnabled, true);
    assert.equal((await as("pb")("GET", path)).body.data.emailEnabled, false, "another family's is untouched");
    const checked = await as("pa")("POST", "/api/me/phone-verification/check", { phoneE164: "+15555550123", code: "123456" });
    assert.equal(checked.status, 200, JSON.stringify(checked.body));
    assert.equal((await as("pa")("PUT", path, { smsEnabled: true })).status, 200, "SMS once the phone is verified");
    const trail = (await admin.query("SELECT action,detail FROM audit_events WHERE resource_type='notification_preference' AND actor_user_id=$1", [uid("pa")])).rows;
    assert.equal(trail.length, 3);
    assert.ok(!JSON.stringify(trail).includes("5555550123"), "only the last four digits are logged");
  });
});
