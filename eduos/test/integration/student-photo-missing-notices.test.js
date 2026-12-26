// PHOTO-01 slice 5: a weekly neutral notice to a school's leaders when a student has no photo (db/326).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
describe("PHOTO-01 missing-photo notices", { skip, concurrency: false }, () => {
  let db, idp, server, admin, pool, sweep;
  const heard = async school => (await admin.query("SELECT DISTINCT recipient_user_id AS u FROM notification_outbox WHERE ref_type='student_photo_missing' AND ref_id=$1 AND channel='in_app'", [school])).rows.map(r => r.u).sort();
  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    pool = new pg.Pool({ connectionString: db.appUrl });
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    Object.assign(process.env, env, { DATABASE_URL: db.appUrl });
    ({ runStudentPhotoMissingNotices: sweep } = await import("../../src/student-photo-missing-notices.js"));
  });
  after(async () => { await server?.stop(); await pool?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("sends nothing while the district has photos off", async () => {
    assert.equal((await pool.query("SELECT * FROM eduos_photo_missing_due(200)")).rows.length, 0);
    assert.equal((await sweep({ db: pool })).sent, 0);
    assert.deepEqual(await heard(ID.s1), []);
  });

  it("tells the school's active leaders once a week, in neutral words, once photos are on", async () => {
    await admin.query("INSERT INTO district_student_photo_settings(district_id, enabled, set_by) VALUES ($1, true, $2)", [ID.d1, USERS.supt1[0]]);
    const first = await sweep({ db: pool });
    assert.ok(first.sent >= 1 && first.errors === 0, JSON.stringify(first));
    assert.deepEqual(await heard(ID.s1), [USERS.p1[0], USERS.vp1[0]].sort());
    const n = (await admin.query("SELECT title, body FROM notification_outbox WHERE ref_type='student_photo_missing' AND ref_id=$1 AND channel='in_app' LIMIT 1", [ID.s1])).rows[0];
    assert.deepEqual(n, { title: "Please check EduOS", body: "Open EduOS to review an item." });
    assert.doesNotMatch(`${n.title} ${n.body}`, /photo|picture|image|student|alice|bob|missing|urgent/i);
    assert.equal((await pool.query("SELECT * FROM eduos_photo_missing_stage($1,$2)", [ID.d1, ID.s1])).rowCount, 0, "already stamped this week");
    assert.equal((await sweep({ db: pool })).sent, 0, "a second sweep sends nothing");
  });

  it("does not stage a school with no active leader, or for the wrong district", async () => {
    await admin.query("DELETE FROM student_photo_missing_notices");
    await admin.query("UPDATE memberships SET status='disabled' WHERE school_id=$1 AND role IN ('principal','vice_principal')", [ID.s1]);
    try {
      assert.ok(!(await pool.query("SELECT * FROM eduos_photo_missing_due(200)")).rows.some(r => r.school_id === ID.s1), "no leader, not due");
      assert.equal((await pool.query("SELECT * FROM eduos_photo_missing_stage($1,$2)", [ID.d1, ID.s1])).rowCount, 0);
    } finally { await admin.query("UPDATE memberships SET status='active' WHERE school_id=$1 AND role IN ('principal','vice_principal')", [ID.s1]); }
    assert.equal((await pool.query("SELECT * FROM eduos_photo_missing_stage($1,$2)", [ID.d2, ID.s1])).rowCount, 0, "district and school must match");
  });

  it("keeps the ledger out of the runtime role's reach", async () => {
    await assert.rejects(pool.query("SELECT * FROM student_photo_missing_notices"), e => e.code === "42501");
    await assert.rejects(pool.query("DELETE FROM student_photo_missing_notices"), e => e.code === "42501");
  });
});
