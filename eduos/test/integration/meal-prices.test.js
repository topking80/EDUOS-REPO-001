// OPS-10 slice 2: meal prices per school, service and category (db/233,
// src/meal-service-routes.js). The district sets them; the school's lunch
// staff and leaders read them; nobody else does, through the API or direct SQL.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login } from "./harness.js";

const dayIn = z => new Intl.DateTimeFormat("en-CA", { timeZone: z, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const utc = () => new Date().toISOString().slice(0, 10);
// A zone on another date from UTC right now, so the school's day can't be confused with the server's.
const ZONE = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].find(z => dayIn(z) !== utc());
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

const CUSTOM = {
  ls1: ["a0000000-0000-4000-8000-000000000081", "price-lunch-s1", "lunch_staff", ID.d1, ID.s1],
  ls2: ["a0000000-0000-4000-8000-000000000082", "price-lunch-s2", "lunch_staff", ID.d1, ID.s2],
  chief: ["a0000000-0000-4000-8000-000000000083", "price-chief", "chief_of_staff", ID.d1, null],
  itAdmin: ["a0000000-0000-4000-8000-000000000084", "price-it-admin", "it_admin", ID.d1, null]
};
const PUT = id => `/api/meal-service/prices/${id}`;
const LUNCH_PAID = { service: "lunch", category: "paid", priceCents: 325 };

describe("OPS-10 meal prices", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, admin, owner, runtime, today;
  const sessions = {};
  const api = name => async (method, path, body, csrf = true) => {
    const r = await fetch(`${server.base}${path}`, {
      method,
      headers: { cookie: sessions[name].cookie, ...(body === undefined ? {} : { "content-type": "application/json" }), ...(csrf ? { "x-csrf-token": sessions[name].csrf } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await r.text();
    let parsed; try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
    return { status: r.status, body: parsed };
  };
  const read = (name, schoolId) => api(name)("GET", `/api/meal-service/prices${schoolId ? `?schoolId=${schoolId}` : ""}`, undefined, false);
  const set = (name, schoolId, body) => api(name)("PUT", PUT(schoolId), body);
  const expect = (r, status, error) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const actor = name => {
    if (CUSTOM[name]) {
      const [userId, , role, districtId, schoolId] = CUSTOM[name];
      return { userId, role, districtId, schoolId, membershipRole: role };
    }
    const [userId, , , [[d, s, role]]] = USERS[name];
    return { userId, role: role === "vice_principal" ? "principal" : role, districtId: ID[d], schoolId: s ? ID[s] : null, membershipRole: role };
  };
  // Direct SQL as the runtime role with a signed-in person's context; always rolled back.
  const asRuntime = async (name, sql, params = []) => {
    const a = actor(name);
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role',$3,true),
          set_config('app.membership_role',$4,true), set_config('app.school_id',$5,true)`,
        [a.districtId, a.userId, a.role, a.membershipRole, a.schoolId ?? ""]);
      return await runtime.query(sql, params);
    } finally { await runtime.query("ROLLBACK"); }
  };
  const rejects = (name, sql, params, codes) => assert.rejects(asRuntime(name, sql, params), e => [codes].flat().includes(e.code), `${name}: ${sql}`);
  const insertSql = "INSERT INTO meal_prices(district_id, school_id, meal_service, category, price_cents, starts_on, set_by) VALUES($1, $2, $3, $4, $5, $6, $7) RETURNING id";

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    owner = new pg.Client(db.ownerUrl); await owner.connect();
    await admin.query("UPDATE schools SET timezone=$1 WHERE id=$2", [ZONE, ID.s1]);
    for (const [userId, subject, role, districtId, schoolId] of Object.values(CUSTOM)) {
      await admin.query("INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES($1, $2, $3, $3, $4)", [userId, idp.issuer, subject, `${subject}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES($1, $2, $3, $4, true)", [userId, districtId, schoolId, role]);
    }
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["ls1", "ls2", "chief", "itAdmin", "p1", "p2", "vp1", "t1", "pa", "pu", "supt1", "supt2"]) {
      const subject = CUSTOM[name]?.[1] ?? name;
      sessions[name] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
      assert.ok(sessions[name].cookie, `session for ${name}`);
    }
    today = dayIn(ZONE);
  });
  afterEach(async () => { await owner.query("DELETE FROM meal_prices"); });
  after(async () => {
    await server?.stop(); await runtime?.end(); await owner?.end(); await admin?.end(); await idp?.close(); await db?.drop?.();
  });

  it("the district sets prices from the school's day; changes keep history; the school's staff read them", async () => {
    assert.ok(ZONE, "one of the two zones always differs from UTC");
    const since = (await admin.query("SELECT clock_timestamp() AS t")).rows[0].t;
    assert.deepEqual(expect(await read("supt1", ID.s1), 200), { schoolId: ID.s1, current: [], history: [] });
    const first = expect(await set("supt1", ID.s1, LUNCH_PAID), 200);
    assert.deepEqual([first.priceCents, first.changed, first.startsOn.slice(0, 10)], [325, true, today], "the school's date, not UTC's");
    assert.equal(expect(await set("supt1", ID.s1, LUNCH_PAID), 200).changed, false);
    assert.equal(expect(await set("itAdmin", ID.s1, { ...LUNCH_PAID, priceCents: 350 }), 200).changed, true);
    assert.equal(expect(await set("supt1", ID.s1, { service: "lunch", category: "free", priceCents: 0 }), 200).changed, true);
    assert.equal(expect(await set("supt1", ID.s1, { service: "breakfast", category: "reduced", priceCents: 30 }), 200).changed, true);
    for (const [name, school] of [["ls1"], ["p1"], ["vp1"], ["supt1", ID.s1], ["itAdmin", ID.s1]]) {
      const got = expect(await read(name, school), 200, null);
      assert.deepEqual(got.current.map(p => [p.service, p.category, p.priceCents]).sort(),
        [["breakfast", "reduced", 30], ["lunch", "free", 0], ["lunch", "paid", 350]], name);
      assert.deepEqual(got.history.filter(h => h.category === "paid").map(h => [h.priceCents, h.startsOn.slice(0, 10), h.endedOn?.slice(0, 10) ?? null]),
        [[350, today, null], [325, today, today]], name);
    }
    const audits = (await admin.query("SELECT action, detail FROM audit_events WHERE resource_type='meal_price' AND occurred_at >= $1", [since])).rows;
    assert.deepEqual(audits.map(a => a.detail).sort(), ["ended=0", "ended=0", "ended=0", "ended=1"], "IDs and counts only");
  });

  it("nobody else sets or reads: other roles, schools, districts, no CSRF", async () => {
    for (const name of ["p1", "vp1", "ls1", "t1", "pa", "pu", "chief"])
      expect(await set(name, ID.s1, LUNCH_PAID), 403, "forbidden");
    expect(await set("supt2", ID.s1, LUNCH_PAID), 404, "school_not_found");
    expect(await api("supt1")("PUT", PUT(ID.s1), LUNCH_PAID, false), 403);
    assert.equal((await owner.query("SELECT count(*)::int AS n FROM meal_prices")).rows[0].n, 0);
    expect(await set("supt1", ID.s1, LUNCH_PAID), 200);
    for (const name of ["t1", "pa", "pu", "chief"]) expect(await read(name, ID.s1), 403, "forbidden");
    for (const name of ["ls1", "p1"]) expect(await read(name, ID.s2), 403, "forbidden");
    expect(await read("supt2", ID.s1), 404, "school_not_found");
    expect(await read("supt1"), 400, "school_id_required");
    for (const name of ["ls2", "p2"]) assert.deepEqual(expect(await read(name), 200).current, [], `${name} sees only its own school`);
  });

  it("strict input: whole cents, 0-10000, known service and category, free is 0", async () => {
    for (const body of [
      { ...LUNCH_PAID, priceCents: -1 }, { ...LUNCH_PAID, priceCents: 10001 }, { ...LUNCH_PAID, priceCents: 3.25 },
      { ...LUNCH_PAID, priceCents: "325" }, { ...LUNCH_PAID, priceCents: null }, { service: "lunch", category: "paid" },
      { ...LUNCH_PAID, service: "brunch" }, { ...LUNCH_PAID, category: "full" }, { ...LUNCH_PAID, schoolId: ID.s2 },
      { service: "lunch", category: "free", priceCents: 50 }, []
    ]) expect(await set("supt1", ID.s1, body), 400, "invalid_price");
    expect(await set("supt1", ID.s1, "325"), 400, "invalid_json");
    expect(await set("supt1", "not-a-uuid", LUNCH_PAID), 400, "invalid_school_id");
    expect(await read("supt1", "nope"), 400, "invalid_school_id");
    assert.equal((await owner.query("SELECT count(*)::int AS n FROM meal_prices")).rows[0].n, 0);
  });

  it("direct SQL as the runtime role: the policies, guard and grants hold the API's rules", async () => {
    const row = (by = CUSTOM.itAdmin[0], startsOn = today, category = "paid", cents = 325, school = ID.s1) =>
      [insertSql, [ID.d1, school, "lunch", category, cents, startsOn, by]];
    assert.equal((await asRuntime("itAdmin", ...row())).rowCount, 1, "the rules allow a valid row");
    await rejects("itAdmin", ...row(USERS.supt1[0]), ["42501", "23514"]);
    await rejects("itAdmin", ...row(undefined, shift(today, 1)), "23514");
    await rejects("itAdmin", ...row(undefined, shift(today, -1)), "23514");
    await rejects("itAdmin", ...row(undefined, today, "free", 10), "23514");
    for (const name of ["ls1", "p1", "vp1", "t1", "chief"])
      await rejects(name, ...row(actor(name).userId), ["42501", "23514"]);

    const id = (await owner.query(insertSql, [ID.d1, ID.s1, "lunch", "paid", 325, today, USERS.supt1[0]])).rows[0].id;
    await rejects("itAdmin", "UPDATE meal_prices SET price_cents=1 WHERE id=$1", [id], "42501");
    await rejects("itAdmin", "UPDATE meal_prices SET ended_by=$2 WHERE id=$1", [id, USERS.supt1[0]], ["42501", "23514"]);
    await rejects("itAdmin", "DELETE FROM meal_prices WHERE id=$1", [id], "42501");
    for (const name of ["ls1", "p1"])
      assert.equal((await asRuntime(name, "UPDATE meal_prices SET ended_by=$2 WHERE id=$1", [id, actor(name).userId])).rowCount, 0, name);
    for (const name of ["t1", "pa", "chief", "ls2", "p2"])
      assert.equal((await asRuntime(name, "SELECT id FROM meal_prices")).rowCount, 0, `${name} reads nothing`);
    const ended = await asRuntime("itAdmin", "UPDATE meal_prices SET ended_by=$2 WHERE id=$1 RETURNING ended_on::text", [id, CUSTOM.itAdmin[0]]);
    assert.deepEqual(ended.rows, [{ ended_on: today }], "ended on the school's day");
    await owner.query("UPDATE meal_prices SET ended_on=$2, ended_by=$3 WHERE id=$1", [id, today, USERS.supt1[0]]);
    await rejects("itAdmin", "UPDATE meal_prices SET ended_by=$2 WHERE id=$1", [id, CUSTOM.itAdmin[0]], "23514");
  });
});
