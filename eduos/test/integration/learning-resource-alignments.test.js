import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const actors = {
  ...USERS,
  lib: ["a0000000-0000-4000-8000-000000000044", "Library", "lib@d1.test", [["d1", "s1", "librarian"]]],
  it: ["a0000000-0000-4000-8000-000000000040", "District IT", "it@d1.test", [["d1", null, "it_admin"]]],
  chief: ["a0000000-0000-4000-8000-000000000041", "Chief", "chief@d1.test", [["d1", null, "chief_of_staff"]]],
  coach: ["a0000000-0000-4000-8000-000000000043", "Coach", "coach@d1.test", [["d1", "s1", "coach"]]],
  volunteer: ["a0000000-0000-4000-8000-000000000042", "Volunteer", "volunteer@d1.test", [["d1", "s1", "volunteer"]]]
};
const uid = actor => actors[actor][0];
const list = id => `/api/resources/${id}/alignments`;
const change = (id, action) => `/api/resource-alignments/${id}/${action}`;
const lookup = id => `/api/state-standards/${id}/resources`;
const proposal = (learning_standard_id, note) => ({ learning_standard_id, note });
const reason = { retire_reason: "Superseded in the curriculum" };
const insertSql = `INSERT INTO learning_resource_alignments
  (district_id,resource_id,learning_standard_id,proposed_by,proposed_at) VALUES ($1,$2,$3,$4,$5)`;
const approveSql = "UPDATE learning_resource_alignments SET status='approved', approved_by=$2 WHERE id=$1";
const retireSql = "UPDATE learning_resource_alignments SET status='retired', retired_by=$2, retire_reason=$3 WHERE id=$1";

