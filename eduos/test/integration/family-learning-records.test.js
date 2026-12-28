// LRN-09 to LRN-12 (db/414): a learner and their guardians read the learner's own reading screenings, career
// programs, readiness milestones and industry credentials on Grades. The tables stay closed to them.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { readFileSync } from "node:fs";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

describe("LRN-09 to LRN-12 family reads against real PostgreSQL", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin;
  const s = {}, P1 = USERS.p1[0], SUPT = USERS.supt1[0], T1 = USERS.t1[0];
  const add = async (sql, params) => (await admin.query(`${sql} RETURNING id`, params)).rows[0].id;
  const progress = (who, student = ID.alice) => client(server.base, s[who])("GET", `/api/learning/progress?studentId=${student}`);
  const records = async (who, student) => { const r = await progress(who, student); assert.equal(r.status, 200, `${who}: ${JSON.stringify(r.body)}`); return r.body.data.records; };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    await admin.query("UPDATE students SET grade_level='3' WHERE id = ANY($1)", [[ID.alice, ID.bob]]);

    const reading = await add("INSERT INTO reading_proficiency_programs (district_id,name,screener_name,grade_min,grade_max,created_by) VALUES ($1,'Early reading','Synthetic screener','K','3',$2)", [ID.d1, SUPT]);
    await admin.query("INSERT INTO reading_proficiency_bands (district_id,program_id,label,min_score,max_score,sort_order) VALUES ($1,$2,'Below benchmark',0,50,1),($1,$2,'At benchmark',50,100,2)", [ID.d1, reading]);
    await admin.query("UPDATE reading_proficiency_programs SET status='published',published_by=$2 WHERE id=$1", [reading, SUPT]);
    const screen = (student, school, score, season, on) => add("INSERT INTO reading_screening_results (district_id,school_id,student_id,program_id,score,screening_window,administered_on,recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [ID.d1, school, student, reading, score, season, on, P1]);
    await screen(ID.alice, ID.s1, 72.5, "fall", "2025-09-10");
    const wrong = await screen(ID.alice, ID.s1, 12, "winter", "2026-01-12");
    await admin.query("UPDATE reading_screening_results SET voided_by=$2, void_reason='Entered for the wrong learner' WHERE id=$1", [wrong, P1]);

    const course = await add("INSERT INTO courses (district_id,school_id,teacher_user_id,title,subject,grade_level) VALUES ($1,$2,$3,'Welding 1','CTE','3')", [ID.d1, ID.s1, T1]);
    const course2 = await add("INSERT INTO courses (district_id,school_id,teacher_user_id,title,subject,grade_level) VALUES ($1,$2,$3,'Welding 2','CTE','3')", [ID.d1, ID.s1, T1]);
    const course3 = await add("INSERT INTO courses (district_id,school_id,teacher_user_id,title,subject,grade_level) VALUES ($1,$2,$3,'Welding 3','CTE','3')", [ID.d1, ID.s1, T1]);
    const course5 = await add("INSERT INTO courses (district_id,school_id,teacher_user_id,title,subject,grade_level) VALUES ($1,$2,$3,'Welding 5','CTE','3')", [ID.d1, ID.s1, T1]);
    const course6 = await add("INSERT INTO courses (district_id,school_id,teacher_user_id,title,subject,grade_level) VALUES ($1,$2,$3,'Welding 6','CTE','3')", [ID.d1, ID.s1, T1]);
    const course4 = await add("INSERT INTO courses (district_id,school_id,teacher_user_id,title,subject,grade_level) VALUES ($1,$2,$3,'Welding 4','CTE','3')", [ID.d1, ID.s1, T1]);
    const program = await add("INSERT INTO cte_programs (district_id,title,career_cluster,created_by) VALUES ($1,'Welding','advanced_manufacturing',$2)", [ID.d1, SUPT]);
    await admin.query("INSERT INTO cte_program_courses (district_id,program_id,course_id,sequence_position,course_role,added_by) VALUES ($1,$2,$3,1,'introductory',$7),($1,$2,$4,2,'concentrator',$7),($1,$2,$5,3,'concentrator',$7),($1,$2,$6,4,'capstone',$7),($1,$2,$8,5,'capstone',$7),($1,$2,$9,6,'capstone',$7)", [ID.d1, program, course, course2, course3, course4, SUPT, course5, course6]);
    await admin.query("UPDATE cte_programs SET status='published',published_by=$2 WHERE id=$1", [program, SUPT]);
    const part = await add("INSERT INTO cte_program_participants (district_id,school_id,student_id,program_id,started_on,started_by) VALUES ($1,$2,$3,$4,'2025-09-01',$5)", [ID.d1, ID.s1, ID.alice, program, P1]);
    await admin.query("UPDATE cte_program_participants SET status='withdrawn', ended_by=$2, end_reason='Private staff note' WHERE id=$1", [part, P1]);
    await admin.query("INSERT INTO course_final_grades (district_id,school_id,course_id,student_id,percent,letter,posted_by) VALUES ($1,$2,$3,$4,91,'A-',$5)", [ID.d1, ID.s1, course, ID.alice, T1]);
    // Only a current grade of A to D completes a course: an F does not, a C that a later F replaced does not, an F that a later B replaced does, and a current D- or C+ does.
    const grade = async (courseId, letter, supersedes = null) => add("INSERT INTO course_final_grades (district_id,school_id,course_id,student_id,percent,letter,supersedes,reason,posted_by) VALUES ($1,$2,$3,$4,60,$5,$6,$7,$8)",
      [ID.d1, ID.s1, courseId, ID.alice, letter, supersedes, supersedes && "Corrected after review", T1]);
    await grade(course2, "F");
    await grade(course3, "F", await grade(course3, "C"));
    await grade(course4, "B", await grade(course4, "F"));
    await grade(course5, "D-");
    await grade(course6, "C+");

    const milestone = await add("INSERT INTO readiness_milestones (district_id,code,grade_min,grade_max,created_by) VALUES ($1,'career_fair_attended','K','12',$2)", [ID.d1, SUPT]);
    await admin.query("UPDATE readiness_milestones SET status='published',published_by=$2 WHERE id=$1", [milestone, SUPT]);
    await add("INSERT INTO student_readiness_records (district_id,school_id,student_id,milestone_id,completed_on,recorded_by) VALUES ($1,$2,$3,$4,'2025-10-02',$5)", [ID.d1, ID.s1, ID.alice, milestone, P1]);
    const credential = await add("INSERT INTO workforce_credentials (district_id,credential_code,created_by) VALUES ($1,'cpr_first_aid_aed',$2)", [ID.d1, SUPT]);
    await admin.query("UPDATE workforce_credentials SET status='published',published_by=$2 WHERE id=$1", [credential, SUPT]);
    await add("INSERT INTO student_credential_attainments (district_id,school_id,student_id,credential_id,earned_on,expires_on,verification_code,recorded_by) VALUES ($1,$2,$3,$4,'2025-11-03','2027-11-03','certificate_viewed',$5)", [ID.d1, ID.s1, ID.alice, credential, P1]);

    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const who of ["pa", "pb", "pu", "t1", "p1", "supt1", "supt2"]) s[who] = await login(server.base, idp, who, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  const expected = {
    reading: [{ on: "2025-09-10", band: "At benchmark", window: "fall", program: "Early reading", screener: "Synthetic screener", schoolYear: "2025-2026" }],
    careerPrograms: [{ title: "Welding", status: "withdrawn", cluster: "advanced_manufacturing", startedOn: "2025-09-01", coursesCompleted: 4 }],
    readiness: [{ on: "2025-10-02", code: "career_fair_attended", label: "Attended a career fair", schoolYear: "2025-2026" }],
    industryCredentials: [{ on: "2025-11-03", code: "cpr_first_aid_aed", label: "CPR, First Aid and AED", expiresOn: "2027-11-03", schoolYear: "2025-2026" }]
  };

  it("every milestone and credential code the database allows has a label, so no family's page can fail on a missing one", async () => {
    // The page looks the label up by code; a code the table allows but the map lacks would be a server error for that family.
    const allowed = async (table, column) => (await admin.query(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = $1::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ $2`, [table, `\\m${column}\\M.*ANY`]))
      .rows.flatMap(r => [...r.d.matchAll(/'([a-z0-9_]+)'/g)].map(m => m[1])).sort();
    // The route files read the database settings when imported, so the map's keys are read from the source.
    const labelled = (file, name) => [...readFileSync(new URL(`../../src/${file}`, import.meta.url), "utf8").split(`export const ${name} = {`)[1].split("\n};")[0]
      .matchAll(/^  ([a-z0-9_]+): \{ category/gm)].map(m => m[1]).sort();
    assert.deepEqual(await allowed("readiness_milestones", "code"), labelled("readiness-routes.js", "milestonesByCode"));
    assert.deepEqual(await allowed("workforce_credentials", "credential_code"), labelled("workforce-credential-routes.js", "credentialsByCode"));
  });

  it("a guardian sees their child's records, with no voided result, staff name or staff note", async () => {
    assert.deepEqual(await records("pa"), expected);
  });

  it("the learner sees their own and nobody else's", async () => {
    const linked = (await admin.query("SELECT student_id FROM student_user_links WHERE user_id=$1 AND relationship='pupil'", [USERS.pu[0]])).rows.map(r => r.student_id);
    const own = await records("pu", linked[0]);
    assert.deepEqual(own, linked[0] === ID.alice ? expected : { reading: [], careerPrograms: [], readiness: [], industryCredentials: [] });
    assert.equal((await progress("pu", linked[0] === ID.alice ? ID.bob : ID.alice)).status, 403);
  });

  it("another family gets nothing, and staff are sent to Student support", async () => {
    assert.equal((await progress("pb")).status, 403, "not their child");
    for (const who of ["t1", "p1", "supt1"]) { const r = await progress(who); if (r.status === 200) assert.equal(r.body.data.records, null, who); }
    assert.notEqual((await progress("supt2")).status, 200, "another district");
  });

  it("the function refuses the wrong reader on its own, and the tables stay closed to a family", async () => {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      const actor = (user, role, district = ID.d1, school = ID.s1) => app.query("SELECT set_config('app.district_id',$1,false),set_config('app.school_id',$2,false),set_config('app.role',$3,false),set_config('app.user_id',$4,false)", [district, school, role, user]);
      const read = async () => (await app.query("SELECT eduos_family_learning_records($1) AS r", [ID.alice])).rows[0].r;
      await actor(USERS.pa[0], "parent"); assert.ok(await read());
      for (const t of ["reading_screening_results", "cte_program_participants", "student_readiness_records", "student_credential_attainments"])
        assert.equal((await app.query(`SELECT 1 FROM ${t}`)).rowCount, 0, `${t} stays closed to a guardian`);
      for (const [user, role, district, why] of [[USERS.pb[0], "parent", ID.d1, "another parent"], [T1, "teacher", ID.d1, "a teacher"], [P1, "principal", ID.d1, "a principal"],
        [USERS.pa[0], "teacher", ID.d1, "a guardian acting as staff"], [USERS.pa[0], "parent", ID.d2, "another district"], [USERS.pa[0], "chief_of_staff", ID.d1, "chief of staff"]]) {
        await actor(user, role, district); assert.equal(await read(), null, why);
      }
      // A learner whose records were deleted: neither the guardian nor the learner reads them.
      const [pupil] = (await admin.query("SELECT user_id FROM student_user_links WHERE student_id=$1 AND relationship='pupil' AND status='active'", [ID.alice])).rows;
      await admin.query("UPDATE students SET records_deleted_at=now() WHERE id=$1", [ID.alice]);
      await actor(USERS.pa[0], "parent"); assert.equal(await read(), null, "deleted learner, guardian");
      if (pupil) { await actor(pupil.user_id, "pupil"); assert.equal(await read(), null, "deleted learner, the learner"); }
      await admin.query("UPDATE students SET records_deleted_at=NULL WHERE id=$1", [ID.alice]);
      await actor(USERS.pa[0], "parent"); assert.ok(await read(), "readable again once restored");
    } finally { await app.end(); }
  });

  it("there is one family read: the earlier readiness-only route and function (db/411) are gone", async () => {
    assert.equal((await client(server.base, s.pa)("GET", `/api/family/children/${ID.alice}/readiness`)).status, 404);
    assert.equal((await admin.query("SELECT 1 FROM pg_proc WHERE proname='eduos_readiness_family_records'")).rowCount, 0);
  });

  it("a guardian's read ends when the learner holds their own rights; an ended link ends everything", async () => {
    await admin.query("INSERT INTO student_rights_transitions(district_id,school_id,student_id,basis,effective_on,recorded_by) VALUES ($1,$2,$3,'age_18','2025-01-01',$4)", [ID.d1, ID.s1, ID.alice, P1]);
    assert.equal(await records("pa"), null);
    await admin.query("DELETE FROM student_rights_transitions");
    assert.ok(await records("pa"));
    // A custody restriction closes them where the district has it close the parent app (db/202).
    await admin.query("INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by) VALUES ($1,$2,$3,$4,'court_order','Test order',$5)", [ID.d1, ID.s1, ID.alice, USERS.pa[0], P1]);
    assert.deepEqual(await records("pa"), expected, "a restriction alone does not reach the parent app");
    await admin.query("INSERT INTO custody_scope_settings(district_id,parent_app,safety_alerts,updated_by) VALUES ($1,true,false,$2)", [ID.d1, SUPT]);
    const blocked = await progress("pa");
    assert.equal(blocked.body.data?.records ?? null, null, "a restricted guardian");
    await admin.query("DELETE FROM custody_scope_settings");
    await admin.query("DELETE FROM student_custody_restrictions");
    await admin.query("UPDATE student_user_links SET status='disabled' WHERE student_id=$1 AND user_id=$2", [ID.alice, USERS.pa[0]]);
    assert.equal((await progress("pa")).status, 403);
  });
});
