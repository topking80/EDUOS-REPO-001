// HD-04 (docs/HELP-DESK-ROADMAP.md): who answers support requests. The school's
// principal and vice principal work its queue; the district sees its own staff's
// requests and only those a school escalates. db/380 holds the same rules.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("HD-04 support queue", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb;
  const sessions = {};
  const as = name => client(server.base, sessions[name]);
  const make = async who => (await as(who)("POST", "/api/support/requests", { category: "technical", impact: "blocked", subject: "Cannot sign in", description: "d" })).body.data.id;
  const act = (who, id, body) => as(who)("POST", `/api/support/queue/${id}`, body);
  const mine = async (who, id) => (await as(who)("GET", `/api/support/requests/${id}`)).body.data;
  const queueIds = async who => (await as(who)("GET", "/api/support/queue")).body.data.map(r => r.id);
  const asRole = async ([role, user, school, district = ID.d1], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [district, user, role, school]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const T1 = ["teacher", USERS.t1[0], ID.s1], P1 = ["principal", USERS.p1[0], ID.s1];

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["t1", "pa", "p1", "p2", "vp1", "supt1", "supt2"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("only the school's leads see a school request; the district sees it once escalated", async () => {
    const id = await make("t1");
    for (const who of ["p1", "vp1"]) assert.ok((await queueIds(who)).includes(id), who);
    for (const who of ["p2", "supt1", "supt2"]) {
      assert.ok(!(await queueIds(who)).includes(id), who);
      assert.equal((await as(who)("GET", `/api/support/queue/${id}`)).status, 404, who);
      assert.equal((await act(who, id, { status: "triaged", priority: "low" })).status, 404, who);
      assert.equal((await as(who)("POST", `/api/support/queue/${id}/replies`, { body: "x" })).status, 404, who);
    }
    for (const who of ["t1", "pa"]) {
      assert.equal((await as(who)("GET", "/api/support/queue")).status, 403, who);
      assert.equal((await act(who, id, { status: "triaged", priority: "low" })).status, 403, who);
    }
    assert.deepEqual((await as("p1")("GET", "/api/support/requests")).body.data, [], "a lead's own list stays their own");
    assert.equal((await as("p1")("GET", `/api/support/requests/${id}`)).status, 404);
    assert.equal((await as("p1")("POST", `/api/support/requests/${id}/close`, {})).status, 404);

    assert.equal((await act("p1", id, { escalate: true })).status, 200);
    assert.ok((await queueIds("supt1")).includes(id));
    assert.ok(!(await queueIds("supt2")).includes(id), "another district");
    assert.equal((await as("supt1")("POST", `/api/support/queue/${id}/replies`, { body: "District here." })).status, 201);
    const own = await make("supt1");
    assert.ok((await queueIds("supt1")).includes(own), "district staff's own go to the district queue");
    assert.ok(!(await queueIds("p1")).includes(own));
    const reads = (await admin.query("SELECT actor_role FROM audit_events WHERE action='read' AND resource_type='support_queue'")).rows;
    assert.ok(reads.some(r => r.actor_role === "superintendent"), "staff reads are audited");
  });

  it("triage, assign, ask, resolve, reopen and close", async () => {
    const id = await make("t1");
    assert.equal((await act("p1", id, { status: "resolved" })).body.error, "invalid_transition");
    assert.equal((await act("p1", id, { status: "triaged" })).body.error, "priority_required");
    assert.equal((await act("p1", id, { status: "triaged", priority: "high" })).status, 200);
    assert.equal((await act("p1", id, { status: "assigned" })).body.error, "invalid_assignee", "nobody to assign");
    for (const who of ["t1", "p2", "supt1"]) assert.equal((await act("p1", id, { status: "assigned", assigneeUserId: USERS[who][0] })).body.error, "invalid_assignee", who);
    const detail = (await as("p1")("GET", `/api/support/queue/${id}`)).body.data;
    assert.deepEqual(detail.assignees.map(a => a.userId).sort(), [USERS.p1[0], USERS.vp1[0]].sort());
    const assigned = await act("p1", id, { status: "assigned", assigneeUserId: USERS.vp1[0] });
    assert.equal(assigned.body.data.assigneeName, "Vice Principal S1");
    assert.equal((await act("vp1", id, { status: "waiting_on_requester" })).status, 200);
    assert.equal((await as("vp1")("POST", `/api/support/queue/${id}/replies`, { body: "Which browser?" })).status, 201);
    assert.equal((await as("t1")("POST", `/api/support/requests/${id}/replies`, { body: "Firefox." })).status, 201);
    assert.equal((await mine("t1", id)).status, "in_progress", "the answer puts it back in progress");
    assert.deepEqual((await mine("t1", id)).replies.map(r => r.mine), [false, true]);
    assert.equal((await as("t1")("POST", `/api/support/requests/${id}/reopen`, {})).body.error, "not_resolved");
    assert.equal((await act("p1", id, { status: "resolved" })).status, 200);
    assert.equal((await as("t1")("POST", `/api/support/requests/${id}/reopen`, {})).body.data.status, "in_progress");
    assert.equal((await act("p1", id, { status: "resolved" })).status, 200);
    assert.equal((await act("p1", id, { status: "in_progress" })).body.error, "reason_required");
    assert.equal((await act("p1", id, { status: "in_progress", reason: "Still broken." })).status, 200);
    assert.equal((await mine("t1", id)).replies.at(-1).body, "Still broken.");
    assert.equal((await act("p1", id, { status: "resolved" })).status, 200);
    // The guard owns resolved_at, so age it with triggers off.
    await admin.query("SET session_replication_role = replica");
    await admin.query("UPDATE support_requests SET resolved_at = now() - interval '15 days' WHERE id=$1", [id]);
    await admin.query("SET session_replication_role = DEFAULT");
    assert.equal((await as("t1")("POST", `/api/support/requests/${id}/reopen`, {})).body.error, "invalid_transition", "too long ago");
    assert.equal((await act("p1", id, { status: "closed" })).status, 200);
    assert.equal((await act("p1", id, { priority: "low" })).body.error, "request_closed");
  });

  it("the database holds the same rules for the runtime role", async () => {
    const id = await make("t1");
    for (const sql of ["UPDATE support_requests SET priority='urgent' WHERE id=$1", "UPDATE support_requests SET escalated_at=now() WHERE id=$1",
      "UPDATE support_requests SET status='triaged' WHERE id=$1"])
      await assert.rejects(asRole(T1, sql, [id]), e => e.code === "23514", sql);
    await assert.rejects(asRole(P1, "UPDATE support_requests SET status='resolved' WHERE id=$1", [id]), e => e.code === "23514");
    await assert.rejects(asRole(P1, "UPDATE support_requests SET assignee_user_id=$2 WHERE id=$1", [id, USERS.t1[0]]), e => e.code === "23514");
    for (const sql of ["UPDATE support_requests SET resolved_at=now()", "UPDATE support_requests SET subject='y'", "DELETE FROM support_requests"])
      await assert.rejects(asRole(P1, sql), e => e.code === "42501", sql);
    for (const who of [["principal", USERS.p2[0], ID.s2], ["superintendent", USERS.supt1[0], ""], ["teacher", USERS.p1[0], ID.s1], ["principal", USERS.p1[0], ID.s1, ID.d2]])
      assert.equal((await asRole(who, "SELECT 1 FROM support_requests WHERE id=$1", [id])).rowCount, 0, who.join());
    assert.equal((await asRole(P1, "SELECT 1 FROM support_requests WHERE id=$1", [id])).rowCount, 1);
  });

  it("tells the right people, in words that say nothing about the request", async () => {
    await admin.query("DELETE FROM notification_outbox");
    const sent = async () => {
      const list = (await admin.query("DELETE FROM notification_outbox WHERE channel='in_app' RETURNING recipient_user_id AS u, kind, title, body, ref_id")).rows;
      for (const n of list) assert.ok(n.kind === "support" && n.body === null && !/sign in/i.test(n.title), n.title);
      return list.map(n => Object.keys(USERS).find(k => USERS[k][0] === n.u)).sort();
    };
    const id = await make("pa");
    assert.deepEqual(await sent(), ["p1", "vp1"], "the school's leads, for a family's request");
    await act("p1", id, { status: "triaged", priority: "low" });
    assert.deepEqual(await sent(), [], "triage is the queue's own business");
    await act("p1", id, { status: "assigned", assigneeUserId: USERS.vp1[0] });
    assert.deepEqual(await sent(), ["vp1"]);
    await as("p1")("POST", `/api/support/queue/${id}/replies`, { body: "Looking." });
    assert.deepEqual(await sent(), ["pa"]);
    await as("pa")("POST", `/api/support/requests/${id}/replies`, { body: "Thanks." });
    assert.deepEqual(await sent(), ["vp1"], "only the assignee");
    await act("vp1", id, { status: "resolved" });
    assert.deepEqual(await sent(), ["pa"]);
    await as("pa")("POST", `/api/support/requests/${id}/reopen`, {});
    assert.deepEqual(await sent(), ["vp1"]);
    await act("p1", id, { escalate: true });
    assert.deepEqual(await sent(), ["supt1", "supt1b"]);
    await act("p1", id, { escalate: true });
    assert.deepEqual(await sent(), [], "already escalated");
    await make("p1");
    assert.deepEqual(await sent(), ["vp1"], "nobody is told of their own");
  });

  it("counts the caller's queue without names or text", async () => {
    const rows = (await as("p2")("GET", "/api/support/queue/summary")).body.data;
    assert.deepEqual(rows, [], "another school's queue is empty");
    const mineOnly = (await as("p1")("GET", "/api/support/queue/summary")).body.data;
    assert.ok(mineOnly.length && mineOnly.every(r => Object.keys(r).join() === "status,category,count" && r.count > 0));
    assert.equal((await as("t1")("GET", "/api/support/queue/summary")).status, 403);
  });

  it("bad queue input is refused", async () => {
    const id = await make("t1");
    for (const bad of [{}, { status: "new" }, { priority: "p1" }, { assigneeUserId: "x" }, { escalate: false }, { extra: 1 }, { reason: "only a reason" }])
      assert.equal((await act("p1", id, bad)).status, 400, JSON.stringify(bad));
    assert.equal((await as("p1")("GET", "/api/support/queue?status=nope")).status, 400);
    assert.equal((await act("supt1", await make("supt1"), { escalate: true })).status, 403, "nothing above the district");
  });

  it("HD-05: metrics count unanswered requests across districts, with no tenant detail", async () => {
    await make("t1");
    const fresh = (await admin.query("SELECT count(*)::int AS n FROM support_requests WHERE status='new'")).rows[0].n;
    await admin.query("SET session_replication_role = replica");
    await admin.query("UPDATE support_requests SET created_at = now() - interval '3 days' WHERE id=(SELECT id FROM support_requests WHERE status='new' LIMIT 1)");
    await admin.query("SET session_replication_role = DEFAULT");
    const rows = (await appDb.query("SELECT * FROM eduos_support_backlog()")).rows;
    assert.deepEqual(rows.map(r => [r.queue, r.state, Number(r.jobs)]), [["support", "ready", fresh]]);
    assert.ok(rows[0].oldest_seconds > 2 * 86400);
    assert.deepEqual(Object.keys(rows[0]), ["queue", "state", "jobs", "oldest_seconds"]);
    assert.equal((await appDb.query("SELECT count(*)::int AS n FROM support_requests")).rows[0].n, 0, "the role itself still sees no rows without a tenant");
  });

  it("an old open request stays on the first page, and the rest follow", async () => {
    const insert = (status, ageDays, n) => admin.query(`INSERT INTO support_requests(district_id,school_id,requester_user_id,category,impact,subject,description,status,created_at)
      SELECT $1,$2,$3,'technical','question','Paging '||g,'d',$4,now()-make_interval(days=>$5::int) FROM generate_series(1,$6::int) g`, [ID.d1, ID.s1, USERS.vp1[0], status, ageDays, n]);
    await insert("new", 90, 1);
    await insert("closed", 1, 100);
    const total = (await admin.query("SELECT count(*)::int AS n FROM support_requests WHERE requester_user_id=$1", [USERS.vp1[0]])).rows[0].n;
    const first = (await as("vp1")("GET", "/api/support/requests")).body;
    assert.equal(first.data.length, 100);
    assert.equal(first.page.nextOffset, 100);
    assert.equal(first.data[0].status, "new", "the 90-day-old open request leads");
    const rest = (await as("vp1")("GET", "/api/support/requests?offset=100")).body;
    assert.equal(rest.page.nextOffset, null);
    assert.equal(new Set([...first.data, ...rest.data].map(r => r.id)).size, total);
    const queue = (await as("vp1")("GET", "/api/support/queue?limit=50")).body;
    assert.equal(queue.data.length, 50);
    assert.equal(queue.page.nextOffset, 50);
  });
});
