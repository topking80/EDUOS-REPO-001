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
  let db, idp, server, admin, activity, completion; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data ?? r.body; };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["p1", "t1", "supt1"]) s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n][2] });
    ok(await as("p1")("POST", `/api/students/${ID.alice}/custody-restrictions`, { userId: USERS.pa[0], kind: "court_order", basis: "Court order on file, case 88" }), 201);
    assert.equal((await as("p1")("POST", "/api/guardian-invitations", { studentId: ID.alice, email: "aunt@d1.test", relationship: "guardian" })).status, 201);
    await admin.query("INSERT INTO ho_visits(district_id,school_id,student_id,nurse_user_id,reason_category,updated_by) VALUES ($1,$2,$3,$4,'illness',$4)", [ID.d1, ID.s1, ID.alice, USERS.p1[0]]);
    const activities = "/api/staff/continuing-education/activities";
    activity = ok(await as("supt1")("POST", activities, { topic_code: "family_engagement", credit_type: "contact_hours",
      credit_amount: 1, delivery_code: "in_person", provider_code: "district" }), 201);
    ok(await as("supt1")("POST", `${activities}/${activity.id}/publish`));
    completion = ok(await as("supt1")("POST", `${activities}/${activity.id}/completions`,
      { staff_user_id: USERS.t1[0], completed_on: "2025-06-30", verification_code: "attendance_roster_verified" }), 201);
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

  it("excludes the continuing education catalog and staff records from learner exports", async () => {
    const out = ok(await as("supt1")("POST", `/api/students/${ID.alice}/records-export`, {}));
    for (const table of ["continuing_education_activities", "staff_continuing_education_completions"]) {
      assert.equal(table in out.otherRecords, false);
      assert.equal(out.notReadableByYourRole.includes(table), false);
    }
    const serialized = JSON.stringify(out);
    assert.equal(serialized.includes(activity.id), false);
    assert.equal(serialized.includes(completion.id), false);
    const own = ok(await as("t1")("GET", "/api/staff/continuing-education/me"));
    assert.deepEqual(own.completions, [completion]);
    for (const key of ["voided_at", "voided_by", "void_reason_code", "void_reason_label"]) assert.equal(key in own.completions[0], false);
  });

  it("excludes private-school billing tables and verification evidence from district learner exports", async () => {
    const out = ok(await as("p1")("POST", `/api/students/${ID.alice}/records-export`, {}));
    assert.equal(Object.keys(out.otherRecords).some(table => /^ps_/.test(table)), false);
    assert.equal(out.notReadableByYourRole.some(table => /^ps_/.test(table)), false);
    assert.doesNotMatch(JSON.stringify(out), /"verified_by"|"verified_at"|"verification_reference"/);
  });

  it("is still for records officers only", async () => {
    assert.equal((await as("t1")("POST", `/api/students/${ID.alice}/records-export`, {})).status, 403);
  });
});
