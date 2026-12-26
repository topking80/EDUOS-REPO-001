// DIST-LINKS slice 1 (db/333): the district's and each school's own official web
// pages, against real PostgreSQL as the runtime role. Everyone in the district
// reads them; the superintendent sets the district's and any school's; a
// principal or vice principal sets only their own school's; nobody else writes;
// only https addresses with a real host are kept; a new link of the same kind
// replaces the old; another district sees nothing; and the database refuses the
// same on direct SQL.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("DIST-LINKS district and school pages", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, s = {};
  const as = name => client(server.base, s[name]);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const add = (name, body) => as(name)("POST", "/api/district/pages", body);
  const pages = async name => expect(await as(name)("GET", "/api/district/pages"), 200);
  // Direct SQL as the runtime role in someone's context, rolled back.
  const asRole = async ([role, user, school, membershipRole], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query(`SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),
        set_config('app.school_id',$4,true),set_config('app.membership_role',$5,true)`, [ID.d1, user, role, school ?? "", membershipRole ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], SUPT = ["superintendent", USERS.supt1[0], null], TEACH = ["teacher", USERS.t1[0], ID.s1],
    PARENT = ["parent", USERS.pa[0], ID.s1];

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "vp1", "t1", "pa"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("starts empty; the superintendent sets district and school links that a parent then reads", async () => {
    const empty = await pages("pa");
    assert.deepEqual(empty.district.links, []);
    assert.equal(empty.district.canEdit, false);
    assert.ok(empty.kinds.board);

    const home = expect(await add("supt1", { kind: "home", url: "https://www.d1.example.org/" }), 201);
    assert.equal(home.replaced, false);
    expect(await add("supt1", { schoolId: ID.s1, kind: "calendar", url: "https://s1.d1.example.org/calendar" }), 201);
    expect(await add("supt1", { kind: "other", title: "Strategic plan", url: "https://www.d1.example.org/plan" }), 201);

    const seen = await pages("pa");
    assert.deepEqual(seen.district.links.map(l => [l.kind, l.title, l.url]),
      [["home", "Home page", "https://www.d1.example.org/"], ["other", "Strategic plan", "https://www.d1.example.org/plan"]]);
    const s1 = seen.schools.find(x => x.id === ID.s1);
    assert.equal(s1.mine, true);
    assert.equal(s1.canEdit, false);
    assert.deepEqual(s1.links.map(l => l.url), ["https://s1.d1.example.org/calendar"]);
    assert.equal(seen.schools[0].id, ID.s1, "the reader's own school comes first");

    const supt = await pages("supt1");
    assert.equal(supt.district.canEdit, true);
    assert.ok(supt.schools.every(x => x.canEdit));
  });

  it("a new link of the same kind replaces the old one", async () => {
    const r = expect(await add("supt1", { kind: "home", url: "https://district1.example.org/" }), 201);
    assert.equal(r.replaced, true);
    const homes = (await pages("t1")).district.links.filter(l => l.kind === "home");
    assert.deepEqual(homes.map(l => l.url), ["https://district1.example.org/"]);
    const kept = await admin.query("SELECT count(*)::int AS n FROM district_page_links WHERE kind='home' AND school_id IS NULL AND retired_at IS NOT NULL");
    assert.equal(kept.rows[0].n, 1, "the old link is retired, not deleted");
  });

  it("a principal and a vice principal set only their own school's links", async () => {
    expect(await add("p1", { schoolId: ID.s1, kind: "athletics", url: "https://s1.d1.example.org/athletics" }), 201);
    expect(await add("vp1", { schoolId: ID.s1, kind: "enrollment", url: "https://s1.d1.example.org/enroll" }), 201);
    expect(await add("p1", { kind: "board", url: "https://www.d1.example.org/board" }), 403, "forbidden");
    expect(await add("p1", { schoolId: ID.s2, kind: "home", url: "https://s2.d1.example.org/" }), 403, "forbidden");
    const mine = await pages("p1");
    assert.equal(mine.district.canEdit, false);
    assert.equal(mine.schools.find(x => x.id === ID.s1).canEdit, true);
    const s2link = expect(await add("supt1", { schoolId: ID.s2, kind: "home", url: "https://s2.d1.example.org/" }), 201);
    expect(await as("p1")("POST", `/api/district/pages/${s2link.id}/retire`, {}), 403, "forbidden");
    expect(await as("p2")("POST", `/api/district/pages/${s2link.id}/retire`, {}), 200);
    expect(await as("p2")("POST", `/api/district/pages/${s2link.id}/retire`, {}), 404, "link_not_found");
  });

  it("teachers and families can't add or remove links", async () => {
    const link = (await pages("t1")).district.links[0];
    for (const name of ["t1", "pa"]) {
      expect(await add(name, { kind: "calendar", url: "https://www.d1.example.org/calendar" }), 403, "forbidden");
      expect(await as(name)("POST", `/api/district/pages/${link.id}/retire`, {}), 403, "forbidden");
    }
  });

  it("keeps only https addresses with a real host, and Other page needs a name", async () => {
    for (const url of ["http://www.d1.example.org/", "javascript:alert(1)", "https://user:pw@www.d1.example.org/", "https://10.0.0.5/", "https://localhost/",
      "https://www.d1.example.org:8443/", "https://www.d1.example.org/ space", `https://www.d1.example.org/${"a".repeat(500)}`, "", null])
      expect(await add("supt1", { kind: "calendar", url }), 400, "invalid_page_link");
    expect(await add("supt1", { kind: "other", url: "https://www.d1.example.org/x" }), 400, "invalid_page_link");
    expect(await add("supt1", { kind: "flyer", url: "https://www.d1.example.org/x" }), 400, "invalid_page_link");
    expect(await add("supt1", { schoolId: "not-a-uuid", kind: "home", url: "https://www.d1.example.org/x" }), 400, "invalid_page_link");
    expect(await add("supt1", { schoolId: ID.sd2, kind: "home", url: "https://www.d2.example.org/" }), 404, "school_not_found");
  });

  it("carries the district's state so the state screens can point to these pages", async () => {
    assert.equal((await pages("pa")).district.stateCode, null);
    expect(await as("supt1")("PUT", "/api/district/state", { stateCode: "TN" }), 200);
    assert.equal((await pages("pa")).district.stateCode, "TN");
    assert.equal((await pages("supt2")).district.stateCode, null, "another district's state isn't shown");
  });

  it("another district sees none of these links", async () => {
    const other = await pages("supt2");
    assert.deepEqual(other.district.links, []);
    assert.ok(other.schools.every(x => x.links.length === 0));
  });

  it("the database refuses the same writes on direct SQL", async () => {
    const insert = (who, school) => asRole(who, `INSERT INTO district_page_links(district_id,school_id,kind,url,added_by) VALUES($1,$2,'calendar','https://x.example.org/',$3)`,
      [ID.d1, school, who[1]]);
    await assert.rejects(insert(P1, null), /row-level security/, "a principal can't add a district link");
    await assert.rejects(insert(P1, ID.s2), /row-level security/, "a principal can't add another school's link");
    await assert.rejects(insert(TEACH, ID.s1), /row-level security/);
    await assert.rejects(insert(PARENT, ID.s1), /row-level security/);
    await assert.rejects(asRole(SUPT, `INSERT INTO district_page_links(district_id,kind,url,added_by) VALUES($1,'other','https://x.example.org/',$2)`, [ID.d1, USERS.supt1[0]]),
      /check constraint/, "Other page needs a name");
    await assert.rejects(asRole(SUPT, `INSERT INTO district_page_links(district_id,kind,url,added_by) VALUES($1,'board','http://x.example.org/',$2)`, [ID.d1, USERS.supt1[0]]),
      /check constraint/, "http is refused");
    const n = await asRole(TEACH, `UPDATE district_page_links SET retired_at=now(),retired_by=$1 WHERE retired_at IS NULL`, [USERS.t1[0]]);
    assert.equal(n.rowCount, 0, "a teacher can't retire links");
    await assert.rejects(asRole(SUPT, `DELETE FROM district_page_links`), /permission denied/);
    await assert.rejects(asRole(SUPT, `UPDATE district_page_links SET url='https://evil.example.org/'`), /permission denied/);
  });
});