describe("LRN-01 catalog resource alignments", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, local, foreign;
  const sessions = {};

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migration = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migration.code, 0, migration.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    runtime = new pg.Client(db.appUrl);
    await admin.connect();
    await runtime.connect();
    local = await districtStandard(ID.d1, "local");
    foreign = await districtStandard(ID.d2, "foreign");
    for (const name of ["lib", "it", "chief", "volunteer", "coach"]) {
      const [id, display, email, [[district, school, role]]] = actors[name];
      await admin.query(`INSERT INTO users (id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$4,$5)`,
        [id, idp.issuer, name, display, email]);
      await admin.query(`INSERT INTO memberships (user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,$4,true)`,
        [id, ID[district], ID[school] ?? null, role]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt1b", "lib", "it", "supt2", "t1", "p2", "pa", "pu", "chief", "volunteer", "coach", "p1", "vp1"]) {
      sessions[name] = await login(server.base, idp, name, { email_verified: true, email: actors[name][2] });
      assert.equal(sessions[name].status, 303, name);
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

  async function transaction(actor, fn, settings = {}) {
    const [district, school, role] = actors[actor][3][0];
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true),
        set_config('app.role',$3,true), set_config('app.school_id',$4,true)`,
      [settings.district ?? ID[district], uid(actor), settings.role ?? role, settings.school ?? ID[school] ?? ""]);
      return await fn();
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  const sql = (actor, statement, params, settings) => transaction(actor, () => runtime.query(statement, params), settings);

  async function generated(query, params) {
    return (await admin.query(query, params)).rows[0].id;
  }

  function districtStandard(district, code) {
    return generated(`INSERT INTO learning_standards (district_id,framework,code,subject,grade_level,description)
      VALUES ($1,'Local',$2,'Math','3','Explain a fraction.') RETURNING id`, [district, code]);
  }

  function resource(title, { district = ID.d1, published = false, audience = "everyone" } = {}) {
    const [creator, reviewer] = district === ID.d1 ? [uid("supt1"), uid("it")] : [uid("supt2"), uid("supt1b")];
    return generated(`INSERT INTO learning_resources (district_id,title,resource_type,source_name,source_url,license_name,
      grade_min,grade_max,version,standards,created_by,audience,status,license_status,license_reviewed_by,license_reviewed_at,
      published_by,published_at,sha256)
      VALUES ($1,$2,'pdf','Example','https://example.test/fractions','CC BY','1','4','2026',ARRAY['3.A'],$3,$4,
        CASE WHEN $5 THEN 'published' ELSE 'draft' END, CASE WHEN $5 THEN 'approved' ELSE 'unreviewed' END,
        CASE WHEN $5 THEN $6::uuid END, CASE WHEN $5 THEN now() END, CASE WHEN $5 THEN $3::uuid END,
        CASE WHEN $5 THEN now() END, CASE WHEN $5 THEN repeat('a',64) END) RETURNING id`,
    [district, title, creator, audience, published, reviewer]);
  }

  it("rejects invalid API input, foreign targets, same-person review, duplicate pairs and retired resources", async () => {
    const draft = await resource("Draft review");
    const foreignResource = await resource("Other district", { district: ID.d2 });
    await api("supt1", "POST", list("bad"), 400, proposal(local));
    await api("supt1", "POST", list(draft), 400, proposal("bad"));
    await api("supt1", "POST", list(draft), 404, proposal(foreign));
    await api("supt1", "POST", list(foreignResource), 404, proposal(local));
    await api("t1", "POST", list(draft), 403, proposal(local));
    const withoutCsrf = await client(server.base, { ...sessions.supt1, csrf: null })("POST", list(draft), proposal(local));
    assert.equal(withoutCsrf.status, 403);
    const proposed = await api("it", "POST", list(draft), 201, proposal(local, "  Fractions practice  "));
    assert.equal(proposed.note, "Fractions practice");
    assert.equal(proposed.proposed_by, uid("it"));
    assert.equal(proposed.approved_at, undefined);
    assert.equal(proposed.retired_at, undefined);
    await api("it", "POST", change(proposed.id, "approve"), 403);
    await api("supt2", "POST", change(proposed.id, "approve"), 404);
    await api("supt1", "POST", change(proposed.id, "approve"), 400, { approved_at: "2020-01-01" });
    await api("supt1", "POST", list(draft), 409, proposal(local));
    const approved = await api("supt1", "POST", change(proposed.id, "approve"), 200);
    assert.equal(approved.approved_by, uid("supt1"));
    assert.ok(approved.approved_at >= approved.proposed_at);
    assert.equal((await sql("t1", "UPDATE learning_resource_alignments SET status='retired', retired_by=$1, retire_reason=$2",
      [uid("t1"), reason.retire_reason])).rowCount, 0);
    await api("supt1", "POST", change(proposed.id, "approve"), 409, undefined, "alignment_not_proposed");
    await api("supt1", "POST", list(draft), 409, proposal(local));
    await api("supt1", "POST", change(proposed.id, "retire"), 400, {});
    await api("supt1", "POST", change(proposed.id, "retire"), 400, { ...reason, retired_at: "2020-01-01" });
    const retired = await api("it", "POST", change(proposed.id, "retire"), 200, reason);
    assert.equal(retired.retired_by, uid("it"));
    assert.equal(retired.approved_at, approved.approved_at);
    assert.ok(retired.retired_at >= approved.approved_at);
    await api("it", "POST", change(proposed.id, "retire"), 409, reason);
    const next = await api("supt1", "POST", list(draft), 201, proposal(local));
    assert.equal(next.note, undefined);
    await api("supt1", "POST", `/api/resources/${draft}/retire`, 200, { reason: "Older edition" });
    await api("it", "POST", list(draft), 409, proposal(await districtStandard(ID.d1, "next-edition")), "resource_retired");
    await api("it", "POST", change(next.id, "approve"), 409, undefined, "resource_retired");
    const withdrawn = await api("it", "POST", change(next.id, "retire"), 200, reason);
    assert.ok(withdrawn.retired_at >= withdrawn.proposed_at);
    assert.equal(withdrawn.approved_by, undefined);
    const { rows: events } = await admin.query(`SELECT action, resource_id, detail FROM audit_events
      WHERE resource_type = 'learning_resource_alignment' AND resource_id = $1 ORDER BY action`, [proposed.id]);
    assert.deepEqual(events.map(e => [e.action, e.resource_id, e.detail]),
      ["approve", "propose", "retire"].map(action => [action, proposed.id, null]));
  });

  it("enforces runtime-role policies, immutable approval and database timestamps", async () => {
    const published = await resource("SQL review", { published: true });
    const other = await resource("SQL foreign", { district: ID.d2 });
    const retired = await resource("Retired before review");
    const params = [ID.d1, published, local, uid("supt1"), "1900-01-01"];
    await assert.rejects(sql("supt1", insertSql, [ID.d1, other, local, uid("supt1"), params[4]]), { code: "23503" });
    await assert.rejects(sql("supt1", insertSql, [ID.d1, published, foreign, uid("supt1"), params[4]]), { code: "23503" });
    await assert.rejects(sql("supt1", insertSql, [ID.d2, other, foreign, uid("supt1"), params[4]]), { code: "42501" });
    await assert.rejects(sql("supt1", insertSql, [ID.d1, published, local, uid("it"), params[4]]), { code: "42501" });
    await assert.rejects(sql("supt1", insertSql.replace("proposed_at)", "proposed_at,status)").replace("$5)", "$5,'retired')"), params), { code: "23514" });
    await assert.rejects(sql("t1", insertSql, [ID.d1, published, local, uid("t1"), params[4]]), { code: "42501" });
    await assert.rejects(sql("t1", insertSql, [ID.d1, published, local, uid("t1"), params[4]], { role: "it_admin", school: "" }), { code: "42501" });
    await assert.rejects(sql("supt1", insertSql.replace("proposed_at)", "proposed_at,note)").replace("$5)", "$5,repeat('x',501))"), params), { code: "23514" });
    const approvalInsert = insertSql.replace("proposed_at)", "proposed_at,approved_by,approved_at)");
    await assert.rejects(sql("supt1", approvalInsert.replace("$5)", "$5,NULL,now())"), params), { code: "23514" });
    await assert.rejects(sql("supt1", approvalInsert.replace("$5)", "$5,$6,now())"), [...params, uid("it")]), { code: "23514" });
    await assert.rejects(sql("supt1", insertSql.replace("proposed_at)", "proposed_at,retired_at)").replace("$5)", "$5,now())"), params), { code: "23514" });
    const { rows: [stamp] } = await sql("supt1", insertSql + " RETURNING proposed_at = now() AS server_time", params);
    assert.equal(stamp.server_time, true);

    const { id } = await transaction("it", async () => {
      const proposed = await api("supt1", "POST", list(published), 201, proposal(local));
      await assert.rejects(runtime.query(approveSql, [proposed.id, uid("it")]), { code: "23514" });
      return proposed;
    });
    await assert.rejects(sql("supt1", insertSql, params), { code: "23505" });
    await assert.rejects(sql("supt1", approveSql, [id, uid("supt1")]), { code: "23514" });
    await assert.rejects(sql("it", approveSql, [id, uid("supt1b")]), { code: "42501" });
    assert.equal((await sql("supt1", approveSql, [id, uid("supt1")], { role: "it_admin" })).rowCount, 0);
    const update = await sql("it", approveSql + " RETURNING approved_at = now() AS server_time", [id, uid("it")]);
    assert.equal(update.rows[0].server_time, true);
    await transaction("supt1", async () => {
      await api("it", "POST", change(id, "approve"), 200);
      await assert.rejects(runtime.query(retireSql, [id, uid("supt1"), reason.retire_reason]), { code: "23514" });
    });
    await assert.rejects(sql("supt1b", approveSql, [id, uid("supt1b")]), { code: "23514" });
    await assert.rejects(sql("it", "UPDATE learning_resource_alignments SET note='Changed' WHERE id=$1", [id]), { code: "42501" });
    await assert.rejects(sql("it", "UPDATE learning_resource_alignments SET approved_at=now() WHERE id=$1", [id]), { code: "42501" });
    await assert.rejects(sql("supt1b", retireSql.replace(" WHERE", ", approved_by=$2 WHERE"), [id, uid("supt1b"), reason.retire_reason]), { code: "23514" });
    await assert.rejects(sql("it", retireSql, [id, uid("supt1"), reason.retire_reason]), { code: "42501" });
    for (const invalid of [null, "\t", "x".repeat(501)]) {
      await assert.rejects(sql("it", retireSql, [id, uid("it"), invalid]), { code: "23514" });
    }
    await assert.rejects(admin.query(retireSql.replace(" WHERE", ", note='Changed' WHERE"),
      [id, uid("it"), reason.retire_reason]), { code: "23514" });
    await assert.rejects(admin.query("DELETE FROM learning_resource_alignments WHERE id=$1", [id]), { code: "23514" });
    await assert.rejects(admin.query(retireSql, [id, null, reason.retire_reason]), { code: "23514" });
    const retirement = await sql("supt1", retireSql + " RETURNING retired_at = now() AS server_time", [id, uid("supt1"), reason.retire_reason]);
    assert.equal(retirement.rows[0].server_time, true);
    await assert.rejects(sql("it", "DELETE FROM learning_resource_alignments WHERE id=$1", [id]), { code: "42501" });

    await api("supt2", "POST", list(other), 201, proposal(foreign));
    assert.equal((await sql("it", "UPDATE learning_resource_alignments SET status='retired', retired_by=$1, retire_reason=$2",
      [uid("it"), reason.retire_reason], { district: ID.d2 })).rowCount, 0);
    const pending = await api("supt1", "POST", list(retired), 201, proposal(local));
    await api("supt1", "POST", `/api/resources/${retired}/retire`, 200, { reason: "Older edition" });
    await assert.rejects(sql("it", approveSql, [pending.id, uid("it")]), { code: "23514" });
    await assert.rejects(sql("supt1", insertSql, [ID.d1, retired, local, uid("supt1"), params[4]]), { code: "23514" });
  });

  it("enforces row policies and lifecycle constraints independently of the trigger", async () => {
    const draft = await resource("Independent database guards");
    const insert = `INSERT INTO learning_resource_alignments
      (district_id,resource_id,learning_standard_id,proposed_by,status,retired_by,retired_at,retire_reason)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`;
    const fields = [ID.d1, draft, local, uid("supt1")];
    const now = new Date();
    await admin.query("ALTER TABLE learning_resource_alignments DISABLE TRIGGER resource_alignment_guard");
    try {
      await assert.rejects(sql("supt1", insert, [...fields, "retired", uid("it"), "infinity", reason.retire_reason]),
        { code: "42501" });
      for (const lifecycle of [
        ["unknown", null, null, null], ["approved", null, null, null],
        ["retired", uid("it"), null, reason.retire_reason],
        ["proposed", uid("it"), null, null], ["proposed", null, now, null], ["proposed", null, null, reason.retire_reason]
      ]) {
        await assert.rejects(admin.query(insert, [...fields, ...lifecycle]), { code: "23514" });
      }
    } finally {
      await admin.query("ALTER TABLE learning_resource_alignments ENABLE TRIGGER resource_alignment_guard");
    }
  });

  it("finds only approved paths, deduplicates, and applies catalog and staff visibility", async () => {
    const sets = "/api/learning/state-standard-sets";
    const mappings = "/api/learning/standard-mappings";
    const set = await api("supt1", "POST", sets, 201, {
      state_code: "CA", subject: "Math", title: "State mathematics", version: "2025", adopted_on: "2025-01-01"
    });
    const [standard] = await api("supt1", "POST", `${sets}/${set.id}/standards`, 201, {
      standards: [{ code: "3.A", grade_level: "3", description: "Explain a fraction." }]
    });
    const path = lookup(standard.id);
    await api("t1", "GET", path, 404);
    await api("supt1", "POST", `${sets}/${set.id}/publish`, 200);
    const published = await resource("Visible", { published: true, audience: "staff" });
    const draft = await resource("Manager draft");
    const unselected = await resource("Manager published", { published: true });
    const restricted = await resource("Emergency audience", { published: true, audience: "emergency_staff" });
    const pending = await resource("Proposed alignment", { published: true });
    const retired = await resource("Retired alignment", { published: true });
    const pendingMapping = await resource("Proposed mapping", { published: true });
    const retiredMapping = await resource("Retired mapping", { published: true });
    const collection = await api("supt1", "POST", "/api/resource-collections", 201, { name: "Fractions collection" });
    const freeTextOnly = await resource("Free-text standards only", { published: true });
    for (const resourceId of [published, restricted, pending, retired, pendingMapping, retiredMapping, freeTextOnly]) {
      await api("supt1", "POST", `/api/resource-collections/${collection.id}/items`, 201, { resourceId });
    }
    await api("supt1", "POST", `/api/resource-collections/${collection.id}/publish`, 200);
    await api("p1", "POST", `/api/resource-collections/${collection.id}/select`, 200);

    async function map(learning_standard_id, status) {
      const m = await api("supt1", "POST", mappings, 201, {
        state_standard_id: standard.id, learning_standard_id, relation: "exact"
      });
      if (status !== "proposed") await api("supt1b", "POST", `${mappings}/${m.id}/approve`, 200);
      if (status === "retired") await api("supt1", "POST", `${mappings}/${m.id}/retire`, 200, reason);
    }
    async function align(resourceId, districtStandardId, status = "approved") {
      const a = await api("supt1", "POST", list(resourceId), 201, proposal(districtStandardId));
      if (status !== "proposed") await api("it", "POST", change(a.id, "approve"), 200);
      if (status === "retired") await api("it", "POST", change(a.id, "retire"), 200, reason);
      return a.id;
    }
    const coverageStandard = await districtStandard(ID.d1, "coverage");
    const approvedStandard = await districtStandard(ID.d1, "also-approved");
    const pendingStandard = await districtStandard(ID.d1, "mapping-proposed");
    const retiredStandard = await districtStandard(ID.d1, "mapping-retired");
    await map(coverageStandard, "approved");
    await map(approvedStandard, "approved");
    await map(pendingStandard, "proposed");
    await map(retiredStandard, "retired");
    const visibleAlignment = await align(published, coverageStandard);
    const secondAlignment = await align(published, approvedStandard);
    const draftAlignment = await align(draft, coverageStandard);
    await align(unselected, coverageStandard);
    await align(restricted, coverageStandard);
    const proposedAlignment = await align(pending, coverageStandard, "proposed");
    await align(retired, coverageStandard, "retired");
    await align(pendingMapping, pendingStandard);
    await align(retiredMapping, retiredStandard);

    const visible = await api("coach", "GET", path, 200);
    assert.deepEqual(new Set((await api("t1", "GET", path, 200)).map(r => r.id)), new Set([published, restricted]));
    assert.deepEqual(visible.map(r => r.id), [published]);
    assert.deepEqual(visible[0].standards, ["3.A"]);
    assert.equal(visible[0].description, undefined);
    assert.equal(visible[0].license.url, undefined);
    assert.deepEqual(new Set((await api("it", "GET", path, 200)).map(r => r.id)),
      new Set([published, draft, unselected, restricted]));
    assert.deepEqual(await api("p2", "GET", path, 200), []);
    assert.deepEqual(new Set((await api("t1", "GET", list(published), 200)).map(a => a.id)),
      new Set([visibleAlignment, secondAlignment]));
    assert.deepEqual(await api("t1", "GET", list(pending), 200), []);
    assert.deepEqual(await api("t1", "GET", list(retired), 200), []);
    await api("t1", "GET", list(draft), 404);
    // District IT reads the district standards list to propose alignments; a chief of staff and a volunteer still can't.
    assert.ok((await api("it", "GET", "/api/learning/standards", 200)).some(st => st.code === "coverage"));
    for (const actor of ["chief", "volunteer"]) await api(actor, "GET", "/api/learning/standards", 403);
    assert.deepEqual((await api("it", "GET", list(draft), 200)).map(a => [a.id, a.standard_code, a.standard_description]),
      [[draftAlignment, "coverage", "Explain a fraction."]]);

    const select = "SELECT id FROM learning_resource_alignments WHERE resource_id=$1";
    assert.equal((await sql("t1", select, [published])).rowCount, 2);
    for (const resourceId of [draft, unselected, pending, retired]) {
      assert.equal((await sql("t1", select, [resourceId])).rowCount, 0);
    }
    for (const actor of ["pa", "pu", "chief", "volunteer", "supt2"]) {
      const status = actor === "supt2" ? 404 : 403;
      await api(actor, "GET", path, status);
      await api(actor, "GET", list(published), status);
      assert.equal((await sql(actor, select, [published])).rowCount, 0);
    }
    assert.equal((await sql("supt2", select, [published], { district: ID.d1 })).rowCount, 0);
    assert.equal((await sql("t1", approveSql, [proposedAlignment, uid("t1")])).rowCount, 0);
    assert.equal((await sql("supt2", approveSql, [proposedAlignment, uid("supt2")])).rowCount, 0);
    assert.equal((await sql("t1", retireSql, [visibleAlignment, uid("t1"), reason.retire_reason])).rowCount, 0);
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [uid("coach")]);
    assert.equal((await sql("coach", select, [published])).rowCount, 0);
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [uid("supt1b")]);
    await assert.rejects(sql("supt1b", insertSql, [ID.d1, published, local, uid("supt1b"), "1900-01-01"]), { code: "42501" });
    await api("supt1", "POST", `/api/resources/${published}/retire`, 200, { reason: "Older edition" });
    assert.deepEqual((await api("t1", "GET", path, 200)).map(r => r.id), [restricted]);
    assert.equal((await api("it", "GET", path, 200)).find(r => r.id === published)?.status, "retired");
    await api("supt1", "POST", `${sets}/${set.id}/retire`, 200, reason);
    await api("it", "GET", path, 404);
    await api("t1", "GET", path, 404);
  });

  it("uses separate read and write limits per signed-in account", async () => {
    for (let i = 0; i < 60; i++) await api("p1", "GET", lookup(ID.draft), 404);
    await api("p1", "GET", lookup(ID.draft), 429);
    await api("vp1", "GET", lookup(ID.draft), 404);
    for (let i = 0; i < 30; i++) await api("p1", "POST", list(ID.draft), 403, proposal(local));
    await api("p1", "POST", list(ID.draft), 429, proposal(local));
    await api("vp1", "POST", list(ID.draft), 403, proposal(local));
  });

  it("rejects an invalid final entry before importing any proposals", async () => {
    // Preload the JSON in this child process only. The shipped file stays untouched.
    const url = new URL("../../src/social-studies.json", import.meta.url);
    const preload = `import m from "${url}" with { type: "json" }; m.entries.at(-1).rightsUrl = "http://example.org";`;
    const bad = await startServer(baseEnv({ OIDC_ISSUER: idp.issuer, DATABASE_URL: db.appUrl,
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(preload)}` }));
    try {
      const session = await login(bad.base, idp, "it", { email_verified: true, email: actors.it[2] });
      const reply = await client(bad.base, session)("POST", "/api/resources/manifests/import", { manifestId: "social-studies" });
      assert.equal(reply.status, 400);
      assert.equal(reply.body.error, "invalid_manifest");
      assert.equal((await admin.query("SELECT 1 FROM learning_resources WHERE manifest_id IS NOT NULL")).rowCount, 0);
    } finally { await bad.stop(); }
  });

  it("imports only shipped proposals and preserves independent district decisions", async () => {
    const path = "/api/resources/manifests/import", body = { manifestId: "social-studies" };
    const catalog = async actor => (await api(actor, "GET", "/api/resources/catalog", 200)).resources.filter(r => r.provenance);
    for (const actor of ["p1", "t1", "pa", "pu", "lib"]) await api(actor, "POST", path, 403, body, "catalog_managers_only");
    assert.equal((await client(server.base, { ...sessions.it, csrf: null })("POST", path, body)).status, 403);
    for (const invalid of [{ manifestId: "unknown" }, { ...body, entries: [{ url: "file:///x" }] }]) {
      await api("it", "POST", path, 400, invalid, "unknown_manifest");
    }
    assert.deepEqual(await catalog("it"), []);
    const first = await api("it", "POST", path, 200, body);
    const drafts = await catalog("it");
    assert.equal(drafts.length, 4);
    assert.equal(first.created.length, 4);
    for (const r of drafts) {
      assert.ok(r.yours && r.status === "draft" && r.license.status === "unreviewed" && !r.sha256);
      assert.equal(r.license.name, r.provenance.use === "link_only" ? "Rights not stated (link only)" : "Public domain");
      assert.equal(r.provenance.checked, "2026-12-23");
      assert.equal(r.provenance.status, "proposed");
      assert.equal(r.provenance.rightsUrl, r.license.url);
      assert.deepEqual((await api("supt1", "GET", `/api/resources/${r.id}`, 200)).provenance, r.provenance);
    }
    assert.deepEqual(await catalog("supt2"), []);
    const [a, b, c] = drafts.map(r => `/api/resources/${r.id}`);
    for (const actor of ["supt2", "t1", "pu", "pa"]) {
      await api(actor, "GET", a, 404);
      assert.ok(!(await api(actor, "GET", "/api/resources", 200)).some(r => drafts.some(d => d.id === r.id)));
    }
    const review = { decision: "approved", note: "Test district decision" };
    await api("it", "POST", a + "/license-review", 409, review, "someone_else_reviews_the_licence");
    await api("supt1", "POST", a + "/license-review", 200, review);
    await api("supt1", "POST", a + "/publish", 409, {}, "checksum_required");
    await api("supt1", "POST", b + "/license-review", 200, { ...review, decision: "rejected" });
    await api("it", "PATCH", b, 200, { title: "District title" });
    await api("it", "POST", c + "/retire", 200, { reason: "District choice" });
    const before = await catalog("it");
    assert.deepEqual(await api("supt1", "POST", path, 200, body), { created: [], skipped: first.created, changed: [] });
    assert.deepEqual(await catalog("it"), before);
    assert.equal((await admin.query("SELECT 1 FROM audit_events WHERE resource_type='learning_resource_manifest' AND action='import'")).rowCount, 2);

    const insert = `INSERT INTO learning_resources (district_id,created_by,title,resource_type,source_name,source_url,
      license_name,grade_min,grade_max,version,manifest_id,entry_id,provenance)
      SELECT $1,eduos_ctx_user(),title,resource_type,source_name,source_url,license_name,grade_min,grade_max,version,
        manifest_id,$2,$3 FROM learning_resources WHERE id=$4`;
    const { id, provenance } = drafts[0];
    await assert.rejects(sql("it", insert, [ID.d1, provenance.id, provenance, id]), { code: "23505" });
    await assert.rejects(sql("it", insert, [ID.d2, "other", provenance, id]), { code: "42501" });
    await assert.rejects(sql("it", insert, [ID.d1, "other", { ...provenance, use: "redistributable", license: "Restricted" }, id]), { code: "23514" });
    for (const invalid of [{ status: undefined }, { use: undefined }, { use: "other" }, { checked: "2026-02-29" }, { checked: "2026-1-1" }, { checked: null }]) {
      await assert.rejects(sql("it", insert, [ID.d1, "other", { ...provenance, ...invalid }, id]), { code: "23514" });
    }
    await assert.rejects(sql("it", "UPDATE learning_resources SET provenance=NULL WHERE id=$1", [id]), { code: "42501" });
    await api("it", "PATCH", a, 200, { sha256: "a".repeat(64) });
    await api("supt1", "POST", a + "/license-review", 200, review);
    await api("supt1", "POST", a + "/publish", 200);
    const collection = await api("supt1", "POST", "/api/resource-collections", 201, { name: "Archives" });
    const pathToCollection = `/api/resource-collections/${collection.id}`;
    await api("supt1", "POST", pathToCollection + "/items", 201, { resourceId: id });
    await api("supt1", "POST", pathToCollection + "/publish", 200);
    await api("pu", "GET", a, 404);
    await api("p1", "POST", pathToCollection + "/select", 200);
    for (const actor of ["pu", "t1"]) {
      const visible = (await api(actor, "GET", "/api/resources", 200)).filter(r => r.provenance);
      assert.equal(visible.length, 1);
      assert.equal(visible[0].id, id);
      for (const r of [visible[0], await api(actor, "GET", a, 200)]) {
        assert.deepEqual(r.provenance, provenance);
        assert.deepEqual(r.license, { name: drafts[0].license.name, url: provenance.rightsUrl });
      }
    }
    await api("p2", "GET", a, 404);
    await admin.query("UPDATE learning_resources SET provenance=provenance || $2::jsonb WHERE id=$1", [id, { title: "Earlier proposal" }]);
    const rerun = await api("it", "POST", path, 200, body);
    assert.deepEqual(rerun.changed, [provenance.id]);
    assert.equal((await api("it", "GET", a, 200)).provenance.title, "Earlier proposal");
  });
});
