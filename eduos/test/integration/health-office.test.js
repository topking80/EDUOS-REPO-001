// HO-01 (db/192, docs/HEALTH-OFFICE-ARCHITECTURE.md): Health Office visits
// against real PostgreSQL, as the non-owner runtime role.
//  - retention must be set by the district before any visit is recorded;
//  - only a nurse at the learner's school checks in, reads or writes a visit;
//  - every read of clinical fields is logged; the log is append-only;
//  - the current class's teacher hears where, never why;
//  - guardians get one generic notice per visit and a view without the
//    nurse's working notes; custody restrictions remove access;
//  - the runtime role can't touch the ho_* tables directly;
//  - a visit is locked a day after check-out, and earlier versions are kept.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const N1 = "a7000000-0000-4000-8000-000000000001", N2 = "a7000000-0000-4000-8000-000000000002", C1 = "c7000000-0000-4000-8000-000000000001";
const SECRET = "Suspected strep, temp 38.9";

describe("HO-01 Health Office visits", { skip }, () => {
  let db, idp, server, admin, appDb; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = r => r.body?.error;
  const notes = async ref => (await admin.query("SELECT recipient_user_id, title, body, kind FROM notification_outbox WHERE ref_id=$1 AND channel='in_app' ORDER BY created_at", [ref])).rows;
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
    for (const [id, sub, name, school] of [[N1, "nurse1", "Nurse One", ID.s1], [N2, "nurse2", "Nurse Two", ID.s2]]) {
      await q("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$4,$5)", [id, idp.issuer, sub, name, `${sub}@d1.test`]);
      await q("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,'nurse',true)", [id, ID.d1, school]);
    }
    await q("INSERT INTO courses(id, district_id, school_id, teacher_user_id, title, subject, grade_level) VALUES ($1,$2,$3,$4,'Math 3','Math','3')", [C1, ID.d1, ID.s1, USERS.t1[0]]);
    await q("INSERT INTO course_enrollments(course_id, district_id, student_id) VALUES ($1,$2,$3)", [C1, ID.d1, ID.alice]);
    // Math 3 meets all day every day, so its teacher is the "current class" teacher whenever the test runs.
    await q("INSERT INTO course_meetings(district_id, school_id, course_id, weekdays, starts, ends, effective_from, created_by) VALUES ($1,$2,$3,'{1,2,3,4,5,6,7}','00:00','23:59:59', current_date - 7, $4)",
      [ID.d1, ID.s1, C1, USERS.t1[0]]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "p1", "t1", "pa", "pb", "pu", "tp"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    s.n1 = await login(server.base, idp, "nurse1", { email: "nurse1@d1.test", email_verified: true });
    s.n2 = await login(server.base, idp, "nurse2", { email: "nurse2@d1.test", email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  let visit;
  it("the district must set retention before any visit is recorded; only the superintendent sets it", async () => {
    assert.equal(ok(await as("n1")("GET", "/api/health/settings")).retentionSet, false);
    assert.equal(err(await as("n1")("POST", "/api/health/visits", { studentId: ID.alice, reasonCategory: "illness" })), "retention_not_set");
    for (const who of ["n1", "p1", "t1"]) assert.equal((await as(who)("PUT", "/api/health/settings", { visitRetentionDays: 3650 })).status, 403, who);
    assert.equal(err(await as("supt1")("PUT", "/api/health/settings", { visitRetentionDays: 5 })), "retention_days_30_to_36500");
    assert.equal(err(await as("supt1")("PUT", "/api/health/settings", { visitRetentionDays: 3650, reasonCategories: ["Bad Name"] })), "invalid_reason_categories");
    const st = ok(await as("supt1")("PUT", "/api/health/settings", { visitRetentionDays: 3650, notifyGuardians: "every_visit" }));
    assert.deepEqual([st.retentionSet, st.visitRetentionDays, st.breakGlassMinutes, st.staffSharingNeedsGuardian, st.learnerSeesCard], [true, 3650, 30, true, false]);
  });

  it("only a nurse at the learner's school finds, checks in and reads them", async () => {
    assert.deepEqual(ok(await as("n1")("GET", "/api/health/students?q=Alice")).map(x => x.name), ["Alice A"]);
    assert.deepEqual(ok(await as("n2")("GET", "/api/health/students?q=Alice")), [], "another school's nurse doesn't find her");
    assert.equal((await as("t1")("GET", "/api/health/students?q=Alice")).status, 403);
    assert.equal((await as("n2")("POST", "/api/health/visits", { studentId: ID.alice, reasonCategory: "illness" })).status, 403);
    assert.equal(err(await as("n1")("POST", "/api/health/visits", { studentId: ID.alice, reasonCategory: "headache" })), "reason_not_in_district_list");
    visit = ok(await as("n1")("POST", "/api/health/visits", { studentId: ID.alice, reasonCategory: "illness" }), 201);
    assert.deepEqual([visit.student, visit.reasonCategory, visit.outcome, visit.nurse], ["Alice A", "illness", null, "Nurse One"]);
    assert.equal(err(await as("n1")("POST", "/api/health/visits", { studentId: ID.alice, reasonCategory: "injury" })), "already_in_the_health_office");
    for (const who of ["n2", "t1", "p1", "supt1", "pa", "pu"]) assert.equal((await as(who)("GET", `/api/health/visits/${visit.id}`)).status, 404, who);
    assert.equal((await as("t1")("GET", "/api/health/visits")).status, 403);
  });

  it("the current class's teacher hears where, never why; the course shows who's in the health office", async () => {
    const n = await notes(visit.id);
    assert.deepEqual(n.map(x => [x.recipient_user_id, x.kind, x.body]), [[USERS.t1[0], "health", "Alice is in the health office."]]);
    const status = ok(await as("t1")("GET", `/api/health/courses/${C1}/status`));
    assert.deepEqual(status.map(x => x.student), ["Alice A"]);
    assert.deepEqual(Object.keys(status[0]).sort(), ["since", "student", "studentId"], "no reason, no notes");
    assert.deepEqual(ok(await as("p1")("GET", `/api/health/courses/${C1}/status`)).length, 1, "the principal sees it too");
    assert.deepEqual(ok(await as("supt1")("GET", `/api/health/courses/${C1}/status`)), [], "district roles get counts later, never names");
    assert.deepEqual(ok(await as("pb")("GET", `/api/health/courses/${C1}/status`)), []);
  });

  it("the nurse writes notes; earlier versions are kept; check-out tells the teacher and the guardians once, generically", async () => {
    let v = ok(await as("n1")("PATCH", `/api/health/visits/${visit.id}`, { assessment: SECRET, careGiven: "Rested, water", familyNote: "Please keep an eye on her temperature tonight." }));
    assert.equal(v.assessment, SECRET);
    v = ok(await as("n1")("PATCH", `/api/health/visits/${visit.id}`, { careGiven: "Rested, water, ice pack" }));
    assert.deepEqual([v.careGiven, v.assessment, v.versions], ["Rested, water, ice pack", SECRET, 2]);
    assert.equal(err(await as("n1")("PATCH", `/api/health/visits/${visit.id}`, { assessment: "x".repeat(4001) })), "text_too_long");
    assert.equal((await as("n2")("PATCH", `/api/health/visits/${visit.id}`, { assessment: "mine now" })).status, 404);
    assert.equal(err(await as("n1")("POST", `/api/health/visits/${visit.id}/checkout`, { outcome: "vanished" })), "invalid_outcome");
    v = ok(await as("n1")("POST", `/api/health/visits/${visit.id}/checkout`, { outcome: "returned_to_class" }));
    assert.equal(v.outcome, "returned_to_class");
    assert.ok(v.leftAt && v.guardiansNotifiedAt && v.returnNoteSentAt);
    assert.equal(err(await as("n1")("POST", `/api/health/visits/${visit.id}/checkout`, { outcome: "sent_home" })), "already_checked_out");
    const n = await notes(visit.id);
    assert.deepEqual(n.map(x => x.body), ["Alice is in the health office.", "Alice may return to class from the health office.",
      "Health office update for Alice. Open EduOS to see it.", "Health office update for Alice. Open EduOS to see it."]);
    assert.deepEqual(n.slice(2).map(x => x.recipient_user_id).sort(), [USERS.pa[0], USERS.tp[0]].sort(), "both linked parents, nobody else");
    const all = (await admin.query("SELECT title || ' ' || coalesce(body,'') AS t FROM notification_outbox WHERE kind='health'")).rows.map(r => r.t).join(" | ");
    for (const word of ["illness", "strep", "38.9", "ice pack", "temperature"]) assert.ok(!all.includes(word), `a notification says "${word}"`);
    assert.deepEqual(ok(await as("t1")("GET", `/api/health/courses/${C1}/status`)), [], "back in class");
  });

  it("guardians see their child's visits without the nurse's working notes; custody restrictions remove access", async () => {
    const fam = ok(await as("pa")("GET", `/api/health/family/visits?studentId=${ID.alice}`));
    assert.equal(fam.length, 1);
    assert.deepEqual([fam[0].reasonCategory, fam[0].careGiven, fam[0].familyNote, fam[0].outcome, fam[0].nurse],
      ["illness", "Rested, water, ice pack", "Please keep an eye on her temperature tonight.", "returned_to_class", "Nurse One"]);
    assert.ok(!JSON.stringify(fam).includes(SECRET), "the nurse's working notes stay with the nurse");
    assert.deepEqual(ok(await as("pb")("GET", `/api/health/family/visits?studentId=${ID.alice}`)), [], "another family");
    assert.equal((await as("pu")("GET", `/api/health/family/visits?studentId=${ID.alice}`)).status, 403, "learners don't see visit notes");
    await admin.query("INSERT INTO student_custody_restrictions(district_id, school_id, student_id, restricted_user_id, kind, basis, set_by) VALUES ($1,$2,$3,$4,'court_order','Court order on file',$5)",
      [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    try {
      assert.deepEqual(ok(await as("pa")("GET", `/api/health/family/visits?studentId=${ID.alice}`)), [], "a restricted parent sees nothing");
    } finally { await admin.query("DELETE FROM student_custody_restrictions WHERE student_id=$1", [ID.alice]); }
  });

  it("every read of clinical fields is logged; the principal sees who read, never what", async () => {
    const log = (await admin.query("SELECT user_id, role, record_type, rows_read FROM ho_read_log WHERE student_id=$1 OR record_type='visit_list' ORDER BY read_at", [ID.alice])).rows;
    assert.ok(log.some(r => r.user_id === N1 && r.record_type === "visit"), "the nurse's reads");
    assert.ok(log.some(r => r.user_id === USERS.pa[0] && r.record_type === "family_visits" && r.rows_read === 1), "the parent's read");
    ok(await as("n1")("GET", "/api/health/visits"));
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM ho_read_log WHERE record_type='visit_list' AND user_id=$1 AND student_id IS NULL", [N1])).rows[0].n, 1, "the day list is logged");
    // IMP-03: and once for each learner it showed, so it's in their read review.
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM ho_read_log WHERE record_type='visit_list' AND user_id=$1 AND student_id=$2", [N1, ID.alice])).rows[0].n, 1);
    const reads = ok(await as("p1")("GET", `/api/health/students/${ID.alice}/reads`));
    assert.ok(reads.some(r => r.recordType === "visit_list" && r.user === "Nurse One"), "the day-list view shows in her read review");
    assert.ok(reads.length >= 2 && reads.every(r => Object.keys(r).sort().join() === "readAt,recordType,role,rows,user"));
    assert.ok(!JSON.stringify(reads).includes(SECRET));
    for (const who of ["t1", "pa", "supt1"]) assert.equal((await as(who)("GET", `/api/health/students/${ID.alice}/reads`)).status, 403, who);
    await assert.rejects(admin.query("UPDATE ho_read_log SET role='x'"), /append-only/);
    await assert.rejects(admin.query("DELETE FROM ho_read_log"), /append-only/);
  });

  it("the runtime role can't touch the ho_* tables directly, whatever role it claims", async () => {
    for (const t of ["ho_visits", "ho_visit_versions", "ho_read_log", "ho_settings"])
      await assert.rejects(asRuntime("nurse", N1, ID.s1, `SELECT * FROM ${t}`), /permission denied/, t);
    await assert.rejects(asRuntime("nurse", N1, ID.s1, "INSERT INTO ho_read_log(district_id,user_id,role,record_type) VALUES ($1,$2,'nurse','visit')", [ID.d1, N1]), /permission denied/);
    await assert.rejects(asRuntime("nurse", N1, ID.s1, "UPDATE ho_visits SET assessment='x'"), /permission denied/);
    // The definers refuse other roles and other schools even when called directly.
    assert.deepEqual(await asRuntime("teacher", USERS.t1[0], ID.s1, "SELECT * FROM eduos_ho_visit($1)", [visit.id]), []);
    assert.deepEqual(await asRuntime("nurse", N2, ID.s2, "SELECT * FROM eduos_ho_visit($1)", [visit.id]), []);
    assert.deepEqual(await asRuntime("chief_of_staff", USERS.supt1[0], null, "SELECT * FROM eduos_ho_family_visits($1)", [ID.alice]), []);
    await assert.rejects(asRuntime("teacher", USERS.t1[0], ID.s1, "SELECT * FROM eduos_ho_day(current_date)"), /nurses_only/);
    await assert.rejects(asRuntime("principal", USERS.p1[0], ID.s1, "SELECT eduos_ho_check_in($1,'illness')", [ID.alice]), /not_your_school/);
  });

  it("a visit is locked a day after check-out; outcomes the district narrows notify only when they should", async () => {
    await admin.query("UPDATE ho_visits SET arrived_at = now() - interval '30 hours', left_at = now() - interval '25 hours' WHERE id=$1", [visit.id]);
    assert.equal(err(await as("n1")("PATCH", `/api/health/visits/${visit.id}`, { careGiven: "changed later" })), "visit_locked_after_24_hours");
    ok(await as("supt1")("PUT", "/api/health/settings", { visitRetentionDays: 3650, notifyGuardians: "sent_home_or_emergency" }));
    const back = ok(await as("n1")("POST", "/api/health/visits", { studentId: ID.alice, reasonCategory: "injury" }), 201);
    ok(await as("n1")("POST", `/api/health/visits/${back.id}/checkout`, { outcome: "returned_to_class" }));
    assert.equal((await notes(back.id)).filter(x => x.body.startsWith("Health office update")).length, 0, "no guardian notice for a routine return");
    const home = ok(await as("n1")("POST", "/api/health/visits", { studentId: ID.alice, reasonCategory: "illness" }), 201);
    ok(await as("n1")("POST", `/api/health/visits/${home.id}/checkout`, { outcome: "sent_home" }));
    const n = await notes(home.id);
    assert.equal(n.filter(x => x.body.startsWith("Health office update")).length, 2, "both parents when sent home");
    assert.ok(n.some(x => x.recipient_user_id === USERS.t1[0] && x.body === "Alice has gone home from the health office."));
  });

  it("a malformed or impossible day is a 400, not a server error", async () => {
    for (const day of ["2026-02-31", "2026-13-01", "yesterday", ""])
      assert.equal(err(await as("n1")("GET", `/api/health/visits?day=${encodeURIComponent(day)}`)), "invalid_day", day);
    const today = ok(await as("n1")("GET", "/api/health/visits")).day;
    assert.equal(ok(await as("n1")("GET", `/api/health/visits?day=${today}`)).day, today);
  });

  it("a visit stays with the school where it happened when the learner moves school", async () => {
    const open = ok(await as("n1")("POST", "/api/health/visits", { studentId: ID.alice, reasonCategory: "illness" }), 201);
    ok(await as("n1")("PATCH", `/api/health/visits/${open.id}`, { assessment: SECRET }));
    await admin.query("UPDATE students SET school_id=$1 WHERE id=$2", [ID.s2, ID.alice]);
    try {
      // The new school's nurse finds the learner but not the old school's visit, and can't read, change or close it.
      const found = ok(await as("n2")("GET", "/api/health/students?q=Alice"));
      assert.deepEqual(found.map(x => [x.name, x.openVisitId]), [["Alice A", null]]);
      for (const [method, path, body] of [["GET", `/api/health/visits/${open.id}`], ["PATCH", `/api/health/visits/${open.id}`, { assessment: "mine now" }],
        ["POST", `/api/health/visits/${open.id}/checkout`, { outcome: "sent_home" }]])
        assert.equal((await as("n2")(method, path, body)).status, 404, `${method} ${path}`);
      assert.deepEqual(await asRuntime("nurse", N2, ID.s2, "SELECT * FROM eduos_ho_visit($1)", [open.id]), []);
      assert.ok(!JSON.stringify(ok(await as("n2")("GET", "/api/health/visits"))).includes(open.id));
      assert.equal(err(await as("n2")("POST", "/api/health/visits", { studentId: ID.alice, reasonCategory: "illness" })), "already_in_the_health_office");
      // The nurse who recorded it still has it: it's on her day list, she reads it and checks it out.
      assert.ok(ok(await as("n1")("GET", "/api/health/visits")).visits.some(v => v.id === open.id && v.leftAt === null));
      assert.equal(ok(await as("n1")("GET", `/api/health/visits/${open.id}`)).assessment, SECRET);
      ok(await as("n1")("POST", `/api/health/visits/${open.id}/checkout`, { outcome: "sent_home" }));
      // Now the new school checks her in; that visit is theirs, not the old school's.
      const there = ok(await as("n2")("POST", "/api/health/visits", { studentId: ID.alice, reasonCategory: "injury" }), 201);
      assert.equal(ok(await as("n2")("GET", `/api/health/visits/${there.id}`)).nurse, "Nurse Two");
      assert.equal((await as("n1")("GET", `/api/health/visits/${there.id}`)).status, 404);
      ok(await as("n2")("POST", `/api/health/visits/${there.id}/checkout`, { outcome: "returned_to_class" }));
    } finally { await admin.query("UPDATE students SET school_id=$1 WHERE id=$2", [ID.s1, ID.alice]); }
  });

  it("IMP-04: saving settings keeps what the request leaves out", async () => {
    ok(await as("supt1")("PUT", "/api/health/settings", { visitRetentionDays: 3650, notifyGuardians: "none", reasonCategories: ["illness", "injury", "asthma"] }));
    let st = ok(await as("supt1")("PUT", "/api/health/settings", { visitRetentionDays: 4000 }));
    assert.deepEqual([st.visitRetentionDays, st.notifyGuardians, st.reasonCategories], [4000, "none", ["illness", "injury", "asthma"]]);
    st = ok(await as("supt1")("PUT", "/api/health/settings", { notifyGuardians: "every_visit" }));
    assert.deepEqual([st.visitRetentionDays, st.notifyGuardians, st.reasonCategories.length], [4000, "every_visit", 3], "retention can be left out once it's set");
    assert.equal(err(await as("supt1")("PUT", "/api/health/settings", { notifyGuardians: "sometimes" })), "invalid_notify_guardians");
  });

  it("IMP-05: two saves of one visit don't overwrite each other", async () => {
    const v = ok(await as("n1")("POST", "/api/health/visits", { studentId: ID.alice, reasonCategory: "illness" }), 201);
    const opened = ok(await as("n1")("GET", `/api/health/visits/${v.id}`)).updatedAt;
    // Two tabs (or two nurses) opened the same visit; the first saves its notes.
    ok(await as("n1")("PATCH", `/api/health/visits/${v.id}`, { assessment: "First nurse's notes", updatedAt: opened }));
    // The second, still holding what it opened, is refused instead of writing over them.
    assert.equal(err(await as("n1")("PATCH", `/api/health/visits/${v.id}`, { assessment: "Second nurse's stale screen", careGiven: "Water", updatedAt: opened })), "visit_changed_since_opened");
    // A save that sends only its own field changes only that field.
    const after = ok(await as("n1")("PATCH", `/api/health/visits/${v.id}`, { careGiven: "Water" }));
    assert.deepEqual([after.assessment, after.careGiven], ["First nurse's notes", "Water"]);
    // The current version is accepted.
    ok(await as("n1")("PATCH", `/api/health/visits/${v.id}`, { familyNote: "She rested well.", updatedAt: after.updatedAt }));
    assert.equal(err(await as("n1")("PATCH", `/api/health/visits/${v.id}`, { familyNote: "x", updatedAt: "yesterday" })), "invalid_updated_at");
    ok(await as("n1")("POST", `/api/health/visits/${v.id}/checkout`, { outcome: "returned_to_class" }));
  });
});
