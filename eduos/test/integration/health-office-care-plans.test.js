// HO-02 (db/193, docs/HEALTH-OFFICE-ARCHITECTURE.md): care plans and
// action cards, against real PostgreSQL as the non-owner runtime role.
//  - only a nurse at the learner's school writes a plan; drafts are seen by nobody else;
//  - staff see the card (what to do, never the clinical text) only when the
//    plan is active and a guardian approved sharing; changing the card
//    clears the approval; withdrawing hides it again;
//  - who reads cards: the learner's teachers, the principal/VP, the
//    superintendent only while a SafetyOS incident is open there, guardians,
//    the learner if the district allows; nobody else;
//  - every read is logged; the tables are definer-only.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const N1 = "a8000000-0000-4000-8000-000000000001", N2 = "a8000000-0000-4000-8000-000000000002", T2 = "a8000000-0000-4000-8000-000000000003";
const C1 = "c8000000-0000-4000-8000-000000000001";
const CLINICAL = "Anaphylaxis to peanuts confirmed by allergist 2025; IgE 42";
const PLAN = { planType: "allergy", clinicalText: CLINICAL, conditionName: "Severe peanut allergy",
  whatToDo: "If her lips swell or she can't breathe: use her EpiPen in the outer thigh, call 911, then the nurse.", medicineLocation: "EpiPen in the nurse's office and in her backpack", whoToCall: "911, then the nurse (ext. 210)" };

