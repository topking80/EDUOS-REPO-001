// PHOTO-01 slice 5: a weekly neutral notice to a school's leaders when a student has no photo (db/326).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
describe("PHOTO-01 missing-photo notices", { skip, concurrency: false }, () => {
  let db, idp, server, admin, pool, sweep, sweepAdults;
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
    ({ runStudentPhotoMissingNotices: sweep, runUserPhotoMissingNotices: sweepAdults } = await import("../../src/student-photo-missing-notices.js"));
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
    await assert.rejects(pool.query("SELECT * FROM user_photo_missing_notices"), e => e.code === "42501");
    await assert.rejects(pool.query("DELETE FROM user_photo_missing_notices"), e => e.code === "42501");
  });

  // slice 7c (db/409): an adult with no photo gets one neutral notice a week, once their district has photos on.
  const adultHeard = async () => (await admin.query("SELECT DISTINCT recipient_user_id AS u FROM notification_outbox WHERE ref_type='user_photo_missing' AND channel='in_app' ORDER BY 1")).rows.map(r => r.u);
  it("tells each adult with no photo once a week, in neutral words; nobody in a district that has photos off; no student", async () => {
    await admin.query("DELETE FROM user_photo_missing_notices");
    const first = await sweepAdults({ db: pool, limit: 1000 });
    assert.ok(first.sent >= 1 && first.errors === 0, JSON.stringify(first));
    const heard = await adultHeard();
    assert.ok(heard.includes(USERS.t1[0]) && heard.includes(USERS.p1[0]), "teacher and principal in district 1");
    const d2 = (await admin.query("SELECT user_id FROM memberships WHERE district_id=$1", [ID.d2])).rows.map(r => r.user_id);
    assert.ok(d2.length && !heard.some(u => d2.includes(u)), "district 2 has photos off: nobody there is told");
    const pupils = (await admin.query("SELECT user_id FROM memberships WHERE role='pupil'")).rows.map(r => r.user_id);
    assert.ok(!heard.some(u => pupils.includes(u)), "a student has their own photo rules and gets no adult notice");
    const n = (await admin.query("SELECT title, body FROM notification_outbox WHERE ref_type='user_photo_missing' AND channel='in_app' LIMIT 1")).rows[0];
    assert.deepEqual(n, { title: "Please check EduOS", body: "Open EduOS to review an item." });
    assert.doesNotMatch(`${n.title} ${n.body}`, /photo|picture|image|missing|required|urgent/i);
    assert.equal((await sweepAdults({ db: pool, limit: 1000 })).sent, 0, "a second sweep the same week sends nothing");
    assert.equal((await pool.query("SELECT eduos_user_photo_missing_stage($1,$2) AS ok", [ID.d1, USERS.t1[0]])).rows[0].ok, false, "already stamped");
  });

  it("does not tell an adult who has a photo, or stage them in the wrong district", async () => {
    await admin.query("DELETE FROM user_photo_missing_notices");
    await admin.query("DELETE FROM notification_outbox WHERE ref_type='user_photo_missing'");
    const asset = "d0000000-0000-4000-8000-0000000008a1";
    await admin.query("INSERT INTO private_media_objects(asset_id,district_id,school_id,storage_key,media_kind,mime_type,byte_size,purpose) VALUES($1,$2,$3,'k','image','image/png',10,'adult_profile')", [asset, ID.d1, ID.s1]);
    await admin.query("INSERT INTO user_profile_photos(district_id,school_id,user_id,asset_id,alt_text,status,decided_at) VALUES($1,$2,$3,$4,'A teacher smiling','approved',now())", [ID.d1, ID.s1, USERS.t1[0], asset]);
    assert.ok(!(await pool.query("SELECT * FROM eduos_user_photo_missing_due(1000)")).rows.some(r => r.user_id === USERS.t1[0]), "has an approved photo: not due");
    await sweepAdults({ db: pool, limit: 1000 });
    assert.ok(!(await adultHeard()).includes(USERS.t1[0]));
    assert.equal((await pool.query("SELECT eduos_user_photo_missing_stage($1,$2) AS ok", [ID.d2, USERS.p1[0]])).rows[0].ok, false, "district and person must match");
    // Each district needs its own photo: a teacher here who also works in district 2, which has photos on, is due there.
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'teacher',false)", [USERS.t1[0], ID.d2, ID.sd2]);
    await admin.query("INSERT INTO district_student_photo_settings(district_id,enabled,set_by) VALUES($1,true,$2) ON CONFLICT (district_id) DO UPDATE SET enabled=true", [ID.d2, USERS.supt2[0]]);
    const due = (await pool.query("SELECT district_id FROM eduos_user_photo_missing_due(1000) WHERE user_id=$1", [USERS.t1[0]])).rows;
    assert.deepEqual(due, [{ district_id: ID.d2 }]);
  });
});
