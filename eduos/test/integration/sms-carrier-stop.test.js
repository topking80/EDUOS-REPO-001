// B8 gap 1: a parent who replies STOP to an EduOS text is opted out at the
// carrier, and Twilio refuses later sends with error 21610. The dispatcher then
// turns that parent's SMS off (keeping the consent date as history) and audits
// it with IDs only, so later notices aren't sent and the app shows SMS as off.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const PHONE = "+14155550101", NEW_PHONE = "+14155550102", CONSENTED = "2026-01-05T12:00:00Z";

describe("SMS carrier STOP", { skip }, () => {
  let db, admin, ownerPool, dispatchPending, createTwilioSmsAdapter;
  const parent = USERS.pa[0];
  let sends = [], reply = () => ({ status: 400, providerCode: 21610 });
  // A stand-in Twilio client: records each send, then answers as `reply` says.
  const twilio = () => createTwilioSmsAdapter({ async sendSms(phone) {
    sends.push(phone);
    const answer = await reply(phone);
    const e = new Error("private"); e.status = answer.status; e.providerCode = answer.providerCode; throw e;
  } });
  const dispatch = () => dispatchPending({ db: ownerPool, log: () => {}, adapters: ch => ch === "sms" ? twilio() : { name: "off", async send() { return { status: "skipped" }; } } });
  const queue = async () => (await admin.query(`INSERT INTO notification_outbox(district_id,recipient_user_id,channel,kind,title,status)
      VALUES($1,$2,'sms','message','You have a new EduOS notification. Open the EduOS app to read it.','pending') RETURNING id`, [ID.d1, parent])).rows[0].id;
  const outcome = async id => (await admin.query("SELECT status, last_error FROM notification_outbox WHERE id=$1", [id])).rows[0];
  const prefs = async () => (await admin.query(`SELECT sms_notifications_enabled AS on, sms_notifications_consented_at AS consented, phone_e164 AS phone
      FROM user_preferences WHERE user_id=$1 AND district_id=$2`, [parent, ID.d1])).rows[0];
  const audits = async () => (await admin.query(`SELECT actor_user_id, actor_role, resource_id, detail FROM audit_events
      WHERE action='notification.preference.carrier_opt_out' ORDER BY occurred_at`)).rows;

  before(async () => {
    db = await createDatabase();
    const env = baseEnv({ OIDC_ISSUER: "https://idp.example.test", EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, "https://idp.example.test");
    admin = new pg.Client(db.adminUrl); await admin.connect();
    Object.assign(process.env, { ...env, DATABASE_URL: db.ownerUrl });
    ({ dispatchPending } = await import("../../src/notify-dispatch.js"));
    ({ createTwilioSmsAdapter } = await import("../../src/notify-twilio.js"));
    ownerPool = new pg.Pool({ connectionString: db.ownerUrl, max: 2 });
  });
  // Every test starts with Parent A opted in on a verified phone and nothing queued.
  const optIn = () => admin.query(`INSERT INTO user_preferences(user_id,district_id,phone_e164,phone_verified_at,sms_notifications_enabled,sms_notifications_consented_at)
      VALUES($1,$2,$3,$4,true,$4)`, [parent, ID.d1, PHONE, CONSENTED]);
  afterEach(async () => {
    await admin.query("DELETE FROM notification_outbox WHERE recipient_user_id=$1", [parent]);
    await admin.query("DELETE FROM user_preferences WHERE user_id=$1", [parent]);
    sends = []; reply = () => ({ status: 400, providerCode: 21610 });
  });
  after(async () => { await ownerPool?.end(); await admin?.end(); await db?.drop(); });

  it("a STOP turns SMS off, keeps the consent date, audits IDs only, and the next notice isn't sent", async () => {
    await optIn();
    const first = await queue();
    await dispatch();
    assert.deepEqual(sends, [PHONE]);
    assert.deepEqual(await outcome(first), { status: "failed", last_error: "recipient opted out at the carrier (STOP)" });
    const p = await prefs();
    assert.equal(p.on, false);
    assert.equal(p.consented.toISOString(), new Date(CONSENTED).toISOString());
    assert.equal(p.phone, PHONE, "the verified phone stays, so the parent can turn SMS back on after texting START");
    const rows = await audits();
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].actor_user_id, rows[0].actor_role, rows[0].resource_id], [parent, "parent", parent]);
    assert.deepEqual(JSON.parse(rows[0].detail), { smsEnabled: false, notificationId: first });
    assert.ok(!rows[0].detail.includes(PHONE.slice(2)), "no phone number in the audit");

    const next = await queue();
    sends = [];
    await dispatch();
    assert.deepEqual(sends, [], "no send after the STOP");
    assert.deepEqual(await outcome(next), { status: "skipped", last_error: "recipient has not opted in to SMS notifications" });
    assert.equal((await audits()).length, 1, "nothing more to audit");
  });

  it("a STOP for an old number doesn't turn off SMS for the number the parent just verified", async () => {
    await optIn();
    const before = (await audits()).length;
    // The parent verifies a new phone while the text to the old one is in flight.
    reply = async () => {
      await admin.query("UPDATE user_preferences SET phone_e164=$3, phone_verified_at=now() WHERE user_id=$1 AND district_id=$2", [parent, ID.d1, NEW_PHONE]);
      return { status: 400, providerCode: 21610 };
    };
    const id = await queue();
    await dispatch();
    assert.equal((await outcome(id)).status, "failed");
    assert.deepEqual([(await prefs()).on, (await prefs()).phone], [true, NEW_PHONE]);
    assert.equal((await audits()).length, before);
  });

  it("other Twilio rejections leave consent alone", async () => {
    await optIn();
    const before = (await audits()).length;
    reply = () => ({ status: 400, providerCode: 21211 });
    const id = await queue();
    await dispatch();
    assert.equal((await outcome(id)).status, "failed");
    assert.equal((await prefs()).on, true);
    assert.equal((await audits()).length, before);
  });
});
