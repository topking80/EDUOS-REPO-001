// ATH-14 part C step B (db/348): the district sports slip, against real
// PostgreSQL as the runtime role. Only the district office's superintendent
// writes a season's slip; a guardian signs it for their own child only; each
// signature keeps the statement, its version and hash; a yes needs a fresh
// sign-in made for that slip and child (SIGN-01, db/368), a no never waits on
// one; the runtime role can't read or write the tables directly.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client, verifySigning } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const day = n => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const STATEMENT = "When your child travels to another district for a game, the school nurse or athletic trainer may send their action card (the condition's plain name, what to do, where the medicine is and who to call) to the host school's athletic director and trainer. It is deleted the day after the game.";

describe("ATH-14C district sports slip", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, slip;
  const s = {};
  const extra = { coach1: [randomUUID(), "d1", "s1", "coach"], chief: [randomUUID(), "d1", null, "chief_of_staff"] };
  const as = n => client(server.base, s[n]);
  const ok = async (p, code = 200) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = async (p, code, error) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); };
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const body = (changes = {}) => ({ seasonName: "Winter 2026-27", startsOn: day(-10), endsOn: day(80), statement: STATEMENT, ...changes });
  const sign = (studentId, changes = {}) => ({ studentId, decision: "granted", signedName: "Parent A", consent: true, statementSha256: slip.statementSha256, ...changes });
  // SIGN-01: a fresh sign-in made for this slip and child, as `who`.
  const proof = (who, slipId, studentId) => verifySigning(server.base, idp, s[who], who, { kind: "district_sports_slip", subject: { slipId, studentId } });
  const yes = async (who, slipId, studentId, changes = {}) => ({ ...sign(studentId, changes), verificationId: (await proof(who, slipId, studentId)).id });

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    for (const [name, [user, district, school, role]] of Object.entries(extra)) {
      await admin.query(`INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$3,$4)`, [user, idp.issuer, name, `${name}@${district}.test`]);
      await admin.query(`INSERT INTO memberships(user_id,district_id,school_id,role,is_default,status) VALUES ($1,$2,$3,$4,true,'active')`, [user, ID[district], ID[school] ?? null, role]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "supt2", "p1", "t1", "pa", "pb", "pu", ...Object.keys(extra)]) {
      s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n]?.[2] ?? `${n}@${extra[n][1]}.test` });
      assert.equal(s[n].status, 303, n);
    }
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("only the district office's superintendent writes the season's slip", async () => {
    for (const n of ["p1", "t1", "coach1", "pa", "pu", "chief"]) await err(as(n)("POST", "/api/district/sports-slips", body()), 403);
    for (const n of ["p1", "coach1", "pa"]) await err(as(n)("GET", "/api/district/sports-slips"), 403);
    await err(as("supt1")("POST", "/api/district/sports-slips", body({ statement: "too short" })), 400, "invalid_sports_slip");
    await err(as("supt1")("POST", "/api/district/sports-slips", body({ endsOn: day(-20) })), 400, "invalid_sports_slip");
    slip = await ok(as("supt1")("POST", "/api/district/sports-slips", body()), 201);
    assert.deepEqual([slip.version, slip.status, slip.statement], [1, "open", STATEMENT]);
    assert.match(slip.statementSha256, /^[a-f0-9]{64}$/);
    // The database refuses the same for a coach, a principal and a parent.
    for (const who of [["coach", extra.coach1[0], ID.s1], ["principal", USERS.p1[0], ID.s1], ["parent", USERS.pa[0], ID.s1]])
      await assert.rejects(asRole(who, "SELECT eduos_sports_slip_write('Spring','2027-01-01','2027-03-01',$1)", [STATEMENT]), e => e.code === "42501", who[0]);
    // Another district's superintendent doesn't see it.
    assert.deepEqual(await ok(as("supt2")("GET", "/api/district/sports-slips")), []);
  });

  it("a guardian signs for their own child only; teachers, coaches and learners can't", async () => {
    const mine = await ok(as("pa")("GET", "/api/family/sports-slips"));
    assert.deepEqual(mine.map(x => [x.studentName, x.decision, x.version]), [["Alice A", "pending", 1]]);
    assert.equal(mine[0].statement, STATEMENT);
    await err(as("pa")("POST", `/api/family/sports-slips/${slip.id}/sign`, sign(ID.bob, { verificationId: randomUUID() })), 404, "sports_slip_not_found");
    for (const n of ["t1", "coach1", "pu", "p1"]) await err(as(n)("POST", `/api/family/sports-slips/${slip.id}/sign`, sign(ID.alice, { verificationId: randomUUID() })), 403);
    for (const n of ["t1", "coach1"]) await assert.rejects(asRole([n === "t1" ? "teacher" : "coach", n === "t1" ? USERS.t1[0] : extra.coach1[0], ID.s1],
      "SELECT eduos_sports_slip_sign($1,$2,'granted','Someone',$3,NULL)", [slip.id, ID.alice, slip.statementSha256]), e => e.code === "P0002", n);
    await err(as("pa")("POST", `/api/family/sports-slips/${slip.id}/sign`, sign(ID.alice, { statementSha256: "0".repeat(64), verificationId: randomUUID() })), 409, "sports_slip_text_changed");
    await err(as("pa")("POST", `/api/family/sports-slips/${slip.id}/sign`, sign(ID.alice, { consent: false })), 400, "invalid_signature");
    await ok(as("pa")("POST", `/api/family/sports-slips/${slip.id}/sign`, await yes("pa", slip.id, ID.alice)), 201);
    const row = (await admin.query("SELECT * FROM district_sports_slip_signatures WHERE student_id=$1", [ID.alice])).rows;
    assert.equal(row.length, 1);
    assert.deepEqual([row[0].statement, row[0].statement_version, row[0].statement_sha256, row[0].guardian_user_id, row[0].signed_name, row[0].decision],
      [STATEMENT, 1, slip.statementSha256, USERS.pa[0], "Parent A", "granted"]);
    assert.ok(row[0].signed_at instanceof Date);
    assert.equal((await ok(as("pa")("GET", "/api/family/sports-slips")))[0].decision, "granted");
    assert.deepEqual((await ok(as("pb")("GET", "/api/family/sports-slips"))).map(x => x.studentName), ["Bob B"], "another family sees only their own child");
    const [counted] = await ok(as("supt1")("GET", "/api/district/sports-slips"));
    assert.deepEqual([counted.granted, counted.declined], [1, 0]);
    // A custody restriction removes the restricted guardian.
    await admin.query(`INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by)
      VALUES ($1,$2,$3,$4,'court_order','Court order on file',$5)`, [ID.d1, ID.s1, ID.bob, USERS.pb[0], USERS.p1[0]]);
    assert.deepEqual(await ok(as("pb")("GET", "/api/family/sports-slips")), [], "a restricted guardian sees nothing");
    await err(as("pb")("POST", `/api/family/sports-slips/${slip.id}/sign`, sign(ID.bob, { signedName: "Parent Bob", verificationId: randomUUID() })), 404, "sports_slip_not_found");
  });

  it("the tables are closed to the runtime role; signatures can't change", async () => {
    for (const who of [["superintendent", USERS.supt1[0], null], ["parent", USERS.pa[0], ID.s1], ["teacher", USERS.t1[0], ID.s1]]) {
      for (const t of ["district_sports_slips", "district_sports_slip_signatures"])
        await assert.rejects(asRole(who, `SELECT 1 FROM ${t}`), /permission denied/, `${who[0]} ${t}`);
    }
    await assert.rejects(admin.query("UPDATE district_sports_slip_signatures SET decision='declined'"), /append-only/);
    await assert.rejects(admin.query("UPDATE district_sports_slips SET statement='Something else entirely, twenty plus'"), /fixed/);
  });

  it("a new version for the season closes the old one; guardians answer again", async () => {
    const v2 = await ok(as("supt1")("POST", "/api/district/sports-slips", body({ statement: `${STATEMENT} Version two.` })), 201);
    assert.equal(v2.version, 2);
    const list = await ok(as("supt1")("GET", "/api/district/sports-slips"));
    assert.deepEqual(list.map(x => [x.version, x.status]), [[2, "open"], [1, "closed"]]);
    const mine = await ok(as("pa")("GET", "/api/family/sports-slips"));
    assert.deepEqual(mine.map(x => [x.version, x.decision]), [[2, "pending"]]);
    await err(as("pa")("POST", `/api/family/sports-slips/${slip.id}/sign`, sign(ID.alice, { verificationId: randomUUID() })), 409, "sports_slip_closed");
    assert.equal((await admin.query("SELECT eduos_sports_slip_granted($1,$2,current_date) AS ok", [ID.d1, ID.alice])).rows[0].ok, false, "the old answer doesn't count");
    await ok(as("pa")("POST", `/api/family/sports-slips/${v2.id}/sign`, await yes("pa", v2.id, ID.alice, { statementSha256: v2.statementSha256 })), 201);
    assert.equal((await admin.query("SELECT eduos_sports_slip_granted($1,$2,current_date) AS ok", [ID.d1, ID.alice])).rows[0].ok, true);
    await ok(as("pa")("POST", `/api/family/sports-slips/${v2.id}/sign`, sign(ID.alice, { statementSha256: v2.statementSha256, decision: "declined" })), 201);
    assert.equal((await admin.query("SELECT eduos_sports_slip_granted($1,$2,current_date) AS ok", [ID.d1, ID.alice])).rows[0].ok, false, "the latest answer counts");
    await ok(as("supt1")("POST", `/api/district/sports-slips/${v2.id}/close`, {}));
    assert.deepEqual(await ok(as("pa")("GET", "/api/family/sports-slips")), []);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE resource_type='district_sports_slip'")).rows[0].n, 6);
  });
  it("a yes needs a fresh sign-in made for this slip and child; a no never waits on one (SIGN-01)", async () => {
    slip = await ok(as("supt1")("POST", "/api/district/sports-slips", body({ statement: `${STATEMENT} Version three.` })), 201);
    const url = `/api/family/sports-slips/${slip.id}/sign`;
    // No proof: refused before the database.
    await err(as("pa")("POST", url, sign(ID.alice)), 400, "invalid_signature");
    // A proof that doesn't exist, or was made for something else.
    await err(as("pa")("POST", url, sign(ID.alice, { verificationId: randomUUID() })), 403, "signing_verification_required");
    // Only the child's own guardian can ask for one, and only a guardian.
    assert.deepEqual([(await proof("pb", slip.id, ID.alice)).status, (await proof("t1", slip.id, ID.alice)).status], [404, 403]);
    // The proof is single-use and tied to the person and their session.
    const p = await proof("pa", slip.id, ID.alice);
    assert.deepEqual([p.status, p.callback], [201, 303]);
    s.pa2 = await login(server.base, idp, "pa", { email_verified: true, email: USERS.pa[2] });
    await err(as("pa2")("POST", url, sign(ID.alice, { verificationId: p.id })), 403, "signing_verification_required");
    // A sign-in as someone else is refused at the callback.
    assert.equal((await verifySigning(server.base, idp, s.pa, "pa", { kind: "district_sports_slip", subject: { slipId: slip.id, studentId: ID.alice } }, { as: "pb" })).callback, 403);
    // The runtime role calling the definer directly gets the same refusal; the unsigned version is gone.
    await assert.rejects(asRole(["parent", USERS.pa[0], ID.s1], "SELECT eduos_sports_slip_sign($1,$2,'granted','Parent A',$3,NULL)", [slip.id, ID.alice, slip.statementSha256]),
      e => e.code === "23514" && /fresh sign-in/.test(e.message));
    await assert.rejects(asRole(["parent", USERS.pa[0], ID.s1], "SELECT eduos_sports_slip_sign($1,$2,'granted','Parent A',$3)", [slip.id, ID.alice, slip.statementSha256]), e => e.code === "42883");
    // A no carries no proof, and sends none.
    await err(as("pa")("POST", url, sign(ID.alice, { decision: "declined", verificationId: p.id })), 400, "invalid_signature");
    await ok(as("pa")("POST", url, sign(ID.alice, { decision: "declined" })), 201);
    // The yes with its proof, which is kept with the signature and can't be used again.
    await ok(as("pa")("POST", url, sign(ID.alice, { verificationId: p.id })), 201);
    await err(as("pa")("POST", url, sign(ID.alice, { verificationId: p.id })), 403, "signing_verification_required");
    const rows = (await admin.query("SELECT decision, signing_verification_id FROM district_sports_slip_signatures WHERE slip_id=$1 ORDER BY signed_at, id", [slip.id])).rows;
    assert.deepEqual(rows.map(r => [r.decision, r.signing_verification_id]), [["declined", null], ["granted", p.id]]);
  });
});
