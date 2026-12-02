// db/203: deleting a learner's records covers every learner table, against
// real PostgreSQL.
//  - Health office visits are always kept (health history); Student History,
//    time capsules and what guards them are kept unless the family asked.
//  - The learner row stays only while kept records name the learner, and no
//    list shows it; otherwise it goes too.
//  - Structural: no kept table blocks a deletion, and every table that points
//    at a learner is one the sweep reaches. A new table that breaks this fails here.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { drainStorageDeletions } from "../../src/storage-deletions.js";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const PHOTO = "a9900000-0000-4000-8000-000000000001";
const REASON = "The family asked the district to delete these records (ticket 4471).";

describe("learner record deletion (203, 204)", { skip }, () => {
  let db, idp, server, admin; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data ?? r.body; };
  const count = async (table, col, id) => (await admin.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${col}=$1`, [id])).rows[0].n;
  const del = (sid, num, extra = {}) => as("supt1")("POST", `/api/students/${sid}/records-delete`, { confirmLocalStudentNumber: num, reason: REASON, ...extra });
  let today;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    today = (await admin.query("SELECT eduos_school_today($1)::text AS d", [ID.s1])).rows[0].d;
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "p1"]) s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n][2] });
    // Alice and Bob each have attendance and a custody restriction; Alice also has a health office visit.
    for (const [sid, parent] of [[ID.alice, USERS.pa[0]], [ID.bob, USERS.pb[0]]]) {
      ok(await as("p1")("POST", "/api/attendance", { studentId: sid, eventDate: today, status: "present" }), 201);
      ok(await as("p1")("POST", `/api/students/${sid}/custody-restrictions`, { userId: parent, kind: "court_order", basis: "Court order on file, case 31" }), 201);
    }
    await admin.query("INSERT INTO ho_visits(district_id,school_id,student_id,nurse_user_id,reason_category,updated_by) VALUES ($1,$2,$3,$4,'illness',$4)", [ID.d1, ID.s1, ID.alice, USERS.p1[0]]);
    // Alice and Carol have Student History; Bob has none.
    const entry = {};
    for (const [sid, school] of [[ID.alice, ID.s1], [ID.carol, ID.s2]])
      entry[sid] = (await admin.query(`INSERT INTO student_history_entries(district_id,school_id,student_id,entry_type,classification,title,occurred_at,source_type,status)
        VALUES ($1,$2,$3,'achievement','family_memory','Science fair',now(),'guardian','published') RETURNING id`, [ID.d1, school, sid])).rows[0].id;
    // IMP-02: Carol's history entry has a photo in the bucket.
    await admin.query(`INSERT INTO private_media_objects(asset_id,district_id,school_id,storage_key,media_kind,mime_type,byte_size,purpose)
      VALUES ($1,$2,$3,'history/carol-fair.jpg','image','image/jpeg',1200,'history')`, [PHOTO, ID.d1, ID.s2]);
    await admin.query(`INSERT INTO student_history_entry_attachments(district_id,school_id,student_id,entry_id,asset_id) VALUES ($1,$2,$3,$4,$5)`,
      [ID.d1, ID.s2, ID.carol, entry[ID.carol], PHOTO]);
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("by default: everything goes except Student History (and what guards it) and health office visits; the learner row stays, unlisted", async () => {
    const assignment = (await admin.query(`INSERT INTO assignments(district_id,school_id,created_by,title,kind,points_possible)
      VALUES ($1,$2,$3,'Purge grade','work',10) RETURNING id`, [ID.d1, ID.s1, USERS.t1[0]])).rows[0].id;
    const submission = (await admin.query(`INSERT INTO assignment_submissions(district_id,assignment_id,student_id,response_text,score,graded_by,graded_at,feedback)
      VALUES ($1,$2,$3,'work',90,$4,now(),'Finalized') RETURNING id`, [ID.d1, assignment, ID.alice, USERS.t1[0]])).rows[0].id;
    await admin.query("UPDATE assignment_submissions SET score=91 WHERE id=$1", [submission]);
    assert.equal((await del(ID.alice, "S1-A", { deleteStudentHistory: "yes" })).status, 400);
    const r = ok(await del(ID.alice, "S1-A"));
    assert.equal(r.deleted, true);
    assert.deepEqual([r.counts.learner, r.counts.kept], ["kept_for_retained_records", { studentHistory: true, healthOfficeVisits: 1 }]);
    assert.equal(await count("attendance_events", "student_id", ID.alice), 0);
    assert.equal(await count("assignment_submissions", "student_id", ID.alice), 0, "REC-01's definer purge removes a finalized grade");
    assert.equal(await count("assignment_submission_versions", "student_id", ID.alice), 0, "the same purge removes prior grade versions");
    assert.equal(await count("ho_visits", "student_id", ID.alice), 1, "health history is kept");
    assert.equal(await count("student_custody_restrictions", "student_id", ID.alice), 1, "it guards the kept Student History");
    assert.equal(await count("student_user_links", "student_id", ID.alice), 3, "the family (two parents, the learner) keeps its way to the history");
    const row = (await admin.query("SELECT display_name, grade_level, records_deleted_at FROM students WHERE id=$1", [ID.alice])).rows[0];
    assert.deepEqual([row.display_name, row.grade_level, row.records_deleted_at !== null], ["Alice A", null, true], "named: health records need it");
    assert.ok(!(await as("p1")("GET", "/api/attendance?limit=200")).body.data.some(x => x.student_id === ID.alice));
    assert.equal((await as("p1")("GET", `/api/student-360/${ID.alice}`)).status, 404, "no list or profile shows the kept row");
    const audit = JSON.parse((await admin.query("SELECT detail FROM audit_events WHERE action='delete' AND resource_id=$1", [ID.alice])).rows[0].detail);
    assert.equal(audit.deleteStudentHistory, false);
  });

  it("with no Student History to keep, everything goes, the learner row too", async () => {
    const r = ok(await del(ID.bob, "S1-B"));
    assert.deepEqual([r.counts.learner, r.counts.kept.studentHistory], ["deleted", false]);
    for (const [t, c] of [["students", "id"], ["attendance_events", "student_id"], ["student_custody_restrictions", "student_id"], ["student_user_links", "student_id"]])
      assert.equal(await count(t, c, ID.bob), 0, t);
  });

  it("when the family asked, Student History goes too", async () => {
    const r = ok(await del(ID.carol, "S2-C", { deleteStudentHistory: true }));
    assert.deepEqual([r.counts.learner, r.counts.kept.studentHistory], ["deleted", false]);
    assert.equal(await count("student_history_entries", "student_id", ID.carol), 0);
    assert.equal(await count("students", "id", ID.carol), 0);
    // IMP-02: her photo leaves the registry and is queued for the bucket.
    assert.equal(r.counts.other.files_queued_for_deletion, 1);
    assert.equal(await count("private_media_objects", "asset_id", PHOTO), 0);
    const queued = (await admin.query("SELECT storage_key, done_at FROM storage_deletions")).rows;
    assert.deepEqual(queued.map(q => [q.storage_key, q.done_at]), [["history/carol-fair.jpg", null]], "no bucket in tests: it waits");
    assert.deepEqual(r.files, { removed: 0, failed: 0, waiting: 1 });
    // The retry (as retention or the next deletion would run it) removes it from the bucket, once.
    const removed = [], storage = { remove: async key => { removed.push(key); } };
    await admin.query("BEGIN"); await admin.query("SELECT set_config('app.role','superintendent',true)");
    assert.deepEqual(await drainStorageDeletions(admin, storage), { removed: 1, failed: 0, waiting: 0 });
    assert.deepEqual(await drainStorageDeletions(admin, storage), { removed: 0, failed: 0, waiting: 0 });
    await admin.query("COMMIT");
    assert.deepEqual(removed, ["history/carol-fair.jpg"]);
    assert.notEqual((await admin.query("SELECT done_at FROM storage_deletions")).rows[0].done_at, null);
  });

  it("structurally, no kept table blocks a deletion and every table pointing at a learner is reachable", async () => {
    for (const keepHistory of [true, false]) {
      // A kept table with a plain foreign key into a table the sweep deletes from would block every deletion.
      const blocking = (await admin.query(`
        WITH kept AS (SELECT unnest(eduos_purge_kept_tables($1)) AS t),
             learner AS (SELECT DISTINCT table_name::text AS t FROM information_schema.columns WHERE table_schema='public' AND data_type='uuid'
                          AND column_name IN ('student_id','subject_student_id','learner_id','family_learner_id','ps_learner_id'))
        SELECT conrelid::regclass::text || '->' || confrelid::regclass::text AS fk FROM pg_constraint
         WHERE contype='f' AND confdeltype NOT IN ('c','n') AND conrelid::regclass::text IN (SELECT t FROM kept)
           AND confrelid::regclass::text IN (SELECT t FROM learner) AND confrelid::regclass::text NOT IN (SELECT t FROM kept)`, [keepHistory])).rows.map(r => r.fk);
      assert.deepEqual(blocking, [], `keepHistory=${keepHistory}`);
    }
    // Every plain foreign key into a learner table comes from a table the sweep reaches by its learner column.
    const unreachable = (await admin.query(`
      SELECT DISTINCT conrelid::regclass::text AS t FROM pg_constraint c
       WHERE contype='f' AND confdeltype NOT IN ('c','n') AND confrelid::regclass::text IN ('students','family_learners','private_school_learners')
         AND NOT EXISTS (SELECT 1 FROM information_schema.columns x WHERE x.table_schema='public' AND x.table_name=c.conrelid::regclass::text
                           AND x.column_name IN ('student_id','subject_student_id','learner_id','family_learner_id','ps_learner_id'))`)).rows.map(r => r.t);
    assert.deepEqual(unreachable, []);
  });
  it("the runtime role reaches only the entry points, and those refuse the wrong caller", async () => {
    const can = async (fn) => (await admin.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [db.names.app, fn])).rows[0].ok;
    for (const fn of ["eduos_purge_student(uuid,boolean)", "eduos_purge_ps_learner(uuid)", "eduos_purge_family_learner(uuid)",
                      "eduos_storage_deletions_due(integer)", "eduos_storage_deletion_result(uuid,text)"]) assert.equal(await can(fn), true, fn);
    for (const fn of ["eduos_purge_rows(uuid,text[])", "eduos_purge_descendants(text,text,text[],integer)", "eduos_purge_kept_tables(boolean)",
                      "eduos_purge_student_pre_sweep(uuid)"]) assert.equal(await can(fn), false, fn);
    for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"])
      assert.equal((await admin.query("SELECT has_table_privilege($1,'storage_deletions',$2) AS ok", [db.names.app, priv])).rows[0].ok, false, priv);
    const runtime = new pg.Client(db.appUrl); await runtime.connect();
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,false), set_config('app.role','teacher',false)", [ID.d1]);
      await assert.rejects(runtime.query("SELECT eduos_purge_ps_learner($1)", [ID.bob]), e => e.code === "42501");
      await assert.rejects(runtime.query("SELECT eduos_purge_family_learner($1)", [ID.bob]), e => e.code === "42501");
      await assert.rejects(runtime.query("SELECT eduos_purge_rows($1, '{}')", [ID.bob]), /permission denied/);
      await assert.rejects(runtime.query("SELECT * FROM storage_deletions"), /permission denied/);
    } finally { await runtime.end(); }
  });
});
