// VISIT-01 slice 4 (db/418, src/visitor-routes.js): badge numbers, a volunteer's certification and the custody warning.
// The desk is never told about custody; the deciders learn only that a visitor needs a look.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const CUSTOM = {
  sec1: ["a0000000-0000-4000-8000-0000000000c1", "extra-secretary", "school_secretary", ID.s1],
  sro1: ["a0000000-0000-4000-8000-0000000000c2", "extra-sro", "sro", ID.s1],
  coun1: ["a0000000-0000-4000-8000-0000000000c3", "extra-counselor", "counselor", ID.s1],
  vol: ["a0000000-0000-4000-8000-0000000000c6", "Vera Certified", "volunteer", ID.s1],
  volOld: ["a0000000-0000-4000-8000-0000000000c7", "Otto Lapsed", "volunteer", ID.s1],
  volUnchecked: ["a0000000-0000-4000-8000-0000000000c8", "Nell Unchecked", "volunteer", ID.s1],
  sro2: ["a0000000-0000-4000-8000-0000000000c4", "extra-sro-s2", "sro", ID.s2],
  chief: ["a0000000-0000-4000-8000-0000000000c5", "extra-chief", "chief_of_staff", null]
};

describe("VISIT-01 badges and warnings", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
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

  const list = async who => expect(await call(who, "GET", "/api/visitors"), 200);
  const warnings = async who => expect(await call(who, "GET", "/api/visitors/warnings"), 200);
  const notices = async ref => (await admin.query("SELECT recipient_user_id, title, body FROM notification_outbox WHERE ref_type='school_visit' AND ref_id=$1 AND channel='in_app'", [ref])).rows;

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

  it("the principal picks the badge; with one on, each visit gets the day's next number, even at two desks at once", async () => {
    assert.equal((await list("sec1")).badge, "none");
    assert.equal((await signIn("No Badge")).badgeNumber, null);
    for (const who of ["sec1", "sro1", "t1", "pa", "supt1", "chief"]) expect(await call(who, "PUT", "/api/visitors/settings", { badge: "printed" }), 403);
    expect(await call("p1", "PUT", "/api/visitors/settings", { badge: "gold" }), 400, "invalid_badge");
    expect(await call("p1", "PUT", "/api/visitors/settings", { badge: "printed" }), 200);
    expect(await call("vp1", "PUT", "/api/visitors/settings", { badge: "sticker" }), 200);
    assert.equal((await list("sec1")).badge, "sticker");
    assert.equal((await list("p2")).badge, "none", "another school keeps its own choice");
    const numbers = (await Promise.all(["Al One", "Bo Two", "Cy Three"].map(n => signIn(n)))).map(v => v.badgeNumber);
    assert.deepEqual(numbers.sort(), [1, 2, 3]);
    await as("sec1", async c => assert.equal((await c.query("UPDATE school_visitor_settings SET badge='none'")).rowCount, 0));
    expect(await call("p1", "PUT", "/api/visitors/settings", { badge: "none" }), 200);
  });

  it("the desk sees a volunteer's certification; an expired one warns the deciders and still signs in", async () => {
    // Otto's expired certification has no checked-adult mark (db/426): expired still wins. Nell's live one has none either (db/427).
    await admin.query("INSERT INTO volunteer_certifications(district_id,school_id,user_id,expires_on,certified_by,adult_id_seen) VALUES ($1,$2,$3,current_date+90,$6,true),($1,$2,$4,current_date-3,$6,false),($1,$2,$5,current_date+90,$6,false)",
      [ID.d1, ID.s1, CUSTOM.vol[0], CUSTOM.volOld[0], CUSTOM.volUnchecked[0], USERS.p1[0]]);
    const extra = { visitorType: "volunteer", reason: "volunteering" };
    const ok = await signIn("Vera Certified", extra), old = await signIn("Otto Lapsed", extra), unknown = await signIn("Uma Unknown", extra), unchecked = await signIn("Nell Unchecked", extra);
    assert.deepEqual([ok, old, unknown, unchecked].map(v => v.volunteerCheck), ["current", "expired", "not_found", "needs_id_check"]);
    // Owner, 28 December, "Flag at the desk only": the desk reads it; the deciders get no warning and no notice.
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM school_visit_warnings WHERE visit_id=$1", [unchecked.id])).rows[0].n, 0);
    assert.equal((await notices(unchecked.id)).length, 0);
    assert.equal((await list("sec1")).onSite.find(v => v.id === unchecked.id).volunteerCheck, "needs_id_check");
    assert.equal((await signIn("Otto Lapsed")).volunteerCheck, null, "only when they come as a volunteer");
    assert.equal(old.officeCheck, "clear");
    assert.deepEqual((await notices(old.id)).map(n => n.recipient_user_id).sort(), [USERS.p1[0], USERS.vp1[0], CUSTOM.sro1[0]].sort());
    assert.equal((await notices(ok.id)).length + (await notices(unknown.id)).length, 0);
    assert.deepEqual((await warnings("sro1")).map(w => [w.id, w.warnings]), [[old.id, ["volunteer_expired"]]]);
    for (const who of ["p2", "sro2"]) assert.deepEqual(await warnings(who), []);
    for (const who of ["sec1", "coun1", "t1", "pa", "supt1", "chief"]) expect(await call(who, "GET", "/api/visitors/warnings"), 403);
  });

  it("custody: nothing with the choice off; on for the district or one school, the deciders are told to look and nobody learns why", async () => {
    const student = (await admin.query("SELECT id FROM students WHERE school_id=$1 LIMIT 1", [ID.s1])).rows[0].id;
    await admin.query("UPDATE users SET display_name='Gale Guardian' WHERE id=$1", [USERS.pa[0]]);
    await admin.query("INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by) VALUES ($1,$2,$3,$4,'court_order','Order seven of nine',$5)", [ID.d1, ID.s1, student, USERS.pa[0], USERS.p1[0]]);
    const come = who => signIn("Gale Gardian", { visitorType: "parent_guardian" }, who);
    const scope = (who, body) => call(who, "PUT", "/api/custody-scope", body);
    assert.equal((await notices((await come()).id)).length, 0, "off by default");
    expect(await scope("p1", { level: "school", parentApp: null, safetyAlerts: null, visitorDesk: false }), 400);
    expect(await scope("sec1", { level: "school", parentApp: null, safetyAlerts: null, visitorDesk: true }), 403);
    expect(await scope("p1", { level: "school", parentApp: null, safetyAlerts: null, visitorDesk: true }), 200);
    expect(await scope("p1", { level: "school", parentApp: null, safetyAlerts: null }), 200);
    assert.equal(expect(await call("p1", "GET", "/api/custody-scope"), 200).school.visitorDesk, true, "an app that doesn't send the choice leaves it alone");
    const v = await come();
    assert.equal(v.officeCheck, "clear");
    const told = await notices(v.id);
    assert.equal(told.length, 3);
    const w = (await warnings("sro1")).find(x => x.id === v.id);
    assert.deepEqual(w.warnings, ["custody"]);
    const audit = (await admin.query("SELECT action, detail FROM audit_events WHERE resource_type='school_visit' AND resource_id=$1", [v.id])).rows;
    for (const x of [told, audit, v, (await list("sec1")).onSite.find(y => y.id === v.id)]) assert.ok(!/custody|court|order|restrict|Guardian|warning/.test(JSON.stringify(x)), JSON.stringify(x));
    await as("sec1", c => assert.rejects(c.query("SELECT 1 FROM school_visit_warnings"), { code: "42501" }));
    expect(await scope("p1", { level: "school", parentApp: null, safetyAlerts: null, visitorDesk: null }), 200);
    assert.equal((await notices((await come()).id)).length, 0);
    expect(await scope("supt1", { level: "district", parentApp: false, safetyAlerts: false, visitorDesk: true }), 200);
    assert.equal((await notices((await come()).id)).length, 3, "the district's choice reaches every school");
    assert.equal((await notices((await come("p2")).id)).length, 0, "a school with no such student hears nothing");
    await admin.query("UPDATE student_custody_restrictions SET lifted_at=now(), lifted_by=$1, lift_note='No longer needed' WHERE restricted_user_id=$2", [USERS.p1[0], USERS.pa[0]]);
    assert.equal((await notices((await come()).id)).length, 0, "a lifted restriction warns nobody");
  });
});
