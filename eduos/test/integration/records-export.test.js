// IMP-01: the records export covers every table holding the learner's data,
// not only the sections written for 32.0.53. Read as the records officer,
// under row security; secrets (hashes, tokens, storage keys) are left out;
// health office records are never in it (HO-00).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("records export covers every learner table (IMP-01)", { skip }, () => {
  let db, idp, server, admin; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data ?? r.body; };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["p1", "t1"]) s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n][2] });
    ok(await as("p1")("POST", `/api/students/${ID.alice}/custody-restrictions`, { userId: USERS.pa[0], kind: "court_order", basis: "Court order on file, case 88" }), 201);
    assert.equal((await as("p1")("POST", "/api/guardian-invitations", { studentId: ID.alice, email: "aunt@d1.test", relationship: "guardian" })).status, 201);
    await admin.query("INSERT INTO ho_visits(district_id,school_id,student_id,nurse_user_id,reason_category,updated_by) VALUES ($1,$2,$3,$4,'illness',$4)", [ID.d1, ID.s1, ID.alice, USERS.p1[0]]);
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("includes newer record types, without secrets, and never health office records", async () => {
    const out = ok(await as("p1")("POST", `/api/students/${ID.alice}/records-export`, {}));
    assert.deepEqual(out.otherRecords.student_custody_restrictions.map(r => r.basis), ["Court order on file, case 88"]);
    const inv = out.otherRecords.guardian_invitations ?? [];
    assert.equal(inv.length, 1);
    assert.equal(inv[0].invited_email, "aunt@d1.test");
    assert.ok(!("token_hash" in inv[0]), "the invitation's secret stays out");
    assert.ok(!JSON.stringify(out).includes("illness"), "no health office record");
    assert.ok(!Object.keys(out.otherRecords).some(t => t.startsWith("ho_")));
    assert.match(out.healthOffice, /exported separately/);
    assert.ok(Array.isArray(out.notReadableByYourRole));
    // The shaped sections are still there.
    assert.ok(Array.isArray(out.attendance) && Array.isArray(out.guardianLinks));
  });

  it("is still for records officers only", async () => {
    assert.equal((await as("t1")("POST", `/api/students/${ID.alice}/records-export`, {})).status, 403);
  });
});
