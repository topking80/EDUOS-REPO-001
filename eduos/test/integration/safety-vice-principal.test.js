// SAFE-01b: vice principals start and lead safety alerts, against real
// PostgreSQL as the runtime role: start and confirm, everyone at the school
// (vice principals included) is alerted, the board and delivery report,
// reunification, the all clear and the pick-up desk; another school's vice
// principal can do none of it; assigning the SRO stays with the principal.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const VP2 = "a0000000-0000-4000-8000-0000000000f8", SRO = "a0000000-0000-4000-8000-0000000000f9";

describe("SAFE-01b vice principals lead safety alerts against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, s = {}, incident;
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const titles = async user => (await admin.query("SELECT title FROM notification_outbox WHERE recipient_user_id=$1 AND kind='safety' AND channel='in_app'", [user])).rows.map(r => r.title);

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, name, role, school] of [[VP2, "vp2", "Vice Principal S2", "vice_principal", ID.s2], [SRO, "sr1", "Officer S1", "sro", ID.s1],
      ["a0000000-0000-4000-8000-0000000000fa", "sr2", "Officer S2", "sro", ID.s2]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$4,$5)", [id, idp.issuer, sub, name, `${sub}@d1.test`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,$4,true)", [id, ID.d1, school, role]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "vp1", "pa", "pu", "supt1", "supt2"]) s[name] = await login(server.base, idp, name, { email_verified: true });
    for (const name of ["vp2", "sr1", "sr2"]) s[name] = await login(server.base, idp, name, { email: `${name}@d1.test`, email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("a vice principal starts and confirms a lockdown; the whole school is alerted, other vice principals too", async () => {
    const caps = ok(await as("vp1")("GET", "/api/safety/status"));
    assert.equal(caps.canInitiate, true); assert.equal(caps.canLead, true);
    incident = ok(await as("vp1")("POST", "/api/safety/incidents", { kind: "lockdown", isDrill: false }), 201);
    const live = ok(await as("vp1")("POST", `/api/safety/incidents/${incident.id}/confirm`, { kind: "lockdown", isDrill: false }));
    assert.equal(live.status, "active");
    for (const u of [USERS.p1[0], USERS.t1[0], SRO]) assert.ok((await titles(u)).some(t => /^Lockdown at /.test(t)), u);
    assert.equal(ok(await as("t1")("GET", "/api/safety/status")).incidents.length, 1);
    assert.equal(ok(await as("vp2")("GET", "/api/safety/status")).incidents.length, 0, "another school");
    assert.equal((await as("vp2")("POST", `/api/safety/incidents/${incident.id}/confirm`, { kind: "lockdown", isDrill: false })).status, 404);
  });

  it("roll-call alerts reach the vice principal; the vice principal runs the board and the delivery report", async () => {
    await admin.query("INSERT INTO teacher_student_rosters(district_id,school_id,teacher_user_id,student_id,created_by) VALUES($1,$2,$3,$4,$5)", [ID.d1, ID.s1, USERS.t1[0], ID.alice, USERS.p1[0]]);
    ok(await as("t1")("POST", `/api/safety/incidents/${incident.id}/rollcall`, { entries: [{ studentId: ID.alice, status: "missing" }] }), 201);
    assert.ok((await titles(USERS.vp1[0])).some(t => /Roll call: 1 missing/.test(t)));
    const b = ok(await as("vp1")("GET", `/api/safety/incidents/${incident.id}/board`));
    assert.equal(b.totals.missing, 1);
    assert.deepEqual(b.events.map(e => e.event), ["initiated", "confirmed", "rollcall"]);
    assert.ok(b.notifications.inApp.available >= 3, JSON.stringify(b.notifications));
    assert.equal((await as("vp2")("GET", `/api/safety/incidents/${incident.id}/board`)).status, 404);
    assert.equal((await as("vp1")("GET", `/api/safety/incidents/${incident.id}/sro-assignment`)).status, 200);
    assert.equal((await as("vp1")("POST", `/api/safety/incidents/${incident.id}/sro-assignment`, { sroUserId: SRO })).body.error, "principal_only");
    ok(await as("p1")("POST", `/api/safety/incidents/${incident.id}/sro-assignment`, { sroUserId: SRO }), 201);
    ok(await as("vp1")("POST", `/api/safety/incidents/${incident.id}/events`, { event: "responders", detail: "Police on scene" }));
  });

  it("shares live SRO status with school leads and district leadership, keeping responses officer-only", async () => {
    const path = `/api/safety/incidents/${incident.id}`;
    const status = path + "/sro-status";
    for (const who of ["sr1", "p1", "vp1", "supt1"]) {
      ok(await as(who)("POST", status, { status: "responding" }), 201);
      assert.equal(ok(await as(who)("GET", status)).updates[0].status, "responding");
      if (who !== "sr1") {
        const denied = await as(who)("POST", path + "/sro-assignment-response", { response: "acknowledged" });
        assert.equal(denied.status, 403);
        assert.equal(denied.body.error, "forbidden");
      }
    }
    const log = ok(await as("p1")("GET", path + "/board")).events.filter(e => e.event === "responders").map(e => e.detail);
    assert.deepEqual(log, ["School officer assigned", "Police on scene", ...Array(4).fill("School officer responding")], "the incident log reads as words, not stored JSON");
    assert.equal((await as("sr1")("POST", status, {
      status: "responding", officerName: "A".repeat(100), unit: "B".repeat(100), note: "C".repeat(300)
    })).status, 400, "never truncate a structured status event");
    const officer = new pg.Client(db.appUrl);
    await officer.connect();
    try {
      await officer.query("SELECT set_config('app.district_id',$1,false),set_config('app.school_id',$2,false),set_config('app.role','sro',false),set_config('app.user_id',$3,false)", [ID.d1, ID.s1, SRO]);
      const events = await officer.query("SELECT detail FROM safety_events WHERE incident_id=$1", [incident.id]);
      assert.deepEqual(events.rows.map(e => JSON.parse(e.detail).type), ["sro_assignment", ...Array(4).fill("sro_status")]);
      await assert.rejects(officer.query(`INSERT INTO safety_events(district_id,school_id,incident_id,event,actor_user_id,actor_role,detail)
        VALUES ($1,$2,$3,'responders',$4,'sro','{"type":"sro_assignment"}')`, [ID.d1, ID.s1, incident.id, SRO]), { code: "42501" });
    } finally { await officer.end(); }
    for (const [who, code] of [["p2", 404], ["sr2", 404], ["supt2", 404], ["t1", 403], ["pa", 403], ["pu", 403]]) {
      assert.equal((await as(who)("GET", status)).status, code, who);
      assert.equal((await as(who)("POST", status, { status: "responding" })).status, code, who);
    }
  });

  it("the principal sees the school's officers and who was assigned; that officer sees it and answers", async () => {
    const path = `/api/safety/incidents/${incident.id}/sro-assignment`;
    const seen = ok(await as("p1")("GET", path));
    assert.deepEqual(seen.officers, [{ userId: SRO, name: "Officer S1" }], "this school's officers only");
    assert.equal(seen.timeline[0].sroUserId, SRO);
    const mine = ok(await as("sr1")("GET", path));
    assert.deepEqual(mine.officers, []);
    assert.equal(mine.timeline.at(-1)?.type, "sro_assignment");
    ok(await as("sr1")("POST", `${path}-response`, { response: "acknowledged" }), 201);
    assert.equal(ok(await as("p1")("GET", path)).timeline.at(-1).response, "acknowledged");
    assert.ok((await titles(SRO)).includes("You're assigned to the safety alert"));
    assert.ok((await titles(USERS.p1[0])).includes("The school officer acknowledged the assignment"));
    const forged = JSON.stringify({ type: "sro_assignment", sroUserId: SRO });
    assert.equal((await as("vp1")("POST", `/api/safety/incidents/${incident.id}/events`, { event: "responders", detail: forged })).body.error, "invalid_event", "a typed note can't pass for an assignment");
    const officer = new pg.Client(db.appUrl);
    await officer.connect();
    try {
      await officer.query("SELECT set_config('app.district_id',$1,false),set_config('app.school_id',$2,false),set_config('app.role','sro',false),set_config('app.user_id',$3,false)", [ID.d1, ID.s1, SRO]);
      const add = detail => officer.query(`INSERT INTO safety_events(district_id,school_id,incident_id,event,actor_user_id,actor_role,detail) VALUES ($1,$2,$3,'responders',$4,'sro',$5)`, [ID.d1, ID.s1, incident.id, SRO, JSON.stringify(detail)]);
      await assert.rejects(add({ type: "sro_assignment", sroUserId: SRO }), { code: "42501" }, "an officer can't assign themself");
      await assert.rejects(add({ type: "sro_assignment_response", sroUserId: USERS.p1[0], response: "declined" }), { code: "42501" }, "or answer for someone else");
      assert.equal((await officer.query("SELECT 1 FROM safety_events WHERE incident_id=$1 AND detail='Police on scene'", [incident.id])).rowCount, 0, "free text stays closed");
      await officer.query("SELECT set_config('app.user_id',$1,false)", ["a0000000-0000-4000-8000-0000000000fa"]);
      assert.equal((await officer.query("SELECT 1 FROM safety_events WHERE detail LIKE '%sro_assignment%'")).rowCount, 0, "another officer's assignment stays closed");
    } finally { await officer.end(); }
    for (const [who, code] of [["p2", 404], ["sr2", 404], ["t1", 403], ["pa", 403]]) assert.equal((await as(who)("GET", path)).status, code, who);
  });

  it("reunification and the all clear; the vice principal works the pick-up desk as the principal", async () => {
    ok(await as("vp1")("POST", `/api/safety/incidents/${incident.id}/reunification`, { point: "Gym doors" }));
    assert.equal((await as("vp1")("GET", "/api/pickup/queue")).status, 200);
    assert.equal((await as("vp1")("POST", "/api/pickup/verify", { code: "ABCDE-FGHJK" })).status === 403, false);
    assert.equal((await as("vp2")("POST", `/api/safety/incidents/${incident.id}/all-clear`, { kind: "lockdown" })).status, 404);
    ok(await as("vp1")("POST", `/api/safety/incidents/${incident.id}/all-clear`, { kind: "lockdown" }));
    assert.equal(ok(await as("pa")("GET", "/api/safety/status")).incidents.length, 0);
    assert.equal((await as("supt1")("GET", `/api/safety/incidents/${incident.id}/sro-status`)).status, 409);
    assert.equal((await as("sr1")("POST", `/api/safety/incidents/${incident.id}/sro-status`, { status: "cleared" })).status, 409);
    const past = ok(await as("vp1")("GET", "/api/safety/incidents"));
    assert.equal(past[0].status, "closed");
    ok(await as("vp1")("POST", `/api/safety/incidents/${incident.id}/debrief`, { text: "Drill-free real lockdown; doors held; review hallway B." }));
  });
});
