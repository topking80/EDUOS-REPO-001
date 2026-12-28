// VISIT-01 slice 1 (db/415, src/visitor-routes.js): the front-office visitor desk. The principal
// names who works it; the desk signs visitors in and out at that school only; no visit starts in a
// lockdown or its drill; records go after 60 days unless the day had a real emergency.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const CUSTOM = {
  sec1: ["a0000000-0000-4000-8000-0000000000d1", "desk-secretary", "school_secretary", ID.d1, ID.s1],
  secOff: ["a0000000-0000-4000-8000-0000000000d2", "secretary-not-named", "school_secretary", ID.d1, ID.s1],
  sro1: ["a0000000-0000-4000-8000-0000000000d3", "desk-sro", "sro", ID.d1, ID.s1],
  sec2: ["a0000000-0000-4000-8000-0000000000d4", "desk-secretary-s2", "school_secretary", ID.d1, ID.s2],
  vol: ["a0000000-0000-4000-8000-0000000000d5", "desk-volunteer", "volunteer", ID.d1, ID.s1],
  chief: ["a0000000-0000-4000-8000-0000000000d6", "desk-chief", "chief_of_staff", ID.d1, null]
};

describe("VISIT-01 visitor desk", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, env, admin, owner, runtime;
  const s = {};
  const call = (who, method, path, body) => client(server.base, s[who])(method, path, body);
  const contractor = (extra = {}) => ({ requestId: randomUUID(), visitorName: "Casey Boiler", visitorType: "contractor", reason: "repair", destination: "facilities", idType: "drivers_license", ...extra });
  const expect = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); return r.body?.data; };
  const signIn = async (who, extra) => expect(await call(who, "POST", "/api/visitors", contractor(extra)), 201);
  const list = async who => expect(await call(who, "GET", "/api/visitors"), 200);
  const incident = async (kind, isDrill, status, { school = ID.s1, ago = "0 days" } = {}) => (await admin.query(
    `INSERT INTO safety_incidents(district_id, school_id, kind, is_drill, status, initiated_by, initiated_at, confirmed_by, confirmed_at, closed_by, closed_at)
     VALUES ($1,$2,$3,$4,$5::text,$6,now()-$7::interval,$6,now()-$7::interval,CASE WHEN $5::text='closed' THEN $6::uuid END,CASE WHEN $5::text='closed' THEN now()-$7::interval END) RETURNING id`,
    [ID.d1, school, kind, isDrill, status, USERS.supt1[0], ago])).rows[0].id;
  const as = async (who, fn) => {
    const [userId, , role, districtId, schoolId] = CUSTOM[who] || [USERS[who][0], null, USERS[who][3][0][2], ID.d1, USERS[who][3][0][1] ? ID[USERS[who][3][0][1]] : null];
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.membership_role',$3,true),set_config('app.school_id',$4,true)",
        [districtId, userId, role, schoolId ?? ""]);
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
    for (const [userId, subject, role, districtId, schoolId] of Object.values(CUSTOM)) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$3,$4)", [userId, idp.issuer, subject, `${subject}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [userId, districtId, schoolId, role]);
    }
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of [...Object.keys(CUSTOM), "p1", "p2", "vp1", "t1", "pa", "pu", "supt1", "supt2"]) {
      const subject = CUSTOM[n]?.[1] ?? n;
      s[n] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
    }
    expect(await call("p1", "POST", "/api/visitors/staff", { userId: CUSTOM.sec1[0] }), 201);
    expect(await call("p2", "POST", "/api/visitors/staff", { userId: CUSTOM.sec2[0] }), 201);
  });
  after(async () => { await runtime?.end(); await owner?.end(); await admin?.end(); await server?.stop(); await idp?.close(); await db?.drop(); });

  it("the desk signs a contractor in and out, with both times and both staff names", async () => {
    const v = await signIn("sec1");
    let d = await list("sec1");
    assert.deepEqual(d.onSite.map(x => [x.id, x.visitorName, x.visitorType, x.reason, x.destination, x.idType, x.signedInBy]), [[v.id, "Casey Boiler", "contractor", "repair", "facilities", "drivers_license", "desk-secretary"]]);
    assert.equal(d.suspended, false);
    expect(await call("p1", "POST", `/api/visitors/${v.id}/sign-out`, {}), 200);
    d = await list("p1");
    assert.deepEqual(d.onSite, []);
    const left = d.left.find(x => x.id === v.id);
    assert.equal(left.signedOutBy, "Principal S1"); assert.ok(left.signedInAt && left.signedOutAt);
    expect(await call("sec1", "POST", `/api/visitors/${v.id}/sign-out`, {}), 409, "already_signed_out");
    const { rows } = await admin.query("SELECT action, detail AS d FROM audit_events WHERE resource_type='school_visit' AND resource_id=$1 ORDER BY action", [v.id]);
    assert.deepEqual(rows.map(r => r.action), ["sign_in", "sign_out"]);
    assert.ok(!JSON.stringify(rows).includes("Casey"), "no visitor name in the audit log");
  });

  it("a double click signs one visitor in once", async () => {
    const body = contractor({ visitorName: "Double Click" });
    const [a, b] = await Promise.all([call("sec1", "POST", "/api/visitors", body), call("sec1", "POST", "/api/visitors", body)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 201]);
    assert.equal(a.body.data.id, b.body.data.id);
    assert.equal((await list("sec1")).onSite.filter(x => x.visitorName === "Double Click").length, 1);
  });

  it("only the principal, a vice principal and the staff they name work the desk", async () => {
    const v = await signIn("vp1", { visitorName: "Seen by few" });
    for (const who of ["secOff", "sro1", "t1", "pa", "pu", "vol", "chief", "supt1", "supt2"]) {
      expect(await call(who, "GET", "/api/visitors"), 403);
      expect(await call(who, "POST", "/api/visitors", contractor()), 403);
      expect(await call(who, "POST", `/api/visitors/${v.id}/sign-out`, {}), 403);
      expect(await call(who, "GET", "/api/visitors/hosts?q=te"), 403);
      expect(await call(who, "GET", "/api/visitors/staff"), 403);
      expect(await call(who, "POST", "/api/visitors/staff", { userId: CUSTOM.sro1[0] }), 403);
      if (who !== "supt2") assert.equal(await as(who, c => c.query("SELECT 1 FROM school_visits").then(r => r.rowCount)), 0, `${who} reads no row`);
    }
    assert.equal((await fetch(`${server.base}/api/visitors`)).status, 401);
    expect(await call("sec1", "POST", "/api/visitors/staff", { userId: CUSTOM.sro1[0] }), 403, "forbidden");
    assert.deepEqual(expect(await call("secOff", "GET", "/api/visitors/me"), 200), { worksDesk: false, namesStaff: false, keepsList: false, decides: false, readsRoster: false, viewsIds: false });
    assert.deepEqual(expect(await call("sec1", "GET", "/api/visitors/me"), 200), { worksDesk: true, namesStaff: false, keepsList: false, decides: false, readsRoster: true, viewsIds: false });
  });

  it("another school's desk sees and changes nothing here", async () => {
    const v = await signIn("sec1", { visitorName: "School One Only" });
    for (const who of ["sec2", "p2"]) {
      assert.ok(!JSON.stringify(await list(who)).includes("School One Only"), who);
      expect(await call(who, "POST", `/api/visitors/${v.id}/sign-out`, {}), 404, "visit_not_found");
    }
    await as("sec2", async c => {
      assert.equal((await c.query("SELECT 1 FROM school_visits WHERE id=$1", [v.id])).rowCount, 0);
      assert.equal((await c.query("UPDATE school_visits SET signed_out_by=$2 WHERE id=$1", [v.id, CUSTOM.sec2[0]])).rowCount, 0);
    });
    await as("sec2", c => assert.rejects(c.query(`INSERT INTO school_visits(district_id,school_id,request_id,visitor_name,visitor_type,reason,destination,id_type,signed_in_by)
      VALUES ($1,$2,gen_random_uuid(),'X Y','other','other','other','none',$3)`, [ID.d1, ID.s1, CUSTOM.sec2[0]]), e => e.code === "42501" || e.code === "23514"));
  });

  it("naming: eligible staff only, once; taking someone off ends their access", async () => {
    const staff = expect(await call("p1", "GET", "/api/visitors/staff"), 200);
    assert.deepEqual(staff.staff.map(x => x.displayName), ["desk-secretary"]);
    assert.ok(staff.eligible.some(x => x.userId === CUSTOM.sro1[0]) && !staff.eligible.some(x => [CUSTOM.vol[0], USERS.pa[0], USERS.p1[0], CUSTOM.sec2[0]].includes(x.userId)));
    for (const userId of [CUSTOM.vol[0], USERS.pa[0], CUSTOM.sec2[0], USERS.pu[0]]) expect(await call("p1", "POST", "/api/visitors/staff", { userId }), 409, "not_eligible");
    expect(await call("p1", "POST", "/api/visitors/staff", { userId: CUSTOM.sec1[0] }), 409, "already_named");
    const named = expect(await call("vp1", "POST", "/api/visitors/staff", { userId: CUSTOM.sro1[0] }), 201);
    expect(await call("sro1", "GET", "/api/visitors"), 200);
    expect(await call("p2", "POST", `/api/visitors/staff/${named.id}/remove`, {}), 404);
    expect(await call("p1", "POST", `/api/visitors/staff/${named.id}/remove`, {}), 200);
    expect(await call("p1", "POST", `/api/visitors/staff/${named.id}/remove`, {}), 404);
    expect(await call("sro1", "GET", "/api/visitors"), 403);
  });

  it("the host is told their visitor arrived, with no visitor name", async () => {
    const hosts = expect(await call("sec1", "GET", "/api/visitors/hosts?q=teach"), 200);
    assert.ok(hosts.some(x => x.userId === USERS.t1[0]) && hosts.every(x => Object.keys(x).length === 2));
    await signIn("sec1", { visitorName: "Morgan Guest", visitorType: "guest_speaker", reason: "classroom_visit", destination: null, hostUserId: USERS.t1[0] });
    const { rows } = await admin.query("SELECT recipient_user_id,title,body FROM notification_outbox WHERE ref_type='school_visit' AND channel='in_app'");
    assert.equal(rows.length, 1); assert.equal(rows[0].recipient_user_id, USERS.t1[0]);
    assert.equal(rows[0].title, "Your visitor has arrived"); assert.ok(!`${rows[0].title} ${rows[0].body}`.includes("Morgan"));
    for (const hostUserId of [USERS.pa[0], USERS.p2[0], CUSTOM.sec2[0]]) expect(await call("sec1", "POST", "/api/visitors", contractor({ hostUserId })), 409, "host_not_found");
  });

  it("no visit starts in a lockdown or a lockdown drill; people can still be signed out", async () => {
    const v = await signIn("sec1", { visitorName: "Already Here" });
    for (const drill of [false, true]) {
      const id = await incident("lockdown", drill, "active");
      expect(await call("sec1", "POST", "/api/visitors", contractor()), 409, "visits_suspended");
      assert.equal((await list("sec1")).suspended, true);
      await as("sec1", c => assert.rejects(c.query(`INSERT INTO school_visits(district_id,school_id,request_id,visitor_name,visitor_type,reason,destination,id_type,signed_in_by)
        VALUES ($1,$2,gen_random_uuid(),'X Y','other','other','other','none',$3)`, [ID.d1, ID.s1, CUSTOM.sec1[0]]), { code: "23514" }));
      if (drill) expect(await call("sec1", "POST", `/api/visitors/${v.id}/sign-out`, {}), 200);
      await admin.query("UPDATE safety_incidents SET status='closed', closed_by=$2, closed_at=now() WHERE id=$1", [id, USERS.supt1[0]]);
    }
    const other = await incident("lockdown", false, "active", { school: ID.s2 });
    await signIn("sec1");
    await admin.query("DELETE FROM safety_incidents WHERE id=$1", [other]);
  });

  it("bad input is refused, and nobody rewrites a visit", async () => {
    for (const bad of [{ visitorName: " " }, { visitorName: "x".repeat(121) }, { visitorType: "vendor" }, { reason: "to see Alice" }, { destination: "roof" }, { destination: null }, { idType: null },
      { requestId: "1" }, { hostUserId: "x" }, { note: "Alice's mother" }]) expect(await call("sec1", "POST", "/api/visitors", contractor(bad)), 400, "invalid_visit");
    expect(await call("sec1", "GET", "/api/visitors/hosts?q=t"), 400);
    expect(await call("sec1", "POST", "/api/visitors/nope/sign-out", {}), 400);
    const v = await signIn("sec1");
    for (const sql of ["UPDATE school_visits SET visitor_name='Other' WHERE id=$1", "UPDATE school_visits SET signed_in_at=now() WHERE id=$1", "DELETE FROM school_visits WHERE id=$1"])
      await as("sec1", c => assert.rejects(c.query(sql, [v.id]), { code: "42501" }));
    const noCsrf = await fetch(`${server.base}/api/visitors`, { method: "POST", headers: { cookie: s.sec1.cookie, "content-type": "application/json" }, body: JSON.stringify(contractor()) });
    assert.equal(noCsrf.status, 403);
  });

  it("records go after 60 days, except from a day with a real emergency; an open visit from an earlier day stays on the list", async () => {
    await owner.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    const old = async (label, ago, open = false) => owner.query(`INSERT INTO school_visits(district_id,school_id,request_id,visitor_name,visitor_type,reason,destination,id_type,signed_in_by,signed_in_at,service_date,signed_out_by,signed_out_at)
      VALUES ($1,$2,gen_random_uuid(),$3,'delivery','delivery','front_office','none',$4,now()-$5::interval,((now()-$5::interval) AT TIME ZONE coalesce((SELECT timezone FROM schools WHERE id=$2),'UTC'))::date,$6,$7)`, [ID.d1, ID.s1, label, CUSTOM.sec1[0], ago, open ? null : CUSTOM.sec1[0], open ? null : new Date(Date.now() - 86400000)]);
    await old("Kept 59", "59 days"); await old("Gone 61", "61 days"); await old("Emergency 70", "70 days"); await old("Drill 80", "80 days"); await old("Open yesterday", "1 day", true);
    await incident("evacuate", false, "closed", { ago: "70 days" }); await incident("evacuate", true, "closed", { ago: "80 days" });
    assert.ok((await list("sec1")).onSite.some(x => x.visitorName === "Open yesterday" && x.earlierDay));
    const r = await run(["src/retention.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(r.code, 0, r.out);
    const names = (await admin.query("SELECT visitor_name FROM school_visits WHERE visitor_name ~ '[0-9]$' ORDER BY 1")).rows.map(x => x.visitor_name);
    assert.deepEqual(names, ["Emergency 70", "Kept 59"]);
  });
});
