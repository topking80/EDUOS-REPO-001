// SAFE-08 reminders: one neutral in-app notice to active school leaders per lapsed staff check.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
describe("SAFE-08 emergency contact check reminders", { skip, concurrency: false }, () => {
  let db, idp, server, admin, owner, pool, sessions = {}, runReminders;
  const as = name => client(server.base, sessions[name]);
  const check = async student => as("p1")("POST", `/api/students/${student}/emergency-contact-checks/verify`, {});
  const sweep = () => runReminders({ db: pool });
  const heard = async id => (await admin.query("SELECT DISTINCT recipient_user_id AS u FROM notification_outbox WHERE ref_type='emergency_contact_check' AND ref_id=$1 AND channel='in_app'", [id])).rows.map(r => r.u).sort();
  const makeLapsed = async student => {
    const r = await check(student); assert.equal(r.status,201);
    await admin.query("UPDATE emergency_contact_change_markers SET contacts_changed_at=clock_timestamp()+interval '1 second' WHERE student_id=$1", [student]);
    return r.body.data.id;
  };
  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER:idp.issuer, EDUOS_APP_ROLE:db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL:db.ownerUrl }); assert.equal(m.code,0,m.out);
    await seed(db.adminUrl,idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    owner = new pg.Client(db.ownerUrl); await owner.connect();
    pool = new pg.Pool({connectionString:db.appUrl});
    server = await startServer({...env,DATABASE_URL:db.appUrl});
    for (const name of ["p1","p2","supt1","pa","t1"]) sessions[name] = await login(server.base,idp,name,{email_verified:true});
    Object.assign(process.env,env,{DATABASE_URL:db.appUrl});
    ({runEmergencyContactCheckReminders:runReminders}=await import("../../src/emergency-contact-check-reminders.js"));
  });
  after(async () => { await server?.stop(); await pool?.end(); await owner?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("notifies active leaders once for a lapsed staff check with neutral text", async () => {
    const id = await makeLapsed(ID.alice);
    assert.equal((await sweep()).sent,1);
    assert.deepEqual(await heard(id),[USERS.p1[0],USERS.vp1[0]].sort());
    const notice = (await admin.query("SELECT title,body FROM notification_outbox WHERE ref_type='emergency_contact_check' AND ref_id=$1 AND channel='in_app' LIMIT 1",[id])).rows[0];
    assert.deepEqual(notice,{title:"Please check EduOS",body:"Open EduOS to review an item."});
    assert.doesNotMatch(`${notice.title} ${notice.body}`,/urgent|failed|overdue|warning|must|alice|phone/i);
    assert.equal((await pool.query("SELECT * FROM eduos_contact_check_reminders_due(200)")).rows.length,0,"stamped check is no longer due");
    assert.equal((await sweep()).sent,0);
    assert.equal((await pool.query("SELECT * FROM eduos_contact_check_reminder_stage($1,$2)",[ID.d1,id])).rowCount,0);
  });

  it("notifies only current-school leaders after the student moves", async () => {
    const id = await makeLapsed(ID.alice);
    await admin.query("UPDATE students SET school_id=$2 WHERE id=$1", [ID.alice,ID.s2]);
    assert.equal((await sweep()).sent,1);
    assert.deepEqual(await heard(id),[USERS.p2[0]]);
    assert.deepEqual((await admin.query("SELECT school_id FROM emergency_contact_check_reminders WHERE check_id=$1",[id])).rows,[{school_id:ID.s2}]);
    await admin.query("UPDATE students SET school_id=$2 WHERE id=$1", [ID.alice,ID.s1]);
  });

  it("does not remind for current checks or family confirmations", async () => {
    const current = (await check(ID.bob)).body.data.id;
    assert.equal((await pool.query("SELECT * FROM eduos_contact_check_reminders_due(200)")).rows.length,0,"current check is not due");
    const family = (await as("pa")("POST",`/api/students/${ID.alice}/emergency-contact-checks/confirm`,{})).body.data.id;
    await admin.query("UPDATE emergency_contact_change_markers SET contacts_changed_at=clock_timestamp()+interval '1 second' WHERE student_id=$1",[ID.alice]);
    assert.ok(!(await pool.query("SELECT * FROM eduos_contact_check_reminders_due(200)")).rows.some(r=>r.check_id===family),"family confirmation is not due");
    assert.equal((await sweep()).sent,0);
    assert.deepEqual(await heard(current),[]); assert.deepEqual(await heard(family),[]);
    assert.equal((await pool.query("SELECT * FROM eduos_contact_check_reminder_stage($1,$2)",[ID.d1,family])).rowCount,0,"family confirmation is not stageable");
  });

  it("rechecks lapsed status, district and active leader scope before stamping", async () => {
    const id = await makeLapsed(ID.alice);
    await admin.query("UPDATE emergency_contact_change_markers SET contacts_changed_at=NULL WHERE student_id=$1",[ID.alice]);
    assert.equal((await pool.query("SELECT * FROM eduos_contact_check_reminder_stage($1,$2)",[ID.d1,id])).rowCount,0,"no longer lapsed");
    await admin.query("UPDATE emergency_contact_change_markers SET contacts_changed_at=clock_timestamp()+interval '1 second' WHERE student_id=$1",[ID.alice]);
    assert.equal((await pool.query("SELECT * FROM eduos_contact_check_reminder_stage($1,$2)",[ID.d2,id])).rowCount,0,"other district");
    assert.deepEqual((await admin.query("SELECT check_id FROM emergency_contact_check_reminders WHERE check_id=$1",[id])).rows,[]);
  });

  it("does not stamp a lapsed check when no active school leader remains", async () => {
    const id = await makeLapsed(ID.alice);
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=ANY($1)",[ [USERS.p1[0],USERS.vp1[0]] ]);
    try {
      assert.equal((await pool.query("SELECT * FROM eduos_contact_check_reminders_due(200)")).rows.length,0,"no active leader means not due");
      assert.equal((await pool.query("SELECT * FROM eduos_contact_check_reminder_stage($1,$2)",[ID.d1,id])).rowCount,0);
      assert.deepEqual((await admin.query("SELECT check_id FROM emergency_contact_check_reminders WHERE check_id=$1",[id])).rows,[]);
    } finally { await admin.query("UPDATE memberships SET status='active' WHERE user_id=ANY($1)",[ [USERS.p1[0],USERS.vp1[0]] ]); }
  });

  it("does not remind for an old lapsed verification after a newer check", async () => {
    const old = (await check(ID.alice)).body.data.id;
    await admin.query("UPDATE emergency_contact_checks SET checked_at=clock_timestamp()-interval '5 seconds' WHERE id=$1",[old]);
    await admin.query("UPDATE emergency_contact_change_markers SET contacts_changed_at=clock_timestamp()-interval '3 seconds' WHERE student_id=$1",[ID.alice]);
    const current = await check(ID.alice);
    assert.equal(current.status,201);
    assert.ok(!(await pool.query("SELECT * FROM eduos_contact_check_reminders_due(200)")).rows.some(r=>r.check_id===old));
    assert.equal((await pool.query("SELECT * FROM eduos_contact_check_reminder_stage($1,$2)",[ID.d1,old])).rowCount,0);
  });

  it("keeps ledger inaccessible to the runtime role", async () => {
    await assert.rejects(pool.query("SELECT * FROM emergency_contact_check_reminders"),e=>e.code==="42501");
    await assert.rejects(pool.query("INSERT INTO emergency_contact_check_reminders(check_id,district_id,school_id) VALUES(gen_random_uuid(),$1,$2)",[ID.d1,ID.s1]),e=>e.code==="42501");
    await assert.rejects(pool.query("DELETE FROM emergency_contact_check_reminders"),e=>e.code==="42501");
  });

  it("forces RLS and keeps the owner exception needed by owner-run seed jobs", async () => {
    const r = (await admin.query("SELECT c.relrowsecurity,c.relforcerowsecurity FROM pg_class c WHERE c.oid='emergency_contact_check_reminders'::regclass")).rows[0];
    assert.deepEqual(r,{relrowsecurity:true,relforcerowsecurity:true});
    const id = (await check(ID.alice)).body.data.id;
    await owner.query("SELECT set_config('app.district_id','',false)");
    await owner.query("INSERT INTO emergency_contact_check_reminders(check_id,district_id,school_id) VALUES($1,$2,$3)",[id,ID.d1,ID.s1]);
    assert.equal((await owner.query("SELECT check_id FROM emergency_contact_check_reminders WHERE check_id=$1",[id])).rowCount,1);
  });
});
