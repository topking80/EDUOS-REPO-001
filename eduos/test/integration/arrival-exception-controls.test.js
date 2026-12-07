// Arrival exceptions: acknowledge, assign and the history read had no route test.
// Each has the positive case, bad input, an unknown id, and who must not get in.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const NIL = "00000000-0000-4000-8000-000000000000";
const KIND = "handoff_awaiting_receipt";

describe("arrival exception controls", { skip, concurrency: false }, () => {
  let db, idp, server, admin, s = {};
  const as = name => client(server.base, s[name]);
  const rowsOf = async (sql, args = []) => (await admin.query(sql, args)).rows;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "pa", "supt1"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("acknowledge, assign and history are for the school's principal and the district; nothing else changes", async () => {
    const h = (await admin.query(`INSERT INTO arrival_handoffs(district_id,school_id,student_id,method,status,initiated_by,received_by,received_at)
      VALUES($1,$2,$3,'walk_in','received',$4,$4,now()) RETURNING id`, [ID.d1, ID.s1, ID.alice, USERS.p1[0]])).rows[0].id;
    const ack = `/api/arrival/exceptions/${h}/${KIND}/acknowledge`, assign = `/api/arrival/exceptions/${h}/${KIND}/assign`;

    // Bad input and unknown ids.
    assert.equal((await as("p1")("POST", `/api/arrival/exceptions/not-a-uuid/${KIND}/acknowledge`, {})).status, 400);
    assert.equal((await as("p1")("POST", `/api/arrival/exceptions/${h}/bogus_kind/acknowledge`, {})).status, 400);
    assert.equal((await as("p1")("POST", `/api/arrival/exceptions/${NIL}/${KIND}/acknowledge`, {})).status, 404);
    assert.equal((await as("p1")("POST", assign, { assignedTo: "not-a-uuid" })).status, 400);
    assert.equal((await as("p1")("POST", assign, {})).status, 400, "an assignee is required (null clears it)");
    assert.equal((await as("p1")("POST", `/api/arrival/exceptions/${h}/bogus_kind/assign`, { assignedTo: null })).status, 400);
    assert.equal((await as("p1")("POST", assign, { assignedTo: USERS.pa[0] })).status, 400, "a parent cannot be assigned");
    assert.equal((await as("p1")("POST", assign, { assignedTo: USERS.p2[0] })).status, 400, "another school's principal cannot be assigned");
    // Who must not get in.
    for (const who of ["t1", "pa"]) for (const [p, b] of [[ack, {}], [assign, { assignedTo: null }]])
      assert.equal((await as(who)("POST", p, b)).status, 403, `${who} ${p.split("/").pop()}`);
    assert.equal((await as("p2")("POST", ack, {})).status, 404, "another school's principal cannot see the handoff");
    assert.equal((await as("p2")("POST", assign, { assignedTo: null })).status, 404);
    assert.equal((await rowsOf("SELECT count(*)::int n FROM arrival_exception_resolutions"))[0].n, 0, "every refusal left nothing behind");

    // Assign a teacher at the school, then acknowledge.
    const a = await as("p1")("POST", assign, { assignedTo: USERS.t1[0] });
    assert.equal(a.status, 200, JSON.stringify(a.body)); assert.equal(a.body.data.assigned_to, USERS.t1[0]);
    const k = await as("supt1")("POST", ack, {});
    assert.equal(k.status, 200, JSON.stringify(k.body)); assert.equal(k.body.data.status, "acknowledged");
    assert.equal(k.body.data.assigned_to, USERS.t1[0], "acknowledging keeps the assignee");
    const cleared = await as("p1")("POST", assign, { assignedTo: null });
    assert.equal(cleared.status, 200); assert.equal(cleared.body.data.assigned_to, null);
    assert.equal(cleared.body.data.status, "acknowledged", "assigning does not undo the acknowledgement");

    // A resolved exception stays resolved when acknowledged again.
    assert.equal((await as("p1")("POST", `/api/arrival/exceptions/${h}/${KIND}/resolve`, { note: "Done." })).status, 200);
    const again = await as("p1")("POST", ack, {});
    assert.equal(again.status, 200); assert.equal(again.body.data.status, "resolved");

    // History: leads only, scoped, in order, with the assignee in the detail and no note leak to others.
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("GET", `/api/arrival/exceptions/${h}/history`)).status, 403, who);
    assert.equal((await as("p1")("GET", "/api/arrival/exceptions/not-a-uuid/history")).status, 400);
    assert.equal((await as("p1")("GET", `/api/arrival/exceptions/${NIL}/history`)).status, 404);
    assert.equal((await as("p2")("GET", `/api/arrival/exceptions/${h}/history`)).status, 404, "another school's principal");
    for (const who of ["p1", "supt1"]) {
      const hist = await as(who)("GET", `/api/arrival/exceptions/${h}/history`);
      assert.equal(hist.status, 200, JSON.stringify(hist.body));
      assert.deepEqual(hist.body.data.map(e => e.event), ["assigned", "acknowledged", "assigned", "resolved", "acknowledged"], who);
      assert.deepEqual(hist.body.data[0].detail, { assignedTo: USERS.t1[0] });
    }
    const audits = await rowsOf("SELECT count(*)::int n FROM audit_events WHERE resource_type='arrival_exception'");
    assert.equal(audits[0].n, 5, "one audit event per change");
  });
});
