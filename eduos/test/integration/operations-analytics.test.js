// OPS-16 acceptance: school operations analytics are counts of the facilities and
// meal-service queues, plus supply requests once a school has at least five (slice 2). A principal reads their own school, the superintendent every
// school; nobody else reads any; no item text, people or health or counseling counts appear.
// Slice 4: library checkouts per school per week, a week shown only once it has five.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const STAFF = { nurse1: "nurse", counselor1: "counselor", maint1: "maintenance", lunch1: "lunch_staff", lib1: "librarian" };

describe("OPS-16 operations analytics", { skip }, () => {
  let db, idp, server, admin, s = {};
  const as = name => client(server.base, s[name]);
  const add = (name, domain, body) => as(name)("POST", `/api/school-operations/${domain}`, { kind: "other", priority: "normal", summary: `${domain} secret task`, ...body });
  const setStatus = (name, domain, id, status) => as(name)("POST", `/api/school-operations/${domain}/${id}/status`, { status });
  const read = name => as(name)("GET", "/api/operations-analytics");
  const row = (list, school, domain) => list.find(r => r.schoolId === school && r.domain === domain);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [sub, role] of Object.entries(STAFF)) {
      const id = crypto.randomUUID();
      await admin.query("INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES ($1,$2,$3,$3,$4)", [id, idp.issuer, sub, `${sub}@d1.test`]);
      await admin.query("INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES ($1,$2,$3,$4,true)", [id, ID.d1, ID.s1, role]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of [...Object.keys(STAFF), "p1", "p2", "vp1", "t1", "pa", "pu", "supt1", "supt2"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("counts the facilities and meal queues; leaves out health and counseling, text and people", async () => {
    const a = (await add("maint1", "facilities", { priority: "urgent" })).body.data.id;
    const b = (await add("maint1", "facilities", { priority: "low" })).body.data.id;
    const c = (await add("maint1", "facilities", {})).body.data.id;
    await setStatus("maint1", "facilities", b, "in_progress");
    await setStatus("maint1", "facilities", c, "completed");
    await admin.query("UPDATE school_service_work SET updated_at = now() - interval '31 days' WHERE id = $1", [c]);
    const d = (await add("maint1", "facilities", {})).body.data.id;
    await setStatus("maint1", "facilities", d, "completed");
    await admin.query("UPDATE school_service_work SET created_at = now() - interval '9 days 3 hours' WHERE id = $1", [a]);
    await add("lunch1", "meal_service", { priority: "high" });
    await add("nurse1", "health_office", { kind: "supply" });
    await add("counselor1", "counseling", { kind: "schedule_change" });
    const r = await read("p1");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const fac = row(r.body.data, ID.s1, "facilities"), meal = row(r.body.data, ID.s1, "meal_service");
    assert.deepEqual(fac, { schoolId: ID.s1, schoolName: fac.schoolName, domain: "facilities", open: 1, inProgress: 1, completedLast30Days: 1, highPriorityOpen: 1, oldestOpenDays: 9 });
    assert.deepEqual([meal.open, meal.highPriorityOpen, meal.oldestOpenDays], [1, 1, 0]);
    assert.equal(r.body.data.length, 2, "only the facilities and meal queues");
    const text = JSON.stringify(r.body);
    assert.ok(!/secret|created_by|assigned|summary|details/i.test(text), "no item text and no people");
    const audits = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='operations_analytics'")).rows;
    assert.ok(audits.length >= 1 && audits.every(x => /^rows=\d+$/.test(x.detail)), "audit events carry counts only");
  });

  it("a vice principal reads their school; another school's principal sees nothing of it; the superintendent sees each school", async () => {
    assert.equal((await read("vp1")).body.data.length, 2);
    assert.deepEqual((await read("p2")).body.data, [], "no rows, and none of S1's counts");
    const sup = (await read("supt1")).body.data;
    assert.ok(sup.length >= 2 && sup.every(x => x.schoolId === ID.s1));
    await add("p2", "facilities", {});
    const after2 = (await read("supt1")).body.data;
    assert.ok(row(after2, ID.s2, "facilities") && row(after2, ID.s1, "facilities"), "both schools, separately");
    assert.equal(row((await read("p2")).body.data, ID.s2, "facilities").open, 1);
    assert.ok((await read("p2")).body.data.every(x => x.schoolId === ID.s2), "a principal sees only their own school");
    const done = (await add("p2", "meal_service", {})).body.data.id;
    await setStatus("p2", "meal_service", done, "completed");
    const closedOnly = row((await read("p2")).body.data, ID.s2, "meal_service");
    assert.deepEqual([closedOnly.open, closedOnly.completedLast30Days, "oldestOpenDays" in closedOnly], [0, 1, false], "no open item, so no age key (no null keys)");
  });

  it("nobody else reads it", async () => {
    for (const who of ["t1", "pa", "pu", "maint1", "lunch1", "nurse1", "counselor1", "lib1"]) assert.equal((await read(who)).status, 403, who);
    const anon = await fetch(`${server.base}/api/operations-analytics`);
    assert.ok([401, 403].includes(anon.status), "signed-out callers are refused");
  });
  it("slice 2: supply-request counts appear only once a school has five requests, and respect school boundaries", async () => {
    const ask = (name, n) => as(name)("POST", "/api/school-supplies", { item: `paper ${n}`, quantity: 1 });
    const readSupply = async (name, school) => row((await read(name)).body.data, school, "supply_requests");
    for (let i = 0; i < 4; i++) assert.equal((await ask("t1", i)).status, 201);
    assert.equal(await readSupply("p1", ID.s1), undefined, "four requests: under the minimum, nothing shown");
    assert.equal(await readSupply("supt1", ID.s1), undefined, "the superintendent is held to the same minimum");
    assert.equal((await ask("t1", 4)).status, 201);
    const shown = await readSupply("p1", ID.s1);
    assert.deepEqual(shown, { schoolId: ID.s1, schoolName: shown.schoolName, domain: "supply_requests", open: 5, inProgress: 0, completedLast30Days: 0, oldestOpenDays: 0 });
    assert.ok(await readSupply("supt1", ID.s1), "the superintendent sees the school once it passes the minimum");
    assert.equal(await readSupply("p2", ID.s1), undefined, "another school's principal sees none of it");
    assert.equal(await readSupply("p2", ID.s2), undefined);
    const text = JSON.stringify((await read("p1")).body);
    assert.ok(!/paper|requested_by|requestedBy|item|reason/i.test(text), "no item text and no people");
  });
  it("slice 3: a school raises its own supply minimum; nobody lowers it, and only the principal sets it", async () => {
    const put = (name, n) => as(name)("PUT", "/api/school-supplies/settings", { minSupplyRequests: n });
    const readSupply = async (name, school) => row((await read(name)).body.data, school, "supply_requests");
    assert.ok(await readSupply("p1", ID.s1), "five requests are shown at the default minimum of five");
    assert.equal((await put("p1", 8)).status, 200);
    assert.equal(await readSupply("p1", ID.s1), undefined, "a minimum of eight hides a school with five");
    assert.equal(await readSupply("supt1", ID.s1), undefined, "the superintendent is held to the school's minimum");
    for (const n of [4, 0, 51, 6.5, "9"]) assert.equal((await put("p1", n)).status, 400, `minimum ${n} is refused`);
    assert.equal((await as("p1")("PUT", "/api/school-supplies/settings", { minSupplyRequests: 6, schoolId: ID.s2 })).status, 400, "no school in the body");
    for (const name of ["vp1", "supt1", "t1", "pa", "pu"]) assert.equal((await put(name, 5)).status, 403, `${name} cannot set it`);
    assert.equal((await as("t1")("GET", "/api/school-supplies/settings")).status, 403);
    const own = (await as("p1")("GET", "/api/school-supplies/settings")).body.data;
    assert.deepEqual(own.map(r => [r.schoolId, r.minSupplyRequests]), [[ID.s1, 8]]);
    assert.deepEqual((await as("vp1")("GET", "/api/school-supplies/settings")).body.data.map(r => r.minSupplyRequests), [8], "a vice principal reads it");
    assert.deepEqual((await as("p2")("GET", "/api/school-supplies/settings")).body.data, [], "another school's principal sees nothing of it");
    assert.deepEqual((await as("supt1")("GET", "/api/school-supplies/settings")).body.data.map(r => r.schoolId), [ID.s1], "the superintendent oversees every school's setting");
    assert.equal((await put("p2", 7)).status, 200);
    assert.deepEqual((await as("p1")("GET", "/api/school-supplies/settings")).body.data.map(r => r.minSupplyRequests), [8], "another principal's setting does not touch this school");
    const direct = await admin.query("SELECT count(*)::int AS n FROM school_supply_settings");
    assert.equal(direct.rows[0].n, 2, "one row per school");
    assert.equal((await put("p1", 5)).status, 200);
    assert.ok(await readSupply("p1", ID.s1), "lowering back to five shows it again");
    const audits = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='school_supply_settings' AND action='set'")).rows;
    assert.ok(audits.length >= 3 && audits.every(x => /^min=\d+$/.test(x.detail)));
  });
  it("slice 4: library checkouts per school per week, a week under five hidden, no titles or borrowers", async () => {
    // Loans placed mid-week in the school's own time zone, so the test never sits on a week boundary.
    const week = async (school, ago) => (await admin.query(
      "SELECT to_char(date_trunc('week', now() AT TIME ZONE timezone) - make_interval(weeks => $2), 'YYYY-MM-DD') AS w FROM schools WHERE id = $1", [school, ago])).rows[0].w;
    const lend = async (school, ago, n) => {
      const item = (await admin.query("INSERT INTO library_items(district_id, school_id, title, copy_count, available_count) VALUES ($1,$2,'Secret Garden title',100,100) RETURNING id", [ID.d1, school])).rows[0].id;
      await admin.query(`INSERT INTO library_loans(district_id, school_id, item_id, borrower_user_id, checked_out_by, checked_out_at, due_at)
        SELECT $1, s.id, $3, $4, $5, t, t + interval '14 days'
          FROM schools s, LATERAL (SELECT (date_trunc('week', now() AT TIME ZONE s.timezone) - make_interval(weeks => $6) + interval '3 days 12 hours') AT TIME ZONE s.timezone AS t) x,
               generate_series(1, $7) WHERE s.id = $2`, [ID.d1, school, item, USERS.pu[0], USERS.p1[0], ago, n]);
    };
    const lib = async (name, school) => row((await read(name)).body.data, school, "library_checkouts");
    await lend(ID.s1, 1, 4);   // last week: four, under the minimum
    await lend(ID.s1, 2, 5);   // two weeks ago: five, shown
    await lend(ID.s1, 9, 6);   // nine weeks ago: outside the eight weeks
    await lend(ID.s2, 1, 6);
    const own = await lib("p1", ID.s1);
    assert.deepEqual(own, { schoolId: ID.s1, schoolName: own.schoolName, domain: "library_checkouts", weeks: [{ weekStart: await week(ID.s1, 2), checkouts: 5 }] },
      "only the week with five; the week with four and the week outside the window are left out, and no total is sent");
    assert.deepEqual((await lib("vp1", ID.s1)).weeks, own.weeks, "a vice principal reads their school");
    assert.equal(await lib("p1", ID.s2), undefined, "a principal sees none of another school's checkouts");
    assert.equal(await lib("p2", ID.s1), undefined, "another school's principal sees none of S1's");
    assert.deepEqual((await lib("p2", ID.s2)).weeks, [{ weekStart: await week(ID.s2, 1), checkouts: 6 }]);
    assert.ok((await read("p2")).body.data.every(x => x.schoolId === ID.s2));
    const sup = (await read("supt1")).body.data;
    assert.deepEqual(row(sup, ID.s1, "library_checkouts").weeks, own.weeks, "the superintendent is held to the same minimum");
    assert.equal(row(sup, ID.s2, "library_checkouts").weeks[0].checkouts, 6);
    assert.deepEqual((await read("supt2")).body.data.filter(x => [ID.s1, ID.s2].includes(x.schoolId)), [], "another district's superintendent sees none of it");
    await lend(ID.s1, 1, 1);
    assert.deepEqual((await lib("p1", ID.s1)).weeks.map(w => w.checkouts), [5, 5], "last week appears once it reaches five");
    const text = JSON.stringify((await read("p1")).body);
    assert.ok(!/secret|garden|borrower|title|item|due|returned/i.test(text), "no title, item or borrower");
    for (const who of ["lib1", "t1", "pa", "pu"]) assert.equal((await read(who)).status, 403, `${who} cannot read library counts`);
  });
});
