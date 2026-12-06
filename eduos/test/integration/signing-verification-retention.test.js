// SIGN-01 (slice 6): old sign-in proofs are purged, but never one that a signed
// record still points at, never a live one, and never another district's.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("signing verification retention (SIGN-01)", { skip, concurrency: false }, () => {
  let db, idp, admin, app;
  const sha = "a".repeat(64);
  // verifiedDaysAgo: when it was made; used: whether it was consumed.
  const proof = async ({ district = ID.d1, verifiedDaysAgo, used = false }) => {
    const id = crypto.randomUUID();
    await admin.query(`INSERT INTO signing_verifications(id,district_id,user_id,session_id,kind,agreement_sha256,authenticated_at,verified_at,expires_at,used_at)
      VALUES($1,$2,$3,$4,'media_consent',$5, now() - $6 * interval '1 day', now() - $6 * interval '1 day', now() - $6 * interval '1 day' + interval '10 minutes', $7)`,
      [id, district, USERS.pa[0], crypto.randomUUID(), sha, verifiedDaysAgo, used ? new Date() : null]);
    return id;
  };
  const exists = async id => (await admin.query("SELECT 1 FROM signing_verifications WHERE id=$1", [id])).rowCount === 1;
  const purge = async (district = ID.d1, settings = {}) => {
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT set_config('app.district_id',$1,true)", [district]);
      return (await admin.query("SELECT eduos_retention_feature_signing($1::jsonb) AS c", [JSON.stringify(settings)])).rows[0].c;
    } finally { await admin.query("COMMIT"); }
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    app = new pg.Client(db.appUrl); await app.connect();
  });
  after(async () => { await app?.end(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("purges old proofs that no signed record uses, and nothing else", async () => {
    const oldUnused = await proof({ verifiedDaysAgo: 40 });
    const oldUsedFree = await proof({ verifiedDaysAgo: 40, used: true });
    const oldUsedKept = await proof({ verifiedDaysAgo: 40, used: true });
    await admin.query("INSERT INTO wellbeing_consents(district_id,school_id,student_id,decision,notice_version,decided_by,signing_verification_id) VALUES($1,$2,$3,'opted_in','v1',$4,$5)", [ID.d1, ID.s1, ID.alice, USERS.pa[0], oldUsedKept]);
    const recent = await proof({ verifiedDaysAgo: 5 });
    const live = await proof({ verifiedDaysAgo: 0 });
    const other = await proof({ district: ID.d2, verifiedDaysAgo: 40 });
    assert.deepEqual(await purge(), { signing_verifications: 2 });
    assert.equal(await exists(oldUnused), false);
    assert.equal(await exists(oldUsedFree), false);
    for (const [name, id] of [["referenced", oldUsedKept], ["inside the window", recent], ["live", live], ["another district's", other]]) assert.equal(await exists(id), true, name);
    // The window is the district's to raise or lower.
    assert.deepEqual(await purge(ID.d1, { RETENTION_SIGNING_VERIFICATION_DAYS: 3 }), { signing_verifications: 1 });
    assert.equal(await exists(recent), false);
    assert.equal(await exists(live), true);
    assert.deepEqual(await purge(ID.d2), { signing_verifications: 1 });
  });

  it("a window of zero or less still keeps a day, and the runtime role can't run the purge", async () => {
    const yesterdayish = await proof({ verifiedDaysAgo: 0.1 });
    assert.deepEqual(await purge(ID.d1, { RETENTION_SIGNING_VERIFICATION_DAYS: 0 }), { signing_verifications: 0 });
    assert.equal(await exists(yesterdayish), true);
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);
      await assert.rejects(app.query("SELECT eduos_retention_feature_signing('{}'::jsonb)"), e => e.code === "42501");
    } finally { await app.query("ROLLBACK"); }
    await app.query("BEGIN");
    try {
      await assert.rejects(app.query("DELETE FROM signing_verifications"), e => e.code === "42501");
    } finally { await app.query("ROLLBACK"); }
  });
});
