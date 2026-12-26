// SIGN-01 (slice 4): a family's yes to wellbeing check-ins, to sharing an
// athlete with MaxPreps/Hudl, or with an athletic association needs a fresh
// sign-in made for those exact terms. Saying no never waits on one. The
// route-level cases live in wellbeing, sports-sharing and association tests;
// this file holds what changes the terms after signing and the direct-SQL cases.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client, verifySigning } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const AG = "a6000000-0000-4000-8000-000000000002";
const NONE = "00000000-0000-4000-8000-000000000000";
const APP = "org.eduos.app:/oauth2redirect";

describe("family consents need a fresh sign-in (SIGN-01)", { skip, concurrency: false }, () => {
  let db, idp, server, admin, app, s = {};
  const as = name => client(server.base, s[name]);
  const sign = (who, kind, subject) => verifySigning(server.base, idp, s[who], who, { kind, subject }).then(v => v.id);
  const asParent = async (fn, user = USERS.pa[0]) => {
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','parent',true),set_config('app.school_id',$3,true)", [ID.d1, user, ID.s1]);
      return await fn();
    } finally { await app.query("ROLLBACK"); }
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, NATIVE_APP_REDIRECT_URIS: APP });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("INSERT INTO wellbeing_settings(district_id,checkins_enabled,notice_version,notice_text) VALUES($1,true,'v1','We ask how learners feel and keep it private.') ON CONFLICT (district_id) DO UPDATE SET notice_version='v1',notice_text=EXCLUDED.notice_text,checkins_enabled=true", [ID.d1]);
    await admin.query(`INSERT INTO athletic_association_agreements(id,district_id,association_ref,association_name,legal_basis,effective_from,effective_to,token_hash,approved_by)
      VALUES($1,$2,'state-bb','State BB','Eligibility reporting under the membership agreement',current_date,current_date+365,$3,$4)`, [AG, ID.d1, "f".repeat(64), USERS.supt1[0]]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["pa", "pb"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    app = new pg.Client(db.appUrl); await app.connect();
  });
  after(async () => { await app?.end(); await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("the phone app gets the proof back on its registered redirect, and nowhere else", async () => {
    const request = { kind: "wellbeing_consent", subject: { studentId: ID.alice, noticeVersion: "v1" } };
    const native = await verifySigning(server.base, idp, s.pa, "pa", { ...request, next: "native", appRedirect: APP });
    assert.equal(native.callback, 303);
    assert.ok(native.id);
    assert.equal((await as("pa")("POST", "/api/wellbeing/consent", { studentId: ID.alice, decision: "opted_in", noticeVersion: "v1", verificationId: native.id })).status, 201);
    for (const bad of [{ next: "native" }, { next: "native", appRedirect: "org.other.app:/oauth2redirect" }, { next: "native", appRedirect: APP + "/x" }, { next: "/app/", appRedirect: APP }])
      assert.equal((await as("pa")("POST", "/api/signing/verifications", { ...request, ...bad })).status, 400, JSON.stringify(bad));
    assert.equal((await verifySigning(server.base, idp, s.pa, "pa", { ...request, next: "native", appRedirect: APP }, { as: "pb" })).callback, 403, "another person signing in");
  });

  it("a notice edited after the sign-in voids it", async () => {
    const early = await sign("pa", "wellbeing_consent", { studentId: ID.alice, noticeVersion: "v1" });
    await admin.query("UPDATE wellbeing_settings SET notice_text='We changed what we say here, so read it again.' WHERE district_id=$1", [ID.d1]);
    const r = await as("pa")("POST", "/api/wellbeing/consent", { studentId: ID.alice, decision: "opted_in", noticeVersion: "v1", verificationId: early });
    assert.equal(r.body.error, "signing_verification_required");
  });

  it("a proof for one kind or service never signs another", async () => {
    const share = await sign("pa", "athlete_sharing", { studentId: ID.alice, service: "hudl" });
    const put = body => as("pa")("PUT", `/api/family/sports-sharing/${ID.alice}`, body);
    assert.equal((await put({ maxpreps: true, verifications: { maxpreps: share } })).status, 403, "another service");
    const wb = await sign("pa", "wellbeing_consent", { studentId: ID.alice, noticeVersion: "v1" });
    assert.equal((await put({ hudl: true, verifications: { hudl: wb } })).status, 403, "another kind");
    assert.equal((await put({ hudl: true, verifications: { hudl: share } })).status, 200);
    assert.equal((await as("pb")("POST", "/api/signing/verifications", { kind: "athlete_sharing", subject: { studentId: ID.alice, service: "hudl" } })).status, 404, "not their child");
  });

  it("an agreement changed after the sign-in voids it", async () => {
    const early = await sign("pa", "association_consent", { studentId: ID.alice, agreementId: AG });
    await admin.query("UPDATE athletic_association_agreements SET effective_to=effective_to+1 WHERE id=$1", [AG]);
    const r = await as("pa")("PUT", `/api/family/association-consents/${ID.alice}`, { agreementId: AG, share: true, verificationId: early });
    assert.equal(r.body.error, "signing_verification_required");
  });

  it("a proof for one child never signs for a sibling, and the agreement's basis is part of the terms", async () => {
    await admin.query("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES($1,$2,$3,'parent')", [ID.d1, USERS.pa[0], ID.bob]);
    const wb = await sign("pa", "wellbeing_consent", { studentId: ID.alice, noticeVersion: "v1" });
    assert.equal((await as("pa")("POST", "/api/wellbeing/consent", { studentId: ID.bob, decision: "opted_in", noticeVersion: "v1", verificationId: wb })).body.error, "signing_verification_required");
    const sh = await sign("pa", "athlete_sharing", { studentId: ID.alice, service: "maxpreps" });
    assert.equal((await as("pa")("PUT", `/api/family/sports-sharing/${ID.bob}`, { maxpreps: true, verifications: { maxpreps: sh } })).status, 403);
    const at = await sign("pa", "association_consent", { studentId: ID.alice, agreementId: AG });
    assert.equal((await as("pa")("PUT", `/api/family/association-consents/${ID.bob}`, { agreementId: AG, share: true, verificationId: at })).body.error, "signing_verification_required");
    const basis = await sign("pa", "association_consent", { studentId: ID.alice, agreementId: AG });
    await admin.query("UPDATE athletic_association_agreements SET legal_basis='A different legal basis for sharing' WHERE id=$1", [AG]);
    assert.equal((await as("pa")("PUT", `/api/family/association-consents/${ID.alice}`, { agreementId: AG, share: true, verificationId: basis })).body.error, "signing_verification_required");
  });

  it("the runtime role cannot insert a yes without a proof, or with a wrong one", async () => {
    const wbIns = v => app.query("INSERT INTO wellbeing_consents(district_id,school_id,student_id,decision,notice_version,decided_by,signing_verification_id) VALUES($1,$2,$3,'opted_in','v1',$4,$5)", [ID.d1, ID.s1, ID.alice, USERS.pa[0], v]);
    const shIns = v => app.query("INSERT INTO athlete_sharing_consents(district_id,school_id,student_id,service,granted_by,signing_verification_id) VALUES($1,$2,$3,'maxpreps',$4,$5)", [ID.d1, ID.s1, ID.alice, USERS.pa[0], v]);
    const asIns = v => app.query("INSERT INTO athlete_association_consents(district_id,school_id,student_id,agreement_id,granted_by,signing_verification_id) VALUES($1,$2,$3,$4,$5,$6)", [ID.d1, ID.s1, ID.alice, AG, USERS.pa[0], v]);
    const other = await sign("pa", "athlete_sharing", { studentId: ID.alice, service: "hudl" });
    for (const [name, ins] of [["wellbeing", wbIns], ["sharing", shIns], ["association", asIns]])
      for (const v of [null, NONE, other])
        await assert.rejects(asParent(() => ins(v)), e => e.code === "23514" && /fresh sign-in/.test(e.message), `${name} ${v}`);
    // Opting out is never gated.
    await asParent(() => app.query("INSERT INTO wellbeing_consents(district_id,school_id,student_id,decision,notice_version,decided_by) VALUES($1,$2,$3,'opted_out','v1',$4)", [ID.d1, ID.s1, ID.alice, USERS.pa[0]]));
  });
});
