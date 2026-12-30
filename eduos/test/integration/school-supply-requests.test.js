// OPS-08 slice 1 acceptance: a member of a school's staff requests supplies; the school's
// principal or the superintendent decides and fulfils; nobody decides their own request;
// the requester reads only their own; families, pupils and other schools see nothing. The
// rules hold on direct SQL as the runtime role (db/270).
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const TB = "a0000000-0000-4000-8000-0000000008b1"; // a second teacher at S1
const MT = "a0000000-0000-4000-8000-0000000008c1"; // maintenance at S1: a requester role that isn't a teacher or leader

describe("OPS-08 school supply requests", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, firstName;
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school], sql, params = [], membershipRole = role, districtId = ID.d1) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.membership_role',$5,true)", [districtId, user, role, school ?? "", membershipRole]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], P2 = ["principal", USERS.p2[0], ID.s2], T1 = ["teacher", USERS.t1[0], ID.s1], T_B = ["teacher", TB, ID.s1];
  const MAINT = ["maintenance", MT, ID.s1], PA = ["parent", USERS.pa[0], ID.s1], PU = ["pupil", USERS.pu[0], ID.s1], SUPT = ["superintendent", USERS.supt1[0], null];
  const code = c => e => e.code === c;
  const INSERT = "INSERT INTO school_supply_requests(district_id,item,quantity,reason) VALUES($1,$2,$3,$4) RETURNING id,school_id,requested_by,status";
  const ask = (who, extra = {}) => as(who)("POST", "/api/school-supplies", { item: "Whiteboard markers", quantity: 24, ...extra });
  const step = (who, id, p, b = {}) => as(who)("POST", `/api/school-supplies/${id}/${p}`, b);
  const mk = async (who = "t1", extra) => (await ask(who, extra)).body.data.id;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'ops08-tb','Teacher B','ops08-tb@test.invalid')", [TB, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',true)", [TB, ID.d1, ID.s1]);
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'ops08-mt','Maintenance','ops08-mt@test.invalid')", [MT, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'maintenance',true)", [MT, ID.d1, ID.s1]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "supt1", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    sessions.tb = await login(server.base, idp, "ops08-tb", { email: "ops08-tb@test.invalid", email_verified: true });
    sessions.mt = await login(server.base, idp, "ops08-mt", { email: "ops08-mt@test.invalid", email_verified: true });
    firstName = (await admin.query("SELECT display_name FROM students WHERE school_id=$1 AND length(split_part(display_name,' ',1))>=3 LIMIT 1", [ID.s1])).rows[0].display_name.split(" ")[0];
  });
  afterEach(async () => { await admin.query("DELETE FROM school_supply_requests WHERE id NOT IN (SELECT supply_request_id FROM school_supply_purchase_links)"); await admin.query("DELETE FROM school_supply_delegations"); });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("staff request; the principal decides and fulfils; the requester can cancel; reads are scoped", async () => {
    const r = await ask("t1");
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(Object.keys(r.body.data).sort(), ["id", "item", "quantity", "requestedAt", "requestedBy", "schoolId", "status"], "no null keys");
    assert.deepEqual([r.body.data.status, r.body.data.requestedBy, r.body.data.schoolId], ["requested", USERS.t1[0], ID.s1]);
    const withReason = await ask("t1", { item: "Graph paper", quantity: 5, reason: "Unit on graphs" });
    assert.equal(withReason.body.data.reason, "Unit on graphs");
    assert.equal((await as("t1")("GET", "/api/school-supplies")).body.data.length, 2);
    assert.equal((await as("tb")("GET", "/api/school-supplies")).body.data.length, 0, "another teacher sees none");
    for (const who of ["p1", "supt1"]) assert.equal((await as(who)("GET", "/api/school-supplies?status=requested")).body.data.length, 2, who);
    const t1Name = (await admin.query("SELECT display_name FROM users WHERE id=$1", [USERS.t1[0]])).rows[0].display_name;
    for (const who of ["t1", "p1", "supt1"]) assert.ok((await as(who)("GET", "/api/school-supplies")).body.data.every(x => x.requesterName === t1Name), `${who}: names who asked`);
    assert.equal((await as("vp1")("GET", "/api/school-supplies?status=requested")).body.data.length, 0, "un-delegated vice principal sees no requests");
    assert.equal((await as("p2")("GET", "/api/school-supplies")).body.data.length, 0, "another school's principal sees none");
    const id = r.body.data.id;
    const d = await step("p1", id, "decide", { decision: "approved", note: "Order this week." });
    assert.deepEqual([d.status, d.body.data?.status, d.body.data?.decisionNote], [200, "approved", "Order this week."], JSON.stringify(d.body));
    const f = await step("supt1", id, "fulfill");
    assert.deepEqual([f.status, f.body.data?.status], [200, "fulfilled"], JSON.stringify(f.body));
    const row = (await admin.query("SELECT decided_by,fulfilled_by FROM school_supply_requests WHERE id=$1", [id])).rows[0];
    assert.deepEqual([row.decided_by, row.fulfilled_by], [USERS.p1[0], USERS.supt1[0]], "the database set who");
    const c = await step("t1", withReason.body.data.id, "cancel");
    assert.deepEqual([c.status, c.body.data?.status], [200, "cancelled"]);
    const grant = await as("p1")("POST", "/api/school-supplies/delegations", { vicePrincipalUserId: USERS.vp1[0] });
    assert.equal(grant.status, 201, JSON.stringify(grant.body));
    const dec = await step("vp1", await mk("tb"), "decide", { decision: "declined", note: "Not in this term's budget." });
    assert.deepEqual([dec.status, dec.body.data?.status], [200, "declined"]);
    const audits = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='school_supply_request'")).rows;
    assert.ok(audits.length >= 8 && audits.every(a => !/markers|graphs|budget/i.test(String(a.detail ?? ""))), "audit events carry ids and counts only");
  });

  it("a request still waiting is not pushed off the list by newer closed ones", async () => {
    const id = await mk("t1", { item: "Waiting request" });
    await admin.query(`INSERT INTO school_supply_requests(district_id,school_id,requested_by,item,quantity,status,requested_at,decided_by,decided_at)
      SELECT $1,$2,$3,'Closed '||n,1,'cancelled',now()+interval '1 minute',$3,now() FROM generate_series(1,200) n`, [ID.d1, ID.s1, USERS.t1[0]]);
    for (const who of ["t1", "p1"]) {
      const list = (await as(who)("GET", "/api/school-supplies")).body.data;
      assert.deepEqual([list.length, list[0].id], [200, id], who);
    }
  });

  it("principal delegation grants only live same-school vice-principal supply authority", async () => {
    const request = await mk("t1");
    assert.equal((await step("vp1", request, "decide", { decision: "approved" })).status, 404, "a vice principal without a delegation cannot decide through the API");
    assert.equal((await asRole(["principal", USERS.vp1[0], ID.s1], "UPDATE school_supply_requests SET status='approved' WHERE id=$1", [request], "vice_principal")).rowCount, 0, "a vice principal without a delegation cannot decide on direct SQL");
    const row = await as("p1")("POST", "/api/school-supplies/delegations", { vicePrincipalUserId: USERS.vp1[0] });
    assert.equal(row.status, 201, JSON.stringify(row.body));
    assert.deepEqual(Object.keys(row.body.data).sort(), ["grantedAt", "id", "vicePrincipalUserId"]);
    assert.equal((await step("vp1", request, "decide", { decision: "approved" })).status, 200, "delegated VP decides through API");
    const approved = (await admin.query("INSERT INTO school_supply_requests(district_id,school_id,requested_by,item,quantity,status,decided_by,decided_at) VALUES($1,$2,$3,'Seed',1,'approved',$4,now()) RETURNING id", [ID.d1, ID.s1, USERS.t1[0], USERS.p1[0]])).rows[0].id;
    assert.equal((await asRole(["principal", USERS.vp1[0], ID.s1], "UPDATE school_supply_requests SET status='fulfilled' WHERE id=$1", [approved], "vice_principal")).rowCount, 1, "delegated VP fulfils through direct SQL");
    const live = (await admin.query("SELECT id FROM school_supply_delegations WHERE revoked_at IS NULL")).rows[0].id;
    assert.equal((await as("p1")("POST", `/api/school-supplies/delegations/${live}/revoke`)).status, 200);
    assert.equal((await step("vp1", await mk("t1"), "decide", { decision: "approved" })).status, 404, "revocation hides requests from the API");
    const waiting = (await admin.query("INSERT INTO school_supply_requests(district_id,school_id,requested_by,item,quantity) VALUES($1,$2,$3,'Seed',1) RETURNING id", [ID.d1, ID.s1, USERS.t1[0]])).rows[0].id;
    assert.equal((await asRole(["principal", USERS.vp1[0], ID.s1], "UPDATE school_supply_requests SET status='approved' WHERE id=$1", [waiting], "vice_principal")).rowCount, 0, "revocation hides requests from direct SQL");
    assert.equal((await as("p1")("GET", "/api/school-supplies/delegations")).body.data.length, 1);
    assert.equal((await as("p1")("POST", "/api/school-supplies/delegations", { vicePrincipalUserId: USERS.t1[0] })).status, 400, "teacher cannot be delegated");
    assert.equal((await as("t1")("POST", "/api/school-supplies/delegations", { vicePrincipalUserId: USERS.vp1[0] })).status, 403, "teacher cannot grant");
    await assert.rejects(() => asRole(["principal", USERS.vp1[0], ID.s1], "INSERT INTO school_supply_delegations(district_id,school_id,vice_principal_user_id,granted_by) VALUES($1,$2,$3,$4)", [ID.d1, ID.s1, USERS.vp1[0], USERS.vp1[0]], "vice_principal"), code("23514"));
    assert.equal((await asRole(["principal", USERS.p1[0], ID.s1], "UPDATE school_supply_delegations SET revoked_at=NULL WHERE id=$1", [live])).rowCount, 0, "cannot un-revoke");
    await assert.rejects(() => asRole(["principal", USERS.p1[0], ID.s1], "DELETE FROM school_supply_delegations WHERE id=$1", [live]), code("42501"), "no DELETE privilege");
    assert.deepEqual((await admin.query("SELECT granted_by,revoked_by FROM school_supply_delegations WHERE id=$1", [live])).rows[0], { granted_by: USERS.p1[0], revoked_by: USERS.p1[0] }, "database sets grant and revoker identities");
  });

  it("delegation boundaries: takeover, other school/district, non-leaders and spoofing", async () => {
    const s2req = await mk("p2"); // s2's principal is a requester too
    const r1 = await mk("t1");
    const d1wait = await mk("t1");
    const grant = await as("p1")("POST", "/api/school-supplies/delegations", { vicePrincipalUserId: USERS.vp1[0] });
    assert.equal(grant.status, 201, JSON.stringify(grant.body));
    const grantId = grant.body.data.id;

    // (a) The principal can always take over while a live delegation exists.
    assert.equal((await step("p1", r1, "decide", { decision: "approved" })).status, 200, "principal decides during a live delegation");

    // (b) The delegation is for s1 only.
    const otherSchool = await step("vp1", s2req, "decide", { decision: "approved" });
    assert.ok([403, 404].includes(otherSchool.status), `another school's request is hidden (${otherSchool.status})`);
    assert.equal((await asRole(["principal", USERS.vp1[0], ID.s1], "UPDATE school_supply_requests SET status='approved' WHERE id=$1", [s2req], "vice_principal")).rowCount, 0, "delegated VP at s1 cannot update an s2 request");
    assert.equal((await asRole(["principal", USERS.vp1[0], ID.s2], "UPDATE school_supply_requests SET status='approved' WHERE id=$1", [s2req], "vice_principal")).rowCount, 0, "spoofing app.school_id to s2 does not widen the delegation");
    await assert.rejects(() => asRole(["principal", USERS.vp1[0], ID.s2], "INSERT INTO school_supply_delegations(district_id,school_id,vice_principal_user_id,granted_by) VALUES($1,$2,$3,$4)", [ID.d1, ID.s2, USERS.vp1[0], USERS.vp1[0]], "vice_principal"), code("23514"), "VP cannot grant, even with a spoofed school");

    // (c) A delegation is for d1 only.
    for (const [who, mrole] of [[USERS.vp1[0], "vice_principal"], [USERS.p1[0], "principal"]]) {
      const ctx = who === USERS.p1[0] ? P1 : ["principal", who, ID.s1];
      assert.equal((await asRole(ctx, "SELECT 1 FROM school_supply_delegations", [], mrole, ID.d2)).rowCount, 0, `${mrole} cannot read d1 delegations as d2`);
      assert.equal((await asRole(ctx, "UPDATE school_supply_delegations SET revoked_at=now(),revoked_by=$1 WHERE id=$2", [who, grantId], mrole, ID.d2)).rowCount, 0, `${mrole} cannot revoke d1 delegation as d2`);
      assert.equal((await asRole(ctx, "SELECT 1 FROM school_supply_requests WHERE id=$1", [d1wait], mrole, ID.d2)).rowCount, 0, `${mrole} cannot read a d1 request as d2`);
      assert.equal((await asRole(ctx, "UPDATE school_supply_requests SET status='approved' WHERE id=$1", [d1wait], mrole, ID.d2)).rowCount, 0, `${mrole} cannot update a d1 request as d2`);
    }

    // (d) Non-leaders never delegate, revoke, list or decide.
    assert.equal((await as("t1")("GET", "/api/school-supplies/delegations")).status, 403, "teacher cannot list delegations");
    assert.equal((await as("t1")("POST", `/api/school-supplies/delegations/${grantId}/revoke`)).status, 403, "teacher cannot revoke");
    assert.equal((await step("t1", d1wait, "decide", { decision: "approved" })).status, 403, "teacher cannot decide");
    assert.equal((await asRole(["teacher", USERS.t1[0], ID.s1], "UPDATE school_supply_delegations SET revoked_at=now(),revoked_by=$1 WHERE id=$2", [USERS.t1[0], grantId])).rowCount, 0, "teacher cannot revoke on direct SQL");
    await assert.rejects(() => asRole(["teacher", USERS.t1[0], ID.s1], "UPDATE school_supply_requests SET status='approved' WHERE id=$1", [d1wait]), code("23514"), "teacher cannot decide on direct SQL");

    // (e) Another principal cannot revoke a delegation at a school they do not lead.
    assert.equal((await as("p2")("POST", `/api/school-supplies/delegations/${grantId}/revoke`)).status, 404, "p2 cannot revoke s1's delegation");
    assert.equal((await asRole(["principal", USERS.p2[0], ID.s2], "UPDATE school_supply_delegations SET revoked_at=now(),revoked_by=$1 WHERE id=$2", [USERS.p2[0], grantId])).rowCount, 0, "p2 cannot revoke s1's delegation on direct SQL");

    // (f) One live delegation per vice principal, and the database owns the identity columns.
    const twice = await as("p1")("POST", "/api/school-supplies/delegations", { vicePrincipalUserId: USERS.vp1[0] });
    assert.deepEqual([twice.status, twice.body.error], [409, "already_delegated"], "a second live delegation is refused");
    assert.equal((await as("p1")("POST", `/api/school-supplies/delegations/${grantId}/revoke`)).status, 200);
    const spoof = await asRole(P1, "INSERT INTO school_supply_delegations(district_id,school_id,vice_principal_user_id,granted_by) VALUES($1,$2,$3,$4) RETURNING district_id,school_id,granted_by", [ID.d2, ID.s2, USERS.vp1[0], USERS.vp1[0]]);
    assert.deepEqual(spoof.rows[0], { district_id: ID.d1, school_id: ID.s1, granted_by: USERS.p1[0] }, "database overwrites district, school and grantor");
  });

  it("nobody decides their own request; roles and schools are enforced", async () => {
    const own = await mk("p1");
    assert.deepEqual([(await step("p1", own, "decide", { decision: "approved" })).status, (await step("p1", own, "decide", { decision: "approved" })).body.error], [403, "own_request"]);
    assert.equal((await step("supt1", own, "decide", { decision: "approved" })).status, 200, "the superintendent decides a principal's request");
    for (const who of ["pa", "pu", "supt1"]) assert.equal((await ask(who)).status, 403, `${who} cannot request`);
    for (const who of ["pa", "pu"]) assert.equal((await as(who)("GET", "/api/school-supplies")).status, 403, who);
    const id = await mk("t1");
    for (const who of ["t1", "tb", "pa"]) assert.equal((await step(who, id, "decide", { decision: "approved" })).status, 403, `${who} cannot decide`);
    assert.equal((await step("tb", id, "cancel")).status, 404, "another teacher can't even see it");
    assert.equal((await step("p1", id, "cancel")).status, 403, "only the requester cancels");
    assert.equal((await step("p2", id, "decide", { decision: "approved" })).status, 404, "another school's principal can't see it");
    assert.equal((await step("p1", id, "fulfill")).status, 409, "fulfil before approval");
    for (const bad of [{ decision: "maybe" }, { decision: "declined" }, { decision: "approved", note: " " }, { decision: "approved", x: 1 }, {}])
      assert.equal((await step("p1", id, "decide", bad)).status, 400, JSON.stringify(bad));
    assert.equal((await step("p1", id, "cancel", { x: 1 })).status, 400);
    assert.equal((await step("p1", id, "decide", { decision: "approved" })).status, 200);
    assert.equal((await step("p1", id, "decide", { decision: "declined", note: "no" })).status, 409, "already decided");
    assert.equal((await step("t1", id, "cancel")).status, 409, "no cancel after the decision");
    assert.equal((await step("t1", id, "fulfill")).status, 403, "a teacher can't fulfil");
    assert.equal((await step("p1", id, "fulfill")).status, 200);
    assert.equal((await step("p1", id, "fulfill")).status, 409);
  });

  it("refuses bad input and a request that names a student", async () => {
    for (const bad of [{ item: " " }, { item: "x".repeat(201) }, { quantity: 0 }, { quantity: 10001 }, { quantity: 1.5 }, { quantity: "3" }, { reason: " " }, { reason: "x".repeat(501) }, { cost: 5 }, { studentId: ID.alice }, { item: undefined }])
      assert.equal((await ask("t1", bad)).status, 400, JSON.stringify(bad));
    const named = await ask("t1", { reason: `For ${firstName}'s project` });
    assert.deepEqual([named.status, named.body.error], [400, "request_refused"]);
    // The check runs as the caller, so it relies on every requester role reading the school's students (they do today).
    // If student visibility is ever narrowed for a role, this fails and the check must become a definer with a school guard.
    const viaMaint = await ask("mt", { item: `Shelf for ${firstName}` });
    assert.deepEqual([viaMaint.status, viaMaint.body.error], [400, "request_refused"], "a maintenance requester is checked too");
    await assert.rejects(() => asRole(MAINT, INSERT, [ID.d1, `Gift for ${firstName}`, 1, null]), code("23514"), "direct SQL too");
    const id = await mk("t1");
    assert.equal((await step("p1", id, "decide", { decision: "approved", note: `${firstName} needs it` })).status, 400, "a note can't name a student");
    assert.equal((await as("t1")("GET", "/api/school-supplies?status=late")).status, 400);
    assert.equal(+(await admin.query("SELECT count(*) FROM school_supply_requests")).rows[0].count, 1);
  });

  it("the runtime role can do no more than the API (direct SQL)", async () => {
    const ins = who => asRole(who, INSERT, [ID.d1, "Pencils", 10, null]);
    for (const who of [PA, PU, SUPT]) await assert.rejects(() => ins(who), code("42501"));
    const ok = await ins(T1);
    assert.deepEqual([ok.rows[0].school_id, ok.rows[0].requested_by, ok.rows[0].status], [ID.s1, USERS.t1[0], "requested"]);
    await assert.rejects(() => asRole(T1, "INSERT INTO school_supply_requests(district_id,item,quantity,status) VALUES($1,'x',1,'approved')", [ID.d1]), code("42501"), "status isn't a granted column");
    await assert.rejects(() => asRole(T1, "INSERT INTO school_supply_requests(district_id,item,quantity,requested_by) VALUES($1,'x',1,$2)", [ID.d1, USERS.pa[0]]), code("42501"));
    await assert.rejects(() => asRole(T1, INSERT, [ID.d1, "x", 0, null]), code("23514"), "quantity");
    await assert.rejects(() => asRole(T1, INSERT, [ID.d1, `Gift for ${firstName}`, 1, null]), code("23514"), "names a student");
    const id = (await admin.query("INSERT INTO school_supply_requests(district_id,school_id,requested_by,item,quantity) VALUES($1,$2,$3,'Seed',1) RETURNING id", [ID.d1, ID.s1, USERS.t1[0]])).rows[0].id;
    const upd = (who, set) => asRole(who, `UPDATE school_supply_requests SET ${set} WHERE id=$1 RETURNING status`, [id]);
    await assert.rejects(() => upd(T1, "status='approved'"), code("23514"), "a requester can't approve");
    await assert.rejects(() => upd(T1, "decision_note='hello'"), code("23514"), "no status change");
    await assert.rejects(() => upd(P1, "status='fulfilled'"), code("23514"), "skips approval");
    await assert.rejects(() => upd(P1, "status='declined'"), code("23514"), "a decline needs a note");
    await assert.rejects(() => upd(P1, "item='changed'"), code("42501"), "item isn't a granted column");
    await assert.rejects(() => upd(P1, `decided_by='${USERS.pa[0]}'`), code("42501"), "who isn't a granted column");
    await assert.rejects(() => asRole(P1, "DELETE FROM school_supply_requests WHERE id=$1", [id]), code("42501"));
    assert.equal((await upd(P2, "status='approved'")).rowCount, 0, "another school's principal");
    assert.equal((await upd(T_B, "status='cancelled'")).rowCount, 0, "another teacher can't see it");
    assert.equal((await upd(P1, "status='approved'")).rowCount, 1);
    const own = (await admin.query("INSERT INTO school_supply_requests(district_id,school_id,requested_by,item,quantity) VALUES($1,$2,$3,'Own',1) RETURNING id", [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    await assert.rejects(() => asRole(P1, "UPDATE school_supply_requests SET status='approved' WHERE id=$1", [own]), code("23514"), "an approver can't decide their own");
    // Who may take each later step, on direct SQL.
    const seed2 = async (status) => (await admin.query(`INSERT INTO school_supply_requests(district_id,school_id,requested_by,item,quantity,status,decided_by,decided_at) VALUES($1,$2,$3,'Seed',1,$4,$5,now()) RETURNING id`, [ID.d1, ID.s1, USERS.t1[0], status, USERS.p1[0]])).rows[0].id;
    const approvedId = await seed2("approved"), cancelledId = await seed2("cancelled");
    const waiting = (await admin.query("INSERT INTO school_supply_requests(district_id,school_id,requested_by,item,quantity) VALUES($1,$2,$3,'Waiting',1) RETURNING id", [ID.d1, ID.s1, USERS.t1[0]])).rows[0].id;
    await assert.rejects(() => asRole(P1, "UPDATE school_supply_requests SET status='cancelled' WHERE id=$1", [waiting]), code("23514"), "only the requester cancels");
    await assert.rejects(() => asRole(T1, "UPDATE school_supply_requests SET status='fulfilled' WHERE id=$1", [approvedId]), code("23514"), "a requester can't fulfil");
    await assert.rejects(() => asRole(P1, "UPDATE school_supply_requests SET status='fulfilled' WHERE id=$1", [cancelledId]), code("23514"), "a cancelled request can't be fulfilled");
    assert.equal((await asRole(P1, "UPDATE school_supply_requests SET status='fulfilled' WHERE id=$1", [approvedId])).rowCount, 1);
    assert.equal((await asRole(T_B, "SELECT 1 FROM school_supply_requests")).rowCount, 0);
    for (const who of [PA, PU, P2]) assert.equal((await asRole(who, "SELECT 1 FROM school_supply_requests")).rowCount, 0, who[0]);
    assert.equal((await asRole(SUPT, "SELECT 1 FROM school_supply_requests")).rowCount, 5, "the superintendent reads the district's");
  });

  it("links an approved supply request to a separately submitted FIN-13 request only once", async () => {
    const supplyId = await mk("t1");
    assert.equal((await as("p1")("POST", `/api/school-supplies/${supplyId}/purchasing-link`,
      { purchaseRequestId: "a0000000-0000-4000-8000-000000000099" })).status, 404,
      "missing purchasing request is hidden");
    assert.equal((await step("p1", supplyId, "decide", { decision: "approved" })).status, 200);
    const created = await as("p1")("POST", "/api/purchasing/requests", {
      schoolId: ID.s1, title: "School supplies: Whiteboard markers",
      justification: "Approved supply request; manual purchaser conversion.",
      amountCents: 12500, currency: "USD", idempotencyKey: "ops08-manual-link-test-0001"
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const purchaseId = created.body.data.id;
    const link = await as("p1")("POST", `/api/school-supplies/${supplyId}/purchasing-link`,
      { purchaseRequestId: purchaseId });
    assert.equal(link.status, 201, JSON.stringify(link.body));
    assert.deepEqual([link.body.data.supplyRequestId, link.body.data.purchaseRequestId, link.body.data.linkedBy],
      [supplyId, purchaseId, USERS.p1[0]]);
    const replay = await as("p1")("POST", `/api/school-supplies/${supplyId}/purchasing-link`,
      { purchaseRequestId: purchaseId });
    assert.equal(replay.status, 201, "same link safely replays");
    assert.equal(replay.body.data.id, link.body.data.id);
    assert.equal((await as("t1")("POST", `/api/school-supplies/${supplyId}/purchasing-link`,
      { purchaseRequestId: purchaseId })).status, 403, "requester cannot create the finance link");
    assert.equal((await as("p1")("GET", `/api/school-supplies/${supplyId}/purchasing-link`)).body.data.purchaseRequestId, purchaseId);
    const status = (await as("p1")("GET", `/api/purchasing/requests/${purchaseId}`)).body.data.controlStatus;
    assert.equal(status, "submitted", "linking does not approve or execute FIN-13");
    const runtimeLink = await asRole(P1, "SELECT id FROM school_supply_purchase_links WHERE supply_request_id=$1", [supplyId]);
    assert.equal(runtimeLink.rowCount, 1);
    await assert.rejects(() => asRole(T1,
      "INSERT INTO school_supply_purchase_links(district_id,supply_request_id,purchase_request_id,linked_by) VALUES($1,$2,$3,$4)",
      [ID.d1, supplyId, purchaseId, USERS.t1[0]]), e => ["23514", "42501"].includes(e.code), "direct SQL cannot link as a non-purchaser or mismatched initiator");
    await assert.rejects(() => asRole(P1,
      "UPDATE school_supply_purchase_links SET purchase_request_id=$2 WHERE supply_request_id=$1",
      [supplyId, purchaseId]), code("42501"), "link cannot be rewritten");
    await assert.rejects(() => admin.query("DELETE FROM school_supply_purchase_links WHERE supply_request_id=$1", [supplyId]),
      code("23514"), "owner cannot delete an immutable link");
  });

  it("refuses purchasing links for unapproved supply requests and cross-school purchasing requests", async () => {
    const waiting = await mk("t1");
    const unapprovedPurchase = await as("p1")("POST", "/api/purchasing/requests", {
      schoolId: ID.s1, title: "School supplies: markers",
      justification: "Manual conversion negative test.", amountCents: 12500,
      currency: "USD", idempotencyKey: "ops08-manual-link-test-0002"
    });
    assert.equal(unapprovedPurchase.status, 201, JSON.stringify(unapprovedPurchase.body));
    assert.equal((await as("p1")("POST", `/api/school-supplies/${waiting}/purchasing-link`,
      { purchaseRequestId: unapprovedPurchase.body.data.id })).status, 409);
    const s2 = await ask("p2");
    assert.equal(s2.status, 201);
    const s2id = s2.body.data.id;
    // The superintendent is independent of the principal who requested the supplies.
    assert.equal((await step("supt1", s2id, "decide", { decision: "approved" })).status, 200);
    const cross = await as("p1")("POST", `/api/school-supplies/${s2id}/purchasing-link`,
      { purchaseRequestId: unapprovedPurchase.body.data.id });
    assert.ok([403,404].includes(cross.status), `cross-school request hidden (${cross.status})`);
    // The superintendent sees both schools, so only the school comparison stops them.
    const s2purchase = await as("supt1")("POST", "/api/purchasing/requests", {
      schoolId: ID.s2, title: "School supplies: markers",
      justification: "Cross-school link negative test.", amountCents: 12500,
      currency: "USD", idempotencyKey: "ops08-manual-link-test-0003"
    });
    assert.equal(s2purchase.status, 201, JSON.stringify(s2purchase.body));
    assert.equal((await step("p1", waiting, "decide", { decision: "approved" })).status, 200);
    const mismatch = await as("supt1")("POST", `/api/school-supplies/${waiting}/purchasing-link`, { purchaseRequestId: s2purchase.body.data.id });
    assert.deepEqual([mismatch.status, mismatch.body.error], [403, "purchasing_request_scope_mismatch"]);
    await assert.rejects(() => asRole(SUPT,
      "INSERT INTO school_supply_purchase_links(district_id,supply_request_id,purchase_request_id,linked_by) VALUES($1,$2,$3,$4)",
      [ID.d1, waiting, s2purchase.body.data.id, USERS.supt1[0]]), code("23514"), "the database refuses it too");
  });

});
