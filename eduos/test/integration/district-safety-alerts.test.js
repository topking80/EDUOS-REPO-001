// SAFE-06 slice 1: district alerts against real PostgreSQL as the runtime role. The superintendent and a named
// safety lead send one of a fixed list of messages to chosen schools or all; only they clear it; each person
// sees it only if it reaches their school (or their child's), in generic text for their audience.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS as HU, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const USERS = { supt1: "a0000000-0000-4000-8000-000000000001", vp1: "a0000000-0000-4000-8000-00000000000c", t1: "a0000000-0000-4000-8000-000000000005" };

describe("SAFE-06 district alerts against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, s = {}, alertId;
  const as = name => client(server.base, s[name]);
  const list = async who => (await as(who)("GET", "/api/district-alerts"));
  const start = (who, body) => as(who)("POST", "/api/district-alerts", body);
  const expiresAt = () => new Date(Date.now() + 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "vp1", "p1", "p2", "t1", "pa", "pu"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("nobody but the superintendent sends before a lead is named; the superintendent sees the options", async () => {
    for (const who of ["p1", "vp1", "t1", "pa", "pu"]) assert.equal((await start(who, { code: "weather", isDrill: false, expiresAt: expiresAt() })).status, 403, who);
    const r = (await list("supt1")).body.data;
    assert.equal(r.canSend, true);
    assert.deepEqual(r.messages.map(m => m.code), ["weather", "intruder", "utility_outage", "secure_area"]);
    assert.equal(r.schools.length, 2);
    for (const who of ["p1", "t1", "pa", "pu"]) assert.equal((await list(who)).body.data.canSend, false, who);
  });

  it("only the superintendent names a lead, and only a principal or vice principal can be one", async () => {
    for (const who of ["p1", "vp1", "t1", "pa"]) assert.equal((await as(who)("PUT", `/api/district-alerts/leads/${USERS.vp1}`, { on: true })).status, 403, who);
    assert.equal((await as("supt1")("PUT", `/api/district-alerts/leads/${USERS.t1}`, { on: true })).status, 400, "a teacher is not eligible");
    assert.equal((await as("supt1")("PUT", `/api/district-alerts/leads/${USERS.vp1}`, { on: true })).status, 200);
    assert.equal((await as("supt1")("GET", "/api/district-alerts/leads")).body.data.leads.length, 1);
    assert.equal((await list("vp1")).body.data.canSend, true);
    assert.equal((await list("p1")).body.data.canSend, false, "an unnamed principal still cannot send");
  });

  it("bad input and another district's schools are refused and write nothing", async () => {
    assert.equal((await start("supt1", { code: "free text", isDrill: false })).status, 400);
    assert.equal((await start("supt1", { code: "weather" })).status, 400, "the drill flag is required");
    assert.equal((await start("supt1", { code: "weather", isDrill: false, schoolIds: [ID.sd2], expiresAt: expiresAt() })).status, 400, "a school of another district");
    assert.equal((await start("supt1", { code: "weather", isDrill: false, schoolIds: [ID.s1, ID.sd2], expiresAt: expiresAt() })).status, 400, "one bad school fails the whole request");
    assert.equal((await start("supt2", { code: "weather", isDrill: false, schoolIds: [ID.s1], expiresAt: expiresAt() })).status, 400, "another district's superintendent cannot reach these schools");
    assert.equal((await list("supt1")).body.data.alerts.length, 0);
  });

  it("an alert reaches only the chosen school, in generic text for each audience, and a double click does not repeat it", async () => {
    const r = await start("vp1", { code: "weather", isDrill: false, schoolIds: [ID.s1], expiresAt: expiresAt() });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    alertId = r.body.data.id;
    assert.equal((await start("supt1", { code: "weather", isDrill: false, schoolIds: [ID.s1], expiresAt: expiresAt() })).status, 409);
    for (const who of ["p1", "t1"]) assert.equal((await list(who)).body.data.alerts[0].code, "weather", who);
    assert.match((await list("pa")).body.data.alerts[0].message, /your child's school/i);
    assert.match((await list("pu")).body.data.alerts[0].message, /teacher/i);
    assert.equal((await list("p2")).body.data.alerts.length, 0, "the other school sees nothing");
    assert.equal((await list("supt2")).body.data.alerts.length, 0, "another district sees nothing");
    assert.equal((await list("p1")).body.data.alerts[0].schoolIds, undefined, "a school sees no recipient list");
  });

  it("starting an alert sends one neutral notice to the school's staff and linked families, and a drill only to staff", async () => {
    const heard = async ref => (await admin.query("SELECT DISTINCT recipient_user_id AS u FROM notification_outbox WHERE ref_type='district_safety_alert' AND ref_id=$1 AND channel='in_app'", [ref])).rows.map(r => r.u);
    const live = await heard(alertId);
    for (const who of ["p1", "t1", "vp1", "pa"]) assert.ok(live.includes(HU[who][0]), `${who} is told`);
    for (const who of ["p2", "supt2", "supt1"]) assert.ok(!live.includes(HU[who][0]), `${who} is not told`);
    const n = (await admin.query("SELECT title, body FROM notification_outbox WHERE ref_type='district_safety_alert' AND ref_id=$1 AND channel='in_app' LIMIT 1", [alertId])).rows[0];
    assert.deepEqual(n, { title: "Please check EduOS", body: "Open EduOS for an important update." });
    assert.doesNotMatch(`${n.title} ${n.body}`, /weather|intruder|lockdown|student|child|school|emergency|danger/i);
    const drill = await start("supt1", { code: "intruder", isDrill: true, schoolIds: [ID.s1] });
    assert.equal(drill.status, 201, JSON.stringify(drill.body));
    const told = await heard(drill.body.data.id);
    assert.ok(told.includes(HU.t1[0]) && told.includes(HU.p1[0]), "staff are told of a drill");
    assert.ok(!told.includes(HU.pa[0]), "families are not told of a drill");
    assert.equal((await as("supt1")("POST", `/api/district-alerts/${drill.body.data.id}/clear`)).status, 200);
  });

  it("a school cannot clear a district alert; the district can, once", async () => {
    for (const who of ["p1", "t1", "pa", "pu", "p2", "supt2"]) assert.notEqual((await as(who)("POST", `/api/district-alerts/${alertId}/clear`)).status, 200, who);
    assert.equal((await list("p1")).body.data.alerts.length, 1, "still live");
    assert.equal((await as("vp1")("POST", `/api/district-alerts/${alertId}/clear`)).status, 200);
    assert.equal((await as("supt1")("POST", `/api/district-alerts/${alertId}/clear`)).status, 404, "already cleared");
    assert.equal((await list("t1")).body.data.alerts.length, 0);
  });

  it("no schools chosen means every school; removing the lead removes the permission", async () => {
    const r = await start("supt1", { code: "utility_outage", isDrill: true });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    for (const who of ["p1", "p2"]) assert.equal((await list(who)).body.data.alerts[0].isDrill, true, who);
    assert.equal((await as("supt1")("PUT", `/api/district-alerts/leads/${USERS.vp1}`, { on: false })).status, 200);
    assert.equal((await as("vp1")("POST", `/api/district-alerts/${r.body.data.id}/clear`)).status, 403);
    assert.equal((await start("vp1", { code: "weather", isDrill: false, expiresAt: expiresAt() })).status, 403);
    assert.equal((await as("supt1")("POST", `/api/district-alerts/${r.body.data.id}/clear`)).status, 200);
  });
});
