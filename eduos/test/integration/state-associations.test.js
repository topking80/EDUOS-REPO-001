// ATH-14 state association accounts, slice 1 (db/355), against real
// PostgreSQL as the runtime role. A district's superintendent or district IT
// proposes an association and vouches for it; three different districts (or
// the platform operator's script) activate it; its staff are viewer accounts
// who take an invite to their verified email; only the admin group runs the
// page, titles, staff and chairs; the public page shows a contact only once
// that person turns it on. Negative cases throughout.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/state-associations.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const D3 = "d3000000-0000-4000-8000-000000000003";

describe("ATH-14 state association accounts", { skip, concurrency: false }, () => {
  let db, district, google, server, admin, appDb, env;
  const s = {}, v = {};
  let A, B, staffA, titles, ath, chair;
  const extra = { itd2: [crypto.randomUUID(), "d2", "it_admin"], supt3: [crypto.randomUUID(), D3, "superintendent"] };
  const as = who => client(server.base, s[who] || v[who] || { cookie: "", csrf: "" });
  const ok = async (p, code = 200) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = async (p, code, error) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); };

  async function viewerSession(sub) {
    const start = await fetch(`${server.base}/auth/viewer/google/login`, { redirect: "manual" });
    const a = new URL(start.headers.get("location"));
    const code = crypto.randomBytes(12).toString("hex");
    google.codes.set(code, { sub, nonce: a.searchParams.get("nonce"), email: `${sub}@example.test`, email_verified: true, name: sub });
    const cb = await fetch(`${server.base}/auth/viewer/google/callback?code=${code}&state=${encodeURIComponent(a.searchParams.get("state"))}`,
      { redirect: "manual", headers: { cookie: cookieOf(start, "eduos_viewer_state_") } });
    const cookie = cookieOf(cb, "eduos_session=");
    assert.ok(cookie, `viewer ${sub} signed in`);
    const csrf = (await (await fetch(`${server.base}/api/csrf`, { headers: { cookie } })).json()).csrfToken;
    return { cookie, csrf };
  }
  const asRole = async ([role, user, school, districtId = ID.d1], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)",
        [districtId, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const proposal = (changes = {}) => ({ name: "University Interscholastic League", shortName: "UIL", state: "TX", website: "https://www.uiltexas.org",
    staffPageUrl: "https://www.uiltexas.org/athletics/contact", sports: ["Football", "Basketball"], firstAdminName: "Exec A", firstAdminEmail: "Exec-A@Example.test", ...changes });

  before(async () => {
    db = await createDatabase();
    [district, google] = await Promise.all([startIdp(), startIdp()]);
    env = baseEnv({ OIDC_ISSUER: district.issuer, EDUOS_APP_ROLE: db.names.app,
      VIEWER_GOOGLE_CLIENT_ID: "eduos-it", VIEWER_GOOGLE_CLIENT_SECRET: "g-secret", VIEWER_GOOGLE_ISSUER: google.issuer });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, district.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    await admin.query("INSERT INTO districts(id,name) VALUES ($1,'D3')", [D3]);
    for (const [name, [user, d, role]] of Object.entries(extra)) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$3,$4)", [user, district.issuer, name, `${name}@district.test`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default,status) VALUES ($1,$2,NULL,$3,true,'active')", [user, ID[d] ?? d, role]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "supt1b", "supt2", "p1", "t1", "pa", ...Object.keys(extra)]) {
      s[n] = await login(server.base, district, n, { email_verified: true, email: USERS[n]?.[2] ?? `${n}@district.test` });
      assert.equal(s[n].status, 303, n);
    }
    for (const n of ["exec-a", "exec-b", "ath", "intruder"]) v[n] = await viewerSession(n);
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.(); });

  it("only a district's superintendent or district IT proposes; the association starts pending and hidden", async () => {
    for (const n of ["p1", "t1", "pa"]) await err(as(n)("POST", "/api/district/associations", proposal()), 403, "district_leader_required");
    for (const n of ["p1", "t1"]) await err(as(n)("GET", "/api/district/associations"), 403);
    await err(as("exec-a")("POST", "/api/district/associations", proposal()), 403);
    await err(as("supt1")("POST", "/api/district/associations", proposal({ website: "http://www.uiltexas.org" })), 400, "invalid_association");
    await err(as("supt1")("POST", "/api/district/associations", proposal({ state: "XX" })), 400, "invalid_association");
    await err(as("supt1")("POST", "/api/district/associations", proposal({ shortName: "x".repeat(21) })), 400, "invalid_association");
    await err(as("supt1")("POST", "/api/district/associations", proposal({ sports: Array(31).fill("Golf") })), 400, "invalid_association");
    ({ id: A } = await ok(as("supt1")("POST", "/api/district/associations", proposal()), 201));
    ({ id: B } = await ok(as("itd2")("POST", "/api/district/associations", proposal({ name: "Texas Association of Private and Parochial Schools",
      shortName: "TAPPS", website: "https://www.tapps.biz", staffPageUrl: "https://www.tapps.biz/staff", firstAdminName: "Exec B", firstAdminEmail: "exec-b@example.test" })), 201));
    // The database refuses the same for a principal and a teacher.
    for (const who of [["principal", USERS.p1[0], ID.s1], ["teacher", USERS.t1[0], ID.s1], ["superintendent", crypto.randomUUID(), null]])
      await assert.rejects(asRole(who, "SELECT eduos_state_association_propose('X','X','TX','https://x.test','https://x.test',NULL,'A','a@b.test')"), e => e.code === "42501", who[0]);
    await err(as("")("GET", `/api/associations/${A}`), 404, "association_not_found");
    await err(as("")("GET", "/api/associations/not-a-uuid"), 404, "association_not_found");
    assert.deepEqual(await ok(as("")("GET", "/api/associations")), []);
    // Invites to a pending association aren't offered yet.
    assert.deepEqual(await ok(as("exec-a")("GET", "/api/viewer/associations")), { memberships: [], invites: [] });
    const list = await ok(as("supt2")("GET", "/api/district/associations"));
    assert.deepEqual(list.map(a => [a.shortName, a.status, a.vouches, a.vouchedByUs, a.proposedByUs]), [["TAPPS", "pending", 0, false, true], ["UIL", "pending", 0, false, false]]);
  });

  it("vouches from one and two districts keep it pending; the third district activates it; one vouch per district", async () => {
    for (const n of ["p1", "t1", "pa"]) await err(as(n)("POST", `/api/district/associations/${A}/vouch`, {}), 403);
    await assert.rejects(asRole(["teacher", USERS.t1[0], ID.s1], "SELECT eduos_state_association_vouch($1)", [A]), e => e.code === "42501");
    assert.deepEqual(await ok(as("supt1")("POST", `/api/district/associations/${A}/vouch`, {})), { status: "pending", vouches: 1 });
    await err(as("supt1")("POST", `/api/district/associations/${A}/vouch`, {}), 409, "already_vouched");
    await err(as("supt1b")("POST", `/api/district/associations/${A}/vouch`, {}), 409, "already_vouched");
    await err(as("supt1")("POST", `/api/district/associations/${crypto.randomUUID()}/vouch`, {}), 404, "association_not_found");
    assert.deepEqual(await ok(as("itd2")("POST", `/api/district/associations/${A}/vouch`, {})), { status: "pending", vouches: 2 });
    await err(as("")("GET", `/api/associations/${A}`), 404);
    assert.deepEqual(await ok(as("supt3")("POST", `/api/district/associations/${A}/vouch`, {})), { status: "active", vouches: 3 });
    await err(as("supt2")("POST", `/api/district/associations/${A}/vouch`, {}), 409, "not_pending");
    const [uil] = (await ok(as("supt1")("GET", "/api/district/associations"))).filter(a => a.id === A);
    assert.deepEqual([uil.status, uil.vouches, uil.vouchedByUs, uil.proposedByUs], ["active", 3, true, true]);
    assert.deepEqual(await ok(as("")("GET", "/api/associations")), [{ id: A, name: "University Interscholastic League", shortName: "UIL", state: "TX", website: "https://www.uiltexas.org" }]);
    const audit = (await admin.query("SELECT actor, action FROM state_association_audit_events WHERE association_id=$1 ORDER BY id", [A])).rows;
    assert.deepEqual(audit.map(r => r.action), ["proposed", "vouched", "vouched", "vouched", "activated"]);
  });

  it("the platform operator's script activates a pending association, and nothing else", async () => {
    const bad = await run(["scripts/activate-state-association.js", "not-a-uuid"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.notEqual(bad.code, 0);
    const missing = await run(["scripts/activate-state-association.js", crypto.randomUUID()], { ...env, DATABASE_URL: db.ownerUrl });
    assert.notEqual(missing.code, 0);
    assert.match(missing.out, /not found/);
    const r = await run(["scripts/activate-state-association.js", B], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(r.code, 0, r.out);
    const again = await run(["scripts/activate-state-association.js", B], { ...env, DATABASE_URL: db.ownerUrl });
    assert.notEqual(again.code, 0, "an active association isn't activated twice");
    const ev = (await admin.query("SELECT actor, actor_user_id, actor_district_id FROM state_association_audit_events WHERE association_id=$1 AND action='activated'", [B])).rows;
    assert.deepEqual(ev, [{ actor: "platform_operator", actor_user_id: null, actor_district_id: null }]);
    assert.equal((await admin.query("SELECT activated_by FROM state_associations WHERE id=$1", [B])).rows[0].activated_by, "platform_operator");
  });

  it("an invite is taken only by the viewer whose verified email it names", async () => {
    const mine = await ok(as("exec-a")("GET", "/api/viewer/associations"));
    assert.deepEqual(mine.memberships, []);
    assert.deepEqual(mine.invites.map(i => [i.associationId, i.name, i.title]), [[A, "University Interscholastic League", "Executive Director"]]);
    staffA = mine.invites[0].staffId;
    assert.deepEqual(await ok(as("intruder")("GET", "/api/viewer/associations")), { memberships: [], invites: [] });
    await err(as("intruder")("POST", `/api/viewer/associations/invites/${staffA}/accept`, {}), 404, "invite_not_found");
    await err(as("supt1")("POST", `/api/viewer/associations/invites/${staffA}/accept`, {}), 403);
    await err(as("supt1")("GET", "/api/viewer/associations"), 403);
    await err(as("exec-a")("GET", "/api/district/associations"), 403);
    assert.deepEqual(await ok(as("exec-a")("POST", `/api/viewer/associations/invites/${staffA}/accept`, {})), { associationId: A });
    await err(as("exec-a")("POST", `/api/viewer/associations/invites/${staffA}/accept`, {}), 404, "invite_not_found");
    const after = await ok(as("exec-a")("GET", "/api/viewer/associations"));
    assert.deepEqual(after.memberships.map(m => [m.associationId, m.shortName, m.state, m.staffId, m.title, m.roleGroup, m.admin]),
      [[A, "UIL", "TX", staffA, "Executive Director", "admin", true]]);
    assert.deepEqual(after.invites, []);
    const b = (await ok(as("exec-b")("GET", "/api/viewer/associations"))).invites;
    assert.deepEqual(await ok(as("exec-b")("POST", `/api/viewer/associations/invites/${b[0].staffId}/accept`, {})), { associationId: B });
  });

  it("the admin keeps the page, adds and maps titles, invites staff, and adds and removes chairs", async () => {
    await ok(as("exec-a")("POST", `/api/viewer/associations/${A}/page`, { website: "https://www.uiltexas.org", staffPageUrl: "https://www.uiltexas.org/athletics/contact",
      staffPageReadOn: "2026-12-20", sports: ["Football", "Basketball", "Volleyball"] }));
    await err(as("exec-a")("POST", `/api/viewer/associations/${A}/page`, { website: "https://www.uiltexas.org", staffPageUrl: "https://x.test", staffPageReadOn: "2026-02-30", sports: [] }), 400, "invalid_page");
    const { id: dirAth } = await ok(as("exec-a")("POST", `/api/viewer/associations/${A}/titles`, { title: "Director of Athletics", roleGroup: "athletics" }), 201);
    await ok(as("exec-a")("POST", `/api/viewer/associations/${A}/titles`, { title: "Director of Communications", roleGroup: "staff" }), 201);
    await err(as("exec-a")("POST", `/api/viewer/associations/${A}/titles`, { title: "Director of Athletics", roleGroup: "officials" }), 409, "title_exists");
    await err(as("exec-a")("POST", `/api/viewer/associations/${A}/titles`, { title: "Boss", roleGroup: "superuser" }), 400, "invalid_title");
    await ok(as("exec-a")("POST", `/api/viewer/associations/${A}/titles/${dirAth}`, { title: "Athletic Director", roleGroup: "athletics" }));
    ({ id: ath } = await ok(as("exec-a")("POST", `/api/viewer/associations/${A}/staff`, { displayName: "Pat Athletics", email: "ATH@example.test", titleId: dirAth }), 201));
    await err(as("exec-a")("POST", `/api/viewer/associations/${A}/staff`, { displayName: "Pat Again", email: "ath@example.test", titleId: dirAth }), 409, "already_invited");
    await err(as("exec-a")("POST", `/api/viewer/associations/${A}/staff`, { displayName: "Nobody", email: "n@example.test", titleId: crypto.randomUUID() }), 404, "title_not_found");
    const { invites } = await ok(as("ath")("GET", "/api/viewer/associations"));
    assert.deepEqual(invites.map(i => [i.staffId, i.title]), [[ath, "Athletic Director"]]);
    await ok(as("ath")("POST", `/api/viewer/associations/invites/${ath}/accept`, {}));
    const { id: c1 } = await ok(as("exec-a")("POST", `/api/viewer/associations/${A}/chairs`, { staffId: ath, sport: "Football", grouping: "District 12-5A" }), 201);
    ({ id: chair } = await ok(as("exec-a")("POST", `/api/viewer/associations/${A}/chairs`, { staffId: ath, sport: "Basketball", grouping: "District 12-5A" }), 201));
    await ok(as("exec-a")("POST", `/api/viewer/associations/${A}/chairs/${c1}/remove`, {}));
    await err(as("exec-a")("POST", `/api/viewer/associations/${A}/chairs/${c1}/remove`, {}), 404, "chair_not_found");
    const view = await ok(as("exec-a")("GET", `/api/viewer/associations/${A}/admin`));
    titles = view.titles;
    assert.deepEqual(view.association, { id: A, name: "University Interscholastic League", shortName: "UIL", state: "TX", website: "https://www.uiltexas.org",
      staffPageUrl: "https://www.uiltexas.org/athletics/contact", staffPageReadOn: "2026-12-20", sports: ["Football", "Basketball", "Volleyball"] });
    assert.deepEqual(titles.map(t => [t.title, t.roleGroup]), [["Athletic Director", "athletics"], ["Director of Communications", "staff"], ["Executive Director", "admin"]]);
    assert.deepEqual(view.staff.map(x => [x.displayName, x.email, x.title, x.roleGroup, x.status]),
      [["Exec A", "exec-a@example.test", "Executive Director", "admin", "active"], ["Pat Athletics", "ath@example.test", "Athletic Director", "athletics", "active"]]);
    assert.deepEqual(view.chairs.map(c => [c.id, c.staffId, c.name, c.sport, c.grouping]), [[chair, ath, "Pat Athletics", "Basketball", "District 12-5A"]]);
  });

  it("a staff member outside the admin group gets 403 on every admin route; another association's admin gets 404", async () => {
    const execTitle = titles.find(t => t.roleGroup === "admin").id;
    const routes = [["GET", `/api/viewer/associations/${A}/admin`],
      ["POST", `/api/viewer/associations/${A}/page`, { website: "https://evil.test", staffPageUrl: "https://evil.test", staffPageReadOn: "2026-12-20", sports: [] }],
      ["POST", `/api/viewer/associations/${A}/titles`, { title: "Owner", roleGroup: "admin" }],
      ["POST", `/api/viewer/associations/${A}/titles/${execTitle}`, { title: "Executive Director", roleGroup: "staff" }],
      ["POST", `/api/viewer/associations/${A}/staff`, { displayName: "Friend", email: "friend@example.test", titleId: execTitle }],
      ["POST", `/api/viewer/associations/${A}/staff/${staffA}/remove`, { reason: "takeover" }],
      ["POST", `/api/viewer/associations/${A}/chairs`, { staffId: ath, sport: "Golf", grouping: "Region 1" }],
      ["POST", `/api/viewer/associations/${A}/chairs/${chair}/remove`, {}]];
    for (const [m, p, b] of routes) await err(as("ath")(m, p, b), 403, "association_admin_required");
    for (const [m, p, b] of routes) await err(as("exec-b")(m, p, b), 404, "association_not_found");
    for (const [m, p, b] of routes) await err(as("intruder")(m, p, b), 404, "association_not_found");
    for (const [m, p, b] of routes) await err(as("supt1")(m, p, b), 403);
    await err(as("exec-b")("GET", `/api/viewer/associations/${A}/my-contact`), 404, "association_not_found");
    const page = await ok(as("")("GET", `/api/associations/${A}`));
    assert.equal(page.website, "https://www.uiltexas.org", "nothing changed");
  });

  it("the last active admin can't be removed or remapped away from admin", async () => {
    const execTitle = titles.find(t => t.roleGroup === "admin").id;
    await err(as("exec-a")("POST", `/api/viewer/associations/${A}/staff/${staffA}/remove`, { reason: "leaving" }), 409, "last_admin");
    await err(as("exec-a")("POST", `/api/viewer/associations/${A}/titles/${execTitle}`, { title: "Executive Director", roleGroup: "staff" }), 409, "last_admin");
    await err(as("exec-a")("POST", `/api/viewer/associations/${A}/staff/${staffA}/remove`, {}), 400, "reason_required");
    await ok(as("exec-a")("POST", `/api/viewer/associations/${A}/titles/${execTitle}`, { title: "Executive Director (UIL)", roleGroup: "admin" }));
    const me = (await ok(as("exec-a")("GET", "/api/viewer/associations"))).memberships[0];
    assert.deepEqual([me.title, me.admin], ["Executive Director (UIL)", true]);
  });

  it("the public page shows a name, email or phone only after that person turns it on; never invite emails or role groups", async () => {
    const keys = o => Object.keys(o).sort();
    let page = await ok(as("")("GET", `/api/associations/${A}`));
    assert.deepEqual(keys(page), ["chairs", "id", "name", "shortName", "sports", "staff", "staffPageReadOn", "staffPageUrl", "state", "website"]);
    assert.deepEqual(page.staff, [{ title: "Executive Director (UIL)", name: null, email: null, phone: null }, { title: "Athletic Director", name: null, email: null, phone: null }]);
    assert.deepEqual(page.chairs, [{ sport: "Basketball", grouping: "District 12-5A", name: null }]);
    assert.deepEqual(await ok(as("ath")("GET", `/api/viewer/associations/${A}/my-contact`)),
      { showName: false, showEmail: false, showPhone: false, workEmail: null, workPhone: null });
    await err(as("ath")("POST", `/api/viewer/associations/${A}/my-contact`, { showName: "yes", showEmail: false, showPhone: false }), 400, "invalid_contact");
    await ok(as("ath")("POST", `/api/viewer/associations/${A}/my-contact`, { showName: true, showEmail: true, showPhone: false, workEmail: "Pat.Work@UIL.example", workPhone: "512-555-0100" }));
    page = await ok(as("")("GET", `/api/associations/${A}`));
    assert.deepEqual(page.staff[1], { title: "Athletic Director", name: "Pat Athletics", email: "pat.work@uil.example", phone: null });
    assert.deepEqual(page.staff[0], { title: "Executive Director (UIL)", name: null, email: null, phone: null }, "the admin turned nothing on");
    assert.deepEqual(page.chairs, [{ sport: "Basketball", grouping: "District 12-5A", name: "Pat Athletics" }]);
    for (const x of page.staff) assert.deepEqual(keys(x), ["email", "name", "phone", "title"]);
    const raw = JSON.stringify(page);
    for (const hidden of ["exec-a@example.test", "ath@example.test", "512-555-0100", "roleGroup", "\"athletics\"", "\"admin\"", "\"invited\"", "\"active\"", staffA, ath])
      assert.ok(!raw.includes(hidden), `the public page leaves out ${hidden}`);
    // Removing the member takes them and their chairs off the page.
    await ok(as("exec-a")("POST", `/api/viewer/associations/${A}/staff/${ath}/remove`, { reason: "Left the association" }));
    page = await ok(as("")("GET", `/api/associations/${A}`));
    assert.deepEqual([page.staff.length, page.chairs], [1, []]);
    await err(as("ath")("GET", `/api/viewer/associations/${A}/my-contact`), 404, "association_not_found");
  });

  it("the tables are closed to the runtime role; no association function returns a student or district row", async () => {
    const tables = ["state_associations", "state_association_vouches", "state_association_titles", "state_association_staff", "state_association_chairs", "state_association_audit_events"];
    for (const who of [["superintendent", USERS.supt1[0], null], ["teacher", USERS.t1[0], ID.s1]])
      for (const t of tables) await assert.rejects(asRole(who, `SELECT 1 FROM ${t}`), /permission denied/, `${who[0]} ${t}`);
    for (const t of tables) await assert.rejects(appDb.query(`SELECT 1 FROM ${t}`), /permission denied/, t);
    await assert.rejects(admin.query("UPDATE state_association_audit_events SET action='x'"), /append-only/);
    const fns = (await admin.query(`SELECT p.proname, pg_get_function_result(p.oid) AS result, p.prosrc FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public' WHERE p.proname LIKE 'eduos_state_association%'`)).rows;
    assert.ok(fns.length >= 20, `found ${fns.length} functions`);
    const districtTables = (await admin.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      WHERE c.relkind = 'r' AND c.relname NOT LIKE 'state_association%'`)).rows.map(r => r.relname);
    for (const f of fns) {
      assert.ok(!/\bstudent/i.test(f.prosrc), `${f.proname} names no student table`);
      assert.ok(!districtTables.includes(f.result.replace(/^SETOF /, "")), `${f.proname} returns no district table's rows`);
      // The only district tables read are the caller's own membership and district (to check who is asking).
      for (const t of (f.prosrc.match(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi) || []).map(x => x.split(/\s+/)[1].toLowerCase()))
        assert.ok(t.startsWith("state_association") || ["memberships", "districts", "viewer_accounts", "eduos_state_association_member"].includes(t), `${f.proname} reads ${t}`);
    }
    const everything = JSON.stringify([await ok(as("")("GET", `/api/associations/${A}`)), await ok(as("exec-a")("GET", `/api/viewer/associations/${A}/admin`)),
      await ok(as("supt1")("GET", "/api/district/associations"))]);
    for (const x of ["Alice A", "Bob B", ID.alice, ID.d1, ID.s1, USERS.supt1[0]]) assert.ok(!everything.includes(x), `no ${x}`);
  });
});
