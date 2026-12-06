// SIGN-01 (slice 5): an athletic director's eligibility attestation needs a
// fresh sign-in made for this team, agreement and date range. Withdrawing
// never waits on one.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client, verifySigning } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const AG = "a6000000-0000-4000-8000-000000000003";
const AG2 = "a6000000-0000-4000-8000-000000000004";
const NONE = "00000000-0000-4000-8000-000000000000";

describe("eligibility attestations need a fresh sign-in (SIGN-01)", { skip, concurrency: false }, () => {
  let db, idp, server, admin, app, team, s = {};
  const as = name => client(server.base, s[name]);
  const subject = (agreementId = AG, validDays = 14, activityId = team.id) => ({ activityId, agreementId, validDays });
  const sign = (who, subj = subject()) => verifySigning(server.base, idp, s[who], who, { kind: "eligibility_attestation", subject: subj });
  const certify = (who, verificationId, body = {}) => as(who)("POST", `/api/activities/${team.id}/attestations`, { agreementId: AG, validDays: 14, verificationId, ...body });
  const count = async () => (await admin.query("SELECT count(*)::int AS n FROM eligibility_attestations")).rows[0].n;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, EXCHANGE_SIGNING_SECRET: crypto.randomBytes(24).toString("hex") });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, ref, hash] of [[AG, "state-a", "a"], [AG2, "state-b", "b"]])
      await admin.query(`INSERT INTO athletic_association_agreements(id,district_id,association_ref,association_name,legal_basis,effective_from,effective_to,token_hash,approved_by)
        VALUES($1,$2,$3,$3,'Eligibility reporting under the membership agreement',current_date,current_date+365,$4,$5)`, [id, ID.d1, ref, hash.repeat(64), USERS.supt1[0]]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["p1", "t1", "vp1", "pa"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    team = (await as("p1")("POST", "/api/activities", { kind: "sport", title: "Falcons Basketball", status: "published" })).body.data;
    assert.equal((await as("p1")("POST", `/api/activities/${team.id}/staff`, { userId: USERS.t1[0], staffRole: "coach" })).status, 201);
    assert.equal((await as("p1")("POST", `/api/schools/${ID.s1}/athletic-directors`, { userId: USERS.vp1[0] })).status, 201);
    await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,jersey_number,added_by) VALUES($1,$2,$3,$4,7,$5)", [ID.d1, ID.s1, team.id, ID.alice, USERS.p1[0]]);
    app = new pg.Client(db.appUrl); await app.connect();
  });
  after(async () => { await app?.end(); await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("only the athletic director can ask for the sign-in, for a real sport and agreement", async () => {
    const ask = (who, subj) => as(who)("POST", "/api/signing/verifications", { kind: "eligibility_attestation", subject: subj });
    for (const who of ["t1", "p1", "pa"]) assert.equal((await ask(who, subject())).status, 403, who);
    assert.equal((await ask("vp1", subject(AG, 14, crypto.randomUUID()))).status, 404, "no such team");
    assert.equal((await ask("vp1", subject(crypto.randomUUID()))).status, 404, "no such agreement");
    assert.equal((await ask("vp1", subject(AG, 0))).status, 400);
    assert.equal((await ask("vp1", subject(AG, 400))).status, 400);
    assert.equal((await ask("vp1", subject(AG, 14))).status, 201);
  });

  it("certifying needs a proof for this team, agreement and date range, used once", async () => {
    assert.equal((await certify("vp1", undefined)).status, 400, "no proof");
    assert.equal((await certify("vp1", NONE)).body.error, "signing_verification_required", "invented");
    assert.equal((await certify("vp1", (await sign("vp1", subject(AG2))).id)).body.error, "signing_verification_required", "other agreement");
    assert.equal((await certify("vp1", (await sign("vp1", subject(AG, 7))).id)).body.error, "signing_verification_required", "other date range");
    assert.equal((await certify("t1", (await sign("vp1")).id)).status, 403, "the coach can't use the director's proof");
    assert.equal(await count(), 0, "nothing was written");
    const mine = (await sign("vp1")).id;
    const ok = await certify("vp1", mine);
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(await count(), 1);
    assert.equal((await certify("vp1", mine)).body.error, "signing_verification_required", "a proof is used once");
  });

  it("an agreement changed after the sign-in voids it", async () => {
    const early = (await sign("vp1")).id;
    await admin.query("UPDATE athletic_association_agreements SET effective_to=effective_to+1 WHERE id=$1", [AG]);
    assert.equal((await certify("vp1", early)).body.error, "signing_verification_required");
    assert.equal(await count(), 1);
  });

  it("a proof for one team or agreement name never certifies another", async () => {
    const other = (await as("p1")("POST", "/api/activities", { kind: "sport", title: "Falcons Soccer", status: "published" })).body.data;
    const forOther = (await sign("vp1", subject(AG, 14, other.id))).id;
    assert.equal((await certify("vp1", forOther)).body.error, "signing_verification_required", "another team's proof");
    const early = (await sign("vp1")).id;
    await admin.query("UPDATE athletic_association_agreements SET association_name='Renamed Association' WHERE id=$1", [AG]);
    assert.equal((await certify("vp1", early)).body.error, "signing_verification_required", "agreement renamed after signing");
  });

  it("withdrawing needs no sign-in", async () => {
    const id = (await admin.query("SELECT id FROM eligibility_attestations")).rows[0].id;
    assert.equal((await as("vp1")("POST", `/api/attestations/${id}/withdraw`, { reason: "Roster changed" })).status, 200);
  });

  it("the runtime role cannot insert an attestation without a proof, or with a wrong one", async () => {
    const other = (await sign("vp1", subject(AG2))).id;
    const ins = v => app.query(`INSERT INTO eligibility_attestations(id,district_id,school_id,activity_id,agreement_id,as_of,expires_on,athletes,withheld,student_ids,sha256,envelope,attested_by,signing_verification_id)
      VALUES($1,$2,$3,$4,$5,current_date,current_date+14,0,0,'{}',$6,'{}',$7,$8)`, [crypto.randomUUID(), ID.d1, ID.s1, team.id, AG, "c".repeat(64), USERS.vp1[0], v]);
    for (const v of [null, NONE, other]) {
      await app.query("BEGIN");
      try {
        await app.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','vice_principal',true),set_config('app.school_id',$3,true)", [ID.d1, USERS.vp1[0], ID.s1]);
        await assert.rejects(ins(v), e => e.code === "23514" && /fresh sign-in/.test(e.message), String(v));
      } finally { await app.query("ROLLBACK"); }
    }
  });
});
