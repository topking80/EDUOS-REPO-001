// SIGN-01 (slice 3) on TEACH-08: a guardian's approval of classroom media
// showing their child needs a fresh sign-in made for this asset, child and
// audience. Denying and withdrawing never wait on one. The consent tables are
// owner-only, so the runtime role reaches them only through the signed wrapper.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client, verifySigning } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const COURSE = "c1000000-0000-4000-8000-0000000000a1";

describe("classroom media consent needs a fresh sign-in (SIGN-01)", { skip, concurrency: false }, () => {
  let db, idp, server, admin, app, s = {}, asset;
  const as = name => client(server.base, s[name]);
  const consent = (who, body, id = asset) => as(who)("POST", `/api/classroom-media/assets/${id}/consent`, body);
  const sign = (who, studentId, assetId = asset) => verifySigning(server.base, idp, s[who], who, { kind: "classroom_media_consent", subject: { assetId, studentId } });
  const status = async student => (await admin.query("SELECT status FROM classroom_media_consents WHERE asset_id=$1 AND student_id=$2", [asset, student])).rows[0]?.status;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("INSERT INTO courses(id,district_id,school_id,teacher_user_id,title,subject,grade_level) VALUES ($1,$2,$3,$4,'Math 3','Math','3')", [COURSE, ID.d1, ID.s1, USERS.t1[0]]);
    await admin.query("INSERT INTO course_enrollments(course_id,district_id,student_id) VALUES ($1,$2,$3),($1,$2,$4)", [COURSE, ID.d1, ID.alice, ID.bob]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["t1", "p1", "pa", "pb", "pu"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    const made = await as("t1")("POST", `/api/classroom-media/courses/${COURSE}/assets`, { studentIds: [ID.alice, ID.bob], altText: "Class at the board" });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    asset = made.body.data.assetId;
    app = new pg.Client(db.appUrl); await app.connect();
  });
  after(async () => { await app?.end(); await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("asking for the sign-in is for the family of a child on the asset's roster only", async () => {
    const ask = (who, subject) => as(who)("POST", "/api/signing/verifications", { kind: "classroom_media_consent", subject });
    for (const who of ["t1", "p1", "pu"]) assert.equal((await ask(who, { assetId: asset, studentId: ID.alice })).status, 403, who);
    assert.equal((await ask("pb", { assetId: asset, studentId: ID.alice })).status, 404, "another family's child");
    assert.equal((await ask("pa", { assetId: crypto.randomUUID(), studentId: ID.alice })).status, 404, "no such asset");
    assert.equal((await ask("pa", { assetId: "nope", studentId: ID.alice })).status, 400);
    assert.equal((await ask("pa", { assetId: asset, studentId: ID.alice })).status, 201);
  });

  it("approving needs a proof for this asset and child, used once; denying and withdrawing need none", async () => {
    assert.equal((await consent("pa", { studentId: ID.alice, decision: "approved" })).status, 400, "no proof");
    assert.equal((await consent("pa", { studentId: ID.alice, decision: "denied", verificationId: crypto.randomUUID() })).status, 400, "a proof only goes with an approval");
    assert.equal((await consent("pa", { studentId: ID.alice, decision: "approved", verificationId: crypto.randomUUID() })).body.error, "signing_verification_required", "invented");
    const bobs = await sign("pb", ID.bob);
    assert.equal((await consent("pa", { studentId: ID.alice, decision: "approved", verificationId: bobs.id })).body.error, "signing_verification_required", "another person's proof");
    assert.equal(await status(ID.alice), undefined, "nothing was written");
    const mine = await sign("pa", ID.alice);
    const ok = await consent("pa", { studentId: ID.alice, decision: "approved", verificationId: mine.id });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.data.decision, "approved");
    assert.equal(await status(ID.alice), "approved");
    assert.equal((await consent("pa", { studentId: ID.alice, decision: "approved", verificationId: mine.id })).body.error, "signing_verification_required", "a proof is used once");
    const w = await consent("pa", { studentId: ID.alice, decision: "withdrawn" });
    assert.equal(w.status, 200, JSON.stringify(w.body));
    assert.equal(await status(ID.alice), "withdrawn");
    assert.equal((await consent("pa", { studentId: ID.alice, decision: "denied" })).status, 200);
    assert.equal(await status(ID.alice), "denied");
    // The audience changing after the sign-in voids it.
    const early = await sign("pa", ID.alice);
    await admin.query("UPDATE classroom_media_assets SET audience='course_students' WHERE id=$1", [asset]);
    assert.equal((await consent("pa", { studentId: ID.alice, decision: "approved", verificationId: early.id })).body.error, "signing_verification_required", "who may see it changed");
    await admin.query("UPDATE classroom_media_assets SET audience='teacher_only' WHERE id=$1", [asset]);
    // A proof made for Alice does not approve Bob's media, even for the same person's other child.
    const forAlice = await sign("pa", ID.alice);
    assert.equal((await consent("pb", { studentId: ID.bob, decision: "approved", verificationId: forAlice.id })).body.error, "signing_verification_required");
  });

  it("only the course's staff read its media roster, and the read is logged", async () => {
    const roster = who => as(who)("GET", `/api/classroom-media/courses/${COURSE}/roster`);
    const mine = await roster("t1");
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.deepEqual(mine.body.data.students.map(x => x.id).sort(), [ID.alice, ID.bob].sort());
    assert.equal(mine.headers.get("cache-control"), "no-store");
    for (const who of ["pa", "pu"]) assert.equal((await roster(who)).status, 403, who);
    assert.equal((await as("t1")("GET", "/api/classroom-media/courses/nope/roster")).status, 400);
    assert.equal((await as("t1")("GET", `/api/classroom-media/courses/${crypto.randomUUID()}/roster`)).status, 404);
    const log = await admin.query("SELECT actor_user_id, detail FROM audit_events WHERE resource_type='classroom_media_roster' AND resource_id=$1", [COURSE]);
    assert.deepEqual(log.rows, [{ actor_user_id: USERS.t1[0], detail: "students=2" }]);
  });

  it("the runtime role can reach classroom consent only through the signed wrapper", async () => {
    const asParent = async (fn) => {
      await app.query("BEGIN");
      try {
        await app.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','parent',true),set_config('app.school_id',$3,true)", [ID.d1, USERS.pa[0], ID.s1]);
        return await fn();
      } finally { await app.query("ROLLBACK"); }
    };
    await assert.rejects(asParent(() => app.query("SELECT eduos_classroom_media_consent($1,$2,'approved')", [asset, ID.alice])), e => e.code === "42501", "the unsigned function is not granted");
    await assert.rejects(asParent(() => app.query("SELECT eduos_classroom_media_consent_signed($1,$2,'approved',NULL)", [asset, ID.alice])), e => e.code === "23514", "no proof");
    await assert.rejects(asParent(() => app.query("INSERT INTO classroom_media_consents(district_id,school_id,asset_id,student_id,guardian_user_id,audience,status) VALUES($1,$2,$3,$4,$5,'teacher_only','approved')", [ID.d1, ID.s1, asset, ID.alice, USERS.pa[0]])), e => e.code === "42501", "the table is owner-only");
    // The terms are shown only to the child's family, whatever the caller asks.
    const hash = async (role, user) => {
      await app.query("BEGIN");
      try {
        await app.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, ID.s1]);
        return (await app.query("SELECT eduos_classroom_media_signing_sha256($1,$2) AS h", [asset, ID.alice])).rows[0].h;
      } finally { await app.query("ROLLBACK"); }
    };
    assert.match(await hash("parent", USERS.pa[0]), /^[0-9a-f]{64}$/);
    for (const [role, user] of [["teacher", USERS.t1[0]], ["principal", USERS.p1[0]], ["parent", USERS.pb[0]]]) assert.equal(await hash(role, user), null, role);
    // Denying through the wrapper needs no proof.
    assert.equal((await asParent(() => app.query("SELECT eduos_classroom_media_consent_signed($1,$2,'denied',NULL) AS d", [asset, ID.alice]))).rows[0].d, "denied");
  });
});
