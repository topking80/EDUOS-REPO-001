// APP-13 (1.4) acceptance: maintenance parts inventory. The school's
// maintenance staff and principals keep their school's parts; stock moves
// through a ledger and never goes below zero; a part used is tied to one of
// the school's facilities work orders. The district reads every school. Other
// schools, roles and districts are refused, and db/243 refuses the same on
// direct SQL.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const MAINT1 = "a0000000-0000-4000-8000-0000000008a1"; // maintenance at school 1
const MAINT2 = "a0000000-0000-4000-8000-0000000008a2"; // maintenance at school 2

describe("APP-13 parts inventory", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {};
  const as = name => client(server.base, sessions[name]);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const addPart = (name, body) => as(name)("POST", "/api/facilities/parts", body);
  const move = (name, part, body) => as(name)("POST", `/api/facilities/parts/${part}/movements`, body);
  const parts = async (name, query = "") => expect(await as(name)("GET", `/api/facilities/parts${query}`), 200);
  // Direct SQL as the runtime role in someone's context, rolled back.
  const asRole = async ([role, user, school, district = ID.d1], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),
        set_config('app.school_id',$4,true)`, [district, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const M1 = ["maintenance", MAINT1, ID.s1], M2 = ["maintenance", MAINT2, ID.s2], SUPT = ["superintendent", USERS.supt1[0], null],
    TEACH = ["teacher", USERS.t1[0], ID.s1], PARENT = ["parent", USERS.pa[0], null];
  const refuses = async (who, sql, params, codes) => assert.rejects(asRole(who, sql, params), e => [codes].flat().includes(e.code), `${who[0]}: ${sql}`);
  const moveSql = "INSERT INTO facility_part_movements(district_id,school_id,part_id,change,reason,work_id,recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7)";
  const partSql = "INSERT INTO facility_parts(district_id,school_id,name,created_by) VALUES($1,$2,$3,$4)";
  const work = async (school, domain) => (await admin.query(`INSERT INTO school_service_work(district_id,school_id,domain,kind,summary,created_by)
    VALUES($1,$2,$3,'repair','Fixture',$4) RETURNING id`, [ID.d1, school, domain, USERS.p1[0]])).rows[0].id;
  const fixturePart = async (school, name, stock) => {
    const id = (await admin.query("INSERT INTO facility_parts(district_id,school_id,name,created_by) VALUES($1,$2,$3,$4) RETURNING id", [ID.d1, school, name, MAINT1])).rows[0].id;
    if (stock) await admin.query("INSERT INTO facility_part_movements(district_id,school_id,part_id,change,reason,recorded_by) VALUES($1,$2,$3,$4,'received',$5)", [ID.d1, school, id, stock, MAINT1]);
    return id;
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, school] of [[MAINT1, "parts-m1", ID.s1], [MAINT2, "parts-m2", ID.s2]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,$3,$3,$4,'active')", [id, idp.issuer, sub, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'maintenance',true)", [id, ID.d1, school]);
    }
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "t1", "pa", "supt1", "supt2"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    for (const sub of ["parts-m1", "parts-m2"]) sessions[sub] = await login(server.base, idp, sub, { email: `${sub}@test.invalid`, email_verified: true });
  });
  afterEach(async () => {
    await admin.query("DELETE FROM facility_part_movements"); await admin.query("DELETE FROM facility_parts");
    await admin.query("DELETE FROM school_service_work WHERE district_id=$1", [ID.d1]);
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("the school keeps its parts; stock is received, used on a work order and corrected, never below zero", async () => {
    const filter = expect(await addPart("parts-m1", { name: " HVAC filter 20x25 ", unit: "box", reorderAt: 2 }), 201);
    assert.deepEqual({ name: filter.name, unit: filter.unit, reorder_at: filter.reorder_at, on_hand: filter.on_hand, low: filter.low, school_id: filter.school_id },
      { name: "HVAC filter 20x25", unit: "box", reorder_at: 2, on_hand: 0, low: true, school_id: ID.s1 });
    expect(await addPart("parts-m1", { name: "hvac FILTER 20x25" }), 409, "part_exists");
    const bulb = expect(await addPart("vp1", { name: "LED bulb" }), 201);
    assert.equal(bulb.unit, "each");
    expect(await addPart("parts-m2", { name: "LED bulb" }), 201, null); // another school may use the same name

    assert.equal(expect(await move("parts-m1", filter.id, { reason: "received", change: 5, note: "Delivery 12" }), 201).on_hand, 5);
    const order = await work(ID.s1, "facilities");
    const used = expect(await move("p1", filter.id, { reason: "used", change: -2, workId: order }), 201);
    assert.equal(used.on_hand, 3); assert.equal(used.work_id, order); assert.ok(!("note" in used));
    expect(await move("parts-m1", filter.id, { reason: "used", change: -4, workId: order }), 409, "not_enough_stock");
    assert.equal(expect(await move("parts-m1", filter.id, { reason: "correction", change: -1 }), 201).on_hand, 2);
    const listed = (await parts("parts-m1")).find(p => p.id === filter.id);
    assert.equal(listed.on_hand, 2); assert.equal(listed.low, true);
    assert.equal(expect(await as("parts-m1")("PATCH", `/api/facilities/parts/${filter.id}`, { reorderAt: 1 }), 200).low, false);
    assert.deepEqual(expect(await as("supt1")("GET", `/api/facilities/parts/${filter.id}/movements`), 200).map(m => m.change), [-1, -2, 5]);

    assert.deepEqual((await parts("p1")).map(p => p.name), ["HVAC filter 20x25", "LED bulb"]);
    assert.deepEqual((await parts("p2")).map(p => p.name), ["LED bulb"]);
    assert.equal((await parts("supt1")).length, 3);
    assert.equal((await parts("supt1", `?schoolId=${ID.s2}`)).length, 1);
    assert.equal((await parts("supt2")).length, 0, "another district sees nothing");
  });

  it("a movement sent again with its Idempotency-Key is written once", async () => {
    const part = await fixturePart(ID.s1, "Belt", 2);
    const order = await work(ID.s1, "facilities");
    const send = (name, body, key) => fetch(`${server.base}/api/facilities/parts/${part}/movements`, { method: "POST", body: JSON.stringify(body),
      headers: { cookie: sessions[name].cookie, "x-csrf-token": sessions[name].csrf, "content-type": "application/json", "idempotency-key": key } })
      .then(async r => ({ status: r.status, body: await r.json() }));
    const used = { reason: "used", change: -2, workId: order }, key = "belt-entry-000000001";
    // A refused entry leaves its key free.
    expect(await send("parts-m1", { ...used, change: -3 }, key), 409, "not_enough_stock");
    const [a, b] = await Promise.all([send("parts-m1", used, key), send("parts-m1", used, key)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 201], JSON.stringify([a.body, b.body]));
    assert.equal((await send("parts-m1", used, key)).body.data.duplicate, true); // though the stock is now zero
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM facility_part_movements WHERE part_id=$1 AND reason='used'", [part])).rows[0].n, 1);
    // Another person's same key is their own; a bad key is refused.
    expect(await send("p1", { reason: "received", change: 1 }, key), 201);
    expect(await send("parts-m1", { reason: "received", change: 1 }, "short"), 400, "invalid_idempotency_key");
  });

  it("other roles, schools and bad input are refused through the API", async () => {
    const part = await fixturePart(ID.s1, "Mop head", 3), s2Order = await work(ID.s2, "facilities"), counseling = await work(ID.s1, "counseling");
    for (const who of ["t1", "pa", "supt1"]) {
      expect(await addPart(who, { name: "Hose" }), 403, "parts_forbidden");
      expect(await move(who, part, { reason: "received", change: 1 }), 403, "parts_forbidden");
      expect(await as(who)("PATCH", `/api/facilities/parts/${part}`, { reorderAt: 4 }), 403, "parts_forbidden");
    }
    for (const who of ["t1", "pa"]) expect(await as(who)("GET", "/api/facilities/parts"), 403, "parts_forbidden");
    expect(await as("p1")("GET", `/api/facilities/parts?schoolId=${ID.s2}`), 403, "parts_forbidden");
    expect(await as("supt1")("GET", "/api/facilities/parts?schoolId=x"), 400, "invalid_school_id");
    // Another school's part is not found, to read or to change.
    expect(await move("parts-m2", part, { reason: "received", change: 1 }), 404, "part_not_found");
    expect(await as("parts-m2")("PATCH", `/api/facilities/parts/${part}`, { reorderAt: 4 }), 404, "part_not_found");
    expect(await as("parts-m2")("GET", `/api/facilities/parts/${part}/movements`), 404, "part_not_found");
    for (const order of [s2Order, counseling]) expect(await move("parts-m1", part, { reason: "used", change: -1, workId: order }), 404, "work_order_not_found");
    for (const body of [{ name: "" }, { name: "x".repeat(121) }, { name: "Hose", unit: "" }, { name: "Hose", reorderAt: -1 }, { name: "Hose", reorderAt: 1.5 }, { name: 4 }])
      expect(await addPart("parts-m1", body), 400, "invalid_part");
    for (const body of [{ reason: "received", change: 0 }, { reason: "received", change: -1 }, { reason: "received", change: 1, workId: s2Order },
      { reason: "used", change: -1 }, { reason: "used", change: 1, workId: s2Order }, { reason: "correction", change: 1, workId: s2Order },
      { reason: "lost", change: -1 }, { reason: "received", change: "2" }, { reason: "received", change: 1, note: "" }, { reason: "received", change: 1, note: 7 }])
      expect(await move("parts-m1", part, body), 400, "invalid_part_movement");
    expect(await as("parts-m1")("PATCH", `/api/facilities/parts/${part}`, { reorderAt: "2" }), 400, "invalid_part");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM facility_part_movements")).rows[0].n, 1, "only the fixture's stock");
  });

  it("the database holds the same scope, the ledger and the stock on direct SQL", async () => {
    const part = await fixturePart(ID.s1, "Hinge", 2), s1Order = await work(ID.s1, "facilities"), s2Order = await work(ID.s2, "facilities"),
      counseling = await work(ID.s1, "counseling");
    assert.equal((await asRole(M1, `${moveSql} RETURNING id`, [ID.d1, ID.s1, part, -2, "used", s1Order, MAINT1])).rowCount, 1);
    // The school is the part's, whatever the caller sends.
    assert.equal((await asRole(M1, `${moveSql} RETURNING school_id`, [ID.d1, ID.s2, part, 1, "received", null, MAINT1])).rows[0].school_id, ID.s1);
    await refuses(M1, moveSql, [ID.d1, ID.s1, part, -3, "used", s1Order, MAINT1], "23514");
    for (const order of [s2Order, counseling]) await refuses(M1, moveSql, [ID.d1, ID.s1, part, -1, "used", order, MAINT1], "23514");
    // Only a part used is tied to a work order, and it always is.
    await refuses(M1, moveSql, [ID.d1, ID.s1, part, -1, "used", null, MAINT1], "23514");
    await refuses(M1, moveSql, [ID.d1, ID.s1, part, 1, "received", s1Order, MAINT1], "23514");
    for (const [who, user] of [[M2, MAINT2], [TEACH, USERS.t1[0]], [PARENT, USERS.pa[0]], [SUPT, USERS.supt1[0]], [M1, USERS.p1[0]]])
      await refuses(who, moveSql, [ID.d1, ID.s1, part, 1, "received", null, user], ["42501", "23514"]);
    for (const [who, user, school] of [[M2, MAINT2, ID.s1], [TEACH, USERS.t1[0], ID.s1], [SUPT, USERS.supt1[0], ID.s1], [M1, USERS.p1[0], ID.s1]])
      await refuses(who, partSql, [ID.d1, school, "Hose", user], "42501");
    assert.equal((await asRole(M1, `${partSql} RETURNING id`, [ID.d1, ID.s1, "Hose", MAINT1])).rowCount, 1);
    // The ledger and the clock are the database's.
    await refuses(M1, "INSERT INTO facility_part_movements(district_id,school_id,part_id,change,reason,recorded_by,recorded_at) VALUES($1,$2,$3,1,'received',$4,now())", [ID.d1, ID.s1, part, MAINT1], "42501");
    await refuses(M1, "INSERT INTO facility_parts(district_id,school_id,name,created_by,created_at) VALUES($1,$2,'Hose',$3,now())", [ID.d1, ID.s1, MAINT1], "42501");
    for (const sql of ["UPDATE facility_part_movements SET change=100", "DELETE FROM facility_part_movements", "DELETE FROM facility_parts", "UPDATE facility_parts SET name='x'"])
      await refuses(M1, sql, [], "42501");
    assert.equal((await asRole(M2, "UPDATE facility_parts SET reorder_at=9 WHERE id=$1", [part])).rowCount, 0, "another school can't change the level");
    assert.equal((await asRole(SUPT, "UPDATE facility_parts SET reorder_at=9 WHERE id=$1", [part])).rowCount, 0, "the district reads, the school keeps");
    assert.equal((await asRole(M1, "UPDATE facility_parts SET reorder_at=9 WHERE id=$1", [part])).rowCount, 1);
    await fixturePart(ID.s2, "Valve", 1);
    for (const [table, counts] of [["facility_parts", [1, 1, 2, 0, 0, 0]], ["facility_part_movements", [1, 1, 2, 0, 0, 0]]])
      for (const [i, who] of [M1, M2, SUPT, TEACH, PARENT, ["superintendent", USERS.supt2[0], null, ID.d2]].entries())
        assert.equal((await asRole(who, `SELECT id FROM ${table}`)).rowCount, counts[i], `${table} ${who[0]} ${who[2]}`);
  });
});
