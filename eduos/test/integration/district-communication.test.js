// SAFE-06 slice 2: school extensions, peer notices, weather lifecycle and district calendar notices.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 16 superuser URL to run";
const rejects = async (c, sql, params = []) => {
  await c.query("SAVEPOINT safe06_guard");
  let rejected = false;
  try { await c.query(sql, params); } catch { rejected = true; }
  await c.query("ROLLBACK TO SAVEPOINT safe06_guard");
  assert.equal(rejected, true, "guard allowed the write");
  await c.query("RELEASE SAVEPOINT safe06_guard");
};
describe("SAFE-06 slice 2 against PostgreSQL runtime role", { skip }, () => {
  let db, idp, server, sessions = {}, today;
  let peerNoticeId;
  const as = name => client(server.base, sessions[name]);
  const expiry = (ms = 3600000) => new Date(Date.now() + ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const isoDate = n => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const runtime = async (name, fn, scopeSchool) => {
    const c = new pg.Client(db.appUrl); await c.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.district_id',$1,true),set_config('app.school_id',$2,true),set_config('app.role',$3,true),set_config('app.user_id',$4,true),set_config('app.membership_role',$5,true)",
        [name === "supt2" ? ID.d2 : ID.d1, scopeSchool ?? (name === "p2" ? ID.s2 : name === "supt1" || name === "supt2" ? "" : ID.s1), name === "supt1" || name === "supt2" ? "superintendent" : name === "pa" ? "parent" : name === "pu" ? "pupil" : name === "t1" ? "teacher" : "principal", USERS[name][0], name === "vp1" ? "vice_principal" : ""]);
      await fn(c);
    } finally { await c.query("ROLLBACK").catch(() => {}); await c.end(); }
  };
  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer); server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "vp1", "p1", "p2", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    const owner = new pg.Client(db.adminUrl); await owner.connect(); await owner.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]); today = (await owner.query("SELECT eduos_school_today($1)::text AS d", [ID.s1])).rows[0].d; await owner.end();
  });
  after(async () => { await server?.stop(); await idp?.close(); await db?.drop(); });

  it("requires weather expiry in range and hides it after expiry", async () => {
    const start = (body) => as("supt1")("POST", "/api/district-alerts", body);
    for (const exp of [undefined, "2020-01-01T00:00:00Z", new Date(Date.now() + 8 * 86400000).toISOString()]) {
      const body = { code: "weather", isDrill: false, ...(exp === undefined ? {} : { expiresAt: exp }) };
      assert.equal((await start(body)).status, 400);
    }
    assert.equal((await start({ code: "intruder", isDrill: false, expiresAt: expiry() })).status, 400);
    const created = await start({ code: "weather", isDrill: false, schoolIds: [ID.s1], expiresAt: expiry(3000) }); assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal((await as("p1")("GET", "/api/district-alerts")).body.data.alerts.length, 1, "shown until it expires");
    await new Promise(resolve => setTimeout(resolve, 3200));
    assert.equal((await as("p1")("GET", "/api/district-alerts")).body.data.alerts.length, 0);
    await runtime("supt1", async c => {
      await rejects(c, "SELECT eduos_district_alert_start('weather',false,NULL,NULL)");
      await rejects(c, "SELECT eduos_district_alert_start('weather',false,NULL,$1::timestamptz)", [new Date(Date.now() - 60000).toISOString()]);
      await rejects(c, "SELECT eduos_district_alert_start('weather',false,NULL,$1::timestamptz)", [new Date(Date.now() + 8 * 86400000).toISOString()]);
      await rejects(c, "SELECT eduos_district_alert_start('intruder',false,NULL,$1::timestamptz)", [expiry()]);
      await rejects(c, "INSERT INTO district_safety_alerts(district_id,message_code,is_drill,all_schools,started_by) VALUES($1,'weather',false,true,$2)", [ID.d1, USERS.supt1[0]]);
      await rejects(c, "SELECT eduos_district_calendar_notice_create('in_service',$1,$1,ARRAY[$2]::uuid[])", [isoDate(-1), ID.s1]);
    });
  });

  it("adds and retires school messages, while school notices stay at selected peer schools", async () => {
    const made = await as("p1")("POST", "/api/school-safety-messages", { code: "water_service", label: "Water service notice" }); assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await as("p1")("GET", "/api/district-alerts")).body.data.schoolMessages.some(x => x.id === made.body.data.id), true);
    const inbox = await as("supt1")("GET", "/api/notifications"); assert.equal(inbox.status, 200);
    assert.equal(inbox.body.data.items.some(x => x.title === "School message added" && !/water_service|Alice|room/i.test(`${x.title} ${x.body}`)), true);
    assert.equal((await as("p1")("POST", "/api/school-safety-messages", { code: "alice_update", label: "Alice A notice" })).status, 400, "student names are refused");
    assert.equal((await as("t1")("POST", "/api/school-safety-messages", { code: "other", label: "Other notice" })).status, 403);
    for (const who of ["pa", "pu", "supt2"]) assert.equal((await as(who)("POST", "/api/school-safety-messages", { code: `msg_${who}`, label: "Generic notice" })).status, 403, who);
    const p2Made = await as("p2")("POST", "/api/school-safety-messages", { code: "school_two_update", label: "School two notice" }); assert.equal(p2Made.status, 201, JSON.stringify(p2Made.body));
    assert.equal((await as("p2")("GET", "/api/district-alerts")).body.data.schoolMessages.some(x => x.id === p2Made.body.data.id), true);
    assert.equal((await as("p1")("GET", "/api/district-alerts")).body.data.schoolMessages.some(x => x.id === p2Made.body.data.id), false, "another school's message stays hidden");
    const peer = await as("p1")("POST", "/api/school-safety-notices", { code: "water_service", schoolIds: [ID.s2] }); assert.equal(peer.status, 201); peerNoticeId = peer.body.data.id;
    const visible = await as("p2")("GET", "/api/school-safety-notices"); assert.equal(visible.body.data.notices.length, 1); assert.equal(visible.body.data.notices[0].message, "Your school received an administrative notice.");
    assert.equal((await as("p1")("GET", "/api/school-safety-notices")).body.data.notices.length, 0);
    // The sending school finds its own notice again, to clear it; nobody else gets the sent list.
    const sentBy = async who => (await as(who)("GET", "/api/school-safety-notices")).body.data.sent;
    for (const who of ["p1", "vp1"]) assert.deepEqual((await sentBy(who)).map(n => [n.id, n.code, n.schools]), [[peerNoticeId, "water_service", 1]], who);
    for (const who of ["p2", "supt1", "t1", "pa", "pu"]) assert.deepEqual(await sentBy(who), [], who);
    for (const who of ["t1", "p2"]) await runtime(who, async c => assert.equal((await c.query("SELECT * FROM eduos_school_notices_sent()")).rowCount, 0, who));
    assert.equal((await as("p2")("POST", `/api/school-safety-notices/${visible.body.data.notices[0].id}/clear`)).status, 403);
    assert.equal((await as("p1")("POST", `/api/school-safety-notices/${visible.body.data.notices[0].id}/clear`)).status, 200);
    assert.equal((await as("p2")("GET", "/api/school-safety-notices")).body.data.notices.length, 0);
    assert.equal((await as("p2")("POST", "/api/school-safety-notices", { code: "weather", schoolIds: [ID.s1] })).status, 201);
    assert.equal((await as("p2")("POST", "/api/school-safety-notices", { code: "water_service", schoolIds: [ID.s1] })).status, 400, "another school's message code is unavailable");
    const family = (await as("pa")("GET", "/api/school-safety-notices")).body.data.notices;
    assert.equal(family.length, 1); assert.equal(family[0].message, "Your school received an administrative notice."); assert.equal("code" in family[0], false);
    assert.equal((await as("p1")("POST", `/api/school-safety-messages/${made.body.data.id}/retire`)).status, 200);
    for (const who of ["t1", "pa", "pu", "supt2"]) assert.equal((await as(who)("POST", `/api/school-safety-messages/${made.body.data.id}/retire`)).status, 403, who);
    assert.equal((await as("p2")("POST", `/api/school-safety-messages/${made.body.data.id}/retire`)).status, 404, "other school cannot see the message");
    assert.equal((await as("p1")("POST", "/api/school-safety-notices", { code: "water_service", schoolIds: [ID.s2] })).status, 400);
    assert.equal((await as("p1")("POST", "/api/school-safety-notices", { code: "weather", schoolIds: [ID.s1] })).status, 400, "a notice cannot target only its sender school");
    const owner = new pg.Client(db.adminUrl); await owner.connect(); const s3 = randomUUID();
    try { await owner.query("INSERT INTO schools(id,district_id,name) VALUES($1,$2,'S3')", [s3, ID.d1]); } finally { await owner.end(); }
    const both = await as("p1")("POST", "/api/school-safety-notices", { code: "weather", schoolIds: [ID.s2, s3] }); assert.equal(both.status, 201, JSON.stringify(both.body));
    assert.equal((await as("supt1")("GET", "/api/school-safety-notices")).body.data.notices.filter(n => n.id === both.body.data.id).length, 1, "a notice to two schools is listed once");
    assert.equal((await as("p1")("POST", `/api/school-safety-notices/${both.body.data.id}/clear`)).status, 200);
    assert.equal((await as("p1")("POST", "/api/school-safety-notices", { code: "water_service", schoolIds: [ID.sd2] })).status, 400);
  });

  it("district settings gate group visibility and calendar notices use a distinct colour", async () => {
    const noticePath = "/api/district-calendar-notices";
    const rangePath = `${noticePath}?from=${isoDate(0)}&to=${isoDate(4)}`;
    const settingsPath = "/api/district-calendar-notice-settings";
    const defaults = await as("supt1")("GET", settingsPath);
    assert.equal(defaults.status, 200);
    assert.deepEqual(defaults.body.data.settings.find(x => x.kind === "in_service")?.groups, ["staff"]);
    const made = await as("supt1")("POST", noticePath, { kind: "in_service", startDate: isoDate(2), schoolIds: [ID.s1] });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const id = made.body.data.id;
    for (const [who, expected] of [["p1", true], ["p2", false], ["pa", false], ["pu", false], ["supt2", false]]) {
      const response = await as(who)("GET", rangePath);
      assert.equal(response.status, 200, who);
      assert.equal(response.body.data.notices.some(x => x.id === id), expected, `default in-service audience: ${who}`);
    }
    assert.equal((await as("supt1")("PUT", settingsPath, { kind: "in_service", groups: ["staff", "families"] })).status, 200);
    const familyOverride = await as("pa")("GET", rangePath);
    assert.equal(familyOverride.status, 200);
    assert.equal(familyOverride.body.data.notices.some(x => x.id === id), true);
    const pupilOverride = await as("pu")("GET", rangePath);
    assert.equal(pupilOverride.status, 200);
    assert.equal(pupilOverride.body.data.notices.some(x => x.id === id), false);

    assert.equal((await as("supt1")("PUT", settingsPath, { kind: "in_service", groups: ["staff"] })).status, 200);
    assert.equal((await as("supt1")("PUT", "/api/district-calendar-notice-settings", { kind: "snow_day", groups: [] })).status, 400);
    assert.equal((await as("p1")("PUT", "/api/district-calendar-notice-settings", { kind: "in_service", groups: ["staff"] })).status, 403);
    for (const who of ["t1", "pa", "pu", "p2"]) assert.equal((await as(who)("PUT", "/api/district-calendar-notice-settings", { kind: "in_service", groups: ["staff"] })).status, 403, who);
    assert.equal((await as("supt1")("POST", "/api/district-calendar-notices", { kind: "snow_day", startDate: "2026-02-31" })).status, 400);
    assert.equal((await as("supt1")("GET", "/api/district-calendar-notices?from=2026-02-31&to=2026-03-01")).status, 400);
    const staff = await as("p1")("GET", `/api/district-calendar-notices?from=${isoDate(0)}&to=${isoDate(4)}`);
    assert.equal(staff.body.data.notices.length, 1); assert.equal(staff.body.data.notices[0].colour, "#6B4EFF"); assert.equal(staff.body.data.notices[0].kind, "in_service");
    assert.equal((await as("pa")("GET", `/api/district-calendar-notices?from=${isoDate(0)}&to=${isoDate(4)}`)).body.data.notices.length, 0);
    assert.equal((await as("supt1")("PUT", "/api/district-calendar-notice-settings", { kind: "snow_day", groups: ["families", "students", "staff"] })).status, 200);
    assert.equal((await as("supt1")("POST", "/api/district-calendar-notices", { kind: "snow_day", startDate: isoDate(2) })).status, 201);
    const familyNotices = (await as("pa")("GET", `/api/district-calendar-notices?from=${isoDate(0)}&to=${isoDate(4)}`)).body.data.notices;
    assert.equal(familyNotices.some(x => x.kind === "snow_day"), true);
    assert.equal(familyNotices.find(x => x.kind === "snow_day").colour, "#1E88E5");
    assert.equal((await as("pu")("GET", `/api/district-calendar-notices?from=${isoDate(0)}&to=${isoDate(4)}`)).body.data.notices.some(x => x.kind === "snow_day"), true);
    assert.equal((await as("pu")("GET", `/api/district-calendar-notices?from=${isoDate(0)}&to=${isoDate(4)}`)).body.data.notices.some(x => x.kind === "in_service"), false);
    assert.equal((await as("supt1")("POST", `/api/district-calendar-notices/${made.body.data.id}/cancel`)).status, 200);
    for (const who of ["p1", "p2", "t1", "pa", "pu"]) assert.equal((await as(who)("POST", `/api/district-calendar-notices/${made.body.data.id}/cancel`)).status, 403, who);
  });

  it("a snow-day or in-service notice sends one neutral notice to the configured audience at the chosen schools only", async () => {
    const owner = new pg.Client(db.adminUrl); await owner.connect();
    try {
      const heard = async ref => (await owner.query("SELECT DISTINCT recipient_user_id AS u FROM notification_outbox WHERE ref_type='district_calendar_notice' AND ref_id=$1 AND channel='in_app'", [ref])).rows.map(r => r.u);
      assert.equal((await as("supt1")("PUT", "/api/district-calendar-notice-settings", { kind: "in_service", groups: ["staff"] })).status, 200);
      const staffOnly = (await as("supt1")("POST", "/api/district-calendar-notices", { kind: "in_service", startDate: isoDate(3), schoolIds: [ID.s1] })).body.data.id;
      const a = await heard(staffOnly);
      for (const who of ["p1", "t1"]) assert.ok(a.includes(USERS[who][0]), `${who} is told`);
      for (const who of ["pa", "pu", "p2", "supt2"]) assert.ok(!a.includes(USERS[who][0]), `${who} is not told`);
      assert.equal((await as("supt1")("PUT", "/api/district-calendar-notice-settings", { kind: "snow_day", groups: ["families", "students", "staff"] })).status, 200);
      const snow = (await as("supt1")("POST", "/api/district-calendar-notices", { kind: "snow_day", startDate: isoDate(3), schoolIds: [ID.s1] })).body.data.id;
      const b = await heard(snow);
      for (const who of ["p1", "t1", "pa", "pu"]) assert.ok(b.includes(USERS[who][0]), `${who} is told of a snow day`);
      for (const who of ["p2", "supt2"]) assert.ok(!b.includes(USERS[who][0]), `${who} is not told`);
      const n = (await owner.query("SELECT title, body FROM notification_outbox WHERE ref_type='district_calendar_notice' AND ref_id=$1 AND channel='in_app' LIMIT 1", [snow])).rows[0];
      assert.deepEqual(n, { title: "Please check EduOS", body: "Open EduOS to see a calendar update." });
      assert.doesNotMatch(`${n.title} ${n.body}`, /snow|weather|closed|closure|service|student|child|school/i);
    } finally { await owner.end(); }
  });

  it("role and target checks fail through direct runtime SQL", async () => {
    await runtime("t1", async c => {
      await rejects(c, "SELECT * FROM eduos_district_calendar_notice_recipients(gen_random_uuid())");
      await rejects(c, "SELECT eduos_school_message_add('test_message','Generic notice')");
      await rejects(c, "SELECT eduos_school_notice_send('weather',ARRAY[$1]::uuid[])", [ID.s2]);
      await rejects(c, "SELECT eduos_district_notice_settings_set('in_service',ARRAY['staff'])");
      await rejects(c, "SELECT eduos_district_calendar_notice_create('snow_day',$1,$1,ARRAY[$2]::uuid[])", [isoDate(2), ID.s1]);
    });
    await runtime("p1", async c => {
      await rejects(c, "SELECT eduos_district_notice_settings_set('in_service',ARRAY['staff'])");
    });
    for (const who of ["pa", "pu"]) await runtime(who, async c => {
      await rejects(c, "SELECT eduos_school_message_add('family_message','Generic notice')");
      await rejects(c, "SELECT eduos_school_notice_send('weather',ARRAY[$1]::uuid[])", [ID.s2]);
      await rejects(c, "SELECT eduos_district_notice_settings_set('in_service',ARRAY['staff'])");
    });
    await runtime("p1", async c => {
      await rejects(c, "SELECT eduos_school_notice_send('weather',ARRAY[$1]::uuid[])", [ID.sd2]);
    }, ID.s2);
    await runtime("p2", async c => {
      await rejects(c, "SELECT eduos_school_notice_clear($1)", [peerNoticeId]);
    });
    await runtime("supt2", async c => {
      await rejects(c, "SELECT eduos_district_calendar_notice_create('snow_day',$1,$1,ARRAY[$2]::uuid[])", [isoDate(2), ID.s1]);
    });
  });

  it("active vice principals manage only their own catalogue and outgoing notices", async () => {
    const messages = "/api/school-safety-messages";
    const notices = "/api/school-safety-notices";
    const message = { code: "vp_update", label: "Water update" };
    const target = { code: message.code, schoolIds: [ID.s2] };
    const added = await as("vp1")("POST", messages, message);
    assert.equal(added.status, 201);
    const id = added.body.data.id;
    await runtime("supt1", async c => {
      assert.equal((await c.query("SELECT * FROM eduos_school_message_catalog()")).rowCount, 0);
    });
    const catalog = (await as("vp1")("GET", "/api/district-alerts")).body.data.schoolMessages;
    assert.ok(catalog.some(x => x.id === id && x.active));
    assert.ok(!catalog.some(x => x.code === "school_two_update"));
    const sent = await as("vp1")("POST", notices, target);
    assert.equal(sent.status, 201);
    const notice = sent.body.data.id;
    const fixed = await as("vp1")("POST", notices, { code: "weather", schoolIds: [ID.s2] });
    assert.equal(fixed.status, 201);
    assert.equal((await as("vp1")("POST", `${notices}/${fixed.body.data.id}/clear`)).status, 200);
    for (const who of ["t1", "pa", "pu", "p2"]) {
      assert.equal((await as(who)("POST", `${messages}/${id}/retire`)).status, who === "p2" ? 404 : 403);
      assert.equal((await as(who)("POST", `${notices}/${notice}/clear`)).status, 403);
      assert.equal((await as(who)("POST", notices, { code: message.code, schoolIds: [ID.s1] })).status, who === "p2" ? 400 : 403);
      await runtime(who, async c => {
        assert.equal((await c.query("SELECT id FROM eduos_school_message_catalog() WHERE id=$1", [id])).rowCount, 0);
        if (who === "p2") assert.equal((await c.query("SELECT eduos_school_message_retire($1) AS ok", [id])).rows[0].ok, false);
        else await rejects(c, "SELECT eduos_school_message_retire($1)", [id]);
        await rejects(c, "SELECT eduos_school_notice_clear($1)", [notice]);
        await rejects(c, "SELECT eduos_school_notice_send('vp_update',ARRAY[$1]::uuid[])", [ID.s1]);
      });
    }
    await runtime("vp1", async c => {
      const sqlId = (await c.query("SELECT eduos_school_message_add('local_update','Local update') AS id")).rows[0].id;
      assert.equal((await c.query("SELECT id FROM eduos_school_message_catalog() WHERE id=$1 AND active", [sqlId])).rowCount, 1);
      const sentId = (await c.query("SELECT eduos_school_notice_send('local_update',ARRAY[$1]::uuid[]) AS id", [ID.s2])).rows[0].id;
      assert.equal((await c.query("SELECT eduos_school_notice_clear($1) AS ok", [sentId])).rows[0].ok, true);
      assert.equal((await c.query("SELECT eduos_school_message_retire($1) AS ok", [sqlId])).rows[0].ok, true);
    });
    assert.equal((await as("vp1")("POST", `${notices}/${notice}/clear`)).status, 200);
    assert.equal((await as("vp1")("POST", `${messages}/${id}/retire`)).status, 200);
  });

  it("a disabled school membership loses its session and direct SQL authority", async () => {
    const owner = new pg.Client(db.adminUrl);
    await owner.connect();
    try {
      await owner.query("UPDATE memberships SET status='disabled' WHERE user_id=$1 AND school_id=$2", [USERS.vp1[0], ID.s1]);
    } finally { await owner.end(); }
    assert.equal((await as("vp1")("GET", "/api/district-alerts")).status, 401);
    assert.equal((await as("vp1")("POST", "/api/school-safety-messages", { code: "inactive_msg", label: "Water update" })).status, 401);
    assert.equal((await as("vp1")("POST", "/api/school-safety-notices", { code: "weather", schoolIds: [ID.s2] })).status, 401);
    await runtime("vp1", async c => {
      assert.equal((await c.query("SELECT * FROM eduos_school_message_catalog()")).rowCount, 0);
      await rejects(c, "SELECT eduos_school_message_add('inactive_msg','Water update')");
      await rejects(c, "SELECT eduos_school_message_retire(gen_random_uuid())");
      await rejects(c, "SELECT eduos_school_notice_send('weather',ARRAY[$1]::uuid[])", [ID.s2]);
      await rejects(c, "SELECT eduos_school_notice_clear($1)", [peerNoticeId]);
    });
  });
});
