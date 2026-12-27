// VISIT-01 slice 2 (db/416, src/visitor-routes.js): the school's no-entry list. The principal and the school
// officer keep it; EduOS compares every visitor's name with it; a possible match waits for a person's decision.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const CUSTOM = {
  sec1: ["a0000000-0000-4000-8000-0000000000e1", "list-secretary", "school_secretary", ID.s1],
  sro1: ["a0000000-0000-4000-8000-0000000000e2", "list-sro", "sro", ID.s1],
  coun1: ["a0000000-0000-4000-8000-0000000000e3", "list-counselor", "counselor", ID.s1],
  sro2: ["a0000000-0000-4000-8000-0000000000e4", "list-sro-s2", "sro", ID.s2],
  chief: ["a0000000-0000-4000-8000-0000000000e5", "list-chief", "chief_of_staff", null]
};

describe("VISIT-01 no-entry list", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, env, admin, owner, runtime, entry;
  const s = {};
  const call = (who, method, path, body) => client(server.base, s[who])(method, path, body);
  const expect = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); return r.body?.data; };
  const signIn = async (visitorName, extra = {}, who = "sec1") => expect(await call(who, "POST", "/api/visitors",
    { requestId: randomUUID(), visitorName, visitorType: "other", reason: "meeting", destination: "front_office", idType: "state_id", ...extra }), 201);
  const list = async who => expect(await call(who, "GET", "/api/visitors"), 200);
  const checks = async who => expect(await call(who, "GET", "/api/visitors/checks"), 200);
  const notices = async (ref, user) => (await admin.query("SELECT recipient_user_id, title, body FROM notification_outbox WHERE ref_type='school_visit' AND ref_id=$1 AND channel='in_app' AND ($2::uuid IS NULL OR recipient_user_id=$2)", [ref, user ?? null])).rows;
  const as = async (who, fn) => {
    const [userId, , role, schoolId] = CUSTOM[who];
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.membership_role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, userId, role, schoolId ?? ""]);
      return await fn(runtime);
    } finally { await runtime.query("ROLLBACK"); }
  };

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
    entry = expect(await call("sro1", "POST", "/api/visitors/no-entry", { personName: "Robert Marchetti", otherNames: ["Rocco Bell"] }), 201);
  });
  after(async () => { await runtime?.end(); await owner?.end(); await admin?.end(); await server?.stop(); await idp?.close(); await db?.drop(); });

  it("the principal, a vice principal and the school officer keep the list; nobody else reads or changes it", async () => {
    const extra = expect(await call("p1", "POST", "/api/visitors/no-entry", { personName: "Temporary Entry" }), 201);
    for (const who of ["p1", "vp1", "sro1"]) assert.deepEqual(expect(await call(who, "GET", "/api/visitors/no-entry"), 200).map(x => x.personName), ["Robert Marchetti", "Temporary Entry"], who);
    for (const who of ["sec1", "coun1", "t1", "pa", "pu", "chief", "supt1", "supt2"]) {
      expect(await call(who, "GET", "/api/visitors/no-entry"), 403);
      expect(await call(who, "POST", "/api/visitors/no-entry", { personName: "Someone Else" }), 403);
      expect(await call(who, "POST", `/api/visitors/no-entry/${entry.id}/remove`, {}), 403);
      expect(await call(who, "GET", "/api/visitors/checks"), 403);
    }
    await as("sec1", async c => {
      assert.equal((await c.query("SELECT 1 FROM school_no_entry_list")).rowCount, 0, "the desk reads no entry");
      await assert.rejects(c.query("SELECT 1 FROM school_visit_matches"), { code: "42501" });
    });
    for (const who of ["p2", "sro2"]) {
      assert.deepEqual(expect(await call(who, "GET", "/api/visitors/no-entry"), 200), [], who);
      expect(await call(who, "POST", `/api/visitors/no-entry/${entry.id}/remove`, {}), 404);
    }
    expect(await call("sro1", "POST", `/api/visitors/no-entry/${extra.id}/remove`, {}), 200);
    expect(await call("sro1", "POST", `/api/visitors/no-entry/${extra.id}/remove`, {}), 404);
    for (const bad of [{ personName: "X" }, { personName: "Ok Name", otherNames: "x" }, { personName: "Ok Name", otherNames: Array(6).fill("Ab Cd") }, { personName: "Ok Name", otherNames: ["a"] }, { personName: "Ok Name", reason: "why" }, { personName: "!!" }])
      expect(await call("p1", "POST", "/api/visitors/no-entry", bad), 400, "invalid_entry");
  });

  it("near spellings, nicknames, other names and word order are caught; different people sign in without delay", async () => {
    for (const name of ["Robert Marchetti", "bob marcheti", "MARCHETTI, Robert", "Robért J. Marchétti", "Rob Marchetti Jr.", "Roberto Marchetti", "Robert Mar-chetti", "Rocco Bel", "Robret Marchetti", "Marchetti"])
      assert.equal((await signIn(name)).officeCheck, "waiting", name);
    for (const name of ["Robert Smith", "Anna Marchetti", "Rosa Bell", "Casey Boiler", "Jo Li"]) assert.equal((await signIn(name)).officeCheck, "clear", name);
    assert.equal((await signIn("Robert Marchetti", {}, "p2")).officeCheck, "clear", "another school's list doesn't reach here");
  });

  it("a match waits, warns the deciders with no name, and tells the desk nothing about the list", async () => {
    const v = await signIn("Bobby Marchetti", { hostUserId: USERS.t1[0], destination: null });
    const d = await list("sec1");
    assert.ok(!d.onSite.some(x => x.id === v.id), "not on site yet");
    assert.equal(d.waiting.find(x => x.id === v.id).officeCheck, "waiting");
    assert.ok(![v, d.waiting.find(x => x.id === v.id)].some(x => /Robert|Rocco|entry|match/i.test(JSON.stringify(x))));
    const told = await notices(v.id);
    assert.deepEqual(told.map(x => x.recipient_user_id).sort(), [USERS.p1[0], USERS.vp1[0], CUSTOM.sro1[0]].sort());
    assert.ok(told.every(x => x.title === "A visitor is waiting for your decision" && !/Bobby|Marchetti|list/i.test(x.body)));
    for (const who of ["sro1", "p1"]) {
      const w = (await checks(who)).find(x => x.id === v.id);
      assert.deepEqual([w.visitorName, w.idType, w.matches], ["Bobby Marchetti", "state_id", [{ personName: "Robert Marchetti", otherNames: ["Rocco Bell"] }]]);
    }
    for (const who of ["p2", "sro2"]) assert.deepEqual(await checks(who), [], who);
    expect(await call("sec1", "POST", `/api/visitors/${v.id}/decision`, { admit: true }), 403);
    expect(await call("sro2", "POST", `/api/visitors/${v.id}/decision`, { admit: true }), 404, "visit_not_waiting");
    await as("sec1", c => assert.rejects(c.query("UPDATE school_visits SET office_check='admitted', decided_by=$2 WHERE id=$1", [v.id, CUSTOM.sec1[0]]), e => ["23514", "42501"].includes(e.code)));
    expect(await call("sro1", "POST", `/api/visitors/${v.id}/decision`, { admit: "yes" }), 400);
    const done = expect(await call("sro1", "POST", `/api/visitors/${v.id}/decision`, { admit: true }), 200);
    assert.deepEqual([done.officeCheck, done.decidedBy], ["admitted", "list-sro"]);
    expect(await call("p1", "POST", `/api/visitors/${v.id}/decision`, { admit: false }), 404, "visit_not_waiting");
    assert.ok((await list("sec1")).onSite.some(x => x.id === v.id));
    assert.equal((await notices(v.id, USERS.t1[0])).length, 1, "the host hears only once they may come in");
    const audit = (await admin.query("SELECT action, detail, actor_user_id FROM audit_events WHERE resource_type='school_visit' AND resource_id=$1", [v.id])).rows;
    assert.deepEqual(audit.map(x => x.action).sort(), ["admit", "name_check_match", "sign_in"]);
    assert.ok(!/Bobby|Marchetti/.test(JSON.stringify(audit)));
  });

  it("a refused visitor never shows as on site and can't be signed out as if they had been", async () => {
    const v = await signIn("Robert Marchetti", { hostUserId: USERS.t1[0] });
    expect(await call("vp1", "POST", `/api/visitors/${v.id}/decision`, { admit: false }), 200);
    const d = await list("sec1");
    assert.ok(!d.onSite.some(x => x.id === v.id) && !d.left.some(x => x.id === v.id));
    assert.equal(d.waiting.find(x => x.id === v.id).officeCheck, "refused");
    assert.equal((await notices(v.id, USERS.t1[0])).length, 0);
    expect(await call("sec1", "POST", `/api/visitors/${v.id}/sign-out`, {}), 409, "already_signed_out");
  });

  it("someone waiting may leave; nobody is let in during a lockdown, and a refusal still works", async () => {
    const gone = await signIn("Robert Marchetti");
    expect(await call("sec1", "POST", `/api/visitors/${gone.id}/sign-out`, {}), 200);
    expect(await call("p1", "POST", `/api/visitors/${gone.id}/decision`, { admit: true }), 404, "visit_not_waiting");
    const v = await signIn("Robert Marchetti");
    const id = (await admin.query(`INSERT INTO safety_incidents(district_id,school_id,kind,is_drill,status,initiated_by,confirmed_by,confirmed_at) VALUES ($1,$2,'lockdown',false,'active',$3,$3,now()) RETURNING id`, [ID.d1, ID.s1, USERS.supt1[0]])).rows[0].id;
    expect(await call("p1", "POST", `/api/visitors/${v.id}/decision`, { admit: true }), 409, "visits_suspended");
    expect(await call("p1", "POST", `/api/visitors/${v.id}/decision`, { admit: false }), 200);
    await admin.query("DELETE FROM safety_incidents WHERE id=$1", [id]);
  });

  it("the principal names a safety contact, who decides but doesn't keep the list or work the desk", async () => {
    assert.deepEqual(expect(await call("coun1", "GET", "/api/visitors/me"), 200), { worksDesk: false, namesStaff: false, keepsList: false, decides: false, readsRoster: false, viewsIds: false });
    const named = expect(await call("p1", "POST", "/api/visitors/staff", { userId: CUSTOM.coun1[0], duty: "safety_contact" }), 201);
    expect(await call("p1", "POST", "/api/visitors/staff", { userId: CUSTOM.coun1[0], duty: "guard" }), 400);
    assert.deepEqual(expect(await call("coun1", "GET", "/api/visitors/me"), 200), { worksDesk: false, namesStaff: false, keepsList: false, decides: true, readsRoster: false, viewsIds: false });
    const v = await signIn("Robert Marchetti");
    assert.equal((await notices(v.id, CUSTOM.coun1[0])).length, 1);
    assert.ok((await checks("coun1")).some(x => x.id === v.id));
    expect(await call("coun1", "GET", "/api/visitors"), 403);
    expect(await call("coun1", "GET", "/api/visitors/no-entry"), 403);
    expect(await call("coun1", "POST", `/api/visitors/${v.id}/decision`, { admit: false }), 200);
    expect(await call("p1", "POST", `/api/visitors/staff/${named.id}/remove`, {}), 200);
    expect(await call("coun1", "GET", "/api/visitors/checks"), 403);
  });

  it("an entry taken off stops matching at once and is deleted after 60 days", async () => {
    const e = expect(await call("p1", "POST", "/api/visitors/no-entry", { personName: "Quincy Underhill" }), 201);
    assert.equal((await signIn("Quincy Underhill")).officeCheck, "waiting");
    expect(await call("p1", "POST", `/api/visitors/no-entry/${e.id}/remove`, {}), 200);
    assert.equal((await signIn("Quincy Underhill")).officeCheck, "clear");
    await owner.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await owner.query("UPDATE school_no_entry_list SET removed_at=now()-interval '61 days' WHERE id=$1", [e.id]);
    const r = await run(["src/retention.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual((await admin.query("SELECT person_name FROM school_no_entry_list WHERE id = ANY($1)", [[e.id, entry.id]])).rows.map(x => x.person_name), ["Robert Marchetti"]);
  });
});