describe("HO-02 care plans and action cards", { skip }, () => {
  let db, idp, server, admin, appDb; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = r => r.body?.error;
  const cards = async (who, path = `/api/health/courses/${C1}/cards`) => ok(await as(who)("GET", path));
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
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "p1", "p2", "vp1", "t1", "pa", "pb", "pu", "tp"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    for (const [n, e] of [["nurse1", "nurse1@d1.test"], ["nurse2", "nurse2@d1.test"], ["t2", "t2@d1.test"]]) s[n] = await login(server.base, idp, n, { email: e, email_verified: true });
    ok(await as("supt1")("PUT", "/api/health/settings", { visitRetentionDays: 3650 }));
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  let plan;
  it("only a nurse at the learner's school writes a plan; a draft is seen by nobody else", async () => {
    assert.equal(err(await as("nurse1")("POST", `/api/health/students/${ID.alice}/care-plans`, { ...PLAN, whatToDo: "" })), "whatToDo_required");
    assert.equal(err(await as("nurse1")("POST", `/api/health/students/${ID.alice}/care-plans`, { ...PLAN, planType: "cold" })), "invalid_plan_type");
    for (const who of ["nurse2", "t1", "p1", "pa"]) assert.ok([403, 404].includes((await as(who)("POST", `/api/health/students/${ID.alice}/care-plans`, PLAN)).status), who);
    plan = ok(await as("nurse1")("POST", `/api/health/students/${ID.alice}/care-plans`, PLAN), 201);
    assert.deepEqual([plan.status, plan.clinicalText, plan.sharedWithStaff], ["draft", CLINICAL, false]);
    assert.deepEqual(await cards("t1"), []);
    assert.deepEqual(ok(await as("pa")("GET", `/api/health/family/care-plans?studentId=${ID.alice}`)), [], "families see a plan once it's active");
    assert.equal((await as("nurse2")("GET", `/api/health/students/${ID.alice}/care-plans`)).status, 200);
    assert.deepEqual(ok(await as("nurse2")("GET", `/api/health/students/${ID.alice}/care-plans`)), [], "another school's nurse sees nothing");
  });

  it("activating asks the family first; staff see the card only after a guardian approves, and never the clinical text", async () => {
    ok(await as("nurse1")("POST", `/api/health/care-plans/${plan.id}/status`, { status: "active" }));
    const n = (await admin.query("SELECT recipient_user_id, body FROM notification_outbox WHERE ref_id=$1 AND channel='in_app'", [plan.id])).rows;
    assert.deepEqual(n.map(x => x.recipient_user_id).sort(), [USERS.pa[0], USERS.tp[0]].sort());
    assert.ok(n.every(x => x.body === "The school nurse has a health plan for Alice for you to review. Open EduOS to see it."), "no clinical words");
    assert.deepEqual(await cards("t1"), [], "not before the family approves");
    const fam = ok(await as("pa")("GET", `/api/health/family/care-plans?studentId=${ID.alice}`));
    assert.deepEqual([fam[0].clinicalText, fam[0].sharedWithStaff], [CLINICAL, false], "the family sees the whole plan");
    assert.equal((await as("pb")("POST", `/api/health/family/care-plans/${plan.id}/sharing`, { share: true })).status, 404, "another family");
    ok(await as("pa")("POST", `/api/health/family/care-plans/${plan.id}/sharing`, { share: true }));
    const card = (await cards("t1"))[0];
    assert.deepEqual([card.student, card.conditionName, card.whoToCall], ["Alice A", "Severe peanut allergy", "911, then the nurse (ext. 210)"]);
    assert.ok(!JSON.stringify(card).includes(CLINICAL) && !("clinicalText" in card), "what to do, never why");
  });

  it("who else sees the card: principal and VP, the superintendent only during an incident there; never other staff", async () => {
    assert.equal((await cards("p1", "/api/health/school/cards")).length, 1);
    assert.equal((await cards("vp1", "/api/health/school/cards")).length, 1);
    assert.equal((await cards("p1", `/api/health/students/${ID.alice}/cards`)).length, 1);
    for (const who of ["p2", "t2", "pb", "supt1"]) {
      assert.deepEqual(await cards(who, `/api/health/students/${ID.alice}/cards`), [], who);
      assert.deepEqual(await cards(who, "/api/health/school/cards"), [], who);
    }
    assert.deepEqual(await cards("t2"), [], "a teacher who doesn't teach her");
    assert.deepEqual(await cards("supt1"), [], "district roles see courses' names, never cards");
    // A SafetyOS incident at her school: the superintendent leading it sees the school's cards until it ends.
    const inc = (await admin.query(`INSERT INTO safety_incidents(district_id, school_id, kind, is_drill, status, initiated_by, confirmed_by, confirmed_at)
      VALUES ($1,$2,'lockdown',false,'active',$3,$3,now()) RETURNING id`, [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    assert.equal((await cards("supt1", "/api/health/school/cards")).length, 1);
    assert.deepEqual(await cards("t2", "/api/health/school/cards"), [], "an incident doesn't open cards to every staff member");
    assert.deepEqual(await cards("pb", `/api/health/students/${ID.alice}/cards`), [], "nor to other families");
    await admin.query("UPDATE safety_incidents SET status='closed', closed_at=now() WHERE id=$1", [inc]);
    assert.deepEqual(await cards("supt1", "/api/health/school/cards"), [], "closed: gone again");
    // The learner sees her own card only when the district allows it.
    assert.deepEqual(ok(await as("pu")("GET", "/api/health/my-cards")), []);
    ok(await as("supt1")("PUT", "/api/health/settings/cards", { staffSharingNeedsGuardian: true, learnerSeesCard: true }));
    assert.equal(ok(await as("pu")("GET", "/api/health/my-cards"))[0].conditionName, "Severe peanut allergy");
    ok(await as("supt1")("PUT", "/api/health/settings/cards", { staffSharingNeedsGuardian: true, learnerSeesCard: false }));
  });

  it("changing the card clears the family's approval; a clinical-only change doesn't; withdrawing hides it", async () => {
    let p = ok(await as("nurse1")("PATCH", `/api/health/care-plans/${plan.id}`, { clinicalText: `${CLINICAL}; reviewed` }));
    assert.equal(p.sharedWithStaff, true, "the card didn't change");
    p = ok(await as("nurse1")("PATCH", `/api/health/care-plans/${plan.id}`, { medicineLocation: "EpiPen in the nurse's office" }));
    assert.equal(p.sharedWithStaff, false, "the family must see the new card first");
    assert.deepEqual(await cards("t1"), []);
    ok(await as("pa")("POST", `/api/health/family/care-plans/${plan.id}/sharing`, { share: true }));
    assert.equal((await cards("t1")).length, 1);
    ok(await as("pa")("POST", `/api/health/family/care-plans/${plan.id}/sharing`, { share: false }));
    assert.deepEqual(await cards("t1"), [], "withdrawn");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM ho_care_plan_versions WHERE care_plan_id=$1", [plan.id])).rows[0].n >= 3, true, "earlier versions kept");
    // A district that doesn't require approval: active plans are shared at once.
    ok(await as("supt1")("PUT", "/api/health/settings/cards", { staffSharingNeedsGuardian: false, learnerSeesCard: false }));
    assert.equal((await cards("t1")).length, 1);
    ok(await as("supt1")("PUT", "/api/health/settings/cards", { staffSharingNeedsGuardian: true, learnerSeesCard: false }));
  });

  it("reads are logged; the tables are definer-only; a retired plan's card is gone", async () => {
    const log = (await admin.query("SELECT user_id, record_type FROM ho_read_log WHERE record_type IN ('care_plans','family_care_plans','card','card_list')")).rows;
    for (const [u, t] of [[N1, "care_plans"], [USERS.pa[0], "family_care_plans"], [USERS.t1[0], "card_list"], [USERS.p1[0], "card"]])
      assert.ok(log.some(r => r.user_id === u && r.record_type === t), `${t} by ${u}`);
    for (const t of ["ho_care_plans", "ho_care_plan_versions"])
      await assert.rejects(asRuntime("nurse", N1, ID.s1, `SELECT * FROM ${t}`), /permission denied/, t);
    assert.deepEqual(await asRuntime("parent", USERS.pb[0], ID.s1, "SELECT * FROM eduos_ho_family_care_plans($1)", [ID.alice]), []);
    assert.deepEqual(await asRuntime("chief_of_staff", USERS.supt1[0], null, "SELECT * FROM eduos_ho_cards(ARRAY[$1]::uuid[], false)", [ID.alice]), []);
    assert.deepEqual(await asRuntime("sro", USERS.supt1[0], ID.s1, "SELECT * FROM eduos_ho_cards(ARRAY[$1]::uuid[], false)", [ID.alice]), []);
    ok(await as("nurse1")("POST", `/api/health/care-plans/${plan.id}/status`, { status: "retired" }));
    assert.deepEqual(await cards("t1"), []);
    assert.equal(err(await as("nurse1")("PATCH", `/api/health/care-plans/${plan.id}`, { whatToDo: "Changed after retiring it" })), "care_plan_retired");
    assert.equal(err(await as("nurse1")("POST", `/api/health/care-plans/${plan.id}/status`, { status: "active" })), "not_a_valid_change");
  });
});
