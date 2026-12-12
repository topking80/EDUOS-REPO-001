import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const bank = "/api/assessment-bank/items";
const review = (id, action) => `${bank}/${id}/${action}`;
const copy = id => `/api/assignments/${id}/quiz-items/from-bank`;
const item = { subject: "Math", grade_level: "3", kind: "mc", prompt: "Choose the half.",
  choices: ["1/2", "1/3"], answer_key: { index: 0 } };
const reason = { retire_reason: "Superseded" };
const insert = `INSERT INTO assessment_bank_items
  (district_id,subject,grade_level,kind,prompt,answer_key,authored_by) VALUES ($1,'Math','3','short','Explain.','{"accepted":["Example"]}',$2)`;
const approve = "UPDATE assessment_bank_items SET status='approved', approved_by=$2 WHERE id=$1";
const retire = "UPDATE assessment_bank_items SET status='retired', retired_by=$2, retire_reason=$3 WHERE id=$1";
const denied = ["pa", "pu", "chief", "volunteer"];

describe("LRN-05 assessment item bank", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, course, otherCourse, standard, foreignStandard;
  const sessions = {};
  const extra = {
    chief: [randomUUID(), "d1", null, "chief_of_staff"],
    volunteer: [randomUUID(), "d1", "s1", "volunteer"],
    inactive: [randomUUID(), "d1", "s1", "teacher"],
    otherStaff: [randomUUID(), "d1", "s1", "librarian"],
    unscopedTeacher: [randomUUID(), "d1", null, "teacher"],
    limited: [randomUUID(), "d1", "s1", "teacher"],
    control: [randomUUID(), "d1", "s1", "teacher"]
  };
  const uid = actor => extra[actor]?.[0] ?? USERS[actor][0];

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migration = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl, MIGRATE_APPLY_GRANTS: "true" });
    assert.equal(migration.code, 0, migration.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    runtime = new pg.Client(db.appUrl);
    await Promise.all([admin.connect(), runtime.connect()]);
    for (const [name, [user, district, school, role]] of Object.entries(extra)) {
      await admin.query(`INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email)
        VALUES ($1,$2,$3,$3,$4)`, [user, idp.issuer, name, `${name}@d1.test`]);
      await admin.query(`INSERT INTO memberships(user_id,district_id,school_id,role,is_default,status)
        VALUES ($1,$2,$3,$4,true,$5)`, [user, ID[district], ID[school] ?? null, role, name === "inactive" ? "disabled" : "active"]);
    }
    for (const [district, teacher] of [[ID.d1, uid("t1")], [ID.d1, uid("tp")]]) {
      const result = await admin.query(`INSERT INTO courses(district_id,school_id,teacher_user_id,title,subject,grade_level)
        VALUES ($1,$2,$3,'Course','Math','3') RETURNING id`, [district, ID.s1, teacher]);
      if (teacher === uid("t1")) course = result.rows[0].id;
      else otherCourse = result.rows[0].id;
    }
    await admin.query("INSERT INTO course_enrollments(district_id,course_id,student_id) VALUES ($1,$2,$3)", [ID.d1, course, ID.alice]);
    [standard, foreignStandard] = (await admin.query(`INSERT INTO learning_standards
      (district_id,framework,code,subject,grade_level,description)
      VALUES ($1,'Test','A','Math','3','Fractions'),($2,'Test','A','Math','3','Fractions') RETURNING id`,
    [ID.d1, ID.d2])).rows.map(row => row.id);

    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const actor of ["supt1", "supt1b", "supt2", "t1", "tp", "p1", "p2", "vp1", ...denied, "limited", "control"]) {
      sessions[actor] = await login(server.base, idp, actor, { email_verified: true, email: USERS[actor]?.[2] ?? `${actor}@d1.test` });
      assert.equal(sessions[actor].status, 303);
    }
  });

  after(async () => {
    await runtime?.end();
    await admin?.end();
    await server?.stop();
    await idp?.close();
    await db?.drop();
  });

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
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true),
        set_config('app.role',$3,true), set_config('app.school_id',$4,true)`,
      [ID[district], uid(actor), settings.role ?? role, settings.school ?? ID[school] ?? ""]);
      return await runtime.query(statement, params);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  const create = (actor = "t1", input = item) => api(actor, "POST", bank, 201, input);
  const list = (actor, query = "") => api(actor, "GET", bank + query, 200);

  it("uses forced row security and grants only lifecycle updates to the runtime role", async () => {
    const { rows: [access] } = await runtime.query(`SELECT relrowsecurity, relforcerowsecurity,
      has_table_privilege('assessment_bank_items','DELETE') AS can_delete,
      has_column_privilege('assessment_bank_items','prompt','UPDATE') AS can_edit,
      has_column_privilege('assessment_bank_items','approved_at','UPDATE') AS can_set_time,
      has_column_privilege('assessment_bank_items','status','UPDATE') AS can_transition
      FROM pg_class WHERE oid = 'assessment_bank_items'::regclass`);
    assert.deepEqual(access, { relrowsecurity: true, relforcerowsecurity: true,
      can_delete: false, can_edit: false, can_set_time: false, can_transition: true });
    const chiefPolicy = await sql("chief", `SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'assessment_bank_items'
        AND policyname = 'no_chief_of_staff' AND permissive = 'RESTRICTIVE' AND cmd = 'ALL'`);
    assert.equal(chiefPolicy.rowCount, 1);
  });

  it("authors, filters, independently approves and retires immutable items", async () => {
    const draft = await create("t1", { ...item, standard_id: standard });
    assert.equal(draft.authored_by, uid("t1"));
    assert.equal(draft.status, "draft");
    assert.equal(draft.points, 1);
    assert.ok(!("approved_at" in draft) && !("retire_reason" in draft));
    assert.ok((await list("t1", "?status=draft")).some(row => row.id === draft.id));
    assert.ok(!(await list("tp", "?status=draft")).some(row => row.id === draft.id));
    assert.ok(!(await list("t1")).some(row => row.id === draft.id));
    assert.ok((await list("supt1", "?status=draft")).some(row => row.id === draft.id));
    const managerDraft = await create("supt1");
    await api("supt1", "POST", review(managerDraft.id, "approve"), 403, {}, "independent_approver_required");
    await assert.rejects(sql("supt1", approve, [managerDraft.id, uid("supt1")]), { code: "23514" });
    await api("t1", "POST", review(draft.id, "approve"), 403, {});
    await api("supt2", "POST", review(draft.id, "approve"), 404, {});
    const approved = await api("supt1", "POST", review(draft.id, "approve"), 200, {});
    assert.equal(approved.approved_by, uid("supt1"));
    assert.ok(approved.approved_at >= approved.authored_at);
    for (const actor of ["tp", "p2", "vp1"]) {
      const rows = await list(actor, `?subject=Math&grade_level=3&standard_id=${standard}`);
      assert.ok(rows.some(row => row.id === draft.id && row.answer_key.index === 0));
    }
    for (const query of ["?subject=Science", "?grade_level=4", `?standard_id=${foreignStandard}`]) {
      assert.ok(!(await list("tp", query)).some(row => row.id === draft.id));
    }
    assert.ok(!(await list("supt2")).some(row => row.id === draft.id));
    assert.equal((await sql("tp", "SELECT id FROM assessment_bank_items WHERE id=$1", [draft.id])).rowCount, 1);
    assert.equal((await sql("tp", "SELECT id FROM assessment_bank_items WHERE id=$1", [managerDraft.id])).rowCount, 0);
    await assert.rejects(sql("supt1", "UPDATE assessment_bank_items SET prompt='Changed' WHERE id=$1", [draft.id]), { code: "42501" });
    await assert.rejects(admin.query("UPDATE assessment_bank_items SET prompt='Changed' WHERE id=$1", [draft.id]), { code: "23514" });
    await assert.rejects(admin.query("UPDATE assessment_bank_items SET prompt='Changed' WHERE id=$1", [managerDraft.id]), { code: "23514" });
    await api("supt1", "POST", review(draft.id, "approve"), 409, {}, "assessment_bank_item_not_draft");
    await api("supt1", "POST", review(draft.id, "retire"), 400, {});
    await api("t1", "POST", review(draft.id, "retire"), 403, reason);
    for (const value of [null, "\t", "x".repeat(501)]) {
      await assert.rejects(sql("supt1", retire, [draft.id, uid("supt1"), value]), { code: "23514" });
    }
    const retired = await api("supt1b", "POST", review(draft.id, "retire"), 200, reason);
    assert.equal(retired.approved_at, approved.approved_at);
    assert.equal(retired.approved_by, approved.approved_by);
    assert.equal(retired.retired_by, uid("supt1b"));
    assert.ok(retired.retired_at >= retired.approved_at);
    await api("supt1", "POST", review(draft.id, "retire"), 409, reason, "assessment_bank_item_already_retired");
    assert.ok(!(await list("t1")).some(row => row.id === draft.id));
    assert.ok((await list("t1", "?status=retired")).some(row => row.id === draft.id));
    assert.ok(!(await list("tp", "?status=retired")).some(row => row.id === draft.id));
    await api("supt1b", "POST", review(managerDraft.id, "retire"), 200, reason);
    await assert.rejects(admin.query("DELETE FROM assessment_bank_items WHERE id=$1", [draft.id]), { code: "23514" });
    const { rows } = await admin.query(`SELECT action, detail FROM audit_events
      WHERE resource_type='assessment_bank_item' AND resource_id=$1 ORDER BY id`, [draft.id]);
    assert.deepEqual(rows.map(row => row.action).sort(), ["approve", "create", "retire"]);
    assert.ok(rows.every(row => row.detail === null));
  });

  it("rejects invalid inputs, missing CSRF and unconfirmed student words", async () => {
    const path = review("bad", "approve");
    await api("supt1", "POST", path, 400, {});
    await api("t1", "GET", bank + "?subject=Math&subject=Art", 400);
    await api("t1", "POST", bank, 404, { ...item, standard_id: foreignStandard });
    for (const input of [{ ...item, prompt: "Alice solved it." }, { ...item, choices: ["Alice", "Variable"] }]) {
      const reply = await client(server.base, sessions.t1)("POST", bank, input);
      assert.equal(reply.status, 409);
      assert.deepEqual(reply.body, { error: "may_mention_students", words: ["Alice"] });
      await create("t1", { ...input, confirm_not_students: true });
    }
    const csrf = await fetch(server.base + bank, { method: "POST", headers: { cookie: sessions.t1.cookie,
      "content-type": "application/json" }, body: JSON.stringify(item) });
    assert.equal(csrf.status, 403);
    assert.equal((await fetch(server.base + bank)).status, 401);
  });

  it("enforces active membership, tenant boundary and requester identity under runtime RLS", async () => {
    const draft = await create("p1");
    await api("supt1", "POST", review(draft.id, "approve"), 200, {});
    for (const actor of denied) {
      await api(actor, "GET", bank, 403);
      await api(actor, "POST", bank, 403, item);
      await api(actor, "POST", review(draft.id, "approve"), 403, {});
      await api(actor, "POST", review(draft.id, "retire"), 403, reason);
    }
    for (const actor of [...denied, "inactive", "otherStaff", "supt2"]) {
      assert.equal((await sql(actor, "SELECT id FROM assessment_bank_items WHERE id=$1", [draft.id])).rowCount, 0);
      await assert.rejects(sql(actor, insert, [ID.d1, uid(actor)]), { code: "42501" });
      assert.equal((await sql(actor, retire, [draft.id, uid(actor), "Superseded"])).rowCount, 0);
    }
    assert.equal((await sql("t1", insert + " RETURNING id", [ID.d1, uid("t1")])).rowCount, 1);
    for (const status of ["approved", "retired"]) {
      await assert.rejects(sql("t1", `INSERT INTO assessment_bank_items
        (district_id,subject,grade_level,kind,prompt,answer_key,authored_by,status,
         approved_by,approved_at,retired_by,retired_at,retire_reason)
        VALUES ($1,'Math','3','short','Explain.','{}',$2,$3,$4,now(),
          CASE WHEN $3 = 'retired' THEN $4::uuid END,
          CASE WHEN $3 = 'retired' THEN now() END,
          CASE WHEN $3 = 'retired' THEN 'Superseded' END)`, [ID.d1, uid("t1"), status, uid("supt1")]),
      { code: "23514", message: "assessment bank items start as drafts" });
    }
    for (const [actor, params, settings] of [
      ["t1", [ID.d1, uid("tp")]], ["t1", [ID.d1, uid("t1")], { school: ID.s2 }],
      ["supt1", [ID.d2, uid("supt1")]], ["pa", [ID.d1, uid("pa")], { role: "teacher" }]
    ]) await assert.rejects(sql(actor, insert, params, settings), { code: "42501" });
    await assert.rejects(sql("unscopedTeacher", insert, [ID.d1, uid("unscopedTeacher")]), { code: "42501" });
    const pending = await create("t1");
    await assert.rejects(sql("supt1", approve, [pending.id, uid("supt1b")]), { code: "42501" });
    await assert.rejects(sql("supt1", retire, [draft.id, uid("supt1b"), "Superseded"]), { code: "42501" });
    assert.equal((await sql("t1", approve, [pending.id, uid("t1")])).rowCount, 0);
    assert.equal((await sql("supt1", retire, [draft.id, uid("supt1"), "Superseded"], { school: ID.s1 })).rowCount, 0);
    assert.equal((await sql("supt1", approve, [pending.id, uid("supt1")])).rowCount, 1);
    assert.equal((await sql("supt1", retire, [draft.id, uid("supt1"), "Superseded"])).rowCount, 1);
  });

  it("sets timestamps in PostgreSQL and rejects lifecycle time travel in the API and DB", async () => {
    const { rows: [draft] } = await admin.query(`INSERT INTO assessment_bank_items
      (district_id,subject,grade_level,kind,prompt,answer_key,authored_by,authored_at)
      VALUES ($1,'Math','3','short','Explain.','{}',$2,'2000-01-01') RETURNING id, authored_at = now() AS current`, [ID.d1, uid("t1")]);
    assert.equal(draft.current, true);
    const approved = await admin.query(`UPDATE assessment_bank_items SET status='approved',approved_by=$2,approved_at='2000-01-01'
      WHERE id=$1 RETURNING approved_at = now() AS current`, [draft.id, uid("supt1")]);
    assert.equal(approved.rows[0].current, true);
    const retired = await admin.query(`UPDATE assessment_bank_items SET status='retired',retired_by=$2,retired_at='2000-01-01',retire_reason='Superseded'
      WHERE id=$1 RETURNING retired_at = now() AS current`, [draft.id, uid("supt1")]);
    assert.equal(retired.rows[0].current, true);

    const future = await create("t1");
    const futureApproval = await create("t1");
    await api("supt1", "POST", review(futureApproval.id, "approve"), 200, {});
    await admin.query("BEGIN");
    try {
      await admin.query("ALTER TABLE assessment_bank_items DISABLE TRIGGER assessment_bank_guard");
      await admin.query("UPDATE assessment_bank_items SET authored_at = now() + interval '1 day' WHERE id = $1", [future.id]);
      await admin.query("UPDATE assessment_bank_items SET approved_at = now() + interval '1 day' WHERE id = $1", [futureApproval.id]);
      await admin.query("ALTER TABLE assessment_bank_items ENABLE TRIGGER assessment_bank_guard");
      await admin.query("COMMIT");
    } catch (error) {
      await admin.query("ROLLBACK");
      throw error;
    }
    for (const [id, action, body, query, params] of [
      [future.id, "approve", {}, approve, [future.id, uid("supt1")]],
      [future.id, "retire", reason, retire, [future.id, uid("supt1"), "Superseded"]],
      [futureApproval.id, "retire", reason, retire, [futureApproval.id, uid("supt1"), "Superseded"]]
    ]) {
      await api("supt1", "POST", review(id, action), 409, body, "invalid_assessment_bank_time");
      await assert.rejects(sql("supt1", query, params), { code: "23514" });
    }
  });

  it("checks bank schema constraints independently of lifecycle triggers", async () => {
    await admin.query("BEGIN");
    try {
      await admin.query("ALTER TABLE assessment_bank_items DISABLE TRIGGER assessment_bank_guard");
      const defaults = { subject: "'Math'", grade_level: "'3'", kind: "'short'", prompt: "'Explain.'",
        choices: "NULL", points: "1", answer_key: "'{}'", status: "'draft'", standard_id: "NULL" };
      for (const [overrides, code = "23514"] of [
        [{ subject: "''" }], [{ subject: "repeat('x', 41)" }],
        [{ grade_level: "''" }], [{ grade_level: "repeat('x', 5)" }],
        [{ kind: "'source'" }], [{ prompt: "''" }], [{ prompt: "repeat('x', 1001)" }],
        [{ kind: "'mc'", choices: "ARRAY['a']" }], [{ kind: "'mc'", choices: "ARRAY['1','2','3','4','5','6','7']" }],
        [{ choices: "ARRAY['a','b']" }],
        [{ points: "0" }], [{ points: "101" }], [{ answer_key: "'[]'" }], [{ status: "'unknown'" }],
        [{ standard_id: `'${foreignStandard}'` }, "23503"]
      ]) {
        const values = Object.values({ ...defaults, ...overrides });
        await admin.query("SAVEPOINT invalid");
        await assert.rejects(admin.query(`INSERT INTO assessment_bank_items
          (district_id, subject, grade_level, kind, prompt, choices, points, answer_key, status, standard_id, authored_by)
          SELECT $1,${values.join(",")},$2`, [ID.d1, uid("t1")]), { code });
        await admin.query("ROLLBACK TO SAVEPOINT invalid");
      }
      const { rows: [draft] } = await admin.query(insert + " RETURNING id", [ID.d1, uid("t1")]);
      for (const changes of [
        "kind='mc'",
        "status='approved'",
        "status='retired'",
        "status='approved', approved_at=now()",
        `status='retired', approved_by='${uid("supt1")}', retired_by='${uid("supt1")}', retired_at=now(), retire_reason='Changed'`,
        `approved_by='${uid("supt1")}', approved_at=now()`,
        "status='retired', retired_at=now(), retire_reason='Changed'",
        `retired_by='${uid("supt1")}', retired_at=now(), retire_reason='Changed'`,
        `status='retired', retired_by='${uid("supt1")}', retire_reason='Changed'`,
        `status='retired', retired_by='${uid("supt1")}', retired_at=now()`,
        `retired_by='${uid("supt1")}'`, "retired_at=now()", "retire_reason='Changed'"
      ]) {
        await admin.query("SAVEPOINT invalid");
        await assert.rejects(admin.query(`UPDATE assessment_bank_items SET ${changes} WHERE id=$1`, [draft.id]), { code: "23514" });
        await admin.query("ROLLBACK TO SAVEPOINT invalid");
      }
    } finally {
      await admin.query("ROLLBACK");
    }
  });

  it("allows only forward transitions and preserves approval through retirement", async () => {
    const pending = await create("t1");
    await assert.rejects(admin.query(`UPDATE assessment_bank_items SET status='approved', approved_by=$2, prompt='Changed'
      WHERE id=$1`, [pending.id, uid("supt1")]), { code: "23514" });
    const reviewed = await api("supt1", "POST", review(pending.id, "approve"), 200, {});
    await assert.rejects(admin.query(`INSERT INTO assessment_bank_items
      (district_id, subject, grade_level, kind, prompt, answer_key, authored_by, status, approved_by, approved_at)
      VALUES ($1,'Math','3','short','Explain.','{}',$2,'approved',$3,now())`, [ID.d1, uid("t1"), uid("supt1")]), { code: "23514" });
    await assert.rejects(admin.query(`UPDATE assessment_bank_items SET status='draft', approved_by=NULL, approved_at=NULL
      WHERE id=$1`, [reviewed.id]), { code: "23514" });
    await assert.rejects(admin.query(approve, [reviewed.id, uid("supt1b")]), { code: "23514" });
    await assert.rejects(admin.query(`UPDATE assessment_bank_items SET status='retired', retired_by=$2,
      retire_reason='Changed', approved_by=NULL, approved_at=NULL WHERE id=$1`, [reviewed.id, uid("supt1")]), { code: "23514" });
    for (const change of ["approved_at=authored_at", `approved_by='${uid("supt1b")}'`]) {
      await assert.rejects(admin.query(`UPDATE assessment_bank_items SET status='retired', retired_by=$2,
        retire_reason='Changed', ${change} WHERE id=$1`, [reviewed.id, uid("supt1")]), { code: "23514" });
    }
    await api("supt1", "POST", review(reviewed.id, "retire"), 200, reason);
    await assert.rejects(admin.query(retire, [reviewed.id, uid("supt1b"), "Changed"]), { code: "23514" });
    await assert.rejects(admin.query(`UPDATE assessment_bank_items SET status='approved',
      retired_by=NULL, retired_at=NULL, retire_reason=NULL WHERE id=$1`, [reviewed.id]), { code: "23514" });
  });

  it("copies an approved item and key into a managed quiz without exposing keys to learners", async () => {
    const approved = await create("t1", { ...item, points: 2.25, standard_id: standard });
    const pending = await create("t1");
    const retired = await create("t1");
    const foreign = await create("supt2");
    await api("supt1", "POST", review(approved.id, "approve"), 200, {});
    await api("supt1", "POST", review(retired.id, "retire"), 200, reason);
    const secondManager = randomUUID();
    await admin.query("INSERT INTO users (id,oidc_issuer,oidc_subject,email,display_name) VALUES ($1,$2,$1::uuid::text,$3,'Reviewer')",
      [secondManager, idp.issuer, "reviewer@d2.test"]);
    await admin.query(approve, [foreign.id, secondManager]);

    const assignment = { courseId: course, title: "Fractions", kind: "quiz",
      items: [{ kind: "numeric", prompt: "Give one half.", key: { value: "1/2" }, bankItemId: pending.id }] };
    const assignments = "/api/learning/assignments";
    const quiz = await api("t1", "POST", assignments, 201, assignment);
    const original = await admin.query("SELECT bank_item_id FROM quiz_items WHERE assignment_id=$1", [quiz.id]);
    assert.deepEqual(original.rows, [{ bank_item_id: null }]);
    const work = await api("t1", "POST", assignments, 201, { courseId: course, title: "Work", pointsPossible: 1 });
    const other = await api("tp", "POST", assignments, 201, { ...assignment, courseId: otherCourse });
    for (const candidate of [pending, retired, foreign]) {
      await api("t1", "POST", copy(quiz.id), 404, { bank_item_id: candidate.id });
    }
    await api("t1", "POST", copy(work.id), 409, { bank_item_id: approved.id }, "assignment_not_quiz");
    await api("t1", "POST", copy(other.id), 404, { bank_item_id: approved.id });
    const { rows: [visible] } = await admin.query(`INSERT INTO assignments
      (district_id,school_id,created_by,title,kind) VALUES ($1,$2,$3,'Visible quiz','quiz') RETURNING id`,
    [ID.d1, ID.s1, uid("tp")]);
    await api("t1", "POST", copy(visible.id), 403, { bank_item_id: approved.id }, "not_your_assignment");
    const forbidden = await client(server.base, sessions.pa)("POST", copy(quiz.id), { bank_item_id: approved.id });
    assert.equal(forbidden.status, 403);
    assert.deepEqual(forbidden.body, { error: "forbidden", resource: "learning", action: "teach" });
    const copies = await Promise.all(Array.from({ length: 2 }, () =>
      api("t1", "POST", copy(quiz.id), 201, { bank_item_id: approved.id })));
    assert.deepEqual(copies.map(row => row.seq).sort(), [2, 3]);
    for (const result of copies) {
      assert.deepEqual(result, { id: result.id, assignment_id: quiz.id, bank_item_id: approved.id, seq: result.seq });
      const { rows: [stored] } = await admin.query(`SELECT i.bank_item_id,i.standard_id,k.answer_key FROM quiz_items i
        JOIN quiz_item_keys k ON k.item_id=i.id WHERE i.id=$1`, [result.id]);
      assert.deepEqual(stored, { bank_item_id: approved.id, standard_id: standard, answer_key: item.answer_key });
      assert.equal((await sql("pu", "SELECT answer_key FROM quiz_item_keys WHERE item_id=$1", [result.id])).rowCount, 0);
    }
    const teacher = await api("t1", "GET", `${assignments}/${quiz.id}`, 200);
    assert.equal(teacher.points, 5.5);
    assert.equal(teacher.standards.length, 1);
    const start = `/api/learning/quizzes/${quiz.id}/attempts`;
    const { attempt } = await api("pu", "POST", start, 201, {});
    assert.equal(attempt.items.length, 3);
    assert.ok(attempt.items.every(row => !("answerKey" in row) && !("bank_item_id" in row)));
    await api("t1", "POST", copy(quiz.id), 409, { bank_item_id: approved.id }, "quiz_already_started");
    await assert.rejects(admin.query(`INSERT INTO quiz_attempts
      (district_id,school_id,assignment_id,student_id,user_id,attempt_no)
      VALUES ($1,$2,$3,$4,$5,2)`, [ID.d2, ID.sd2, quiz.id, ID.xavier, uid("supt2")]),
    { code: "23503", constraint: "quiz_attempts_district_id_assignment_id_fkey" });
    for (const actor of ["pu", "tp", "supt2"]) {
      const { rows: [result] } = await sql(actor, "SELECT eduos_quiz_has_attempts($1) AS started", [quiz.id]);
      assert.equal(result.started, false);
    }
    const { rows: [result] } = await sql("t1", "SELECT eduos_quiz_has_attempts($1) AS started", [quiz.id]);
    assert.equal(result.started, true);
    await assert.rejects(admin.query("UPDATE quiz_items SET bank_item_id=$2 WHERE id=$1", [copies[0].id, foreign.id]), { code: "23503" });
  });

  it("serializes copying with quiz starts", async () => {
    const draft = await create("t1");
    await api("supt1", "POST", review(draft.id, "approve"), 200, {});
    const quiz = await api("t1", "POST", "/api/learning/assignments", 201, {
      courseId: course, title: "Quiz lock", kind: "quiz",
      items: [{ kind: "numeric", prompt: "Give one half.", key: { value: "1/2" } }]
    });
    const waiters = async expected => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const { rows: [locks] } = await admin.query(`SELECT count(*)::int AS waiting FROM pg_locks
          WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
            AND classid = hashtext('quiz_content')::oid AND objid = hashtext($1)::oid AND NOT granted`, [quiz.id]);
        if (locks.waiting === expected) return;
        await setTimeout(20);
      }
      assert.fail(`Expected ${expected} quiz content lock waiters`);
    };
    const pupil = client(server.base, sessions.pu);
    const teacher = client(server.base, sessions.t1);
    let start, append;
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT pg_advisory_xact_lock(hashtext('quiz_content'), hashtext($1))", [quiz.id]);
      start = pupil("POST", `/api/learning/quizzes/${quiz.id}/attempts`, {});
      await waiters(1);
      append = teacher("POST", copy(quiz.id), { bank_item_id: draft.id });
      await waiters(2);
    } finally {
      await admin.query("ROLLBACK");
      await Promise.allSettled([start, append]);
    }
    assert.equal((await start).status, 201);
    const blocked = await append;
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error, "quiz_already_started");
  });

  it("bounds bank listings and enforces both quiz capacity limits", async () => {
    await admin.query(`INSERT INTO assessment_bank_items (district_id,subject,grade_level,kind,prompt,answer_key,authored_by)
      SELECT $1,'Bounds','3','short','Explain.','{}',$2 FROM generate_series(1,101)`, [ID.d1, uid("t1")]);
    assert.equal((await list("t1", "?status=draft&subject=Bounds")).length, 100);
    const draft = await create("t1");
    await api("supt1", "POST", review(draft.id, "approve"), 200, {});
    const { rows: [full, maxPoints] } = await admin.query(`INSERT INTO assignments
      (district_id,school_id,created_by,course_id,title,kind,points_possible)
      VALUES ($1,$2,$3,$4,'Full','quiz',1),($1,$2,$3,$4,'Maximum points','quiz',1000) RETURNING id`,
    [ID.d1, ID.s1, uid("t1"), course]);
    await admin.query(`INSERT INTO quiz_items (district_id,assignment_id,seq,kind,prompt) VALUES ($1,$2,100,'short','Explain.')`,
      [ID.d1, full.id]);
    await api("t1", "POST", copy(full.id), 409, { bank_item_id: draft.id }, "quiz_full");
    await api("t1", "POST", copy(maxPoints.id), 409, { bank_item_id: draft.id }, "quiz_points_limit");
  });

  it("limits reads and writes per account after session authentication", async () => {
    for (let i = 0; i < 60; i++) await list("limited");
    await api("limited", "GET", bank, 429);
    await list("control");
    for (let i = 0; i < 30; i++) await api("limited", "POST", bank, 400, {});
    await api("limited", "POST", bank, 429, {});
    await create("control");
  });
});
