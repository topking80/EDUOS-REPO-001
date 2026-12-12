import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const learning = "/api/learning";
const alignments = id => `${learning}/courses/${id}/curriculum-alignments`;
const coverage = id => `${learning}/courses/${id}/curriculum-coverage`;
const review = (id, action) => `${learning}/curriculum-alignments/${id}/${action}`;
const proposal = id => ({ state_standard_set_id: id });
const reason = { retire_reason: "Superseded" };
const insert = `INSERT INTO course_curriculum_alignments
  (district_id, course_id, state_standard_set_id, proposed_by) VALUES ($1,$2,$3,$4)`;
const approve = "UPDATE course_curriculum_alignments SET status = 'approved', approved_by = $2 WHERE id = $1";
const retire = `UPDATE course_curriculum_alignments SET status = 'retired', retired_by = $2, retire_reason = $3 WHERE id = $1`;

describe("LRN-03 course curriculum alignments", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, course, otherCourse, foreignCourse, publicExecuteBeforeGrants;
  const sessions = {};
  const extra = {
    chief: [randomUUID(), "d1", null, "chief_of_staff"],
    volunteer: [randomUUID(), "d1", "s1", "volunteer"],
    limited: [randomUUID(), "d1", null, "superintendent"],
    control: [randomUUID(), "d1", null, "superintendent"],
    inactive: [randomUUID(), "d1", null, "superintendent"]
  };
  const uid = actor => extra[actor]?.[0] ?? USERS[actor][0];

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrationEnv = { ...env, DATABASE_URL: db.ownerUrl };
    const migration = await run(["src/migrate.js"], { ...migrationEnv, MIGRATE_APPLY_GRANTS: "false" });
    assert.equal(migration.code, 0, migration.out);
    admin = new pg.Client(db.adminUrl);
    await admin.connect();
    const privilege = await admin.query(`SELECT has_function_privilege(
      'public', 'eduos_course_curriculum_alignment_guard()', 'EXECUTE') AS allowed`);
    publicExecuteBeforeGrants = privilege.rows[0].allowed;
    const grants = await run(["src/migrate.js"], { ...migrationEnv, MIGRATE_APPLY_GRANTS: "true" });
    assert.equal(grants.code, 0, grants.out);
    await seed(db.adminUrl, idp.issuer);
    runtime = new pg.Client(db.appUrl);
    await runtime.connect();
    for (const [name, [user, district, school, role]] of Object.entries(extra)) {
      await admin.query(`INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email)
        VALUES ($1,$2,$3,$3,$4)`, [user, idp.issuer, name, `${name}@d1.test`]);
      await admin.query(`INSERT INTO memberships(user_id,district_id,school_id,role,is_default,status)
        VALUES ($1,$2,$3,$4,true,$5)`, [user, ID[district], ID[school] ?? null, role, name === "inactive" ? "disabled" : "active"]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const actor of ["supt1", "supt1b", "supt2", "t1", "tp", "p1", "p2", "pa", "pu", "chief", "volunteer", "limited", "control"]) {
      sessions[actor] = await login(server.base, idp, actor, { email_verified: true, email: USERS[actor]?.[2] ?? `${actor}@d1.test` });
      assert.equal(sessions[actor].status, 303);
    }
    course = await makeCourse(ID.d1, ID.s1, uid("t1"));
    otherCourse = await makeCourse(ID.d1, ID.s1, uid("tp"));
    foreignCourse = await makeCourse(ID.d2, ID.sd2, uid("supt2"));
    await admin.query("INSERT INTO course_enrollments(course_id,district_id,student_id) VALUES ($1,$2,$3)", [course, ID.d1, ID.alice]);
  });

  after(async () => {
    await runtime?.end();
    await admin?.end();
    await server?.stop();
    await idp?.close();
    await db?.drop();
  });

  async function makeCourse(district, school, teacher) {
    const { rows: [row] } = await admin.query(`INSERT INTO courses(district_id,school_id,teacher_user_id,title,subject,grade_level)
      VALUES ($1,$2,$3,'Course','Math','3') RETURNING id`, [district, school, teacher]);
    return row.id;
  }

  async function makeSet({ draft = false, district = ID.d1, codes = ["A"] } = {}) {
    const { rows: [set] } = await admin.query(`INSERT INTO state_standard_sets
      (district_id,state_code,subject,title,version,adopted_on,created_by)
      VALUES ($1,'CA','Math','State mathematics',$2,'2025-01-01',$3) RETURNING id`,
    [district, randomUUID(), uid(district === ID.d1 ? "supt1" : "supt2")]);
    const { rows: standards } = await admin.query(`INSERT INTO state_standards (district_id,set_id,code,grade_level,description)
      SELECT $1,$2,code,'3','Explain fractions.' FROM unnest($3::text[]) AS code RETURNING id,code`, [district, set.id, codes]);
    if (!draft) await admin.query("UPDATE state_standard_sets SET status = 'published' WHERE id = $1", [set.id]);
    return { id: set.id, standards: Object.fromEntries(standards.map(({ code, id }) => [code, id])) };
  }

  async function api(actor, method, path, status, body, error) {
    const reply = await client(server.base, sessions[actor])(method, path, body);
    assert.equal(reply.status, status, `${actor} ${method} ${path}: ${JSON.stringify(reply.body)}`);
    if (error) assert.equal(reply.body.error, error);
    return reply.body.data;
  }

  async function sql(actor, statement, params = [], settings = {}) {
    const [district, school, role] = extra[actor]?.slice(1) ?? USERS[actor][3][0];
    await runtime.query("BEGIN");
    try {
      await runtime.query("SET LOCAL lock_timeout = '1s'");
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true),
        set_config('app.role',$3,true), set_config('app.school_id',$4,true)`,
      [ID[district], uid(actor), settings.role ?? role, settings.school ?? ID[school] ?? ""]);
      return await runtime.query(statement, params);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  function propose(set, target = course) {
    return api("supt1", "POST", alignments(target), 201, proposal(set));
  }

  it("revokes PUBLIC execution in the migration before runtime grants run", () => {
    assert.equal(publicExecuteBeforeGrants, false);
  });

  it("rejects unauthorized scopes and forged requester identities in the API and under runtime RLS", async () => {
    const set = await makeSet();
    const unused = await makeSet();
    const foreign = await makeSet({ district: ID.d2 });
    const alignment = await propose(set.id);
    const foreignAlignment = await api("supt2", "POST", alignments(foreignCourse), 201, proposal(foreign.id));
    assert.equal((await sql("supt1", "SELECT id FROM course_curriculum_alignments WHERE id = $1", [foreignAlignment.id])).rowCount, 0);
    const inactiveRead = await sql("inactive", `SELECT eduos_can_manage_course($1) AS can_manage,
      EXISTS (SELECT FROM course_curriculum_alignments WHERE id = $2) AS can_read`, [course, alignment.id]);
    assert.deepEqual(inactiveRead.rows, [{ can_manage: true, can_read: false }]);
    await assert.rejects(sql("t1", approve.replace("approved_by = $2", "approved_by = $2, approved_at = now()"),
      [alignment.id, uid("t1")]), { code: "42501" });
    for (const [actor, denied] of [["tp", 404], ["p2", 404], ["pa", 403], ["pu", 403], ["chief", 403],
      ["volunteer", 403], ["supt2", 404]]) {
      await api(actor, "GET", alignments(course), denied);
      await api(actor, "GET", coverage(course), denied);
      await api(actor, "POST", alignments(course), actor === "supt2" ? 404 : 403, proposal(unused.id));
      assert.equal((await sql(actor, "SELECT id FROM course_curriculum_alignments WHERE id = $1", [alignment.id])).rowCount, 0);
      assert.equal((await sql(actor, approve, [alignment.id, uid(actor)])).rowCount, 0);
    }
    for (const actor of ["t1", "p1"]) {
      assert.deepEqual(await api(actor, "GET", alignments(course), 200), [alignment]);
      await api(actor, "POST", alignments(course), 403, proposal(unused.id));
      await api(actor, "POST", review(alignment.id, "approve"), 403);
      assert.equal((await sql(actor, approve, [alignment.id, uid(actor)])).rowCount, 0);
    }
    await api("supt1", "POST", alignments(foreignCourse), 404, proposal(unused.id));
    await api("supt1", "POST", alignments(course), 404, proposal(foreign.id));
    await api("supt2", "POST", review(alignment.id, "approve"), 404);
    await assert.rejects(sql("supt1", insert, [ID.d1, foreignCourse, unused.id, uid("supt1")]), { code: "23503" });
    await assert.rejects(sql("supt1", insert, [ID.d1, course, foreign.id, uid("supt1")]), { code: "23503" });
    await assert.rejects(sql("supt1", insert, [ID.d2, foreignCourse, foreign.id, uid("supt1")]), { code: "42501" });
    await assert.rejects(sql("supt1", insert, [ID.d1, course, unused.id, uid("supt1b")]), { code: "42501" });
    await assert.rejects(sql("supt1", `INSERT INTO course_curriculum_alignments
      (district_id, course_id, state_standard_set_id, proposed_by, status, approved_by, approved_at)
      VALUES ($1,$2,$3,$4,'approved',$5,now())`,
    [ID.d1, course, unused.id, uid("supt1"), uid("supt1b")]), { code: "23514" });
    for (const [actor, settings] of [["t1", {}], ["t1", { role: "superintendent", school: "" }],
      ["inactive", {}], ["t1", { school: ID.s2 }], ["supt1", { school: ID.s1 }]]) {
      await assert.rejects(sql(actor, insert, [ID.d1, course, unused.id, uid(actor)], settings), { code: "42501" });
      assert.equal((await sql(actor, approve, [alignment.id, uid(actor)], settings)).rowCount, 0);
    }
    await assert.rejects(sql("supt1b", approve, [alignment.id, uid("supt2")]), { code: "42501" });
    await assert.rejects(sql("supt1b", retire, [alignment.id, uid("supt2"), reason.retire_reason]), { code: "42501" });
  });

  it("keeps independent approval and retirement history, with server timestamps and current published sets", async () => {
    const set = await makeSet();
    const draft = await makeSet({ draft: true });
    const target = alignments(course);
    const before = Date.now();
    const created = await propose(set.id);
    assert.equal(created.status, "proposed");
    assert.ok(Date.parse(created.proposed_at) >= before);
    for (const key of ["note", "approved_by", "approved_at", "retired_by", "retired_at", "retire_reason"]) {
      assert.equal(key in created, false);
    }
    const params = [ID.d1, course, set.id, uid("supt1")];
    await api("supt1", "POST", target, 409, proposal(set.id), "live_alignment_exists");
    await assert.rejects(sql("supt1", insert, params), { code: "23505" });
    await assert.rejects(admin.query(`INSERT INTO course_curriculum_alignments
      (district_id,course_id,state_standard_set_id,proposed_by,status,approved_by,approved_at)
      VALUES ($1,$2,$3,$4,'approved',$5,now())`, [ID.d1, otherCourse, set.id, uid("supt1"), uid("supt1b")]), { code: "23514" });
    await api("supt1", "POST", target, 409, proposal(draft.id), "state_standard_set_not_published");
    await assert.rejects(sql("supt1", insert, [ID.d1, course, draft.id, uid("supt1")]), { code: "23514" });
    await api("supt1", "POST", review(created.id, "approve"), 403, undefined, "independent_approver_required");
    await assert.rejects(sql("supt1", approve, [created.id, uid("supt1")]), { code: "23514" });
    const approved = await api("supt1b", "POST", review(created.id, "approve"), 200);
    await assert.rejects(sql("supt1", insert, params), { code: "23505" });
    assert.equal(approved.approved_by, uid("supt1b"));
    await assert.rejects(sql("supt1b", retire, [created.id, uid("supt2"), reason.retire_reason]), { code: "42501" });
    await assert.rejects(sql("supt1b", `UPDATE course_curriculum_alignments
      SET status = 'proposed' WHERE id = $1`, [created.id]), { code: "23514" });
    assert.ok(approved.approved_at >= approved.proposed_at);
    await api("supt1b", "POST", review(created.id, "approve"), 409, undefined, "alignment_not_proposed");
    await assert.rejects(sql("supt1b", approve, [created.id, uid("supt1b")]), { code: "23514" });
    await assert.rejects(sql("supt1b", "UPDATE course_curriculum_alignments SET note = 'changed' WHERE id = $1", [created.id]), { code: "42501" });
    await assert.rejects(admin.query(`UPDATE course_curriculum_alignments SET status = 'retired', note = 'changed',
      retired_by = $2, retire_reason = 'Replaced' WHERE id = $1`, [created.id, uid("supt1b")]), { code: "23514" });
    await assert.rejects(sql("supt1", "DELETE FROM course_curriculum_alignments WHERE id = $1", [created.id]), { code: "42501" });
    await assert.rejects(admin.query("DELETE FROM course_curriculum_alignments WHERE id = $1", [created.id]), { code: "23514" });
    await api("supt1", "POST", review(created.id, "retire"), 400, {});
    for (const invalid of [null, "\t", "x".repeat(501)]) {
      await assert.rejects(sql("supt1", retire, [created.id, uid("supt1"), invalid]), { code: "23514" });
    }
    await assert.rejects(sql("supt1", `UPDATE course_curriculum_alignments
      SET status = 'retired', retired_by = $2, retire_reason = $3, approved_by = $4 WHERE id = $1`,
    [created.id, uid("supt1"), reason.retire_reason, uid("supt2")]), { code: "23514" });
    const retired = await api("supt1", "POST", review(created.id, "retire"), 200, reason);
    assert.equal(retired.retired_by, uid("supt1"));
    assert.equal(retired.approved_by, approved.approved_by);
    assert.equal(retired.approved_at, approved.approved_at);
    assert.ok(retired.retired_at >= retired.approved_at);
    await api("supt1", "POST", review(created.id, "retire"), 409, reason, "alignment_already_retired");
    await assert.rejects(sql("supt1", retire, [created.id, uid("supt1"), reason.retire_reason]), { code: "23514" });
    const replacement = await api("supt1", "POST", target, 201, { ...proposal(set.id), note: "  Sequence update  " });
    assert.equal(replacement.note, "Sequence update");
    await admin.query("UPDATE state_standard_sets SET status = 'retired', retire_reason = 'Superseded' WHERE id = $1", [set.id]);
    await api("supt1b", "POST", review(replacement.id, "approve"), 409, undefined, "state_standard_set_not_published");
    await assert.rejects(sql("supt1b", approve, [replacement.id, uid("supt1b")]), { code: "23514" });
    await api("supt1", "POST", alignments(otherCourse), 409, proposal(set.id));
    await assert.rejects(sql("supt1", insert, [ID.d1, otherCourse, set.id, uid("supt1")]), { code: "23514" });
    await api("supt1", "POST", review(replacement.id, "retire"), 200, reason);
    await api("supt1", "POST", review(randomUUID(), "retire"), 404, reason);
    await api("supt1b", "POST", review(randomUUID(), "approve"), 404);
    const audit = await admin.query(`SELECT action, detail FROM audit_events WHERE resource_type = 'course_curriculum_alignment'
      AND resource_id = $1 ORDER BY action`, [created.id]);
    assert.deepEqual(audit.rows.map(r => r.action), ["approve", "propose", "retire"]);
    assert.ok(audit.rows.every(r => r.detail === null));
  });

  it("rejects approval before proposal and retirement before proposal or approval", async () => {
    const set = await makeSet();
    const a = await propose(set.id, otherCourse);
    const b = await propose(set.id, await makeCourse(ID.d1, ID.s1, uid("t1")));
    await api("supt1b", "POST", review(b.id, "approve"), 200);
    await admin.query("BEGIN");
    try {
      await admin.query("ALTER TABLE course_curriculum_alignments DISABLE TRIGGER course_curriculum_alignment_guard");
      await admin.query(`UPDATE course_curriculum_alignments SET proposed_at = now() + interval '1 day'
        WHERE id = $1`, [a.id]);
      await admin.query(`UPDATE course_curriculum_alignments SET approved_at = now() + interval '1 day'
        WHERE id = $1`, [b.id]);
      await admin.query("ALTER TABLE course_curriculum_alignments ENABLE TRIGGER course_curriculum_alignment_guard");
      await admin.query("COMMIT");
    } catch (error) {
      await admin.query("ROLLBACK");
      throw error;
    }
    await api("supt1b", "POST", review(a.id, "approve"), 409, undefined, "invalid_alignment_time");
    await assert.rejects(sql("supt1b", approve, [a.id, uid("supt1b")]), { code: "23514" });
    for (const id of [a.id, b.id]) {
      await api("supt1", "POST", review(id, "retire"), 409, reason, "invalid_alignment_time");
      await assert.rejects(sql("supt1", retire, [id, uid("supt1"), reason.retire_reason]), { code: "23514" });
    }
  });

  it("enforces row checks independently of the trigger and replaces supplied timestamps", async () => {
    const set = await makeSet();
    const insertWithTime = `INSERT INTO course_curriculum_alignments
      (district_id, course_id, state_standard_set_id, proposed_by, proposed_at)
      VALUES ($1,$2,$3,$4,'infinity') RETURNING proposed_at`;
    const { rows: [created] } = await sql("supt1", insertWithTime, [ID.d1, otherCourse, set.id, uid("supt1")]);
    assert.ok(created.proposed_at instanceof Date);
    const a = await propose(set.id, otherCourse);
    const approved = await admin.query(`UPDATE course_curriculum_alignments
      SET status = 'approved', approved_by = $2, approved_at = 'infinity' WHERE id = $1 RETURNING approved_at`, [a.id, uid("supt1b")]);
    assert.ok(approved.rows[0].approved_at instanceof Date);
    const retired = await admin.query(`UPDATE course_curriculum_alignments
      SET status = 'retired', retired_by = $2, retire_reason = $3, retired_at = 'infinity' WHERE id = $1 RETURNING retired_at`, [a.id, uid("supt1b"), reason.retire_reason]);
    assert.ok(retired.rows[0].retired_at instanceof Date);

    await admin.query("BEGIN");
    try {
      await admin.query(`SET LOCAL ROLE ${db.names.owner}`);
      // Rollback restores forced RLS and the trigger after the owner tests the checks in isolation.
      await admin.query("ALTER TABLE course_curriculum_alignments NO FORCE ROW LEVEL SECURITY");
      await admin.query("ALTER TABLE course_curriculum_alignments DISABLE TRIGGER course_curriculum_alignment_guard");
      for (const [fields, code] of [
        ["district_id = NULL", "23502"],
        ["course_id = NULL", "23502"],
        ["state_standard_set_id = NULL", "23502"],
        ["proposed_by = NULL", "23502"],
        ["proposed_at = NULL", "23502"],
        ["status = NULL, retired_by = NULL, retired_at = NULL, retire_reason = NULL", "23502"],
        ["status = 'unknown', retired_by = NULL, retired_at = NULL, retire_reason = NULL", "23514"],
        ["status = 'approved'", "23514"],
        ["retired_by = NULL, retired_at = NULL, retire_reason = NULL", "23514"],
        ["note = repeat('x', 501)", "23514"],
        ["status = 'approved', approved_by = NULL, approved_at = NULL, retired_by = NULL, retired_at = NULL, retire_reason = NULL", "23514"],
        ["status = 'retired', approved_by = NULL", "23514"],
        ["status = 'proposed', retired_by = NULL, retired_at = NULL, retire_reason = NULL", "23514"],
        ["retired_by = NULL", "23514"],
        ["retired_at = NULL", "23514"],
        ["retire_reason = NULL", "23514"],
        ["retire_reason = ' '", "23514"],
        ["retire_reason = repeat('x', 501)", "23514"],
        ["status = 'approved', retired_at = NULL, retire_reason = NULL", "23514"],
        ["status = 'approved', retired_by = NULL, retire_reason = NULL", "23514"],
        ["status = 'approved', retired_by = NULL, retired_at = NULL", "23514"],
      ]) {
        await admin.query("SAVEPOINT invalid_alignment");
        await assert.rejects(admin.query(`UPDATE course_curriculum_alignments SET ${fields} WHERE id = $1`, [a.id]), { code }, fields);
        await admin.query("ROLLBACK TO invalid_alignment");
      }
    } finally {
      await admin.query("ROLLBACK");
    }
  });

  it("returns the specific API conflict after a concurrent retirement commits", async () => {
    const set = await makeSet();
    const alignment = await propose(set.id);
    for (const [change, params, path, body, error] of [
      [retire, [alignment.id, uid("supt1"), reason.retire_reason],
        review(alignment.id, "retire"), reason, "alignment_already_retired"],
      ["UPDATE state_standard_sets SET status = 'retired', retire_reason = 'Replaced' WHERE id = $1",
        [set.id], alignments(otherCourse), proposal(set.id), "state_standard_set_not_published"],
    ]) {
      await admin.query("BEGIN");
      let request;
      try {
        await admin.query(change, params);
        request = client(server.base, sessions.supt1b)("POST", path, body);
        const deadline = Date.now() + 5000;
        let blocked = false;
        while (!blocked && Date.now() < deadline) {
          const state = await admin.query(`SELECT EXISTS (
            SELECT FROM pg_stat_activity WHERE usename = $1
              AND $2 = ANY(pg_blocking_pids(pid))) AS blocked`, [db.names.app, admin.processID]);
          blocked = state.rows[0].blocked;
          if (!blocked) await setTimeout(20);
        }
        assert.ok(blocked, `request should wait for the pending retirement at ${path}`);
        await admin.query("COMMIT");
        const reply = await request;
        assert.equal(reply.status, 409);
        assert.equal(reply.body.error, error);
      } finally {
        await admin.query("ROLLBACK");
        await request;
      }
    }
  });

  it("serializes proposals with concurrent state set retirement", async () => {
    const set = await makeSet();
    await admin.query("BEGIN");
    try {
      await admin.query("UPDATE state_standard_sets SET status = 'retired', retire_reason = 'Replaced' WHERE id = $1", [set.id]);
      await assert.rejects(sql("supt1", insert, [ID.d1, course, set.id, uid("supt1")]), { code: "55P03" });
      await admin.query("COMMIT");
    } catch (error) {
      await admin.query("ROLLBACK");
      throw error;
    }
    await assert.rejects(sql("supt1", insert, [ID.d1, course, set.id, uid("supt1")]), { code: "23514" });
  });

  it("counts distinct taught content through approved mappings and only approved, published targets", async () => {
    const target = await makeSet({ codes: ["A", "B", "C", "D", "E", "F", "G"] });
    const pending = await makeSet();
    const retiredAlignmentSet = await makeSet();
    const retiredSet = await makeSet();
    const alignment = await propose(target.id);
    await api("supt1b", "POST", review(alignment.id, "approve"), 200);
    await propose(pending.id);
    const retired = await propose(retiredAlignmentSet.id);
    await api("supt1b", "POST", review(retired.id, "approve"), 200);
    await api("supt1", "POST", review(retired.id, "retire"), 200, reason);
    const obsolete = await propose(retiredSet.id);
    await api("supt1b", "POST", review(obsolete.id, "approve"), 200);
    await admin.query("UPDATE state_standard_sets SET status = 'retired', retire_reason = 'Superseded' WHERE id = $1", [retiredSet.id]);

    const districtTags = {};
    for (const [tag, code, status] of [
      ["a1", "A", "approved"], ["a2", "A", "approved"], ["b", "B", "proposed"],
      ["c", "C", "retired"], ["d", "D", "approved"], ["e", "E", "approved"], ["f", "F", "approved"], ["g", "G", "approved"]
    ]) {
      const { rows: [standard] } = await admin.query(`INSERT INTO learning_standards
        (district_id,framework,code,subject,grade_level,description) VALUES ($1,'Local',$2,'Math','3','Fractions') RETURNING id`,
      [ID.d1, tag]);
      districtTags[tag] = standard.id;
      const { rows: [mapping] } = await admin.query(`INSERT INTO standard_mappings
        (district_id,learning_standard_id,state_standard_id,relation,proposed_by) VALUES ($1,$2,$3,'partial',$4) RETURNING id`,
      [ID.d1, standard.id, target.standards[code], uid("supt1")]);
      if (status === "approved") await admin.query("UPDATE standard_mappings SET status = 'approved', approved_by = $2 WHERE id = $1", [mapping.id, uid("supt1b")]);
      if (status === "retired") await admin.query("UPDATE standard_mappings SET status = 'retired', retire_reason = 'Replaced' WHERE id = $1", [mapping.id]);
    }

    for (const [targetCourse, teacher, entries] of [
      [course, "t1", [
        ["published", "published", ["a1", "a2", "b", "c"]],
        ["draft", "draft", ["d"]],
        ["published", "closed", ["f", "g"]]
      ]],
      [otherCourse, "tp", [["published", "published", ["e"]]]]
    ]) {
      const { rows: [unit] } = await admin.query(`INSERT INTO course_units(district_id,course_id,seq,title)
        VALUES ($1,$2,1,'Unit') RETURNING id`, [ID.d1, targetCourse]);
      for (const [index, [lessonStatus, assignmentStatus, tags]] of entries.entries()) {
        const { rows: [lesson] } = await admin.query(`INSERT INTO lessons
          (district_id,course_id,unit_id,seq,title,objective,content,status,created_by)
          VALUES ($1,$2,$3,$4,'Lesson','Objective','Content',$5,$6) RETURNING id`,
        [ID.d1, targetCourse, unit.id, index + 1, lessonStatus, uid(teacher)]);
        const { rows: [assignment] } = await admin.query(`INSERT INTO assignments
          (district_id,course_id,school_id,created_by,title,status)
          VALUES ($1,$2,$3,$4,'Assignment',$5) RETURNING id`, [ID.d1, targetCourse, ID.s1, uid(teacher), assignmentStatus]);
        for (const tag of tags) {
          if (tag !== "f") await admin.query("INSERT INTO lesson_standards(lesson_id,standard_id,district_id) VALUES ($1,$2,$3)", [lesson.id, districtTags[tag], ID.d1]);
          if (tag !== "g") await admin.query("INSERT INTO assignment_standards(assignment_id,standard_id,district_id) VALUES ($1,$2,$3)", [assignment.id, districtTags[tag], ID.d1]);
        }
      }
    }
    const report = await api("t1", "GET", coverage(course), 200);
    assert.equal(report.course_id, course);
    assert.equal(report.sets.length, 1);
    const [result] = report.sets;
    assert.equal(result.alignment_id, alignment.id);
    assert.equal(result.state_standard_set_id, target.id);
    assert.deepEqual(result.totals, { standards: 7, covered: 3, gaps: 4 });
    assert.deepEqual(result.standards.map(s => [s.code, s.covered, s.lesson_count, s.assignment_count]), [
      ["A", true, 1, 1], ["B", false, 0, 0], ["C", false, 0, 0], ["D", false, 0, 0],
      ["E", false, 0, 0], ["F", true, 0, 1], ["G", true, 1, 0]
    ]);
    assert.deepEqual(await api("supt1", "GET", coverage(course), 200), report);
  });

  it("validates UUIDs, checks CSRF and isolates read and write limits by account", async () => {
    const path = alignments(course);
    assert.equal((await fetch(`${server.base}${path}`)).status, 401);
    await api("supt1b", "GET", alignments("bad"), 400);
    await api("supt1b", "POST", review("bad", "approve"), 400);
    const csrf = await client(server.base, { ...sessions.supt1, csrf: "" })("POST", path, proposal(randomUUID()));
    assert.equal(csrf.status, 403);
    for (let i = 0; i < 60; i++) await api("limited", "GET", path, 200);
    await api("limited", "GET", coverage(course), 429);
    await api("control", "GET", coverage(course), 200);
    for (let i = 0; i < 30; i++) await api("limited", "POST", path, 404, proposal(randomUUID()));
    await api("limited", "POST", path, 429, proposal(randomUUID()));
    await api("control", "POST", path, 404, proposal(randomUUID()));
  });
});
