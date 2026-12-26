// ATH-07 (db/400): one notice, 30 days before a sports physical expires, to the learner's guardians, the school's nurse
// and, for a current athlete, its trainer. Run as the real runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("ATH-07 physical expiry notices", { skip, concurrency: false }, () => {
  let db, idp, admin, pool, base, team, runNotices;
  const staff = {};
  const day = n => new Date(Date.UTC(base.getFullYear(), base.getMonth(), base.getDate() + n)).toISOString().slice(0, 10);
  const sweep = (n = 0, limit) => runNotices({ db: pool, asOf: new Date(`${day(n)}T17:00:00Z`), limit }); // midday in New York
  const physical = async (student, expires, school = ID.s1, district = ID.d1) => (await admin.query(
    `INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by,recorded_at)
     VALUES($1,$2,$3,$4::date-300,$4,$5,clock_timestamp()) RETURNING id`, [district, school, student, day(expires), staff.n1])).rows[0].id;
  const heard = async id => (await admin.query("SELECT recipient_user_id AS u FROM notification_outbox WHERE ref_type='sports_clearance' AND ref_id=$1 AND channel='in_app' ORDER BY 1", [id])).rows.map(r => r.u);
  const stamped = async id => (await admin.query("SELECT FROM physical_expiry_notices WHERE clearance_id=$1", [id])).rowCount;
  const people = (...ids) => ids.sort();
  // How many of a physical's notices a signed-in person can read, as the runtime role.
  const reads = async (id, user, role) => {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true), set_config('app.user_id',$3,true), set_config('app.role',$4,true)", [ID.d1, ID.s1, user, role]);
      return (await c.query("SELECT FROM notification_outbox WHERE ref_id=$1 AND channel='in_app'", [id])).rowCount;
    } finally { await c.query("ROLLBACK"); c.release(); }
  };
  const family = [USERS.pa[0], USERS.tp[0]]; // Alice's two linked guardians

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    base = (await admin.query("SELECT (now() AT TIME ZONE 'America/New_York')::date AS d")).rows[0].d;
    await admin.query("UPDATE schools SET timezone='America/New_York'");
    for (const [name, role, school, status = "active", district = ID.d1] of [["n1", "nurse", ID.s1], ["n2", "nurse", ID.s2], ["nx", "nurse", ID.sd2, "active", ID.d2],
      ["gone", "nurse", ID.s1, "disabled"], ["at", "athletic_trainer", ID.s1], ["at2", "athletic_trainer", ID.s2]]) {
      staff[name] = (await admin.query("INSERT INTO users(oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$2,$3) RETURNING id", [idp.issuer, name, `${name}@test.invalid`])).rows[0].id;
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,status,is_default) VALUES($1,$2,$3,$4,$5,true)", [staff[name], district, school, role, status]);
    }
    team = (await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,status,created_by) VALUES($1,$2,'sport','Soccer','published',$3) RETURNING id", [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,added_by) VALUES($1,$2,$3,$4,$5)", [ID.d1, ID.s1, team, ID.alice, USERS.p1[0]]);
    // The job's module reads its configuration when it loads. Email is on so the external text is checked too.
    Object.assign(process.env, env, { DATABASE_URL: db.appUrl, NOTIFY_EMAIL_ADAPTER: "log" });
    ({ runPhysicalExpiryNotices: runNotices } = await import("../../src/physical-expiry-notices.js"));
    pool = new pg.Pool({ connectionString: db.appUrl });
  });
  after(async () => { await pool?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("tells the guardians, the nurse and the trainer once, 30 days before, in the agreed words", async () => {
    const id = await physical(ID.alice, 30);
    assert.equal((await sweep(-1)).sent, 0, "31 days before: not yet");
    assert.equal((await sweep()).sent, 1);
    assert.deepEqual(await heard(id), people(...family, staff.n1, staff.at), "not the learner, coach, principal, another school or a disabled nurse");
    const [y, m, d] = day(30).split("-").map(Number);
    const date = `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
    const rows = (await admin.query("SELECT DISTINCT channel,kind,title,body FROM notification_outbox WHERE ref_id=$1 ORDER BY channel", [id])).rows;
    assert.deepEqual(rows.find(r => r.channel === "in_app"), { channel: "in_app", kind: "health", title: "Sports clearance", body: `Alice's sports physical expires on ${date}.` });
    assert.deepEqual(rows.find(r => r.channel === "email"), { channel: "email", kind: "health", title: "You have a new EduOS notification. Open the EduOS app to read it.", body: null });
    for (const [user, role, n] of [[USERS.pa[0], "parent", 1], [staff.n1, "nurse", 1], [staff.at, "athletic_trainer", 1], [USERS.pu[0], "pupil", 0], [USERS.p1[0], "principal", 0]])
      assert.equal(await reads(id, user, role), n, `${role} reads ${n}`);
    for (const n of [0, 1, 29, 30]) assert.equal((await sweep(n)).sent, 0, `never repeated (day ${n})`);
  });

  it("goes by the latest physical: a renewed one silences the old and gets its own notice when it is due", async () => {
    const renewed = await physical(ID.alice, 200);
    assert.equal((await sweep(169)).sent, 0);
    assert.equal((await sweep(170)).sent, 1);
    assert.equal((await heard(renewed)).length, 4);
    const old = await physical(ID.alice, 10), corrected = await physical(ID.alice, 300);
    assert.equal((await sweep()).sent, 0, "a corrected date is never sent for");
    assert.deepEqual([await stamped(old), await stamped(corrected)], [0, 0]);
  });

  it("sends on the last day but nothing about a physical that has already expired", async () => {
    const last = await physical(ID.alice, 0);
    assert.equal((await sweep(1)).sent, 0, "expired yesterday");
    assert.equal(await stamped(last), 0);
    assert.equal((await sweep(0)).sent, 1);
  });

  it("leaves out a guardian under a custody restriction or whose link ended, and the trainer when the learner is on no team", async () => {
    await admin.query("INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by) VALUES($1,$2,$3,$4,'court_order','court order on file',$5)",
      [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    const one = await physical(ID.alice, 20);
    await sweep();
    assert.deepEqual(await heard(one), people(USERS.tp[0], staff.n1, staff.at));
    await admin.query("UPDATE student_user_links SET status='disabled' WHERE student_id=$1 AND user_id=$2", [ID.alice, USERS.tp[0]]);
    await admin.query("UPDATE school_activities SET status='archived' WHERE id=$1", [team]);
    const two = await physical(ID.alice, 20);
    await sweep();
    assert.deepEqual(await heard(two), [staff.n1]);
  });

  it("goes by the learner's current school, and stays inside each district", async () => {
    const elsewhere = await physical(ID.carol, 15, ID.s1); // recorded at S1 before Carol moved to S2
    const here = await physical(ID.carol, 15, ID.s2);
    const other = await physical(ID.xavier, 15, ID.sd2, ID.d2);
    assert.equal((await sweep()).sent, 2);
    assert.deepEqual(await heard(elsewhere), []);
    assert.deepEqual(await heard(here), [staff.n2]);
    assert.deepEqual(await heard(other), [staff.nx]);
    assert.deepEqual((await admin.query("SELECT DISTINCT district_id FROM notification_outbox WHERE ref_id=$1", [other])).rows, [{ district_id: ID.d2 }]);
  });

  it("does not stamp a physical nobody can be told about, so a nurse added later still hears", async () => {
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [staff.nx]);
    const id = await physical(ID.xavier, 12, ID.sd2, ID.d2);
    assert.equal((await sweep()).sent, 0);
    assert.equal(await stamped(id), 0);
    await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1", [staff.nx]);
    assert.equal((await sweep()).sent, 1);
    assert.deepEqual(await heard(id), [staff.nx]);
  });

  it("sends once when two servers run it together, and keeps to its limit across districts", async () => {
    const ids = [await physical(ID.bob, 5), await physical(ID.xavier, 5, ID.sd2, ID.d2)];
    const ran = await Promise.all([sweep(), sweep()]);
    assert.equal(ran[0].sent + ran[1].sent, 2);
    assert.deepEqual(await heard(ids[0]), people(USERS.pb[0], staff.n1));
    assert.deepEqual(await heard(ids[1]), [staff.nx]);
    await physical(ID.bob, 6); await physical(ID.xavier, 6, ID.sd2, ID.d2);
    assert.deepEqual([(await sweep(0, 1)).sent, (await sweep(0, 1)).sent, (await sweep(0, 1)).sent], [1, 1, 0]);
  });

  it("rolls the stamp back when the notice can't be written", async () => {
    const id = await physical(ID.bob, 7);
    await admin.query("ALTER TABLE notification_outbox ADD CONSTRAINT test_refuse CHECK (body NOT LIKE 'Bob%') NOT VALID");
    try { await assert.rejects(sweep(), e => e.code === "23514"); } finally { await admin.query("ALTER TABLE notification_outbox DROP CONSTRAINT test_refuse"); }
    assert.equal(await stamped(id), 0);
    assert.equal((await sweep()).sent, 1, "the next run sends it");
  });

  it("refuses every signed-in session and keeps the stamps from the runtime role", async () => {
    for (const [setting, value] of [["app.role", "superintendent"], ["app.user_id", USERS.pa[0]], ["app.district_id", ID.d1]]) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await c.query("SELECT set_config($1,$2,true)", [setting, value]);
        await assert.rejects(c.query("SELECT * FROM eduos_physical_expiry_stage(now(), 200)"), e => e.code === "42501", setting);
      } finally { await c.query("ROLLBACK"); c.release(); }
    }
    for (const sql of ["SELECT * FROM physical_expiry_notices", "DELETE FROM physical_expiry_notices",
      "INSERT INTO physical_expiry_notices(clearance_id,district_id) VALUES(gen_random_uuid(),gen_random_uuid())"])
      await assert.rejects(pool.query(sql), e => e.code === "42501");
  });
});
