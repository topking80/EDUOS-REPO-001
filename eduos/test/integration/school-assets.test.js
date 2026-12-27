// OPS-06 (slice 1) acceptance: each school's equipment and asset register. The
// school's maintenance staff and principals keep it; the district reads every
// school. An asset is retired, never deleted, and a retired asset no longer
// changes. Other schools, roles and districts are refused, and db/245 refuses
// the same on direct SQL.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const MAINT1 = "a0000000-0000-4000-8000-0000000009a1"; // maintenance at school 1
const MAINT2 = "a0000000-0000-4000-8000-0000000009a2"; // maintenance at school 2

describe("OPS-06 asset register", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {};
  const as = name => client(server.base, sessions[name]);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const add = (name, body) => as(name)("POST", "/api/facilities/assets", body);
  const change = (name, id, body) => as(name)("PATCH", `/api/facilities/assets/${id}`, body);
  const list = async (name, query = "") => expect(await as(name)("GET", `/api/facilities/assets${query}`), 200);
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
    TEACH = ["teacher", USERS.t1[0], ID.s1], PARENT = ["parent", USERS.pa[0], null], P1 = ["principal", USERS.p1[0], ID.s1];
  const refuses = (who, sql, params, codes = "42501") => assert.rejects(asRole(who, sql, params), e => [codes].flat().includes(e.code), `${who[0]}: ${sql}`);
  const fixture = async (school, tag, status = "in_service") => (await admin.query(`INSERT INTO school_assets(district_id,school_id,tag,name,category,status,retired_at,created_by)
    VALUES($1,$2,$3,'Fixture','furniture',$4,CASE WHEN $4='retired' THEN now() END,$5) RETURNING id`, [ID.d1, school, tag, status, MAINT1])).rows[0].id;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [id, sub, school] of [[MAINT1, "assets-m1", ID.s1], [MAINT2, "assets-m2", ID.s2]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,$3,$3,$4,'active')", [id, idp.issuer, sub, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'maintenance',true)", [id, ID.d1, school]);
    }
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "vp1", "t1", "pa", "supt1", "supt2"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    for (const sub of ["assets-m1", "assets-m2"]) sessions[sub] = await login(server.base, idp, sub, { email: `${sub}@test.invalid`, email_verified: true });
  });
  afterEach(async () => { await admin.query("DELETE FROM school_assets"); });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("pages the whole authorized inventory in stable school/tag order", async () => {
    await admin.query(`INSERT INTO school_assets(district_id,school_id,tag,name,category,status,created_by,retired_at)
      SELECT $1,$2,'T-'||lpad(n::text,4,'0'),'Projector','other',
        CASE WHEN n=2001 THEN 'in_repair' WHEN n=2002 THEN 'retired' ELSE 'in_service' END,$3,CASE WHEN n=2002 THEN now() END
      FROM generate_series(1,2002) n`, [ID.d1,ID.s1,MAINT1]);
    expect(await add("assets-m2",{tag:"T-0001",name:"Screen",category:"other"}),201);
    assert.equal((await list("supt1")).length,2000);
    const all = [];
    for (let offset=0;offset<=2000;offset+=200) {
      const r=await as("supt1")("GET","/api/facilities/assets?limit=200&offset="+offset);
      all.push(...expect(r,200));
      assert.equal(r.body.nextOffset,offset===2000 ? null : offset+200);
    }
    assert.equal(all.length,2003);
    assert.equal(new Set(all.map(a=>a.id)).size,2003);
    assert.equal(all.filter(a=>a.tag==="T-0001").length,2);
    assert.deepEqual((await list("p1","?limit=2&offset=2000")).map(a=>a.status),["in_repair","retired"]);
    assert.equal((await list("supt1","?limit=1&status=retired&schoolId="+ID.s1))[0].tag,"T-2002");
    assert.deepEqual(await list("supt2","?limit=50"),[]);
    expect(await as("pa")("GET","/api/facilities/assets?limit=1"),403);
    for(const q of ["limit=0","limit=201","offset=1","limit=2&offset=-1","limit=2&offset=1.2","limit=1&limit=2"])
      expect(await as("supt1")("GET","/api/facilities/assets?"+q),400,"invalid_asset_query");
  });

  it("the school registers, moves, re-grades and retires its assets; a retired asset no longer changes", async () => {
    const cart = expect(await add("assets-m1", { tag: " AV-0012 ", name: "Projector cart", category: "audio_visual", location: "Library" }), 201);
    assert.deepEqual({ ...cart, id: undefined, created_at: undefined },
      { id: undefined, created_at: undefined, school_id: ID.s1, tag: "AV-0012", name: "Projector cart", category: "audio_visual", location: "Library", condition: "good", status: "in_service" });
    assert.equal(Date.parse(cart.created_at) <= Date.now(), true);
    expect(await add("vp1", { tag: "av-0012", name: "Other", category: "other" }), 409, "asset_tag_exists");
    const mats = expect(await add("vp1", { tag: "SP-1", name: "Gym mats", category: "sports", condition: "fair" }), 201);
    assert.equal("location" in mats, false, "null optional keys are left out");
    expect(await add("assets-m2", { tag: "AV-0012", name: "Projector cart", category: "audio_visual" }), 201); // another school may reuse a tag

    const moved = expect(await change("p1", cart.id, { location: "Room 104", condition: "poor", status: "in_repair" }), 200);
    assert.deepEqual([moved.location, moved.condition, moved.status], ["Room 104", "poor", "in_repair"]);
    assert.equal("location" in expect(await change("assets-m1", cart.id, { location: null }), 200), false, "location cleared");
    const retired = expect(await change("assets-m1", cart.id, { status: "retired" }), 200);
    assert.ok(Date.parse(retired.retired_at) <= Date.now());
    expect(await change("assets-m1", cart.id, { condition: "good" }), 409, "asset_retired");

    assert.deepEqual((await list("assets-m1")).map(a => a.tag), ["AV-0012", "SP-1"]);
    assert.deepEqual((await list("assets-m1", "?status=retired")).map(a => a.id), [cart.id]);
    assert.equal((await list("supt1")).length, 3, "the district reads every school");
    assert.equal((await list("supt1", `?schoolId=${ID.s2}`)).length, 1);
    assert.deepEqual(await list("supt2"), [], "another district sees nothing");
    assert.deepEqual((await list("p2")).map(a => a.school_id), [ID.s2]);
  });

  it("refuses other schools, other roles, district writes and bad input", async () => {
    const s1 = await fixture(ID.s1, "T-1");
    for (const who of ["t1", "pa"]) {
      expect(await as(who)("GET", "/api/facilities/assets"), 403, "assets_forbidden");
      expect(await add(who, { tag: "X", name: "X", category: "other" }), 403, "assets_forbidden");
    }
    expect(await add("supt1", { tag: "X", name: "X", category: "other" }), 403, "assets_forbidden");
    expect(await change("supt1", s1, { condition: "fair" }), 403, "assets_forbidden");
    expect(await as("p1")("GET", `/api/facilities/assets?schoolId=${ID.s2}`), 403, "assets_forbidden");
    expect(await change("p2", s1, { condition: "fair" }), 404, "asset_not_found");
    expect(await change("assets-m2", s1, { status: "retired" }), 404, "asset_not_found");
    for (const q of ["?status=lost", "?schoolId=nope"]) expect(await as("supt1")("GET", `/api/facilities/assets${q}`), 400, "invalid_asset_query");
    for (const body of [{}, { tag: "", name: "X", category: "other" }, { tag: "X".repeat(41), name: "X", category: "other" }, { tag: "X", name: "X", category: "vehicle" },
      { tag: "X", name: "X".repeat(121), category: "other" }, { tag: "X", name: "X", category: "other", location: "" }, { tag: "X", name: "X", category: "other", condition: "broken" },
      { tag: 7, name: "X", category: "other" }, { tag: "X", name: "X", category: "other", location: "L".repeat(81) }])
      expect(await add("assets-m1", body), 400, "invalid_asset");
    for (const body of [{}, { status: "lost" }, { condition: "new" }, { location: "" }, { location: 5 }, { tag: "NEW" }, { name: "Renamed" }])
      expect(await change("assets-m1", s1, body), 400, "invalid_asset");
    expect(await change("assets-m1", "not-a-uuid", { condition: "fair" }), 400, "invalid_asset");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM school_assets")).rows[0].n, 1, "refused requests leave nothing behind");
    assert.equal((await admin.query("SELECT condition FROM school_assets WHERE id=$1", [s1])).rows[0].condition, "good");
  });

  it("the database refuses the same on direct SQL as the runtime role", async () => {
    const s1 = await fixture(ID.s1, "D-1"), s2 = await fixture(ID.s2, "D-2"), old = await fixture(ID.s1, "D-3", "retired");
    const read = async who => (await asRole(who, "SELECT id FROM school_assets ORDER BY tag")).rows.map(r => r.id);
    assert.deepEqual(await read(M1), [s1, old]);
    assert.deepEqual(await read(M2), [s2]);
    assert.deepEqual(await read(P1), [s1, old]);
    assert.equal((await read(SUPT)).length, 3);
    assert.deepEqual(await read(["superintendent", USERS.supt2[0], null, ID.d2]), []);
    for (const who of [TEACH, PARENT, ["nurse", USERS.t1[0], ID.s1]]) assert.deepEqual(await read(who), [], who[0]);

    const insert = "INSERT INTO school_assets(district_id,school_id,tag,name,category,created_by) VALUES($1,$2,$3,'X','other',$4)";
    for (const [who, school, by] of [[M2, ID.s1, MAINT2], [M1, ID.s1, MAINT2], [TEACH, ID.s1, USERS.t1[0]], [PARENT, ID.s1, USERS.pa[0]], [SUPT, ID.s1, USERS.supt1[0]]])
      await refuses(who, insert, [ID.d1, school, "N-1", by]);
    assert.equal((await asRole(M1, `${insert} RETURNING id`, [ID.d1, ID.s1, "N-1", MAINT1])).rowCount, 1);
    // A new asset starts in service with the server clock: status and the clocks aren't insert columns.
    await refuses(M1, "INSERT INTO school_assets(district_id,school_id,tag,name,category,status,created_by) VALUES($1,$2,'N-2','X','other','retired',$3)", [ID.d1, ID.s1, MAINT1]);
    await refuses(M1, "INSERT INTO school_assets(district_id,school_id,tag,name,category,created_by,created_at) VALUES($1,$2,'N-3','X','other',$3,'2000-01-01')", [ID.d1, ID.s1, MAINT1]);

    // Updates: other schools, the district and other roles match no row; a retired asset doesn't change.
    for (const [who, id] of [[M2, s1], [SUPT, s1], [TEACH, s1], [["principal", USERS.p2[0], ID.s2], s1]])
      assert.equal((await asRole(who, "UPDATE school_assets SET condition='poor' WHERE id=$1", [id])).rowCount, 0, `${who[0]} ${who[2]}`);
    await refuses(M1, "UPDATE school_assets SET condition='poor' WHERE id=$1", [old], "23514");
    await refuses(M1, "UPDATE school_assets SET tag='Z' WHERE id=$1", [s1]);
    await refuses(M1, "UPDATE school_assets SET retired_at=now() WHERE id=$1", [s1]);
    await refuses(M1, "UPDATE school_assets SET school_id=$2 WHERE id=$1", [s1, ID.s2]);
    const retired = await asRole(M1, "UPDATE school_assets SET status='retired' WHERE id=$1 RETURNING retired_at", [s1]);
    assert.ok(retired.rows[0].retired_at, "the guard sets the retirement time");
    await refuses(M1, "DELETE FROM school_assets WHERE id=$1", [s1]);
  });
});
