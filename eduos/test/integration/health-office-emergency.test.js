// HO-03 (db/194, docs/HEALTH-OFFICE-ARCHITECTURE.md): emergency access
// ("break glass") against real PostgreSQL as the non-owner runtime role.
//  - who: a teacher of the learner, the principal/VP of the school, the
//    superintendent only while a SafetyOS incident is open there;
//  - what: every active plan's action card, shared or not, and the
//    emergency contacts; never the clinical text;
//  - for the district's window; never extended; a new reason after it ends;
//  - the school's nurses and leaders hear at once, generically; every grant
//    is reviewed by someone other than its opener; the family sees it;
//  - every read is logged with the grant's reason; definer-only.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const N1 = "a9000000-0000-4000-8000-000000000001", N2 = "a9000000-0000-4000-8000-000000000002", T2 = "a9000000-0000-4000-8000-000000000003";
const C1 = "c9000000-0000-4000-8000-000000000001";
const CLINICAL = "IgE 42; reaction 2025 needed two doses";

describe("HO-03 emergency access", { skip }, () => {
  let db, idp, server, admin, appDb, plan; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = r => r.body?.error;
  const open = (who, reason = "She's having trouble breathing in class") => as(who)("POST", `/api/health/students/${ID.alice}/emergency-access`, { reason });
  const view = who => as(who)("GET", `/api/health/students/${ID.alice}/emergency`);
  const asRuntime = async (role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school ?? ""]);
      return (await appDb.query(sql, params)).rows;
    } finally { await appDb.query("ROLLBACK"); }
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    const q = (sql, p) => admin.query(sql, p);
    await q("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    for (const [id, sub, name, school, role] of [[N1, "nurse1", "Nurse One", ID.s1, "nurse"], [N2, "nurse2", "Nurse Two", ID.s2, "nurse"], [T2, "t2", "Teacher Two", ID.s1, "teacher"]]) {
      await q("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$4,$5)", [id, idp.issuer, sub, name, `${sub}@d1.test`]);
      await q("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,$4,true)", [id, ID.d1, school, role]);
    }
    await q("INSERT INTO courses(id, district_id, school_id, teacher_user_id, title, subject, grade_level) VALUES ($1,$2,$3,$4,'Math 3','Math','3')", [C1, ID.d1, ID.s1, USERS.t1[0]]);
    await q("INSERT INTO course_enrollments(course_id, district_id, student_id) VALUES ($1,$2,$3)", [C1, ID.d1, ID.alice]);
    // Emergency contacts: Parent A has a verified phone; a grandparent may pick her up.
    await q(`INSERT INTO user_preferences(user_id, district_id, phone_e164, phone_verified_at) VALUES ($1,$2,'+15555550101', now())
             ON CONFLICT (user_id, district_id) DO UPDATE SET phone_e164=EXCLUDED.phone_e164, phone_verified_at=EXCLUDED.phone_verified_at`, [USERS.pa[0], ID.d1]);
    await q(`INSERT INTO pickup_adults(district_id, school_id, student_id, full_name, relationship, kind, status, requested_by, decided_by, decided_at)
             VALUES ($1,$2,$3,'Grandma Ann','Grandparent','authorized','approved',$4,$5,now())`, [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "p1", "p2", "vp1", "t1", "pa", "pb", "pu"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    for (const [n, e] of [["nurse1", "nurse1@d1.test"], ["nurse2", "nurse2@d1.test"], ["t2", "t2@d1.test"]]) s[n] = await login(server.base, idp, n, { email: e, email_verified: true });
    ok(await as("supt1")("PUT", "/api/health/settings", { visitRetentionDays: 3650 }));
    // An active plan the family has NOT shared with staff: emergency access still shows its card.
    plan = ok(await as("nurse1")("POST", `/api/health/students/${ID.alice}/care-plans`, { planType: "allergy", clinicalText: CLINICAL,
      conditionName: "Severe peanut allergy", whatToDo: "Use her EpiPen in the outer thigh, call 911.", medicineLocation: "Nurse's office", whoToCall: "911" }), 201);
    ok(await as("nurse1")("POST", `/api/health/care-plans/${plan.id}/status`, { status: "active" }));
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  let grant;
  it("only the learner's teacher, principal/VP (and the superintendent during an incident) can open it, with a reason", async () => {
    assert.deepEqual(ok(await as("t1")("GET", `/api/health/courses/${C1}/cards`)), [], "not shared by the family");
    for (const who of ["t2", "p2", "pb", "pu", "nurse2", "supt1"]) assert.equal((await open(who)).status, 403, who);
    assert.equal(err(await open("t1", "x")), "reason_3_to_200_characters");
    assert.equal((await view("t1")).status, 403, "no grant yet");
    grant = ok(await open("t1"), 201);
    assert.equal(grant.newlyOpened, true);
    const mins = (new Date(grant.expiresAt) - Date.now()) / 60000;
    assert.ok(mins > 29 && mins <= 30, `the district's 30 minutes (${mins})`);
  });

  it("shows every active card (shared or not) and the emergency contacts, never the clinical text", async () => {
    const e = ok(await view("t1"));
    assert.deepEqual(e.cards.map(k => k.conditionName), ["Severe peanut allergy"]);
    assert.ok(!JSON.stringify(e).includes(CLINICAL) && !("clinicalText" in e.cards[0]));
    const byName = Object.fromEntries(e.contacts.map(k => [k.name, k]));
    assert.equal(byName["Parent A"].phone, "+15555550101");
    assert.equal(byName["Grandma Ann"].relationship, "Grandparent");
    assert.ok("Teacher Parent" in byName || e.contacts.some(k => k.kind === "guardian" && k.phone === null), "a guardian without a verified phone is listed without one");
    assert.equal((await view("p1")).status, 403, "each person opens their own");
    // A restricted guardian isn't offered as a contact.
    await admin.query("INSERT INTO student_custody_restrictions(district_id, school_id, student_id, restricted_user_id, kind, basis, set_by) VALUES ($1,$2,$3,$4,'court_order','Court order on file',$5)",
      [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    try { assert.ok(!ok(await view("t1")).contacts.some(k => k.name === "Parent A")); }
    finally { await admin.query("DELETE FROM student_custody_restrictions WHERE student_id=$1", [ID.alice]); }
  });

  it("is never extended; the school's nurses and leaders hear at once, generically", async () => {
    const again = ok(await open("t1", "Still in class"), 201);
    assert.deepEqual([again.grantId, again.newlyOpened, again.expiresAt], [grant.grantId, false, grant.expiresAt]);
    const n = (await admin.query("SELECT recipient_user_id, title, body FROM notification_outbox WHERE ref_id=$1 AND channel='in_app'", [grant.grantId])).rows;
    assert.deepEqual(n.map(x => x.recipient_user_id).sort(), [N1, USERS.p1[0], USERS.vp1[0]].sort(), "the school's nurse, principal and VP; not the opener, not another school");
    assert.ok(n.every(x => x.body === "Teacher S1 opened emergency access to Alice's health card. Review it in the Health office."), n[0]?.body);
    assert.ok(n.every(x => !x.body.includes("breathing") && !x.body.includes("peanut")), "no reason, no condition");
    // Time passes (the guard allows only a review, so the test lifts it for a moment).
    await admin.query("ALTER TABLE ho_access_grants DISABLE TRIGGER ho_access_grant_guard");
    await admin.query("UPDATE ho_access_grants SET opened_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute' WHERE id=$1", [grant.grantId]);
    await admin.query("ALTER TABLE ho_access_grants ENABLE TRIGGER ho_access_grant_guard");
    assert.equal((await view("t1")).status, 403, "ended");
    const next = ok(await open("t1", "She's wheezing again after lunch"), 201);
    assert.ok(next.newlyOpened && next.grantId !== grant.grantId, "a new reason opens a new grant");
  });

  it("every grant is reviewed by someone else at the school; repeat use shows; the family sees it", async () => {
    const queue = ok(await as("nurse1")("GET", "/api/health/emergency-access?pending=1"));
    assert.equal(queue.length, 2);
    assert.ok(queue.every(g => g.openedBy === "Teacher S1" && g.openerUses30d === 2 && g.reason.length > 3));
    assert.deepEqual(ok(await as("nurse2")("GET", "/api/health/emergency-access?pending=1")), [], "another school");
    for (const who of ["t1", "pa", "supt1"]) assert.equal((await as(who)("GET", "/api/health/emergency-access")).status, 403, who);
    ok(await as("nurse1")("POST", `/api/health/emergency-access/${queue[0].id}/review`, { note: "Called the family; EpiPen not used." }));
    assert.equal(err(await as("p1")("POST", `/api/health/emergency-access/${queue[0].id}/review`, {})), "already_reviewed");
    assert.equal((await as("nurse2")("POST", `/api/health/emergency-access/${queue[1].id}/review`, {})).status, 404);
    const own = ok(await open("p1", "Checking her plan during a fire drill"), 201);
    assert.equal(err(await as("p1")("POST", `/api/health/emergency-access/${own.grantId}/review`, {})), "someone_else_reviews_your_own");
    ok(await as("vp1")("POST", `/api/health/emergency-access/${own.grantId}/review`, {}));
    assert.equal(ok(await as("nurse1")("GET", "/api/health/emergency-access?pending=1")).length, 1);
    const fam = ok(await as("pa")("GET", `/api/health/family/emergency-access?studentId=${ID.alice}`));
    assert.deepEqual(fam.map(g => g.openedBy).sort(), ["Principal S1", "Teacher S1", "Teacher S1"]);
    assert.deepEqual(ok(await as("pb")("GET", `/api/health/family/emergency-access?studentId=${ID.alice}`)), []);
    await assert.rejects(admin.query("DELETE FROM ho_access_grants"), /not_deleted/);
  });

  it("the superintendent can open it only during an incident there; every read is logged with its reason; definer-only", async () => {
    const inc = (await admin.query(`INSERT INTO safety_incidents(district_id, school_id, kind, is_drill, status, initiated_by, confirmed_by, confirmed_at)
      VALUES ($1,$2,'lockdown',false,'active',$3,$3,now()) RETURNING id`, [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    ok(await open("supt1", "Lockdown: confirming medical needs in room 12"), 201);
    assert.equal(ok(await view("supt1")).cards.length, 1);
    await admin.query("UPDATE safety_incidents SET status='closed', closed_at=now() WHERE id=$1", [inc]);
    assert.equal((await view("supt1")).status, 403, "the grant ends with the incident");
    const log = (await admin.query("SELECT user_id, record_type, reason FROM ho_read_log WHERE record_type IN ('emergency','emergency_contacts')")).rows;
    assert.ok(log.some(r => r.user_id === USERS.t1[0] && r.record_type === "emergency" && r.reason === "She's having trouble breathing in class"));
    assert.ok(log.some(r => r.user_id === USERS.supt1[0] && r.record_type === "emergency_contacts"));
    await assert.rejects(asRuntime("principal", USERS.p1[0], ID.s1, "SELECT * FROM ho_access_grants"), /permission denied/);
    await assert.rejects(asRuntime("principal", USERS.p1[0], ID.s1, "INSERT INTO ho_access_grants(district_id,school_id,student_id,user_id,role,reason,expires_at) VALUES ($1,$2,$3,$4,'principal','sneaky',now()+interval '1 hour')",
      [ID.d1, ID.s1, ID.alice, USERS.p1[0]]), /permission denied/);
    await assert.rejects(asRuntime("sro", USERS.supt1[0], ID.s1, "SELECT * FROM eduos_ho_open_emergency($1,'just looking')", [ID.alice]), /not_allowed/);
    await assert.rejects(asRuntime("chief_of_staff", USERS.supt1[0], null, "SELECT * FROM eduos_ho_emergency_cards($1)", [ID.alice]), /no_emergency_access/);
  });

  it("the break-glass audit event names the grant, never the learner (IT can read the audit log)", async () => {
    const ev = (await admin.query("SELECT resource_id, detail FROM audit_events WHERE action='break_glass'")).rows;
    assert.ok(ev.length > 0, "break-glass was audited");
    for (const e of ev) {
      assert.ok(e.resource_id, "the event names the grant");
      for (const s of [ID.alice, ID.bob]) assert.ok(!String(e.detail ?? "").includes(s), "no student ID in the audit detail");
    }
  });
});
