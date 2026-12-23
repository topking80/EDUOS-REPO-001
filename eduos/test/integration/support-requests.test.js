// HD-02 (docs/HELP-DESK-ROADMAP.md): support requests. An adult makes, reads,
// replies to and closes their own requests in the school context they are in.
// Who else reads them is the queue's business (support-queue.test.js), pupils have
// none, and db/375 refuses the same on direct SQL as the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("HD-02 support requests", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, mine;
  const sessions = {};
  const as = name => client(server.base, sessions[name]);
  const body = { category: "technical", impact: "degraded", subject: " Reports page is blank ", description: "It stays blank after sign-in." };
  const create = (who, over = {}) => as(who)("POST", "/api/support/requests", { ...body, ...over });
  const asRole = async ([role, user, school, district = ID.d1], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [district, user, role, school]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const T1 = ["teacher", USERS.t1[0], ID.s1];
  const insert = `INSERT INTO support_requests(district_id,school_id,requester_user_id,category,impact,subject,description)
    VALUES($1,$2,$3,'other','question','s','d')`;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["t1", "p1", "vp1", "pa", "pu", "supt1", "supt2", "p2s"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a requester makes, lists, reads, replies to and closes their own request", async () => {
    const made = await create("t1");
    assert.equal(made.status, 201, JSON.stringify(made.body));
    mine = made.body.data.id;
    assert.match(made.body.data.reference, /^HD-[0-9A-F]{10}$/);
    assert.equal(made.body.data.status, "new");
    assert.equal(made.body.data.subject, "Reports page is blank");
    assert.deepEqual((await as("t1")("GET", "/api/support/requests")).body.data.map(r => r.id), [mine]);
    assert.equal((await as("t1")("POST", `/api/support/requests/${mine}/replies`, { body: "Still blank today." })).status, 201);
    const got = (await as("t1")("GET", `/api/support/requests/${mine}`)).body.data;
    assert.equal(got.description, body.description);
    assert.deepEqual(got.replies.map(r => [r.body, r.mine]), [["Still blank today.", true]]);
    assert.ok(new Date(got.updatedAt) > new Date(got.createdAt), "a reply moves updatedAt");
    assert.equal((await as("t1")("POST", `/api/support/requests/${mine}/close`, {})).body.data.status, "closed");
    assert.equal((await as("t1")("POST", `/api/support/requests/${mine}/replies`, { body: "x" })).body.error, "request_closed");
    assert.equal((await as("t1")("POST", `/api/support/requests/${mine}/close`, {})).body.error, "request_closed");
    const trail = (await admin.query("SELECT action, detail AS d FROM audit_events WHERE resource_type='support_request' AND resource_id=$1", [mine])).rows;
    assert.deepEqual(trail.map(r => r.action).sort(), ["close", "create", "reply"]);
    assert.ok(!trail.some(r => /blank/i.test(r.d)), "no request text in the audit log");
  });

  it("parents, leaders and district staff have their own; nobody reads another's", async () => {
    const open = (await create("t1")).body.data.id;
    for (const who of ["pa", "p1", "vp1", "supt1"]) assert.equal((await create(who)).status, 201, who);
    for (const who of ["pa", "p1", "vp1", "supt1", "supt2"]) {
      assert.equal((await as(who)("GET", `/api/support/requests/${open}`)).status, 404, who);
      assert.equal((await as(who)("POST", `/api/support/requests/${open}/replies`, { body: "x" })).status, 404, who);
      assert.equal((await as(who)("POST", `/api/support/requests/${open}/close`, {})).status, 404, who);
      assert.ok(!(await as(who)("GET", "/api/support/requests")).body.data.some(r => r.id === open), who);
    }
    for (const who of [["principal", USERS.p2[0], ID.s2], ["superintendent", USERS.supt1[0], ""], ["teacher", USERS.t1[0], ID.s2], ["teacher", USERS.t1[0], ID.s1, ID.d2]]) {
      assert.equal((await asRole(who, "SELECT 1 FROM support_requests WHERE id=$1", [open])).rowCount, 0, who.join());
      assert.equal((await asRole(who, "SELECT 1 FROM support_request_replies")).rowCount, 0, who.join());
      assert.equal((await asRole(who, "UPDATE support_requests SET status='closed' WHERE id=$1", [open])).rowCount, 0, who.join());
      await assert.rejects(asRole(who, "INSERT INTO support_request_replies(district_id,request_id,author_user_id,body) VALUES($1,$2,$3,'x')", [who[3] || ID.d1, open, who[1]]), e => e.code === "42501", who.join());
    }
  });

  it("a request stays in the school context it was made in", async () => {
    const made = (await create("p2s")).body.data.id;
    const moved = await as("p2s")("GET", "/api/memberships");
    const other = moved.body.data.find(m => m.school_id === ID.s2);
    const switched = await as("p2s")("POST", "/api/session/membership", { membershipId: other.id });
    assert.equal(switched.status, 200);
    const cookie = switched.headers.get("set-cookie").split(";")[0];
    const there = client(server.base, { cookie });
    assert.equal((await there("GET", `/api/support/requests/${made}`)).status, 404);
    assert.deepEqual((await there("GET", "/api/support/requests")).body.data, []);
  });

  it("pupils and closed roles have no requests, in the API or the database", async () => {
    assert.equal((await create("pu")).status, 403);
    assert.equal((await as("pu")("GET", "/api/support/requests")).status, 403);
    for (const role of ["pupil", "volunteer", "chief_of_staff", "athletic_trainer"])
      await assert.rejects(asRole([role, USERS.pu[0], ID.s1], insert, [ID.d1, ID.s1, USERS.pu[0]]), e => e.code === "42501", role);
  });

  it("the database refuses forged owners, forged status and edits", async () => {
    const open = (await create("t1")).body.data.id;
    await assert.rejects(asRole(T1, insert, [ID.d1, ID.s1, USERS.p1[0]]), e => e.code === "42501", "another requester");
    await assert.rejects(asRole(T1, insert, [ID.d1, ID.s2, USERS.t1[0]]), e => e.code === "42501", "another school");
    await assert.rejects(asRole(T1, "UPDATE support_requests SET status='resolved' WHERE id=$1", [open]), e => e.code === "23514");
    for (const [column, value] of [["status", "resolved"], ["reference", "HD-FORGED"], ["created_at", "2000-01-01"]])
      await assert.rejects(asRole(T1, insert.replace("description)", `description,${column})`).replace("'d')", "'d',$4)"), [ID.d1, ID.s1, USERS.t1[0], value]), e => e.code === "42501", column);
    await assert.rejects(asRole(T1, "INSERT INTO support_request_replies(district_id,request_id,author_user_id,body,created_at) VALUES($1,$2,$3,'x','2000-01-01')", [ID.d1, open, USERS.t1[0]]), e => e.code === "42501", "a backdated reply");
    await as("t1")("POST", `/api/support/requests/${open}/close`, {});
    await assert.rejects(asRole(T1, "UPDATE support_requests SET status='new' WHERE id=$1", [open]), e => e.code === "23514", "no reopening");
    for (const sql of ["UPDATE support_requests SET subject='y'", "DELETE FROM support_requests",
      "UPDATE support_request_replies SET body='y'", "DELETE FROM support_request_replies"])
      await assert.rejects(asRole(T1, sql), e => e.code === "42501", sql);
  });

  it("bad input is refused", async () => {
    for (const over of [{ category: "safety" }, { impact: "urgent" }, { subject: "  " }, { subject: "a".repeat(121) },
      { description: "a".repeat(4001) }, { description: "a\u0000b" }, { description: 5 }, { extra: 1 }])
      assert.equal((await create("t1", over)).status, 400, JSON.stringify(over).slice(0, 60));
    assert.equal((await as("t1")("GET", "/api/support/requests/nope")).status, 400);
    assert.equal((await as("t1")("POST", `/api/support/requests/${mine}/replies`, { body: "" })).status, 400);
    assert.equal((await client(server.base, { cookie: sessions.t1.cookie })("POST", "/api/support/requests", body)).status, 403, "CSRF");
  });
});
