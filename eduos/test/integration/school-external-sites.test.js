// HSP-04 slice 3a: a school's staff propose outside learning sites; the school's principal or the
// superintendent decides; pupils, families and staff read only approved ones; nobody decides their
// own; another school sees nothing. The rules hold on direct SQL as the runtime role (db/272).
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const TB = "a0000000-0000-4000-8000-0000000009b1"; // a second teacher at S1
const BASE = "/api/school-sites";
const KHAN = "https://www.khanacademy.org/math/algebra";

describe("HSP-04 slice 3a approved outside sites", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, firstName;
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const T1 = ["teacher", USERS.t1[0], ID.s1], P1 = ["principal", USERS.p1[0], ID.s1];
  const code = c => e => e.code === c;
  const propose = (who, extra = {}) => as(who)("POST", BASE, { title: "Khan Academy algebra", url: KHAN, ...extra });
  const mk = async (who = "t1", extra) => (await propose(who, extra)).body.data.id;
  const step = (who, id, p, b = {}) => as(who)("POST", `${BASE}/${id}/${p}`, b);
  const list = async (who, q = "") => (await as(who)("GET", BASE + q)).body.data;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,'hsp04-tb','Teacher B','hsp04-tb@test.invalid')", [TB, idp.issuer]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',true)", [TB, ID.d1, ID.s1]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "supt1", "t1", "pa", "pu"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    sessions.tb = await login(server.base, idp, "hsp04-tb", { email: "hsp04-tb@test.invalid", email_verified: true });
    firstName = (await admin.query("SELECT display_name FROM students WHERE school_id=$1 AND length(split_part(display_name,' ',1))>=3 LIMIT 1", [ID.s1])).rows[0].display_name.split(" ")[0];
  });
  afterEach(async () => { await admin.query("DELETE FROM school_external_sites"); });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("staff propose; bad input and the wrong roles are refused; a proposal is seen by its proposer and the leaders only", async () => {
    const bad = [{}, { title: "x" }, { url: KHAN }, { title: "x", url: "http://khan.org/a" }, { title: "x", url: "javascript:alert(1)" }, { title: "x", url: "https://user:pw@khan.org/a" },
      { title: "x", url: "https://khan.org/a b" }, { title: "x", url: `https://khan.org/${"a".repeat(2000)}` }, { title: "", url: KHAN }, { title: "x".repeat(161), url: KHAN },
      { title: "x", url: KHAN, provider: "K" }, { title: "x", url: KHAN, notes: "" }, { title: "x", url: KHAN, extra: 1 }, { title: 5, url: KHAN }];
    for (const b of bad) assert.equal((await as("t1")("POST", BASE, b)).status, 400, JSON.stringify(b).slice(0, 60));
    assert.equal((await propose("t1", { title: `Math for ${firstName}` })).status, 400, "a site can't name a student");
    assert.equal((await propose("t1", { notes: `For ${firstName}` })).status, 400);
    assert.equal((await propose("t1", { provider: `Tutor ${firstName}` })).status, 400, "provider cannot expose a student name");
    const noCsrf = await fetch(`${server.base}${BASE}`, { method: "POST", headers: { cookie: sessions.t1.cookie, "content-type": "application/json" }, body: JSON.stringify({ title: "x", url: KHAN }) });
    assert.equal(noCsrf.status, 403, "no CSRF token");
    for (const who of ["pa", "pu", "supt1"]) assert.equal((await propose(who)).status, 403, `${who} cannot propose`);
    assert.equal((await admin.query("SELECT count(*)::int n FROM school_external_sites")).rows[0].n, 0, "every refusal left nothing");

    const r = await propose("t1", { provider: "Khan Academy", notes: "Units 1 to 3" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual([r.body.data.status, r.body.data.schoolId, r.body.data.url, r.body.data.provider], ["proposed", ID.s1, KHAN, "Khan Academy"]);
    assert.deepEqual(Object.keys((await propose("t1", { url: "https://www.ixl.com/math" })).body.data).sort(), ["id", "mine", "proposedAt", "schoolId", "status", "title", "url"], "no null keys");
    assert.equal((await propose("tb", { url: KHAN.toUpperCase().replace("HTTPS", "https") })).status, 409, "the same address, whatever the case, is already listed");

    assert.equal((await list("t1")).length, 2);
    for (const who of ["tb", "pa", "pu", "p2"]) assert.equal((await list(who)).length, 0, `${who} sees no proposals`);
    for (const who of ["p1", "supt1"]) assert.equal((await list(who)).length, 2, who);
    assert.equal((await as("t1")("GET", `${BASE}?status=nope`)).status, 400);
    assert.equal((await as("pa")("GET", BASE)).status, 200, "families may read (approved sites only)");
    assert.equal((await as("vp1")("GET", BASE)).body.data.length, 2, "an acting vice principal reads as the principal does");
  });

  it("the principal or superintendent decides; nobody decides their own; only approved sites reach pupils and families", async () => {
    const id = await mk("t1");
    for (const [b, why] of [[{ decision: "maybe" }, "bad decision"], [{ decision: "declined" }, "a decline needs a note"], [{ decision: "approved", extra: 1 }, "strict keys"], [{ decision: "approved", note: "" }, "blank note"]])
      assert.equal((await step("p1", id, "decide", b)).status, 400, why);
    assert.equal((await step("p1", "not-a-uuid", "decide", { decision: "approved" })).status, 400);
    assert.equal((await step("p1", "00000000-0000-4000-8000-000000000000", "decide", { decision: "approved" })).status, 404);
    for (const who of ["t1", "tb", "pa", "pu"]) assert.equal((await step(who, id, "decide", { decision: "approved" })).status, 403, `${who} cannot decide`);
    assert.equal((await step("p2", id, "decide", { decision: "approved" })).status, 404, "another school's principal cannot see it");
    assert.equal((await admin.query("SELECT status FROM school_external_sites WHERE id=$1", [id])).rows[0].status, "proposed", "still waiting after every refusal");

    const done = await step("p1", id, "decide", { decision: "approved", note: "Fits the Algebra I course." });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual([done.body.data.status, done.body.data.decisionNote], ["approved", "Fits the Algebra I course."]);
    assert.equal((await list("t1")).find(x => x.id === id).mine, true, "the proposer is told it's theirs");
    assert.equal((await list("p1")).find(x => x.id === id).mine, false, "the principal is told it isn't theirs");
    assert.equal((await step("p1", id, "decide", { decision: "declined", note: "Changed my mind" })).status, 409, "decided once");
    for (const who of ["tb", "pa", "pu", "t1"]) assert.deepEqual((await list(who)).map(s => s.url), [KHAN], `${who} sees the approved site`);
    assert.equal((await list("p2")).length, 0, "another school sees none");

    // A principal's own proposal is decided by the superintendent, never by themselves.
    const own = await mk("p1", { url: "https://www.ixl.com/math" });
    assert.equal((await step("p1", own, "decide", { decision: "approved" })).status, 403, "not their own");
    assert.equal((await step("supt1", own, "decide", { decision: "approved" })).status, 200);

    // A decline needs a note, frees the address, and stays hidden from pupils and families.
    const no = await mk("t1", { url: "https://example.org/games" });
    assert.equal((await step("p1", no, "decide", { decision: "declined", note: "Ads and chat." })).status, 200);
    assert.equal((await list("t1", "?status=declined"))[0].decisionNote, "Ads and chat.", "the proposer sees why");
    assert.deepEqual((await list("pu")).map(s => s.url).sort(), [KHAN, "https://www.ixl.com/math"].sort(), "a declined site is not shown to a pupil");
    assert.equal((await propose("tb", { url: "https://example.org/games" })).status, 201, "a declined address can be proposed again");
    assert.equal((await step("p1", await mk("tb", { url: "https://example.org/other" }), "decide", { decision: "approved", note: `Good for ${firstName}` })).status, 400, "a note can't name a student");
  });

  it("withdrawal: the proposer while it waits; a leader, with a note, once approved; withdrawn sites vanish for pupils", async () => {
    const waiting = await mk("t1");
    assert.equal((await step("tb", waiting, "withdraw")).status, 404, "another teacher can't even see it");
    assert.equal((await step("p2", waiting, "withdraw")).status, 404);
    assert.equal((await step("t1", waiting, "withdraw", { note: "" })).status, 400);
    assert.equal((await step("t1", waiting, "withdraw")).status, 200);
    assert.equal((await step("t1", waiting, "withdraw")).status, 409, "withdrawn once");

    const id = await mk("t1");
    assert.equal((await step("p1", id, "decide", { decision: "approved" })).status, 200);
    assert.equal((await step("t1", id, "withdraw", { note: "I want it back" })).status, 403, "the proposer can't withdraw an approved site");
    assert.equal((await step("tb", id, "withdraw", { note: "No." })).status, 403);
    assert.equal((await step("pa", id, "withdraw", { note: "No." })).status, 403);
    assert.equal((await step("p2", id, "withdraw", { note: "Not mine" })).status, 404);
    assert.equal((await step("p1", id, "withdraw")).status, 400, "a leader needs a note");
    assert.equal((await list("pu")).length, 1, "still shown after every refusal");
    assert.equal((await step("supt1", id, "withdraw", { note: "District review found tracking." })).status, 200);
    for (const who of ["pu", "pa", "tb"]) assert.equal((await list(who)).length, 0, `${who} no longer sees it`);
    assert.equal((await list("t1", "?status=withdrawn")).length, 2, "the proposer keeps both records");
  });

  it("the database refuses what the API would: forged fields, self-approval, column edits, deletes; audit holds no address or note", async () => {
    const id = await mk("t1", { notes: "Units 1 to 3" });
    const ins = "INSERT INTO school_external_sites(district_id,title,url) VALUES($1,'Direct',$2) RETURNING school_id,proposed_by,status";
    const forged = (await asRole(T1, ins, [ID.d1, "https://direct.example/a"])).rows[0];
    assert.deepEqual([forged.school_id, forged.proposed_by, forged.status], [ID.s1, USERS.t1[0], "proposed"], "school, proposer and status are set by the database");
    await assert.rejects(asRole(T1, "INSERT INTO school_external_sites(district_id,title,url) VALUES($1,'x','http://insecure.example')", [ID.d1]), code("23514"));
    await assert.rejects(asRole(T1, "INSERT INTO school_external_sites(district_id,title,url,provider) VALUES($1,'Direct','https://direct.example/a',$2)", [ID.d1, "Tutor " + firstName]), code("23514"), "the database rejects student names in provider too");
    await assert.rejects(asRole(T1, "UPDATE school_external_sites SET status='approved' WHERE id=$1", [id]), code("23514"), "a proposer can't approve their own");
    const pid = (await admin.query("INSERT INTO school_external_sites(district_id,school_id,proposed_by,title,url) VALUES($1,$2,$3,'Principal pick','https://principal.example/a') RETURNING id", [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    await assert.rejects(asRole(P1, "UPDATE school_external_sites SET status='approved' WHERE id=$1", [pid]), code("23514"), "a principal can't approve their own proposal either");
    await assert.rejects(asRole(T1, "UPDATE school_external_sites SET url='https://evil.example/' WHERE id=$1", [id]), code("42501"), "the address is not editable");
    await assert.rejects(asRole(P1, "DELETE FROM school_external_sites WHERE id=$1", [id]), code("42501"), "no delete, even for a principal");
    await assert.rejects(asRole(["pupil", USERS.pu[0], ID.s1], "UPDATE school_external_sites SET status='approved' WHERE id=$1", [id]).then(r => { if (!r.rowCount) throw Object.assign(new Error("no row"), { code: "02000" }); }), code("02000"), "a pupil can't even see it");
    assert.equal((await asRole(["pupil", USERS.pu[0], ID.s1], "SELECT 1 FROM school_external_sites")).rowCount, 0);
    assert.equal((await admin.query("SELECT status FROM school_external_sites WHERE id=$1", [id])).rows[0].status, "proposed");

    await step("p1", id, "decide", { decision: "approved", note: "Fits Algebra I" });
    const audits = (await admin.query("SELECT action, detail FROM audit_events WHERE resource_type='school_external_site'")).rows;
    assert.ok(audits.length >= 2);
    for (const a of audits) assert.doesNotMatch(a.detail ?? "", /https?:|khan|Units|Algebra/i, "ids and status only");
  });
});
