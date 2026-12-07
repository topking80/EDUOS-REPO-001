// OPS-04 reminders (db/264): a job tells a staff member, and a school's principal
// and vice principals, when a live credential is 60 days or less from expiring and
// again when it has expired; once per stage, neutrally, never for ended credentials
// or people without access. The reminder rows are the job's alone (runtime role: no access).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const IT = "a0000000-0000-4000-8000-0000000009a1";
const SECOND = "a0000000-0000-4000-8000-0000000009a2"; // second teacher, access disabled

describe("OPS-04 credential reminders", { skip, concurrency: false }, () => {
  let runCredentialReminders, db, idp, admin, pool, base;
  const day = n => { const d = new Date(Date.UTC(base.getFullYear(), base.getMonth(), base.getDate() + n)); return d.toISOString().slice(0, 10); };
  const noon = n => new Date(`${day(n)}T17:00:00Z`); // midday in America/New_York
  const sweep = n => runCredentialReminders({ db: pool, asOf: noon(n) });
  const cred = async (user, kind, expires, school = ID.s1) => (await admin.query("INSERT INTO staff_credentials(district_id,school_id,user_id,kind,expires_on,recorded_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id", [ID.d1, school, user, kind, day(expires), USERS.p1[0]])).rows[0].id;
  const heard = async id => (await admin.query("SELECT DISTINCT recipient_user_id AS u FROM notification_outbox WHERE ref_id=$1 AND channel='in_app'", [id])).rows.map(r => r.u).sort();
  const due = async () => (await pool.query("SELECT * FROM eduos_credential_reminders_due($1::timestamptz, 200)", [noon(0)])).rows;
  const sent = async id => (await admin.query("SELECT stage FROM staff_credential_reminders WHERE credential_id=$1 ORDER BY stage", [id])).rows.map(r => r.stage);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    base = (await admin.query("SELECT (now() AT TIME ZONE 'America/New_York')::date AS d")).rows[0].d;
    await admin.query("UPDATE schools SET timezone='America/New_York' WHERE id=ANY($1)", [[ID.s1, ID.s2]]);
    for (const [id, sub, school, role, status] of [[IT, "rem-it", null, "it_admin", "active"], [SECOND, "rem-t", ID.s1, "teacher", "disabled"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,$3,$4,$5,'active')", [id, idp.issuer, sub, `Staff ${sub}`, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,status,is_default) VALUES($1,$2,$3,$4,$5,true)", [id, ID.d1, school, role, status]);
    }
    pool = new pg.Pool({ connectionString: db.appUrl });
    // The job's module reads its configuration when it loads.
    Object.assign(process.env, env, { DATABASE_URL: db.appUrl });
    ({ runCredentialReminders } = await import("../../src/credential-reminders.js"));
  });
  after(async () => { await pool?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("tells the staff member and the principals once when a credential is 60 days or less from expiring", async () => {
    const far = await cred(USERS.t1[0], "teaching_license", 61);
    const near = await cred(USERS.t1[0], "first_aid_cpr", 60);
    const r = await sweep(0);
    assert.equal(r.sent, 1);
    assert.deepEqual(await due(), [], "a sent stage is not listed again");
    assert.deepEqual(await sent(near), ["expiring"]);
    assert.deepEqual(await sent(far), [], "61 days away: not yet");
    assert.deepEqual(await heard(near), [USERS.t1[0], USERS.p1[0], USERS.vp1[0]].sort());
    assert.equal((await sweep(0)).sent, 0, "once per stage");
    assert.equal((await pool.query("SELECT * FROM eduos_credential_reminder_stage($1,$2,'expiring')", [ID.d1, near])).rowCount, 0);
    const n = (await admin.query("SELECT title, body FROM notification_outbox WHERE ref_id=$1 AND channel='in_app' LIMIT 1", [near])).rows[0];
    assert.equal(n.title, "Please check EduOS");
    assert.doesNotMatch(`${n.title} ${n.body}`, /cpr|first|aid|licen|credential|expire/i, "no kind and no reason in the notice");
  });

  it("sends the expired notice after the expiring one, and the expiring notice once a credential comes within 60 days", async () => {
    const near = (await admin.query("SELECT id FROM staff_credentials WHERE kind='first_aid_cpr' AND user_id=$1", [USERS.t1[0]])).rows[0].id;
    assert.equal((await sweep(61)).sent, 2, "the expired one, and the 61-day one now 0 days away");
    assert.deepEqual(await sent(near), ["expired", "expiring"]);
    assert.equal((await sweep(61)).sent, 0);
  });

  it("never reminds for an ended credential or a person without active access", async () => {
    const ended = await cred(USERS.t1[0], "food_handler", 10);
    await admin.query("UPDATE staff_credentials SET ended_by=$2, ended_at=now() WHERE id=$1", [ended, USERS.p1[0]]);
    const gone = await cred(SECOND, "safety_training", 10);
    assert.equal((await sweep(0)).sent, 0);
    assert.deepEqual(await due(), [], "neither is ever listed, so they never use up the job's limit");
    assert.deepEqual([await sent(ended), await sent(gone)], [[], []]);
    assert.equal((await pool.query("SELECT * FROM eduos_credential_reminder_stage($1,$2,'expiring')", [ID.d1, ended])).rowCount, 0, "an ended credential is not stamped");
    assert.deepEqual(await sent(ended), []);
    const told = (await pool.query("SELECT user_id FROM eduos_credential_reminder_stage($1,$2,'expiring')", [ID.d1, gone])).rows.map(r => r.user_id);
    assert.ok(!told.includes(SECOND) && told.includes(USERS.p1[0]), "asked directly, a disabled account is not told, the principal is");
    await assert.rejects(pool.query("SELECT * FROM eduos_credential_reminder_stage($1,$2,'other')", [ID.d1, gone]), e => e.code === "22023");
  });

  it("tells district staff themselves only, and nobody in another district", async () => {
    const own = await cred(IT, "background_check", 5, null);
    assert.equal((await sweep(0)).sent, 1);
    assert.deepEqual(await heard(own), [IT]);
    assert.equal((await pool.query("SELECT * FROM eduos_credential_reminder_stage($1,$2,'expired')", [ID.d2, own])).rowCount, 0, "another district's id returns nobody");
    assert.deepEqual(await sent(own), ["expiring"], "and stamps nothing");
  });

  it("keeps the reminder rows from the runtime role", async () => {
    await assert.rejects(pool.query("SELECT * FROM staff_credential_reminders"), e => e.code === "42501");
    await assert.rejects(pool.query("INSERT INTO staff_credential_reminders(credential_id,district_id,stage) VALUES(gen_random_uuid(),$1,'expired')", [ID.d1]), e => e.code === "42501");
    await assert.rejects(pool.query("DELETE FROM staff_credential_reminders"), e => e.code === "42501");
  });
});
