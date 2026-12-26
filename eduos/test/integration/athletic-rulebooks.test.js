import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const books = "/api/athletics/rulebooks";
const mods = "/api/athletics/rule-modifications";
const approveSql = "UPDATE athletic_rule_modifications SET status='approved', approved_by=$2 WHERE id=$1";
const withdrawSql = `UPDATE athletic_rule_modifications SET status='withdrawn', withdrawn_by=$2,
  withdraw_reason=$3 WHERE id=$1`;
const reason = { reason: "Local policy changed" };

describe("ATH-05 rulebooks and local modifications", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, activityId, outsideActivityId;
  const sessions = {};
  const as = name => client(server.base, sessions[name]);
  const uid = name => USERS[name][0];
  const post = (name, path, body) => as(name)("POST", path, body);
  const act = (name, path, id, action, body = reason) => post(name, `${path}/${id}/${action}`, body);
  const approve = (id, name = "supt1") => act(name, mods, id, "approve", {});
  const list = (name, path, filter) => as(name)("GET", `${path}?${filter}`);
  const ok = async (response, status) => {
    const r = await response;
    assert.equal(r.status, status, JSON.stringify(r.body));
    return r.body.data;
  };

  async function context(name, { role, district, school } = {}, connection = runtime) {
    const [d, s, r] = USERS[name][3][0];
    await connection.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true),
      set_config('app.role',$3,true), set_config('app.user_id',$4,true)`,
    [district ?? ID[d], school ?? (s ? ID[s] : ""), role ?? r, uid(name)]);
  }

  async function sql(name, query, args, options = {}) {
    await runtime.query(`BEGIN ISOLATION LEVEL ${options.isolation || "READ COMMITTED"}`);
    try {
      await context(name, options);
      return await runtime.query(query, args);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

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
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["vp1", "p1", "p2", "t1", "pa", "pu", "supt1", "supt1b", "supt2"]) {
      sessions[name] = await login(server.base, idp, name, { email_verified: true });
      assert.equal(sessions[name].status, 303);
    }
    for (const [principal, school, director] of [["p1", ID.s1, "vp1"], ["p2", ID.s2, "p2"]]) {
      const r = await as(principal)("POST", `/api/schools/${school}/athletic-directors`, { userId: uid(director) });
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    const sport = await as("p1")("POST", "/api/activities", { kind: "sport", title: "Basketball", status: "published" });
    assert.equal(sport.status, 201, JSON.stringify(sport.body));
    activityId = sport.body.data.id;
    outsideActivityId = (await admin.query(`INSERT INTO school_activities
      (district_id,school_id,kind,title,status,created_by) VALUES ($1,$2,'sport','Track','published',$3)
      RETURNING id`, [ID.d2, ID.sd2, uid("supt2")])).rows[0].id;
  });

  after(async () => {
    await server?.stop();
    await runtime?.end();
    await admin?.end();
    await idp?.close();
    await db?.drop();
  });

  const edition = overrides => ({
    associationRef: "us-tx-uil", activityId, seasonLabel: "2098–99", title: "Basketball rules",
    editionLabel: "2098 edition", effectiveFrom: "2098-01-01", effectiveTo: "2098-06-30", ...overrides,
  });
  const record = (overrides, name = "supt1") => ok(post(name, books, edition(overrides)), 201);
  const change = rulebookId => ({
    rulebookId, sectionRef: "3.1", summary: "Shorten the warm-up period", rationale: "Shared gym schedule",
  });
  const propose = (id, name = "vp1") => ok(post(name, mods, change(id)), 201);
  const insertBookSql = `INSERT INTO athletic_rulebooks
    (district_id,activity_id,association_ref,season_label,title,edition_label,effective_from,effective_to,publisher_url,recorded_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`;
  const bookArgs = (name, overrides, district = ID.d1, by = uid(name)) => {
    const b = edition(overrides);
    return [district, b.activityId, b.associationRef, b.seasonLabel, b.title, b.editionLabel,
      b.effectiveFrom, b.effectiveTo, b.publisherUrl, by];
  };
  const insertBook = (name, overrides, district, by) => sql(name, insertBookSql, bookArgs(name, overrides, district, by));
  const insertMod = (name, id, by = uid(name)) => sql(name, `INSERT INTO athletic_rule_modifications
    (district_id,rulebook_id,section_ref,summary,rationale,proposed_by)
    VALUES ($1,$2,'3.1','Shorter warm-up','Shared gym schedule',$3)`, [ID.d1, id, by]);
  const retireSql = "UPDATE athletic_rulebooks SET status='retired', retired_by=$2, retire_reason=$3 WHERE id=$1";
  const checkApproval = (id, name = "supt1") => sql(name, approveSql, [id, uid(name)]);

  it("serializes overlapping editions and preserves retired history", async () => {
    const b = await record({ publisherUrl: null });
    assert.equal(b.status, "active");
    assert.equal(Object.hasOwn(b, "publisherUrl"), false);
    const touch = { effectiveFrom: b.effectiveTo, effectiveTo: "2098-07-31" };
    const reverseTouch = { effectiveFrom: "2097-12-01", effectiveTo: b.effectiveFrom };
    for (const overlap of [touch, reverseTouch]) {
      assert.equal((await post("supt1", books, edition(overlap))).status, 409);
      await assert.rejects(insertBook("supt1", overlap), { code: "23P01" });
    }
    const adjacent = await record({ effectiveFrom: "2098-07-01", effectiveTo: "2098-07-01" });
    assert.equal(adjacent.effectiveTo, "2098-07-01");
    const publisherUrl = "https://example.org:8443/rules?edition=1#basketball";
    assert.equal((await record({ associationRef: "nfhs", publisherUrl })).publisherUrl, publisherUrl);
    await assert.rejects(sql("supt1", insertBookSql, bookArgs("supt1", { associationRef: "nfhs" }),
      { isolation: "REPEATABLE READ" }), { code: "25000" });
    const otherSport = await ok(post("p1", "/api/activities", { kind: "sport", title: "Track", status: "published" }), 201);
    await record({ activityId: otherSport.id });

    const concurrent = edition({ associationRef: "us-ca-cif" });
    await runtime.query("BEGIN");
    let pending, waiting = false;
    try {
      await context("supt1");
      await runtime.query(insertBookSql, bookArgs("supt1", concurrent));
      pending = post("supt1b", books, concurrent);
      for (let i = 0; i < 100 && !waiting; i++) {
        const { rows: [lock] } = await admin.query(`SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory'
          AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())) AS waiting`);
        waiting = lock.waiting;
        if (!waiting) await setTimeout(10);
      }
    } finally {
      await runtime.query("COMMIT");
    }
    assert.equal((await pending).status, 409);
    assert.ok(waiting);

    for (const value of [null, " \t "]) {
      assert.equal((await act("supt1", books, b.id, "retire", { reason: value })).status, 400);
      await assert.rejects(sql("supt1", retireSql, [b.id, uid("supt1"), value]), { code: "23514" });
    }
    assert.equal((await ok(act("supt1", books, b.id, "retire"), 200)).retireReason, reason.reason);
    assert.equal((await act("supt1", books, b.id, "retire")).status, 409);
    await assert.rejects(sql("supt1", retireSql.replace("'retired'", "'active'"), [adjacent.id, uid("supt1"), reason.reason]),
      { code: "23514" });
    await assert.rejects(sql("supt1", retireSql, [b.id, uid("supt1"), reason.reason]), { code: "23514" });
    const replacement = await record({ editionLabel: "Revised edition" });
    assert.notEqual(replacement.id, b.id);
    const history = await ok(list("p1", books, `activityId=${activityId}`), 200);
    assert.equal(history.find(row => row.id === b.id).status, "retired");
  });

  it("enforces roles, actor identity, sport scope and district isolation", async () => {
    const b = await record({ associationRef: "us-nj-njsiaa" }, "supt1b");
    const foreign = await record({ activityId: outsideActivityId }, "supt2");
    const p = await propose(b.id);
    for (const [name, actionStatus, readStatus] of [
      ["p1", 403, 200], ["t1", 404, 403], ["pa", 404, 403], ["pu", 404, 403], ["supt2", 404, 404],
    ]) {
      assert.equal((await act(name, books, b.id, "retire")).status, actionStatus, name);
      assert.equal((await approve(p.id, name)).status, actionStatus, name);
      assert.equal((await act(name, mods, p.id, "withdraw")).status, actionStatus, name);
      assert.equal((await list(name, mods, `rulebookId=${b.id}`)).status, readStatus, name);
      assert.equal((await sql(name, retireSql, [b.id, uid(name), reason.reason])).rowCount, 0, name);
      assert.equal((await checkApproval(p.id, name)).rowCount, 0, name);
      assert.equal((await sql(name, withdrawSql, [p.id, uid(name), reason.reason])).rowCount, 0, name);
      assert.equal((await sql(name, "SELECT id FROM athletic_rule_modifications WHERE id=$1", [p.id])).rowCount,
        Number(readStatus === 200), name);
      if (name !== "supt2") {
        assert.equal((await post(name, books, edition())).status, 403, name);
        await assert.rejects(insertBook(name, { associationRef: "us-ny-nysphsaa" }), { code: "42501" });
        assert.equal((await post(name, mods, change(b.id))).status, actionStatus, name);
        await assert.rejects(insertMod(name, b.id), { code: "42501" });
      }
    }
    assert.equal((await post("p2", mods, change(b.id))).status, 404);
    assert.equal((await approve(p.id, "p2")).status, 404);
    assert.equal((await checkApproval(p.id, "p2")).rowCount, 0);
    assert.equal((await sql("p2", withdrawSql, [p.id, uid("p2"), reason.reason])).rowCount, 0);
    assert.equal((await act("p2", mods, p.id, "withdraw")).status, 404);
    await assert.rejects(insertMod("p2", b.id), { code: "42501" });
    assert.equal((await list("supt1", books, `activityId=${outsideActivityId}`)).status, 404);
    assert.equal((await list("supt1", mods, `rulebookId=${foreign.id}`)).status, 404);
    assert.equal((await post("supt1", mods, change(foreign.id))).status, 404);
    await assert.rejects(insertMod("supt1", foreign.id), { code: "23503", constraint: "athletic_rule_modification_rulebook_fk" });
    assert.equal((await sql("supt1", "SELECT id FROM athletic_rulebooks WHERE id=$1", [foreign.id])).rowCount, 0);
    const club = await ok(post("p1", "/api/activities", { kind: "club", title: "Chess", status: "published" }), 201);
    for (const invalid of [{ activityId: outsideActivityId }, { activityId: randomUUID() }, { activityId: club.id }]) {
      assert.equal((await post("supt1", books, edition(invalid))).status, 404);
      await assert.rejects(insertBook("supt1", invalid), { code: "23514", constraint: "rulebook_activity_not_found" });
    }
    await assert.rejects(insertBook("supt1", { associationRef: "nfhs" }, ID.d1, uid("p1")), { code: "42501" });
    await assert.rejects(insertMod("vp1", b.id, uid("p1")), { code: "42501" });
    await assert.rejects(sql("supt1", retireSql, [b.id, uid("p1"), reason.reason]), { code: "42501" });
    await assert.rejects(sql("supt1", approveSql, [p.id, uid("supt1b")]), { code: "42501" });
    await assert.rejects(sql("vp1", withdrawSql, [p.id, uid("p1"), reason.reason]), { code: "42501" });
    assert.equal((await sql("supt1", approveSql, [p.id, uid("supt1")], { school: ID.s1 })).rowCount, 0);
    await assert.rejects(checkApproval(p.id, "vp1"), { code: "42501" });
    await assert.rejects(sql("vp1", approveSql.replace(" WHERE", ", withdrawn_by=$3 WHERE"),
      [p.id, uid("supt1"), uid("vp1")]), { code: "42501" });
    await assert.rejects(insertBook("supt1", {}, ID.d2), { code: "42501" });
    const wrongSchool = await sql("supt1", retireSql, [b.id, uid("supt1"), reason.reason], { school: ID.s1 });
    assert.equal(wrongSchool.rowCount, 0);
    await assert.rejects(sql("supt1", insertBookSql, bookArgs("supt1", { associationRef: "us-oh-ohsaa" }),
      { school: ID.s1 }), { code: "42501" });
    const csrf = await fetch(server.base + mods, { method: "POST",
      headers: { cookie: sessions.vp1.cookie, "content-type": "application/json" }, body: JSON.stringify(change(b.id)) });
    assert.equal(csrf.status, 403);
    assert.equal((await ok(list("p2", mods, "rulebookId=" + b.id), 200))[0].id, p.id);
  });

  it("keeps original terms and approval history immutable", async () => {
    const b = await record({ associationRef: "us-fl-fhsaa" }, "supt1b");
    const p = await propose(b.id, "supt1b");
    assert.equal((await approve(p.id, "supt1b")).status, 403);
    await assert.rejects(checkApproval(p.id, "supt1b"), { code: "23514" });
    for (const [table, column, query, args] of [
      ["athletic_rulebooks", "title", retireSql.replace(" WHERE", ", title='Changed' WHERE"), [b.id, uid("supt1"), reason.reason]],
      ["athletic_rule_modifications", "summary", approveSql.replace(" WHERE", ", summary='Changed' WHERE"), [p.id, uid("supt1")]],
    ]) {
      await assert.rejects(sql("supt1", query, args), { code: "42501" });
      try {
        await admin.query(`GRANT UPDATE (${column}) ON ${table} TO "${db.names.app}"`);
        await assert.rejects(sql("supt1", query, args), { code: "23514" });
      } finally {
        await admin.query(`REVOKE UPDATE (${column}) ON ${table} FROM "${db.names.app}"`);
      }
      await assert.rejects(sql("supt1", `DELETE FROM ${table} WHERE id=$1`, [args[0]]), { code: "42501" });
    }
    assert.equal((await ok(approve(p.id), 200)).approvedBy, uid("supt1"));
    assert.equal((await approve(p.id)).status, 409);
    await assert.rejects(checkApproval(p.id), { code: "23514" });
    await assert.rejects(sql("vp1", withdrawSql.replace(" WHERE", ", approved_by=$4 WHERE"),
      [p.id, uid("vp1"), reason.reason, uid("supt1b")]), { code: "23514" });
    for (const value of [null, " \t "]) {
      assert.equal((await act("vp1", mods, p.id, "withdraw", { reason: value })).status, 400);
      await assert.rejects(sql("vp1", withdrawSql, [p.id, uid("vp1"), value]), { code: "23514" });
    }
    const withdrawn = await ok(act("vp1", mods, p.id, "withdraw"), 200);
    assert.equal(withdrawn.status, "withdrawn");
    assert.equal(withdrawn.approvedBy, uid("supt1"));
    assert.equal((await act("vp1", mods, p.id, "withdraw")).status, 409);
    await assert.rejects(sql("vp1", withdrawSql, [p.id, uid("vp1"), reason.reason]), { code: "23514" });
    const pending = await propose(b.id);
    assert.equal((await ok(act("vp1", mods, pending.id, "withdraw"), 200)).approvedBy, undefined);
    await ok(act("supt1", books, b.id, "retire"), 200);
    const { rows: audit } = await admin.query(`SELECT DISTINCT action, detail FROM audit_events
      WHERE resource_type IN ('athletic_rulebook','athletic_rule_modification') ORDER BY action`);
    assert.deepEqual(audit, ["approve", "propose", "record", "retire", "withdraw"].map(action => ({ action, detail: null })));
  });

  it("checks active parent and expiration at approval and waits for in-flight retirement", async () => {
    const retired = await record({ associationRef: "us-ga-ghsa" }, "supt1b");
    const expired = await record({ effectiveFrom: "2000-01-01", effectiveTo: "2000-06-30" }, "supt1b");
    const expiredMod = await propose(expired.id);
    assert.equal((await approve(expiredMod.id)).body.error, "rulebook_expired");
    await assert.rejects(checkApproval(expiredMod.id), { code: "23514", constraint: "rulebook_expired" });
    const { rows: [{ today }] } = await admin.query("SELECT current_date::text AS today");
    const endsToday = await record({ effectiveFrom: today, effectiveTo: today }, "supt1b");
    await ok(approve((await propose(endsToday.id)).id), 200);

    const p = await propose(retired.id);
    await admin.query("BEGIN");
    let pending, waiting = false;
    try {
      await admin.query(retireSql, [retired.id, uid("supt1b"), reason.reason]);
      pending = approve(p.id, "supt1b");
      for (let i = 0; i < 100 && !waiting; i++) {
        const { rows: [lock] } = await runtime.query(`SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='transactionid'
          AND NOT granted AND pid <> pg_backend_pid()) AS waiting`);
        waiting = lock.waiting;
        if (!waiting) await setTimeout(10);
      }
    } finally {
      await admin.query("COMMIT");
    }
    assert.equal((await pending).body.error, "rulebook_retired");
    assert.ok(waiting);
    assert.equal((await approve(p.id)).body.error, "rulebook_retired");
    await assert.rejects(checkApproval(p.id), { code: "23514", constraint: "rulebook_retired" });
    assert.equal((await post("vp1", mods, change(retired.id))).body.error, "rulebook_retired");
    await assert.rejects(insertMod("vp1", retired.id), { code: "23514", constraint: "rulebook_retired" });
    await ok(act("vp1", mods, p.id, "withdraw"), 200);
  });

  it("rejects invalid input and applies separate account limits", async () => {
    for (const publisherUrl of ["http://example.org/rules", "https://", "https://u@example.org",
      "https://example.org:99999/rules", "https://example.org/bad path", "https://example.org/back\\slash"]) {
      assert.equal((await post("supt1b", books, edition({ publisherUrl }))).status, 400);
      await assert.rejects(insertBook("supt1b", { publisherUrl }), { code: "23514" });
    }
    assert.equal((await list("supt1", books, `activityId=${activityId}&extra=1`)).status, 400);
    const filter = `activityId=${activityId}`;
    for (let i = 0; i < 30; i++) await ok(list("p2", books, filter), 200);
    assert.equal((await list("p2", books, filter)).status, 429);
    await ok(list("vp1", books, filter), 200);
  });
});
