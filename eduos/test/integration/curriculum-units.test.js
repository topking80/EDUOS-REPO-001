import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const learning = "/api/learning";
const units = id => `${learning}/courses/${id}/curriculum-units`;
const unit = (id, action) => `${learning}/curriculum-units/${id}${action ? `/${action}` : ""}`;
const draft = { title: "Fractions", summary: "Parts of a whole", body: "Week 1: halves and quarters." };
const insert = `INSERT INTO curriculum_units (district_id, course_id, lineage_id, version, title, body, authored_by)
  VALUES ($1,$2,$3,1,'Unit','Body',$4)`;
const guard = "eduos_curriculum_unit_guard()";

describe("LRN-04 curriculum units", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, course, foreignCourse, publicExecuteBeforeGrants;
  const sessions = {};
  const extra = {
    chief: [randomUUID(), "d1", null, "chief_of_staff"],
    volunteer: [randomUUID(), "d1", "s1", "volunteer"],
    foreignTeacher: [randomUUID(), "d2", "sd2", "teacher"],
    otherSchoolTeacher: [randomUUID(), "d1", "s2", "teacher"]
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
    const privilege = await admin.query("SELECT has_function_privilege('public', $1, 'EXECUTE') AS allowed", [guard]);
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
        VALUES ($1,$2,$3,$4,true,'active')`, [user, ID[district], ID[school] ?? null, role]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const actor of ["supt1", "supt1b", "supt2", "t1", "tp", "p1", "p2", "vp1", "pa", "pu", "chief", "volunteer", "foreignTeacher", "otherSchoolTeacher"]) {
      sessions[actor] = await login(server.base, idp, actor, { email_verified: true, email: USERS[actor]?.[2] ?? `${actor}@d1.test` });
      assert.equal(sessions[actor].status, 303);
    }
    course = await makeCourse(ID.d1, ID.s1, uid("t1"));
    foreignCourse = await makeCourse(ID.d2, ID.sd2, uid("supt2"));
  });

  after(async () => {
    await runtime?.end();
    await admin?.end();
    await server?.stop();
    await idp?.close();
    await db?.drop();
  });

  async function makeSet(codes) {
    const { rows: [set] } = await admin.query(`INSERT INTO state_standard_sets
      (district_id,state_code,subject,title,version,adopted_on,created_by)
      VALUES ($1,'CA','Math','State mathematics',$2,'2025-01-01',$3) RETURNING id`, [ID.d1, randomUUID(), uid("supt1")]);
    const { rows: standards } = await admin.query(`INSERT INTO state_standards (district_id,set_id,code,grade_level,description)
      SELECT $1,$2,code,'3','Explain fractions.' FROM unnest($3::text[]) AS code RETURNING id,code`, [ID.d1, set.id, codes]);
    await admin.query("UPDATE state_standard_sets SET status = 'published' WHERE id = $1", [set.id]);
    return { id: set.id, standards: Object.fromEntries(standards.map(({ code, id }) => [code, id])) };
  }

  async function makeCourse(district, school, teacher) {
    const { rows: [row] } = await admin.query(`INSERT INTO courses(district_id,school_id,teacher_user_id,title,subject,grade_level)
      VALUES ($1,$2,$3,'Course','Math','3') RETURNING id`, [district, school, teacher]);
    return row.id;
  }

  async function api(actor, method, path, status, body, error) {
    const reply = await client(server.base, sessions[actor])(method, path, body);
    assert.equal(reply.status, status, `${actor} ${method} ${path}: ${JSON.stringify(reply.body)}`);
    if (error) assert.equal(reply.body.error, error);
    return reply.body.data;
  }

  async function sql(actor, statement, params = []) {
    const [district, school, role] = extra[actor]?.slice(1) ?? USERS[actor][3][0];
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true),
        set_config('app.role',$3,true), set_config('app.school_id',$4,true)`,
      [ID[district], uid(actor), role, ID[school] ?? ""]);
      return await runtime.query(statement, params);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  const visible = async (actor, id) => (await sql(actor, "SELECT id FROM curriculum_units WHERE id = $1", [id])).rowCount;

  it("revokes PUBLIC execution of the guard before and after runtime grants", async () => {
    assert.equal(publicExecuteBeforeGrants, false);
    const { rows: [after] } = await admin.query("SELECT has_function_privilege('public', $1, 'EXECUTE') AS allowed", [guard]);
    assert.equal(after.allowed, false);
  });

  it("authors, returns, publishes independently and supersedes the published version", async () => {
    const created = await api("t1", "POST", units(course), 201, draft);
    assert.equal(created.status, "draft");
    assert.equal(created.version, 1);
    assert.equal(created.authored_by, uid("t1"));
    const edited = await api("t1", "PATCH", unit(created.id), 200, { title: "Fractions and decimals" });
    assert.equal(edited.title, "Fractions and decimals");

    // Only the author edits a draft, in the API and under the runtime role.
    await api("supt1b", "PATCH", unit(created.id), 403, { title: "Taken over" });
    await assert.rejects(sql("supt1b", "UPDATE curriculum_units SET title = 'Taken over' WHERE id = $1", [created.id]), { code: "23514" });

    assert.equal((await api("t1", "POST", unit(created.id, "submit"), 200, {})).status, "submitted");
    await api("t1", "PATCH", unit(created.id), 409, { body: "Changed after submit" });
    await assert.rejects(sql("t1", "UPDATE curriculum_units SET body = 'Changed' WHERE id = $1", [created.id]), { code: "23514" });
    await assert.rejects(sql("supt1b", "UPDATE curriculum_units SET body = 'Changed' WHERE id = $1", [created.id]), { code: "23514" });

    const returned = await api("supt1b", "POST", unit(created.id, "return"), 200, { return_reason: "Add an assessment" });
    assert.equal(returned.status, "draft");
    assert.equal(returned.return_reason, "Add an assessment");
    await api("t1", "PATCH", unit(created.id), 200, { body: "Week 1: halves. Week 2: quiz." });
    const resubmitted = await api("t1", "POST", unit(created.id, "submit"), 200, {});
    assert.equal(resubmitted.return_reason ?? null, null);

    await api("t1", "POST", unit(created.id, "publish"), 403);
    const v1 = await api("supt1b", "POST", unit(created.id, "publish"), 200, {});
    assert.equal(v1.status, "published");
    assert.equal(v1.published_by, uid("supt1b"));
    assert.equal(v1.body, "Week 1: halves. Week 2: quiz.");
    await assert.rejects(sql("supt1b", "UPDATE curriculum_units SET title = 'Live edit' WHERE id = $1", [v1.id]), { code: "23514" });

    const v2 = await api("supt1", "POST", unit(v1.id, "versions"), 201, {});
    assert.deepEqual([v2.version, v2.supersedes_id, v2.status, v2.title, v2.authored_by],
      [2, v1.id, "draft", v1.title, uid("supt1")]);
    await api("supt1", "POST", unit(v1.id, "versions"), 409, {}, "open_version_exists");
    await api("supt1", "POST", unit(v2.id, "submit"), 200, {});
    await api("supt1", "POST", unit(v2.id, "publish"), 403, {}, "independent_publisher_required");
    await assert.rejects(sql("supt1", `UPDATE curriculum_units SET status = 'published', published_by = $2
      WHERE id = $1`, [v2.id, uid("supt1")]), { code: "23514" });
    assert.equal((await api("supt1b", "POST", unit(v2.id, "publish"), 200, {})).status, "published");

    const old = await api("t1", "GET", unit(v1.id), 200);
    assert.deepEqual([old.status, old.retire_reason, old.retired_by], ["retired", "Superseded by version 2", uid("supt1b")]);
    assert.equal(old.published_by, uid("supt1b"));
    const listed = await api("t1", "GET", units(course), 200);
    assert.deepEqual(listed.map(u => [u.id, u.status]).sort(), [[v1.id, "retired"], [v2.id, "published"]].sort());

    await api("supt1", "POST", unit(v2.id, "retire"), 400, {});
    const retired = await api("supt1", "POST", unit(v2.id, "retire"), 200, { retire_reason: "Course redesigned" });
    assert.equal(retired.retired_by, uid("supt1"));
    await api("supt1", "POST", unit(randomUUID(), "publish"), 404, {});
  });

  it("lets the school's principal review, while only the district publishes or retires", async () => {
    const created = await api("t1", "POST", units(course), 201, draft);
    await api("t1", "POST", unit(created.id, "submit"), 200, {});
    await api("p2", "POST", unit(created.id, "school-review"), 404, {});
    await api("t1", "POST", unit(created.id, "school-review"), 403, {});
    // Principals only: a vice principal can read the course but cannot review.
    const vp = await client(server.base, sessions.vp1)("POST", unit(created.id, "school-review"), {});
    assert.ok([403, 404].includes(vp.status), `vp1 school review: ${vp.status}`);
    // An author can't forge a review or a send-back in someone else's name.
    await assert.rejects(sql("t1", "UPDATE curriculum_units SET school_reviewed_by = $2 WHERE id = $1", [created.id, uid("p1")]), { code: "23514" });
    await assert.rejects(sql("t1", `UPDATE curriculum_units SET status = 'draft', returned_by = $2, return_reason = 'x' WHERE id = $1`,
      [created.id, uid("p1")]), { code: "23514" });
    await api("p1", "POST", unit(created.id, "return"), 200, { return_reason: "Add the rubric" });
    await api("t1", "POST", unit(created.id, "submit"), 200, {});
    const reviewed = await api("p1", "POST", unit(created.id, "school-review"), 200, {});
    assert.equal(reviewed.school_reviewed_by, uid("p1"));
    assert.ok(reviewed.school_reviewed_at);
    await api("p1", "POST", unit(created.id, "school-review"), 409, {}, "already_school_reviewed");
    await api("p1", "POST", unit(created.id, "publish"), 403, {});
    await api("p1", "POST", unit(created.id, "retire"), 403, { retire_reason: "Not the school's call" });
    await assert.rejects(sql("p1", `UPDATE curriculum_units SET status = 'published', published_by = $2 WHERE id = $1`,
      [created.id, uid("p1")]), { code: "42501" });
    const published = await api("supt1", "POST", unit(created.id, "publish"), 200, {});
    assert.equal(published.published_by, uid("supt1"));
    assert.equal(published.school_reviewed_by, uid("p1"));
    const own = await api("p1", "POST", units(course), 201, { ...draft, title: "Principal's unit" });
    await api("p1", "POST", unit(own.id, "submit"), 200, {});
    await api("p1", "POST", unit(own.id, "school-review"), 403, {}, "independent_reviewer_required");
    // The district can publish without a school review.
    assert.equal((await api("supt1", "POST", unit(own.id, "publish"), 200, {})).status, "published");
  });

  it("tags drafts with standards from the course's approved sets and carries them to new versions", async () => {
    const set = await makeSet(["A", "B"]);
    const other = await makeSet(["Z"]);
    const { rows: [alignment] } = await admin.query(`INSERT INTO course_curriculum_alignments
      (district_id, course_id, state_standard_set_id, proposed_by) VALUES ($1,$2,$3,$4) RETURNING id`,
    [ID.d1, course, set.id, uid("supt1")]);
    await admin.query("UPDATE course_curriculum_alignments SET status = 'approved', approved_by = $2 WHERE id = $1",
      [alignment.id, uid("supt1b")]);
    const created = await api("t1", "POST", units(course), 201, draft);
    const tags = unit(created.id, "standards");
    await api("t1", "PUT", tags, 409, { state_standard_ids: [other.standards.Z] }, "curriculum_unit_conflict");
    await api("supt1", "PUT", tags, 403, { state_standard_ids: [set.standards.A] }, "author_only");
    let tagged = await api("t1", "PUT", tags, 200, { state_standard_ids: [set.standards.A, set.standards.B] });
    assert.deepEqual(tagged.standards.map(s => s.code), ["A", "B"]);
    tagged = await api("t1", "PUT", tags, 200, { state_standard_ids: [set.standards.B] });
    assert.deepEqual(tagged.standards.map(s => s.code), ["B"]);
    await api("t1", "POST", unit(created.id, "submit"), 200, {});
    await api("t1", "PUT", tags, 409, { state_standard_ids: [] });
    assert.equal((await sql("t1", "DELETE FROM curriculum_unit_standards WHERE unit_id = $1", [created.id])).rowCount, 0);
    await assert.rejects(admin.query("DELETE FROM curriculum_unit_standards WHERE unit_id = $1", [created.id]), { code: "23514" });
    await assert.rejects(sql("t1", `INSERT INTO curriculum_unit_standards (district_id, unit_id, state_standard_id)
      VALUES ($1,$2,$3)`, [ID.d1, created.id, set.standards.A]), { code: "23514" });
    await api("supt1", "POST", unit(created.id, "publish"), 200, {});
    for (const actor of ["pa", "pu", "chief", "volunteer", "tp", "supt2"]) {
      assert.equal((await sql(actor, "SELECT 1 FROM curriculum_unit_standards WHERE unit_id = $1", [created.id])).rowCount, 0);
    }
    const v2 = await api("t1", "POST", unit(created.id, "versions"), 201, {});
    assert.deepEqual((await api("t1", "GET", unit(v2.id), 200)).standards.map(s => s.code), ["B"]);
  });

  it("takes a syllabus or outline unless the district asks for full units", async () => {
    const syllabus = await api("t1", "POST", units(course), 201, { ...draft, title: "Course syllabus", kind: "syllabus" });
    assert.equal(syllabus.kind, "syllabus");
    assert.equal((await api("t1", "POST", units(course), 201, draft)).kind, "unit");
    assert.equal((await api("t1", "GET", "/api/learning/curriculum-settings", 200)).full_units_required, false);
    await api("t1", "PUT", "/api/learning/curriculum-settings", 403, { full_units_required: true });
    await api("p1", "PUT", "/api/learning/curriculum-settings", 403, { full_units_required: true });
    await api("pa", "GET", "/api/learning/curriculum-settings", 403);
    assert.equal((await api("supt1", "PUT", "/api/learning/curriculum-settings", 200, { full_units_required: true })).full_units_required, true);
    try {
      await api("t1", "POST", units(course), 409, { ...draft, kind: "outline" }, "full_units_required");
      await assert.rejects(sql("t1", `INSERT INTO curriculum_units (district_id, course_id, version, title, body, authored_by, kind)
        VALUES ($1,$2,1,'Outline','Body',$3,'outline')`, [ID.d1, course, uid("t1")]), { code: "23514" });
      assert.equal((await api("t1", "POST", units(course), 201, draft)).kind, "unit");
      // Another district keeps its own setting.
      assert.equal((await api("supt2", "GET", "/api/learning/curriculum-settings", 200)).full_units_required, false);
      await assert.rejects(sql("t1", "UPDATE curriculum_units SET kind = 'unit' WHERE id = $1", [syllabus.id]), { code: "42501" });
    } finally {
      await api("supt1", "PUT", "/api/learning/curriculum-settings", 200, { full_units_required: false });
    }
  });

  it("keeps units inside their course managers, curriculum leads and district", async () => {
    const created = await api("t1", "POST", units(course), 201, draft);
    const foreign = await api("supt2", "POST", units(foreignCourse), 201, draft);
    for (const actor of ["pa", "pu", "chief", "volunteer"]) {
      await api(actor, "GET", units(course), 403);
      await api(actor, "GET", unit(created.id), 403);
      await api(actor, "POST", units(course), 403, draft);
      assert.equal(await visible(actor, created.id), 0);
    }
    for (const actor of ["tp", "p2", "supt2"]) {
      await api(actor, "GET", units(course), 404);
      await api(actor, "GET", unit(created.id), 404);
      await api(actor, "POST", units(course), 404, draft);
      assert.equal(await visible(actor, created.id), 0);
      assert.equal((await sql(actor, "UPDATE curriculum_units SET title = 'x' WHERE id = $1", [created.id])).rowCount, 0);
    }
    await assert.rejects(sql("tp", insert, [ID.d1, course, randomUUID(), uid("tp")]), { code: "42501" });
    await api("supt1", "POST", units(foreignCourse), 404, draft);
    await api("supt1", "GET", unit(foreign.id), 404);
    assert.equal(await visible("supt1", foreign.id), 0);
    await assert.rejects(sql("supt1", insert, [ID.d2, foreignCourse, randomUUID(), uid("supt1")]), { code: "42501" });
    // A forged author is refused even for a course the caller manages.
    await assert.rejects(sql("t1", insert, [ID.d1, course, randomUUID(), uid("supt1")]), { code: "42501" });
    assert.deepEqual((await api("supt1", "GET", units(course), 200)).map(u => u.id).includes(created.id), true);
  });

  it("retains units, needs CSRF and validates ids", async () => {
    const created = await api("t1", "POST", units(course), 201, draft);
    await assert.rejects(sql("supt1", "DELETE FROM curriculum_units WHERE id = $1", [created.id]), { code: "42501" });
    await assert.rejects(admin.query("DELETE FROM curriculum_units WHERE id = $1", [created.id]), { code: "23514" });
    await assert.rejects(sql("t1", "UPDATE curriculum_units SET course_id = $2 WHERE id = $1", [created.id, course]), { code: "42501" });
    const csrf = await client(server.base, { ...sessions.t1, csrf: "" })("POST", units(course), draft);
    assert.equal(csrf.status, 403);
    assert.equal((await fetch(`${server.base}${units(course)}`)).status, 401);
    await api("t1", "GET", unit("bad"), 400);
  });

  it("hands off a reviewed lesson once under the ordinary course and review policies", async () => {
    const own = await makeCourse(ID.d1, ID.s1, uid("tp"));
    const path = units(own) + "/from-lesson";
    const lesson = { title: " Parts ", subject: "Math", grade: "3", minutes: "45", standard: "Fractions",
      objective: " Compare ", plan: "Model", student: "Draw", exit: "Explain", key: "Private rubric",
      activity: "fractions", activityChoice: "thirds", practice: null, storyboard: [],
      sources: [{ title: "Atlas", org: "Library", rights: "Link only", note: "Page 5", url: "https://example.org/" }] };
    const input = { confirm: true, lesson };
    for (const patch of [{ confirm: undefined }, { confirm: false }, { authored_by: uid("t1") },
      { lesson: { ...lesson, district_id: ID.d2 } }, { status: "published" }]) {
      await api("tp", "POST", path, 400, { ...input, ...patch });
    }
    assert.equal((await client(server.base, { ...sessions.tp, csrf: "" })("POST", path, input)).status, 403);
    for (const actor of ["pu", "pa"]) await api(actor, "POST", path, 403, input);
    for (const actor of ["t1", "p2", "supt2"]) await api(actor, "POST", path, 404, input);
    for (const id of [foreignCourse, await makeCourse(ID.d1, ID.s2, uid("p2"))]) {
      await api("tp", "POST", units(id) + "/from-lesson", 404, input);
    }
    await api("supt1b", "PUT", "/api/learning/curriculum-settings", 200, { full_units_required: true });
    try {
      await api("tp", "POST", path, 409, { ...input, kind: "outline" }, "full_units_required");
    } finally {
      await api("supt1b", "PUT", "/api/learning/curriculum-settings", 200, { full_units_required: false });
    }
    const post = () => client(server.base, sessions.tp)("POST", path, input);
    const [saved, repeat] = (await Promise.all([post(), post()])).sort((a, b) => a.status - b.status);
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.equal(repeat.status, 409);
    assert.equal(repeat.body.error, "lesson_already_handed_off");
    const u = saved.body.data;
    assert.deepEqual([u.authored_by, u.status, u.kind, u.title, u.summary], [uid("tp"), "draft", "unit", "Parts", "Compare"]);
    assert.match(u.body, /Teacher answer key or rubric \(teacher only\)\nPrivate rubric/);
    assert.match(u.body, /Atlas · Library · Link only · Page 5\nhttps:\/\/example.org/);
    assert.deepEqual(u.omitted, ["interactive fraction model"]);
    await api("pu", "GET", unit(u.id), 403);
    assert.match(u.revision, /^\d+$/);
    const updatePath = unit(u.id, "from-lesson");
    const reviewed = { ...input, kind: "unit", lesson: { ...lesson, title: "Equal parts", student: "Draw equal parts" }, revision: u.revision };
    for (const actor of ["p1", "supt1b", "pu", "pa"]) await api(actor, "PATCH", updatePath, 403, reviewed);
    for (const actor of ["t1", "foreignTeacher", "otherSchoolTeacher"]) {
      const result = await client(server.base, sessions[actor])("PATCH", updatePath, reviewed);
      assert.ok([403, 404].includes(result.status), JSON.stringify(result.body));
    }
    assert.equal((await client(server.base, { ...sessions.tp, csrf: "" })("PATCH", updatePath, reviewed)).status, 403);
    await api("tp", "PATCH", updatePath, 400, { ...reviewed, confirm: false });
    await api("tp", "PATCH", updatePath, 409, { ...reviewed, kind: "outline" }, "curriculum_unit_kind_changed");
    const write = () => client(server.base, sessions.tp)("PATCH", updatePath, reviewed);
    const [updated, stale] = (await Promise.all([write(), write()])).sort((a, b) => a.status - b.status);
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, "stale_curriculum_unit");
    const revised = updated.body.data;
    assert.deepEqual([revised.id, revised.course_id, revised.kind, revised.title, revised.status], [u.id, own, "unit", "Equal parts", "draft"]);
    assert.notEqual(revised.revision, u.revision);
    assert.match(revised.body, /Draw equal parts/);
    assert.match(revised.body, /Private rubric/);
    assert.deepEqual(revised.omitted, u.omitted);
    assert.equal((await api("tp", "PATCH", unit(u.id), 200, { title: "Edited in Curriculum" })).title, "Edited in Curriculum");
    await api("tp", "PATCH", updatePath, 409, { ...reviewed, revision: revised.revision }, "stale_curriculum_unit");
    assert.equal((await api("tp", "GET", unit(u.id), 200)).title, "Edited in Curriculum");
    await api("tp", "POST", unit(u.id, "submit"), 200, {});
    await api("tp", "POST", path, 409, { confirm: true, kind: "unit", lesson: reviewed.lesson }, "lesson_already_handed_off");
    await api("tp", "PATCH", unit(u.id), 409, { title: "Stale edit" }, "curriculum_unit_not_draft");
    await api("tp", "PATCH", updatePath, 409, { ...reviewed, revision: revised.revision }, "curriculum_unit_not_draft");
    await api("p1", "POST", unit(u.id, "school-review"), 200, {});
    assert.equal((await api("supt1b", "POST", unit(u.id, "publish"), 200, {})).status, "published");
    for (const actor of ["pu", "pa"]) {
      await api(actor, "GET", unit(u.id), 403);
      assert.equal(await visible(actor, u.id), 0);
    }
    for (const actor of ["p1", "supt1b"]) {
      assert.equal((await api(actor, "POST", path, 201, input)).authored_by, uid(actor));
    }
  });
});
