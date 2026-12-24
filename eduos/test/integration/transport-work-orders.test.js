import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("TRN-07 bus work orders", { skip }, () => {
  let db, idp, server, admin, appDb, sessions = {}, route, otherRoute;
  const as = name => client(server.base, sessions[name]);
  const open = (name, body) => as(name)("POST", "/api/transport/work-orders", body);
  const close = (name, id, body) => as(name)("POST", `/api/transport/work-orders/${id}/close`, body);
  const list = name => as(name)("GET", "/api/transport/work-orders");
  const asRole = async (role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true),set_config('app.membership_role',$3,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "vp1", "t1", "pa"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    const mk = async (who, name, bus) => {
      const r = await as(who)("POST", "/api/transport/routes", { name, busLabel: bus, direction: "am", stops: [{ name: "Oak Stop" }] });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return r.body.data.id;
    };
    route = await mk("p1", "Work order route", "Bus 7");
    otherRoute = await mk("p2", "Other school route", "Bus 9");
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the principal opens and closes a work order once; the superintendent sees it", async () => {
    const made = await open("p1", { routeId: route, title: "Replace left mirror", detail: "Cracked" });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const id = made.body.data.id;
    // The vice principal acts with the principal's access, as for routes and inspections (db/046).
    for (const name of ["p1", "vp1", "supt1"]) {
      const g = await list(name);
      assert.deepEqual([g.status, g.body.data.map(w => [w.bus_label, w.status])], [200, [["Bus 7", "open"]]], name);
    }
    assert.equal((await close("p1", id, { status: "done" })).status, 400, "a resolution is required");
    const done = await close("p1", id, { status: "done", resolution: "New mirror fitted" });
    assert.deepEqual([done.status, done.body.data.status], [200, "done"]);
    const again = await close("p1", id, { status: "cancelled", resolution: "No" });
    assert.deepEqual([again.status, again.body.error], [409, "work_order_closed"]);
    const row = (await admin.query("SELECT closed_by, closed_at IS NOT NULL AS stamped FROM transport_work_orders WHERE id=$1", [id])).rows[0];
    assert.ok(row.closed_by && row.stamped);
  });

  it("another school, district or role neither reads nor writes; CSRF is required", async () => {
    const id = (await open("p1", { routeId: route, title: "Brake check" })).body.data.id;
    for (const name of ["t1", "pa"]) {
      assert.equal((await list(name)).status, 403, name);
      assert.equal((await open(name, { routeId: route, title: "Nope" })).status, 403, name);
    }
    for (const name of ["p2", "supt2"]) {
      assert.deepEqual((await list(name)).body.data, [], name);
      assert.equal((await open(name, { routeId: route, title: "Nope" })).status, 404, name);
      assert.equal((await close(name, id, { status: "done", resolution: "Nope" })).status, 404, name);
    }
    const noCsrf = await client(server.base, { ...sessions.p1, csrf: "wrong" })("POST", "/api/transport/work-orders", { routeId: route, title: "Nope" });
    assert.equal(noCsrf.status, 403);
  });

  it("the database refuses the same when the runtime role writes directly", async () => {
    const who = (await admin.query("SELECT u.id FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.school_id=$1 AND m.role='principal' LIMIT 1", [ID.s1])).rows[0].id;
    const insert = "INSERT INTO transport_work_orders(district_id,school_id,bus_label,title,opened_by) VALUES($1,$2,$3,'Direct',$4)";
    await asRole("principal", who, ID.s1, insert, [ID.d1, ID.s1, "Bus 7", who]);
    await assert.rejects(asRole("principal", who, ID.s1, insert, [ID.d1, ID.s1, "Bus 9", who]), e => e.code === "23514", "not this school's bus");
    await assert.rejects(asRole("principal", who, ID.s1, insert, [ID.d1, ID.s2, "Bus 9", who]), e => ["42501", "23514"].includes(e.code), "another school");
    await assert.rejects(asRole("teacher", who, ID.s1, insert, [ID.d1, ID.s1, "Bus 7", who]), e => e.code === "42501", "a teacher");
    assert.equal((await asRole("teacher", who, ID.s1, "SELECT * FROM transport_work_orders")).rowCount, 0);
    await assert.rejects(asRole("principal", who, ID.s1, "DELETE FROM transport_work_orders"), e => e.code === "42501");
    await assert.rejects(asRole("principal", who, ID.s1, "UPDATE transport_work_orders SET title='Changed'"), e => e.code === "42501");
    assert.equal((await asRole("principal", who, ID.s1, "UPDATE transport_work_orders SET resolution='rewritten' WHERE status<>'open'")).rowCount, 0, "a closed record stays");
    assert.ok(otherRoute);
  });
});
