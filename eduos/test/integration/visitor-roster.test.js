// VISIT-01 slice 3 (db/417, src/visitor-routes.js): who is on site during an emergency. The readers the principal chose
// see every visitor once and mark each one; the superintendent only reads; marks are only ever added.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const CUSTOM = {
  sec1: ["a0000000-0000-4000-8000-0000000000f1", "roster-secretary", "school_secretary", ID.s1],
  sro1: ["a0000000-0000-4000-8000-0000000000f2", "roster-sro", "sro", ID.s1],
  coun1: ["a0000000-0000-4000-8000-0000000000f3", "roster-counselor", "counselor", ID.s1],
  sro2: ["a0000000-0000-4000-8000-0000000000f4", "roster-sro-s2", "sro", ID.s2],
  chief: ["a0000000-0000-4000-8000-0000000000f5", "roster-chief", "chief_of_staff", null]
};

describe("VISIT-01 emergency roster", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, env, admin, owner, runtime;
  const s = {};
  const call = (who, method, path, body) => client(server.base, s[who])(method, path, body);
  const expect = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); return r.body?.data; };
  const signIn = async (visitorName, extra = {}, who = "sec1") => expect(await call(who, "POST", "/api/visitors",
    { requestId: randomUUID(), visitorName, visitorType: "other", reason: "meeting", destination: "front_office", idType: "state_id", ...extra }), 201);
  const as = async (who, fn) => {
    const [userId, , role, schoolId] = CUSTOM[who];
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.membership_role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, userId, role, schoolId ?? ""]);
      return await fn(runtime);
    } finally { await runtime.query("ROLLBACK"); }
  };

  const roster = async (who, id) => expect(await call(who, "GET", `/api/safety/incidents/${id}/visitors`), 200);
  const mark = (who, id, visit, status) => call(who, "POST", `/api/safety/incidents/${id}/visitors/${visit}/mark`, { status });
  const incident = async (kind = "evacuate", { drill = false, school = ID.s1 } = {}) => (await admin.query(`INSERT INTO safety_incidents(district_id,school_id,kind,is_drill,status,initiated_by,confirmed_by,confirmed_at)
    VALUES ($1,$2,$3,$4,'active',$5,$5,now()) RETURNING id`, [ID.d1, school, kind, drill, USERS.supt1[0]])).rows[0].id;
  const close = id => admin.query("UPDATE safety_incidents SET status='closed', closed_by=$2, closed_at=now() WHERE id=$1", [id, USERS.supt1[0]]);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    owner = new pg.Client(db.ownerUrl); await owner.connect();
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    for (const [userId, subject, role, schoolId] of Object.values(CUSTOM)) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$3,$4)", [userId, idp.issuer, subject, `${subject}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [userId, ID.d1, schoolId, role]);
    }
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of [...Object.keys(CUSTOM), "p1", "p2", "vp1", "t1", "pa", "pu", "supt1", "supt2"]) {
      const subject = CUSTOM[n]?.[1] ?? n;
      s[n] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
    }
    expect(await call("p1", "POST", "/api/visitors/staff", { userId: CUSTOM.sec1[0] }), 201);
  });
  after(async () => { await runtime?.end(); await owner?.end(); await admin?.end(); await server?.stop(); await idp?.close(); await db?.drop(); });

  it("lists everyone signed in or waiting, once each, and nobody who had already left", async () => {
    const gone = await signIn("Left Earlier"), here = await signIn("Still Here"), out = await signIn("Leaves During");
    expect(await call("sec1", "POST", `/api/visitors/${gone.id}/sign-out`, {}), 200);
    expect(await call("p1", "POST", "/api/visitors/no-entry", { personName: "Quincy Underhill" }), 201);
    const waiting = await signIn("Quincy Underhill"), refused = await signIn("Quincy Underhill");
    expect(await call("p1", "POST", `/api/visitors/${refused.id}/decision`, { admit: false }), 200);
    const id = await incident();
    const during = await signIn("Came During");
    expect(await call("sec1", "POST", `/api/visitors/${out.id}/sign-out`, {}), 200);
    for (const who of ["p1", "vp1", "sro1", "sec1", "supt1"]) {
      const r = await roster(who, id);
      assert.deepEqual(r.visitors.map(v => v.id).sort(), [here.id, out.id, waiting.id, during.id].sort(), who);
      assert.equal(r.canMark, who !== "supt1", who);
    }
    const r = await roster("sro1", id);
    assert.deepEqual(r.totals, { visitors: 4, accounted: 0, notFound: 0, left: 1, unmarked: 3 });
    assert.equal(r.visitors.find(v => v.id === waiting.id).waiting, true);
    assert.deepEqual(expect(await call("p1", "GET", `/api/safety/incidents/${id}/board`), 200).visitors, r.totals, "the board counts what the roster lists");
    for (const [v, st] of [[here, "not_found"], [here, "accounted"], [waiting, "left_before"], [during, "not_found"]]) expect(await mark("sro1", id, v.id, st), 201);
    const after = await roster("p1", id);
    assert.deepEqual(after.totals, { visitors: 4, accounted: 1, notFound: 1, left: 2, unmarked: 0 });
    const h = after.visitors.find(v => v.id === here.id);
    assert.deepEqual([h.mark, h.markedBy], ["accounted", "roster-sro"]); assert.ok(h.markedAt);
    assert.equal((await admin.query("SELECT 1 FROM school_visit_marks WHERE visit_id=$1", [here.id])).rowCount, 2, "both marks are kept");
    const audit = (await admin.query("SELECT action, detail FROM audit_events WHERE resource_type IN ('school_visit','visitor_roster') AND (resource_id=$1 OR resource_id=$2)", [here.id, id])).rows;
    assert.ok(audit.some(x => x.action === "mark" && /status=accounted/.test(x.detail)) && audit.some(x => x.action === "read"));
    await close(id);
    expect(await mark("sro1", id, here.id, "accounted"), 409, "incident_not_live");
    expect(await call("sro1", "GET", `/api/safety/incidents/${id}/visitors`), 403);
    for (const who of ["p1", "supt1"]) assert.equal((await roster(who, id)).visitors.length, 4, `${who} reads it for the debrief`);
  });

  it("nobody else reads or marks it, and a mark can't cross schools or incidents", async () => {
    const v = await signIn("Private Visitor"), id = await incident("lockdown", { drill: true });
    for (const who of ["coun1", "t1", "pa", "pu", "chief", "p2", "sro2", "supt2"]) {
      const r = await call(who, "GET", `/api/safety/incidents/${id}/visitors`);
      assert.ok([403, 404].includes(r.status) && !JSON.stringify(r.body).includes("Private"), `${who} ${r.status}`);
      assert.ok([403, 404].includes((await mark(who, id, v.id, "accounted")).status), who);
    }
    expect(await mark("supt1", id, v.id, "accounted"), 403);
    expect(await mark("p1", id, v.id, "gone"), 400);
    const other = await incident("evacuate", { school: ID.s2 });
    assert.ok([403, 404].includes((await mark("p2", other, v.id, "accounted")).status), "another school's incident");
    expect(await mark("p1", id, randomUUID(), "accounted"), 404, "visitor_not_on_roster");
    await as("sec1", c => assert.rejects(c.query("INSERT INTO school_visit_marks(district_id,school_id,incident_id,visit_id,status,marked_by) VALUES ($1,$2,$3,$4,'accounted',$5)", [ID.d1, ID.s2, other, v.id, CUSTOM.sec1[0]]), e => ["42501", "23514"].includes(e.code)));
    await as("sec1", c => assert.rejects(c.query("UPDATE school_visit_marks SET status='accounted'"), { code: "42501" }));
    await admin.query("DELETE FROM safety_incidents WHERE id = ANY($1)", [[id, other]]);
  });

  it("the principal chooses the readers: once one is named, the officer and the desk aren't readers by default", async () => {
    const id = await incident();
    assert.equal(expect(await call("coun1", "GET", "/api/visitors/me"), 200).readsRoster, false);
    const named = expect(await call("p1", "POST", "/api/visitors/staff", { userId: CUSTOM.coun1[0], duty: "roster" }), 201);
    assert.equal(expect(await call("coun1", "GET", "/api/visitors/me"), 200).readsRoster, true);
    assert.ok((await roster("coun1", id)).canMark);
    expect(await call("coun1", "GET", "/api/visitors"), 403);
    for (const who of ["sro1", "sec1"]) expect(await call(who, "GET", `/api/safety/incidents/${id}/visitors`), 403);
    for (const who of ["p1", "vp1", "supt1"]) await roster(who, id);
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [CUSTOM.coun1[0]]);
    await roster("sro1", id); // the only named reader left the school, so the default is back
    await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1", [CUSTOM.coun1[0]]);
    expect(await call("p1", "POST", `/api/visitors/staff/${named.id}/remove`, {}), 200);
    await roster("sec1", id);
    await close(id);
  });

  it("marks go with their incident, so the retention of an emergency still works", async () => {
    const v = await signIn("Old Emergency"), id = await incident();
    expect(await mark("p1", id, v.id, "accounted"), 201);
    await owner.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await owner.query("UPDATE safety_incidents SET status='closed', closed_by=$2, initiated_at=now()-interval '9 years', confirmed_at=now()-interval '9 years', closed_at=now()-interval '9 years' WHERE id=$1", [id, USERS.supt1[0]]);
    const r = await run(["src/retention.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(r.code, 0, r.out);
    assert.equal((await admin.query("SELECT 1 FROM safety_incidents WHERE id=$1", [id])).rowCount, 0);
    assert.equal((await admin.query("SELECT 1 FROM school_visit_marks WHERE incident_id=$1", [id])).rowCount, 0);
    assert.equal((await admin.query("SELECT 1 FROM school_visits WHERE id=$1", [v.id])).rowCount, 1);
  });
});
