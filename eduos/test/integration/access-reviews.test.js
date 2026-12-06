// APP-14 (1.11) acceptance: staff access reviews. A district window turns
// green staff yellow; the principal sets green or yellow and proposes red or
// black for their school's staff; the district signs off. Red stops sign-in
// and the current session until the district restores the account; black is
// final. Other schools, roles and districts are refused, and the database
// (db/241) refuses the same on direct SQL.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const IT = "a0000000-0000-4000-8000-0000000006a1";
const T2 = "a0000000-0000-4000-8000-0000000006a2"; // teacher at school 2
const T3 = "a0000000-0000-4000-8000-0000000006a3"; // second teacher at school 1

describe("APP-14 staff access reviews", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, M = {};
  const as = name => client(server.base, sessions[name]);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const setStanding = (name, membership, standing) => as(name)("POST", `/api/access-reviews/memberships/${membership}`, { standing });
  const decide = (name, id, decision) => as(name)("POST", `/api/access-reviews/standings/${id}/decision`, { decision });
  const openWindow = (name, body) => as(name)("POST", "/api/access-reviews/windows", body);
  const staff = async name => Object.fromEntries(expect(await as(name)("GET", "/api/access-reviews"), 200).staff.map(s => [s.membership_id, s]));
  const status = async membership => (await admin.query("SELECT status FROM memberships WHERE id=$1", [membership])).rows[0].status;
  const signIn = (sub, email) => login(server.base, idp, sub, { email, email_verified: true });
  // Direct SQL as the runtime role in someone's context, rolled back.
  const asRole = async ([role, user, school, membershipRole], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),
        set_config('app.school_id',$4,true),set_config('app.membership_role',$5,true)`, [ID.d1, user, role, school ?? "", membershipRole ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], P2 = ["principal", USERS.p2[0], ID.s2], SUPT = ["superintendent", USERS.supt1[0], null],
    ITA = ["it_admin", IT, null], TEACH = ["teacher", USERS.t1[0], ID.s1], VP = ["principal", USERS.vp1[0], ID.s1, "vice_principal"];
  const refuses = async (who, sql, params, codes) => assert.rejects(asRole(who, sql, params), e => [codes].flat().includes(e.code), `${who[0]}: ${sql}`);
  const insertSql = "INSERT INTO access_review_standings(district_id,membership_id,standing,state,set_by) VALUES($1,$2,$3,$4,$5)";
  const windowSql = "INSERT INTO access_review_standings(district_id,membership_id,standing,state,set_by,window_id) VALUES($1,$2,$3,$4,$5,$6)";

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, school, role] of [[IT, "review-it", null, "it_admin"], [T2, "review-t2", ID.s2, "teacher"], [T3, "review-t3", ID.s1, "teacher"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,$3,$4,$5,'active')", [id, idp.issuer, sub, `Staff ${sub}`, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [id, ID.d1, school, role]);
    }
    const ids = (await admin.query("SELECT id,user_id,role FROM memberships WHERE district_id=$1", [ID.d1])).rows;
    const of = (user, role) => ids.find(r => r.user_id === user && (!role || r.role === role)).id;
    M = { t1: of(USERS.t1[0]), t2: of(T2), t3: of(T3), vp1: of(USERS.vp1[0]), p1: of(USERS.p1[0]), supt1: of(USERS.supt1[0]), supt1b: of(USERS.supt1b[0]),
      it: of(IT), pa: of(USERS.pa[0]), pu: of(USERS.pu[0]), tpParent: of(USERS.tp[0], "parent") };
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt1b", "supt2", "p1", "p2", "t1", "vp1", "pa"]) sessions[name] = await signIn(name);
    sessions.it = await signIn("review-it", "review-it@test.invalid");
  });
  afterEach(async () => {
    await admin.query("ALTER TABLE memberships DISABLE TRIGGER memberships_review_hold");
    await admin.query("DELETE FROM access_review_standings"); await admin.query("DELETE FROM access_review_windows");
    await admin.query("UPDATE memberships SET status='active' WHERE district_id=$1", [ID.d1]);
    await admin.query("ALTER TABLE memberships ENABLE TRIGGER memberships_review_hold");
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a window turns green staff yellow; the principal proposes red, the district confirms, and sign-in stops until restored", async () => {
    const before = await staff("supt1");
    assert.equal(before[M.t1].standing, "green");
    for (const family of [M.pa, M.pu, M.tpParent]) assert.equal(before[family], undefined, "family accounts are not reviewed");
    assert.equal(before[M.supt1], undefined, "nobody reviews themselves");

    const w = expect(await openWindow("supt1", { kind: "term_start" }), 201);
    const after = await staff("supt1");
    assert.equal(w.markedYellow, Object.keys(after).length);
    assert.ok(Object.values(after).every(s => s.standing === "yellow"));
    expect(await as("t1")("GET", "/api/me"), 200); // yellow still signs in
    await refuses(SUPT, windowSql, [ID.d1, M.t3, "yellow", "in_effect", USERS.supt1[0], w.id], "23514"); // already yellow
    await refuses(SUPT, insertSql, [ID.d1, M.t3, "red", "proposed", USERS.supt1[0]], "23514"); // the district decides, it doesn't propose

    // The principal sees only their school's staff, and not themselves.
    const s1Staff = (await admin.query("SELECT id FROM memberships WHERE school_id=$1 AND role NOT IN ('parent','pupil','coach','principal')", [ID.s1])).rows.map(r => r.id);
    assert.ok([M.t1, M.t3, M.vp1].every(id => s1Staff.includes(id)));
    assert.deepEqual(Object.keys(await staff("p1")).sort(), s1Staff.sort());
    expect(await setStanding("p1", M.t3, "green"), 201);
    await refuses(ITA, windowSql, [ID.d1, M.t3, "yellow", "in_effect", IT, w.id], "23514"); // green, but not their window
    const proposal = expect(await setStanding("p1", M.t1, "red"), 201);
    assert.equal(proposal.state, "proposed");
    assert.equal(await status(M.t1), "active", "a proposal changes nothing yet");
    expect(await setStanding("p1", M.t1, "green"), 409, "access_review_pending");
    await refuses(SUPT, insertSql, [ID.d1, M.t1, "green", "in_effect", USERS.supt1[0]], "23514"); // the proposal is decided first
    expect(await setStanding("supt1", M.t1, "black"), 409, "access_review_pending");
    expect(await decide("p1", proposal.id, "confirm"), 403, "district_signs_off");

    expect(await decide("supt1", proposal.id, "confirm"), 200);
    expect(await decide("supt1", proposal.id, "confirm"), 409, "proposal_already_decided");
    assert.equal(await status(M.t1), "disabled");
    assert.equal((await as("t1")("GET", "/api/me")).status, 401, "the current session stops");
    assert.notEqual((await signIn("t1")).status, 303, "red can't sign in");
    // Re-enabling is a new standing, not a status change: the admin route and direct SQL refuse it.
    expect(await as("supt1")("PATCH", `/api/memberships/${M.t1}`, { status: "active" }), 409, "access_review_holds_account");
    for (const who of [SUPT, ITA, P1]) await refuses(who, "UPDATE memberships SET status='active' WHERE id=$1", [M.t1], "23514");
    expect(await setStanding("p1", M.t1, "green"), 409, "district_decides_this_account");
    await refuses(P1, insertSql, [ID.d1, M.t1, "green", "in_effect", USERS.p1[0]], "23514");

    expect(await setStanding("supt1", M.t1, "green"), 201);
    assert.equal(await status(M.t1), "active");
    assert.equal((await signIn("t1")).status, 303);
    assert.equal((await staff("p1"))[M.t1].standing, "green");
  });

  it("black is final; a declined proposal changes nothing; the district reviews its own staff", async () => {
    const p = expect(await setStanding("p1", M.t3, "black"), 201);
    expect(await decide("it", p.id, "decline"), 200);
    assert.equal(await status(M.t3), "active");
    assert.equal((await staff("p1"))[M.t3].standing, "green");

    expect(await setStanding("it", M.t3, "black"), 201);
    assert.equal(await status(M.t3), "disabled");
    for (const standing of ["green", "yellow", "red", "black"]) expect(await setStanding("supt1", M.t3, standing), 409, "account_cancelled");
    expect(await as("supt1")("PATCH", `/api/memberships/${M.t3}`, { status: "active" }), 409, "access_review_holds_account");
    await refuses(SUPT, insertSql, [ID.d1, M.t3, "green", "in_effect", USERS.supt1[0]], "23514");

    // District staff are reviewed by the district: the superintendent reviews the IT administrator, not the other way round.
    expect(await setStanding("supt1", M.it, "yellow"), 201);
    expect(await setStanding("it", M.supt1b, "yellow"), 404, "membership_not_found");
    expect(await setStanding("supt1b", M.supt1, "red"), 201);
    assert.equal(await status(M.supt1), "disabled");
    expect(await setStanding("supt1b", M.supt1, "green"), 201);
    // A window for one school leaves the others alone.
    const w = expect(await openWindow("it", { kind: "requested", schoolId: ID.s2 }), 201);
    assert.equal(w.markedYellow, (await admin.query("SELECT count(*)::int AS n FROM memberships WHERE school_id=$1 AND role NOT IN ('parent','pupil','coach')", [ID.s2])).rows[0].n);
    const now = await staff("supt1b");
    assert.deepEqual([now[M.t2].standing, now[M.t1].standing], ["yellow", "green"]);
    for (const [who, count] of [[P1, 0], [P2, 1], [SUPT, 1]]) assert.equal((await asRole(who, "SELECT id FROM access_review_windows")).rowCount, count, who[0]);
  });

  it("other schools, roles and districts are refused, through the API and on direct SQL", async () => {
    expect(await setStanding("p2", M.t1, "yellow"), 404, "membership_not_found");
    for (const target of [M.p1, M.pa, M.pu, M.supt1]) expect(await setStanding("p1", target, "yellow"), 404, "membership_not_found");
    for (const [name, error] of [["t1", "access_review_forbidden"], ["pa", "access_review_forbidden"], ["vp1", "principal_only"]]) {
      expect(await setStanding(name, M.t3, "yellow"), 403, error);
      expect(await as(name)("GET", "/api/access-reviews"), 403, error);
    }
    for (const name of ["p1", "t1"]) expect(await openWindow(name, { kind: "mid_year" }), 403, "district_opens_reviews");
    expect(await setStanding("supt2", M.t1, "red"), 404, "membership_not_found");
    assert.deepEqual(expect(await as("supt2")("GET", "/api/access-reviews"), 200).staff.filter(s => Object.values(M).includes(s.membership_id)), []);
    for (const body of [{ standing: "purple" }, {}]) expect(await as("p1")("POST", `/api/access-reviews/memberships/${M.t1}`, body), 400, "invalid_standing");
    for (const body of [{ kind: "weekly" }, { kind: "requested", schoolId: "x" }]) expect(await openWindow("supt1", body), 400, "invalid_review_window");
    expect(await decide("supt1", M.t1, "maybe"), 400, "invalid_review_decision");

    // Direct SQL as the runtime role.
    await refuses(P1, insertSql, [ID.d1, M.t1, "red", "in_effect", USERS.p1[0]], "23514"); // the principal only proposes red
    await refuses(P1, insertSql, [ID.d1, M.t1, "yellow", "proposed", USERS.p1[0]], "23514");
    await refuses(P2, insertSql, [ID.d1, M.t1, "yellow", "in_effect", USERS.p2[0]], ["42501", "23514"]);
    await refuses(P1, insertSql, [ID.d1, M.pa, "yellow", "in_effect", USERS.p1[0]], ["42501", "23514"]);
    await refuses(VP, insertSql, [ID.d1, M.t3, "yellow", "in_effect", USERS.vp1[0]], ["42501", "23514"]);
    await refuses(TEACH, insertSql, [ID.d1, M.t3, "yellow", "in_effect", USERS.t1[0]], ["42501", "23514"]);
    await refuses(P1, insertSql, [ID.d1, M.t1, "yellow", "in_effect", USERS.supt1[0]], ["42501", "23514"]);
    await refuses(ITA, insertSql, [ID.d1, M.supt1, "red", "in_effect", IT], "23514");
    await refuses(P1, "INSERT INTO access_review_standings(district_id,membership_id,standing,state,set_by,set_at) VALUES($1,$2,'yellow','in_effect',$3,now()-interval '1 year')",
      [ID.d1, M.t1, USERS.p1[0]], "42501");
    await refuses(P1, "INSERT INTO access_review_windows(district_id,kind,opened_by) VALUES($1,'requested',$2)", [ID.d1, USERS.p1[0]], "42501");
    const proposal = expect(await setStanding("p1", M.t1, "red"), 201);
    assert.equal((await asRole(P1, "UPDATE access_review_standings SET state='in_effect',decided_by=$2 WHERE id=$1", [proposal.id, USERS.p1[0]])).rowCount, 0);
    await refuses(SUPT, "UPDATE access_review_standings SET state='in_effect',decided_by=$2 WHERE id=$1", [proposal.id, USERS.supt1b[0]], "42501");
    await refuses(SUPT, "UPDATE access_review_standings SET standing='green' WHERE id=$1", [proposal.id], "42501");
    await refuses(SUPT, "DELETE FROM access_review_standings", [], "42501");
    const decided = expect(await decide("supt1", proposal.id, "decline"), 200);
    await refuses(SUPT, "UPDATE access_review_standings SET state='in_effect',decided_by=$2 WHERE id=$1", [decided.id, USERS.supt1[0]], "23514");

    // Read: the district, the principal for their school, and each person their own standing.
    for (const [who, count] of [[SUPT, 1], [ITA, 1], [P1, 1], [P2, 0], [VP, 0], [TEACH, 1], [["teacher", T3, ID.s1], 0], [["parent", USERS.pa[0], ID.s1], 0]])
      assert.equal((await asRole(who, "SELECT id FROM access_review_standings")).rowCount, count, who[0]);
  });
});
