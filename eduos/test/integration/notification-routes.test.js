// Notification preferences, phone verification and due-work notices: each
// failed on every request (or for every recipient but the sender).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("notification routes", { skip }, () => {
  let db, idp, server, admin, s = {};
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
    for (const name of ["p1", "p2", "t1", "pa", "pb"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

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
