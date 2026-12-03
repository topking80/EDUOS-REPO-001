// Staff AI gateway against real PostgreSQL: off until the superintendent
// enables each use case; only the right roles; the operations brief uses only
// counts within the caller's own scope; budgets; usage kept without prompts;
// districts don't share policy or usage.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { opsContext } from "../../src/ai/gateway.js";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("staff AI gateway against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, runtime, s = {};
  const as = name => client(server.base, s[name]);
  const runAi = (name, usecase, text) => as(name)("POST", "/api/ai/run", { usecase, ...(text ? { text } : {}) });

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    // Today's attendance: two marks at S1 (Alice present, Bob absent), one at S2 (Carol tardy).
    // "Today" in each school's time zone, as the app computes it: that needs the
    // district context (without it eduos_school_today() falls back to UTC, and
    // in a US evening that's already tomorrow).
    await admin.query("SELECT set_config('app.district_id', $1, false)", [ID.d1]);
    // Put S1 where its date is never UTC's date right now (12 hours behind in
    // the UTC morning, 14 ahead otherwise), to tell the two apart.
    await admin.query("UPDATE schools SET timezone = $1 WHERE id = $2", [new Date().getUTCHours() < 12 ? "Etc/GMT+12" : "Etc/GMT-14", ID.s1]);
    await admin.query(`INSERT INTO attendance_events(district_id, student_id, event_date, status) VALUES
      ($1,$2,eduos_school_today($5),'present'),($1,$3,eduos_school_today($5),'absent'),($1,$4,eduos_school_today($6),'tardy')`,
      [ID.d1, ID.alice, ID.bob, ID.carol, ID.s1, ID.s2]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "p1", "p2", "t1", "pa", "supt2"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await runtime?.end(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("everything is off until the superintendent turns it on", async () => {
    const st = (await as("t1")("GET", "/api/ai/status")).body.data;
    assert.ok(st.usecases.every(u => !u.enabled));
    assert.equal(st.provider, "local");
    assert.equal((await runAi("t1", "lesson_draft", "Fractions")).body.error, "ai_usecase_not_enabled");
  });

  it("only the superintendent sets the policy; principals can read it", async () => {
    assert.equal((await as("p1")("GET", "/api/ai/policy")).body.data.canEdit, false);
    assert.equal((await as("p1")("PUT", "/api/ai/policy", { enabledUsecases: ["lesson_draft"], dailyTokenCap: 1000, userDailyTokenCap: 100 })).status, 403);
    assert.equal((await as("t1")("GET", "/api/ai/policy")).status, 403);
    assert.equal((await as("supt1")("PUT", "/api/ai/policy", { enabledUsecases: ["read_all_students"], dailyTokenCap: 1000, userDailyTokenCap: 100 })).status, 400);
    const r = await as("supt1")("PUT", "/api/ai/policy", { enabledUsecases: ["lesson_draft", "writing_feedback", "ops_brief"], dailyTokenCap: 100000, userDailyTokenCap: 20000 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });

  it("each role gets only its use cases; families get none", async () => {
    const lesson = await runAi("t1", "lesson_draft", "Fractions on a number line");
    assert.equal(lesson.status, 200, JSON.stringify(lesson.body));
    assert.match(lesson.body.data.text, /Lesson plan: Fractions on a number line/);
    assert.equal((await runAi("t1", "ops_brief")).body.error, "ai_usecase_not_for_your_role");
    assert.equal((await runAi("pa", "lesson_draft", "Fractions")).body.error, "ai_usecase_not_for_your_role");
    assert.equal((await runAi("t1", "resource_summary", "x".repeat(40))).body.error, "ai_usecase_not_enabled", "not enabled by the district");
    assert.equal((await runAi("t1", "writing_feedback", "short")).status, 400, "input length enforced");
  });

  it("the operations brief sees only counts in the caller's own scope", async () => {
    await admin.query(`INSERT INTO substitute_coverage_requests(district_id,school_id,requested_by,department,starts_at,ends_at,role_needed,status)
      VALUES ($1,$2,$3,'instruction',now()+interval '1 day',now()+interval '2 days','Teacher','pending'),
             ($1,$2,$3,'instruction',now()+interval '3 days',now()+interval '4 days','Teacher','approved'),
             ($1,$4,$3,'instruction',now()+interval '1 day',now()+interval '2 days','Teacher','pending'),
             ($5,$6,$7,'instruction',now()+interval '1 day',now()+interval '2 days','Teacher','pending')`,
    [ID.d1, ID.s1, USERS.p1[0], ID.s2, ID.d2, ID.sd2, USERS.supt2[0]]);
    for (const [districtId, schoolId, userId] of [[ID.d1, ID.s1, USERS.p1[0]], [ID.d1, ID.s2, USERS.p2[0]], [ID.d2, ID.sd2, USERS.supt2[0]]]) {
      await admin.query(`INSERT INTO coverage_shifts(district_id,school_id,absent_user_id,requested_by,shift_date,shift_window,starts_at,ends_at,role_needed)
        VALUES ($1,$2,$3,$3,current_date+20,'full_day',now()+interval '1 day',now()+interval '2 days','teacher')`, [districtId, schoolId, userId]);
    }
    const otherDistrictStudent = (await admin.query(`INSERT INTO students(district_id,school_id,local_student_number,display_name,grade_level)
      VALUES ($1,$2,'AI-D2','Synthetic other district learner','5') RETURNING id`, [ID.d2, ID.sd2])).rows[0].id;
    await admin.query("ALTER TABLE student_referrals DISABLE TRIGGER student_referrals_lifecycle");
    await admin.query(`INSERT INTO student_referrals(district_id,school_id,student_id,referred_by,category,urgency,description,status)
      SELECT $1,$2,$3,$4,'academic','routine','Synthetic AI count fixture',status
      FROM unnest(ARRAY['open','triaged','assigned','in_progress','resolved','closed','declined']) AS status`, [ID.d1, ID.s1, ID.alice, USERS.p1[0]]);
    await admin.query(`INSERT INTO student_referrals(district_id,school_id,student_id,referred_by,category,urgency,description,status)
      VALUES ($1,$2,$3,$4,'academic','routine','Synthetic S2 fixture','triaged'),($5,$6,$7,$8,'academic','routine','Synthetic D2 fixture','open')`,
    [ID.d1, ID.s2, ID.carol, USERS.p2[0], ID.d2, ID.sd2, otherDistrictStudent, USERS.supt2[0]]);
    await admin.query("ALTER TABLE student_referrals ENABLE TRIGGER student_referrals_lifecycle");
    await admin.query("ALTER TABLE student_support_plans DISABLE TRIGGER student_support_plans_lifecycle");
    await admin.query(`INSERT INTO student_support_plans(district_id,school_id,student_id,lead_user_id,tier,focus_area,goals,start_date,review_date,status,created_by)
      SELECT $1,$2,$3,$4,1,'academic','Synthetic AI count fixture',current_date,current_date,status,$4
      FROM unnest(ARRAY['active','active','draft','on_hold','completed','closed']) AS status`, [ID.d1, ID.s1, ID.alice, USERS.p1[0]]);
    await admin.query(`INSERT INTO student_support_plans(district_id,school_id,student_id,lead_user_id,tier,focus_area,goals,start_date,review_date,status,created_by)
      VALUES ($1,$2,$3,$4,1,'academic','Synthetic S2 active fixture',current_date,current_date,'active',$4),
             ($5,$6,$7,$8,1,'academic','Synthetic D2 active fixture',current_date,current_date,'active',$8)`,
    [ID.d1, ID.s2, ID.carol, USERS.p2[0], ID.d2, ID.sd2, otherDistrictStudent, USERS.supt2[0]]);
    await admin.query("ALTER TABLE student_support_plans ENABLE TRIGGER student_support_plans_lifecycle");
    const caseNoteText = "AI_CASE_NOTE_SENTINEL";
    await admin.query("INSERT INTO counselor_case_notes(district_id,school_id,student_id,author_user_id,note) VALUES($1,$2,$3,$4,$5)", [ID.d1, ID.s1, ID.alice, USERS.p1[0], caseNoteText]);
    const p = await runAi("p1", "ops_brief");
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.data.basis.scope, "school");
    assert.deepEqual(p.body.data.basis.attendance, { marked: 2, present: 1, tardy: 0, absent: 1, excused: 0 }, "S1 only");
    // The brief is dated with the school's own date (the day its attendance is for), not UTC's.
    const schoolDay = (await admin.query("SELECT eduos_school_today($1)::text AS d", [ID.s1])).rows[0].d;
    assert.notEqual(schoolDay, new Date().toISOString().slice(0, 10), "the fixture's school date differs from UTC's");
    assert.equal(p.body.data.basis.day, schoolDay);
    assert.equal(p.body.data.basis.coverageNeeded, 3, "S1's two legacy requests and open shift");
    assert.equal(p.body.data.basis.openReferrals, 4);
    assert.equal(p.body.data.basis.activeSupportPlans, 2);
    assert.ok(!JSON.stringify(p.body.data.basis).includes(caseNoteText));
    assert.match(p.body.data.text, new RegExp(schoolDay));
    const d = await runAi("supt1", "ops_brief");
    assert.equal(d.body.data.basis.scope, "district");
    assert.ok(d.body.data.basis.day.split(" / ").includes(schoolDay), d.body.data.basis.day);
    assert.equal(d.body.data.basis.attendance.marked, 3, "the whole district");
    assert.ok(!JSON.stringify(d.body.data.basis).match(/Alice|Bob|Carol|S1-A/), "no names or student numbers");
    const p2 = await runAi("p2", "ops_brief");
    assert.equal(p2.body.data.basis.coverageNeeded, 2, "S2 sees only its own legacy request and open shift");
    assert.equal(p2.body.data.basis.openReferrals, 1);
    assert.equal(p2.body.data.basis.activeSupportPlans, 1);
    await runtime.query("BEGIN");
    await runtime.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),
      set_config('app.role','superintendent',true),set_config('app.membership_role','superintendent',true),set_config('app.school_id','',true)`, [ID.d2, USERS.supt2[0]]);
    const otherDistrict = await opsContext(runtime, {districtId: ID.d2, userId: USERS.supt2[0], role: "superintendent", schoolId: null});
    await runtime.query("ROLLBACK");
    assert.equal(otherDistrict.openReferrals, 1, "the second district sees only its own referral");
    assert.equal(otherDistrict.activeSupportPlans, 1, "the second district sees only its own plan");
    assert.ok(!JSON.stringify(d.body.data.basis).includes(caseNoteText));
  });

  it("usage is kept without the prompt or answer, audited, and counts toward budgets", async () => {
    const cols = (await admin.query("SELECT column_name FROM information_schema.columns WHERE table_name='ai_usage'")).rows.map(r => r.column_name);
    for (const c of cols) assert.doesNotMatch(c, /prompt|text|answer|response|content/, c);
    const rows = (await admin.query("SELECT usecase, role, provider FROM ai_usage ORDER BY id")).rows;
    assert.deepEqual(rows.map(r => r.usecase), ["lesson_draft", "ops_brief", "ops_brief", "ops_brief"]);
    const audited = (await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE action LIKE 'ai\\_%'")).rows[0].n;
    assert.equal(audited, 4);
    // A lesson draft reserves about 1,200 tokens (the bytes of what would be
    // sent plus the 900-token output cap) and uses a few hundred.
    await as("supt1")("PUT", "/api/ai/policy", { enabledUsecases: ["lesson_draft", "writing_feedback", "ops_brief"], dailyTokenCap: 100000, userDailyTokenCap: 1000 });
    assert.equal((await runAi("t1", "lesson_draft", "Volcanoes and plate tectonics")).body.error, "ai_request_exceeds_budget", "could never fit");
    await as("supt1")("PUT", "/api/ai/policy", { enabledUsecases: ["lesson_draft", "writing_feedback", "ops_brief"], dailyTokenCap: 100000, userDailyTokenCap: 1700 });
    let r; for (let i = 0; i < 8 && (!r || r.status === 200); i++) r = await runAi("t1", "lesson_draft", "Volcanoes and plate tectonics");
    assert.equal(r.status, 429); assert.equal(r.body.error, "ai_your_budget_reached");
    // The district has used plenty today (5,000 more tokens recorded); leave
    // less room than one more request reserves.
    await admin.query(`INSERT INTO ai_usage(district_id, user_id, role, usecase, provider, outcome, tokens_in, tokens_out)
      VALUES ($1, $2, 'superintendent', 'ops_brief', 'local', 'ok', 5000, 0)`, [ID.d1, USERS.supt1[0]]);
    const spent = (await admin.query("SELECT sum(tokens_in + tokens_out)::int AS n FROM ai_usage WHERE outcome IN ('ok','fallback')")).rows[0].n;
    await as("supt1")("PUT", "/api/ai/policy", { enabledUsecases: ["lesson_draft"], dailyTokenCap: spent + 300, userDailyTokenCap: 20000 });
    assert.equal((await runAi("p1", "lesson_draft", "Volcanoes")).body.error, "ai_district_budget_reached");
  });

  it("another district has its own policy and sees none of this usage", async () => {
    const other = (await as("supt2")("GET", "/api/ai/policy")).body.data;
    assert.deepEqual(other.policy.enabled_usecases, []);
    assert.deepEqual(other.usage30d, []);
  });
});
