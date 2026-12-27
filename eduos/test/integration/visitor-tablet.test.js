// VISIT-01 slice 6 (db/420, src/visitor-routes.js): self sign-in on the front-desk tablet. A one-time code pairs it; its
// key adds one visitor at a time at its own school and reads nothing back but whether to wait.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const CUSTOM = {
  sec1: ["a0000000-0000-4000-8000-0000000000a1", "tablet-secretary", "school_secretary", ID.s1],
  sro1: ["a0000000-0000-4000-8000-0000000000a2", "tablet-sro", "sro", ID.s1],
  coun1: ["a0000000-0000-4000-8000-0000000000a3", "tablet-counselor", "counselor", ID.s1],
  sro2: ["a0000000-0000-4000-8000-0000000000a4", "tablet-sro-s2", "sro", ID.s2],
  chief: ["a0000000-0000-4000-8000-0000000000a5", "tablet-chief", "chief_of_staff", null]
};

describe("VISIT-01 sign-in tablet", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, env, admin, owner, runtime;
  const s = {};
  const call = (who, method, path, body) => client(server.base, s[who])(method, path, body);
  const expect = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); return r.body?.data; };
  const as = async (who, fn) => {
    const [userId, , role, schoolId] = CUSTOM[who];
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.membership_role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, userId, role, schoolId ?? ""]);
      return await fn(runtime);
    } finally { await runtime.query("ROLLBACK"); }
  };

  const list = async who => expect(await call(who, "GET", "/api/visitors"), 200);
  const tablet = async (method, path, body, cookie, headers = { "x-eduos-visitor-tablet": "1" }) => {
    const r = await fetch(`${server.base}/api/visitor-tablet${path}`, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null), set: r.headers.get("set-cookie"), cache: r.headers.get("cache-control") };
  };
  const pair = async who => { const t = expect(await call(who, "POST", "/api/visitors/tablets", {}), 201), r = await tablet("POST", "/pair", { code: t.code.toLowerCase() }); expect(r, 201); return { ...t, set: r.set, cookie: r.set.split(";")[0] }; };
  const entry = (extra = {}) => ({ requestId: randomUUID(), visitorName: "Selma Signin", visitorType: "parent_guardian", reason: "meeting", destination: "front_office", ...extra });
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

  it("a principal's one-time code pairs one tablet; the key is a cookie scripts and other sites can't use", async () => {
    for (const who of ["sec1", "sro1", "t1", "pa", "supt1", "chief"]) { expect(await call(who, "POST", "/api/visitors/tablets", {}), 403); expect(await call(who, "GET", "/api/visitors/tablets"), 403); }
    const t = await pair("p1");
    assert.match(t.set, /HttpOnly/i); assert.match(t.set, /SameSite=Strict/i); assert.match(t.set, /Path=\/api\/visitor-tablet/);
    expect(await tablet("POST", "/pair", { code: t.code }), 400, "code_not_valid"); // used
    for (const code of [undefined, "", "ABCDE23456", "'; DROP--", { a: 1 }]) expect(await tablet("POST", "/pair", { code }), 400, "code_not_valid");
    const late = expect(await call("p1", "POST", "/api/visitors/tablets", {}), 201);
    await owner.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await owner.query("UPDATE school_visitor_tablets SET code_expires_at=now()-interval '1 second' WHERE id=$1", [late.id]);
    expect(await tablet("POST", "/pair", { code: late.code }), 400, "code_not_valid");
    const list = expect(await call("vp1", "GET", "/api/visitors/tablets"), 200);
    assert.deepEqual(list.map(x => x.id), [t.id]); assert.ok(!/hash|code|token/i.test(JSON.stringify(list)));
    await as("sec1", c => assert.rejects(c.query("SELECT token_hash FROM school_visitor_tablets"), { code: "42501" }));
    const state = await tablet("GET", "", undefined, t.cookie);
    assert.deepEqual(Object.keys(expect(state, 200)).sort(), ["schoolName", "suspended"]); assert.match(state.cache, /no-store/);
    for (const cookie of [undefined, "eduos_visitor_tablet=short", `eduos_visitor_tablet=${"A".repeat(43)}`]) expect(await tablet("GET", "", undefined, cookie), 401, "tablet_not_paired");
    expect(await call("p2", "POST", `/api/visitors/tablets/${t.id}/remove`, {}), 404);
    expect(await call("p1", "POST", `/api/visitors/tablets/${t.id}/remove`, {}), 200);
    expect(await tablet("GET", "", undefined, t.cookie), 401, "tablet_not_paired");
    expect(await tablet("POST", "/visits", entry(), t.cookie), 401, "tablet_not_paired");
  });

  it("a visitor signs in once and reads nothing back; the desk checks the ID and adds who they came to see", async () => {
    const { cookie } = await pair("p1"), e = entry();
    expect(await tablet("POST", "/visits", e, cookie, {}), 401, "tablet_not_paired"); // a form or another site can't add the header
    for (const bad of [{ visitorName: "x" }, { visitorType: "vip" }, { destination: null }, { hostUserId: USERS.t1[0] }, { idType: "passport" }, { requestId: "1" }]) expect(await tablet("POST", "/visits", entry(bad), cookie), 400, "invalid_visit");
    const both = await Promise.all([tablet("POST", "/visits", e, cookie), tablet("POST", "/visits", e, cookie)]);
    for (const r of both) assert.deepEqual([r.status, r.body], [201, { data: { outcome: "signed_in" } }]);
    const here = (await list("sec1")).onSite.filter(v => v.visitorName === "Selma Signin");
    assert.deepEqual(here.map(v => [v.byTablet, v.signedInBy, v.idType, v.hostName]), [[true, null, "unchecked", null]]);
    assert.ok(!(await list("p2")).onSite.length);
    for (const path of ["/api/visitors", "/api/visitors/me", "/api/visitors/hosts?q=te", `/api/visitors/${here[0].id}/id-image`, "/api/me"]) assert.equal((await fetch(server.base + path, { headers: { cookie } })).status, 401, path);
    const check = (who, body) => call(who, "POST", `/api/visitors/${here[0].id}/id-check`, body);
    expect(await check("sro1", { idType: "passport" }), 403); expect(await check("p2", { idType: "passport" }), 404, "nothing_to_check");
    for (const idType of ["unchecked", "library_card", null]) expect(await check("sec1", { idType }), 400);
    expect(await check("sec1", { idType: "passport", hostUserId: USERS.pa[0] }), 409, "host_not_found");
    const done = expect(await check("sec1", { idType: "passport", hostUserId: USERS.t1[0] }), 200);
    assert.deepEqual([done.idType, done.hostName], ["passport", USERS.t1[1] ? done.hostName : null]);
    assert.deepEqual((await notices(here[0].id)).map(n => [n.recipient_user_id, n.title]), [[USERS.t1[0], "Your visitor has arrived"]]);
    expect(await check("sec1", { idType: "none" }), 404, "nothing_to_check");
    await as("sec1", c => assert.rejects(c.query("UPDATE school_visits SET id_type='none', id_checked_by=$2 WHERE id=$1", [here[0].id, CUSTOM.sec1[0]]), { code: "23514" }));
    expect(await call("sec1", "POST", `/api/visitors/${here[0].id}/sign-out`, {}), 200);
    const audit = (await admin.query("SELECT action, actor_role, detail FROM audit_events WHERE resource_type='school_visit' AND resource_id=$1 ORDER BY occurred_at", [here[0].id])).rows;
    assert.deepEqual(audit.map(x => [x.action, x.actor_role])[0], ["sign_in", "visitor_tablet"]); assert.ok(!/Selma/.test(JSON.stringify(audit)));
  });

  it("a possible match hears only to wait and the deciders are told; a lockdown pauses the tablet", async () => {
    const { cookie } = await pair("vp1");
    expect(await call("p1", "POST", "/api/visitors/no-entry", { personName: "Quincy Underhill" }), 201);
    const r = await tablet("POST", "/visits", entry({ visitorName: "Quincey Underhil" }), cookie);
    assert.deepEqual([r.status, r.body], [201, { data: { outcome: "waiting" } }]);
    const v = (await list("sec1")).waiting.find(x => x.visitorName === "Quincey Underhil");
    assert.deepEqual((await notices(v.id)).map(n => n.recipient_user_id).sort(), [USERS.p1[0], USERS.vp1[0], CUSTOM.sro1[0]].sort());
    expect(await call("sro1", "POST", `/api/visitors/${v.id}/decision`, { admit: false }), 200);
    const id = (await admin.query(`INSERT INTO safety_incidents(district_id,school_id,kind,is_drill,status,initiated_by,confirmed_by,confirmed_at) VALUES ($1,$2,'lockdown',true,'active',$3,$3,now()) RETURNING id`, [ID.d1, ID.s1, USERS.supt1[0]])).rows[0].id;
    assert.equal(expect(await tablet("GET", "", undefined, cookie), 200).suspended, true);
    expect(await tablet("POST", "/visits", entry(), cookie), 409, "visits_suspended");
    await admin.query("DELETE FROM safety_incidents WHERE id=$1", [id]);
  });
});
