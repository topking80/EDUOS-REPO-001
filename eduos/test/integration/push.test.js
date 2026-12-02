// db/214: push notifications against real PostgreSQL as the runtime role.
// A person registers the phone they're signed in on and unregisters it at
// sign-out; a token moves with the phone (no double delivery, nobody gets
// another person's notices); the runtime role can't read tokens; the
// dispatcher sends only to active phones of an active member, through the
// relay, and turns off phones Apple or Google say are gone.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";
import { createRelayHandler, parseRelayKeys } from "../../src/push-relay.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const INSTALL_A = "install-aaaaaaaaaaaaaaaa", INSTALL_B = "install-bbbbbbbbbbbbbbbb", INSTALL_T = "install-tttttttttttttttt";
const TOKEN = "fcm-token-0000000000000000000001", TOKEN2 = "apns-token-00000000000000000000002", DEAD = "fcm-token-dead00000000000000000003";

describe("push notifications", { skip }, () => {
  let db, idp, server, admin, relay, relayUrl, env; const s = {}; const delivered = [];
  const as = name => client(server.base, s[name]);
  const device = (platform, token) => ({ platform, token, appId: "org.eduos.app" });
  const rowsFor = async user => (await admin.query("SELECT install_id, token, active, inactive_reason FROM push_devices WHERE user_id=$1 ORDER BY install_id", [user])).rows;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    // A relay with stand-in Apple and Google senders that record what they'd send.
    const fake = { send: async d => { delivered.push(d.token); return d.token === DEAD ? { status: "dead", code: "UNREGISTERED" } : { status: "accepted", code: "ok" }; } };
    relay = http.createServer(createRelayHandler({ keys: parseRelayKeys(`d1:${"k".repeat(40)}`), senders: { apns: fake, fcm: fake }, appIds: ["org.eduos.app"], log: {} }));
    await new Promise(r => relay.listen(0, "127.0.0.1", r));
    relayUrl = `http://127.0.0.1:${relay.address().port}`;
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, NOTIFY_PUSH_ADAPTER: "relay", PUSH_RELAY_URL: relayUrl, PUSH_RELAY_KEY: "k".repeat(40) });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["pa", "pb", "t1"]) s[n] = await login(server.base, idp, n, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await new Promise(r => relay?.close(r)); await db?.drop(); });

  it("a parent registers their phone; bad input is refused; the list never shows a token", async () => {
    for (const bad of [{ ...device("android", TOKEN), appId: "com.other.app" }, device("windows", TOKEN), device("android", "short"), { ...device("android", TOKEN), environment: "beta" }])
      assert.equal((await as("pa")("PUT", `/api/push/devices/${INSTALL_A}`, bad)).status, 400, JSON.stringify(bad));
    assert.equal((await as("pa")("PUT", "/api/push/devices/short", device("android", TOKEN))).status, 400);
    const r = await as("pa")("PUT", `/api/push/devices/${INSTALL_A}`, device("android", TOKEN));
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.data, { registered: true, enabled: true });
    const list = await as("pa")("GET", "/api/push/devices");
    assert.equal(list.body.data.enabled, true);
    assert.deepEqual(list.body.data.devices.map(d => [d.installId, d.platform, d.active]), [[INSTALL_A, "android", true]]);
    assert.ok(!JSON.stringify(list.body).includes(TOKEN));
    assert.ok((await admin.query("SELECT 1 FROM audit_events WHERE resource_type='push_device' AND actor_user_id=$1 AND detail NOT LIKE '%token%'", [USERS.pa[0]])).rowCount);
  });

  it("the runtime role can't read or write the table; only the definers can", async () => {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await assert.rejects(app.query("SELECT token FROM push_devices"), /permission denied/);
      await assert.rejects(app.query("UPDATE push_devices SET token='x'"), /permission denied/);
      // Without a session context the definer refuses.
      await assert.rejects(app.query("SELECT eduos_push_register($1,'org.eduos.app','android','production',$2)", [INSTALL_T, TOKEN2]), /session_required/);
    } finally { await app.end(); }
  });

  it("a token moves with the phone: the old person's row stops, so nobody gets another's notices", async () => {
    // Bob signs in on the phone Parent A used: same token, new install.
    ok(await as("pb")("PUT", `/api/push/devices/${INSTALL_B}`, device("android", TOKEN)));
    assert.deepEqual((await rowsFor(USERS.pa[0])).map(r => [r.active, r.inactive_reason]), [[false, "superseded"]]);
    assert.deepEqual((await rowsFor(USERS.pb[0])).map(r => r.active), [true]);
    // Parent A on a new phone; registering again refreshes the same row.
    ok(await as("pa")("PUT", `/api/push/devices/${INSTALL_A}`, device("ios", TOKEN2)));
    ok(await as("pa")("PUT", `/api/push/devices/${INSTALL_A}`, device("ios", TOKEN2)));
    assert.deepEqual((await rowsFor(USERS.pa[0])).map(r => [r.install_id, r.active]), [[INSTALL_A, true]]);
  });

  const ok = r => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.data; };
  let dispatchPending, ownerPool;
  const queue = async user => (await admin.query(`INSERT INTO notification_outbox(district_id,recipient_user_id,channel,kind,title,status)
      VALUES($1,$2,'push','message','You have a new EduOS notification. Open the EduOS app to read it.','pending') RETURNING id`, [ID.d1, user])).rows[0].id;
  const outcome = async id => (await admin.query("SELECT status, last_error FROM notification_outbox WHERE id=$1", [id])).rows[0];

  it("the dispatcher sends through the relay to the person's active phones only", async () => {
    Object.assign(process.env, { ...env, DATABASE_URL: db.ownerUrl });
    ({ dispatchPending } = await import("../../src/notify-dispatch.js"));
    ownerPool = new pg.Pool({ connectionString: db.ownerUrl, max: 2 });
    await admin.query("UPDATE notification_outbox SET status='skipped' WHERE status='pending'");
    const forA = await queue(USERS.pa[0]), forB = await queue(USERS.pb[0]), forT = await queue(USERS.t1[0]);
    delivered.length = 0;
    await dispatchPending({ db: ownerPool, log: () => {} });
    assert.deepEqual(delivered.sort(), [TOKEN, TOKEN2].sort(), "Parent A's new phone and Bob's; never A's old row");
    assert.equal((await outcome(forA)).status, "accepted");
    assert.deepEqual([(await outcome(forT)).status, (await outcome(forT)).last_error], ["skipped", "no phone registered for push"]);
    assert.equal((await outcome(forB)).status, "accepted");
  });

  it("a phone Apple or Google says is gone is turned off; sign-out and a disabled account stop pushes", async () => {
    ok(await as("t1")("PUT", `/api/push/devices/${INSTALL_T}`, device("android", DEAD)));
    const forT = await queue(USERS.t1[0]);
    await dispatchPending({ db: ownerPool, log: () => {} });
    assert.equal((await outcome(forT)).status, "failed");
    assert.deepEqual((await rowsFor(USERS.t1[0])).map(r => [r.active, r.inactive_reason]), [[false, "provider_unregistered"]]);
    // Bob signs out on his phone, which he also registered while in another district: both stop.
    await admin.query(`INSERT INTO push_devices(district_id,user_id,install_id,app_id,platform,provider,token)
      VALUES($1,$2,$3,'org.eduos.app','android','fcm','fcm-token-other0000000000000000004'),
            ($1,$4,$3,'org.eduos.app','android','fcm','fcm-token-other0000000000000000005')`, [ID.d2, USERS.pb[0], INSTALL_B, USERS.pa[0]]);
    assert.deepEqual(ok(await as("pb")("DELETE", `/api/push/devices/${INSTALL_B}`)), { unregistered: true });
    assert.deepEqual((await rowsFor(USERS.pb[0])).map(r => [r.active, r.inactive_reason]), [[false, "signed_out"], [false, "signed_out"]]);
    // Someone else's row with the same install id is untouched.
    assert.deepEqual((await rowsFor(USERS.pa[0])).filter(r => r.install_id === INSTALL_B).map(r => r.active), [true]);
    // Parent A's account is disabled.
    await admin.query("UPDATE users SET status='disabled' WHERE id=$1", [USERS.pa[0]]);
    delivered.length = 0;
    const forA = await queue(USERS.pa[0]), forB = await queue(USERS.pb[0]);
    await dispatchPending({ db: ownerPool, log: () => {} });
    assert.deepEqual(delivered, []);
    assert.equal((await outcome(forA)).status, "skipped");
    assert.equal((await outcome(forB)).status, "skipped");
    await admin.query("UPDATE users SET status='active' WHERE id=$1", [USERS.pa[0]]);
    await ownerPool.end();
  });
});
