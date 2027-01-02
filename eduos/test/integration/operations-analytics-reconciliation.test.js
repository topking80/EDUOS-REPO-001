// OPS-16 reconciliation: the aggregate report is checked against a fixed synthetic fixture whose
// expected totals are computed from the fixture itself, never from the report. It proves the totals,
// the 30-day edge, that a principal's school and the superintendent's rows agree, that another district
// never mixes in, and that only counts leave (no item id, text or person). No new source or threshold.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const STAFF = [["maint1", "maintenance", ID.d1, ID.s1], ["lunch1", "lunch_staff", ID.d1, ID.s1], ["maintd2", "maintenance", ID.d2, ID.sd2]];
// school, queue, who files it, status, priority, days since created, days since last update (completed only)
const FIXTURE = [
  [ID.s1, "facilities", "maint1", "open", "urgent", 12],
  [ID.s1, "facilities", "maint1", "open", "high", 3],
  [ID.s1, "facilities", "maint1", "open", "normal", 0],
  [ID.s1, "facilities", "maint1", "in_progress", "low", 5],
  [ID.s1, "facilities", "maint1", "in_progress", "urgent", 7],
  [ID.s1, "facilities", "maint1", "completed", "normal", 40, 29],
  [ID.s1, "facilities", "maint1", "completed", "high", 40, 31],
  [ID.s1, "facilities", "maint1", "completed", "urgent", 4, 1],
  [ID.s1, "meal_service", "lunch1", "open", "high", 4],
  [ID.s1, "meal_service", "lunch1", "in_progress", "normal", 1],
  [ID.s2, "facilities", "p2", "open", "normal", 2],
  [ID.s2, "facilities", "p2", "completed", "normal", 15, 10],
  [ID.sd2, "facilities", "maintd2", "open", "urgent", 20],
].map(([school, domain, who, status, priority, age, done]) => ({ school, domain, who, status, priority, age, done }));
const KEYS = ["schoolId", "schoolName", "domain", "open", "inProgress", "completedLast30Days", "highPriorityOpen", "oldestOpenDays"];

// What the report must say for one school and queue, from the fixture alone.
const expected = (school, domain) => {
  const r = FIXTURE.filter(f => f.school === school && f.domain === domain);
  const live = r.filter(f => f.status !== "completed");
  const out = {
    schoolId: school, domain,
    open: r.filter(f => f.status === "open").length,
    inProgress: r.filter(f => f.status === "in_progress").length,
    completedLast30Days: r.filter(f => f.status === "completed" && f.done < 30).length,
    highPriorityOpen: live.filter(f => ["high", "urgent"].includes(f.priority)).length,
  };
  if (live.length) out.oldestOpenDays = Math.max(...live.map(f => f.age));
  return out;
};
const groups = schools => [...new Set(FIXTURE.filter(f => schools.includes(f.school)).map(f => `${f.school}|${f.domain}`))].sort().map(g => g.split("|"));
const bare = ({ schoolName, ...rest }) => rest;
const byKey = list => Object.fromEntries(list.map(r => [`${r.schoolId}|${r.domain}`, bare(r)]));

describe("OPS-16 reconciliation against a synthetic fixture", { skip }, () => {
  let db, idp, server, admin, s = {};
  const ids = [];
  const as = name => client(server.base, s[name]);
  const read = name => as(name)("GET", "/api/operations-analytics");

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [sub, role, district, school] of STAFF) {
      const id = crypto.randomUUID();
      await admin.query("INSERT INTO users(id, oidc_issuer, oidc_subject, display_name, email) VALUES ($1,$2,$3,$3,$4)", [id, idp.issuer, sub, `${sub}@fixture.test`]);
      await admin.query("INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES ($1,$2,$3,$4,true)", [id, district, school, role]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["maint1", "lunch1", "maintd2", "p1", "p2", "supt1", "supt2"]) s[name] = await login(server.base, idp, name, { email_verified: true });
    for (const f of FIXTURE) {
      const made = await as(f.who)("POST", `/api/school-operations/${f.domain}`, { kind: "other", priority: f.priority, summary: "fixture task" });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      const id = made.body.data.id; ids.push(id);
      if (f.status !== "open") assert.equal((await as(f.who)("POST", `/api/school-operations/${f.domain}/${id}/status`, { status: f.status })).status, 200);
      // +1 hour keeps every age clear of a day boundary while the suite runs.
      await admin.query(
        "UPDATE school_service_work SET created_at = now() - make_interval(days => $2::int, hours => 1), updated_at = coalesce(now() - make_interval(days => $3::int, hours => 1), updated_at) WHERE id = $1",
        [id, f.age, f.status === "completed" ? f.done : null]);
    }
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("every school and queue equals the fixture's own totals, with 29 days counted and 31 days not", async () => {
    const got = byKey((await read("supt1")).body.data);
    const want = groups([ID.s1, ID.s2]);
    assert.deepEqual(Object.keys(got).sort(), want.map(g => g.join("|")), "exactly the fixture's schools and queues, nothing extra or missing");
    for (const [school, domain] of want) assert.deepEqual(got[`${school}|${domain}`], expected(school, domain), `${school} ${domain}`);
    const sum = k => Object.values(got).reduce((n, r) => n + r[k], 0);
    const d1 = FIXTURE.filter(f => f.school !== ID.sd2);
    assert.deepEqual([sum("open"), sum("inProgress"), sum("completedLast30Days")],
      [d1.filter(f => f.status === "open").length, d1.filter(f => f.status === "in_progress").length, d1.filter(f => f.status === "completed" && f.done < 30).length],
      "district totals add up from the schools");
    assert.equal(got[`${ID.s1}|facilities`].completedLast30Days, 2, "the 29-day and 1-day completions count; the 31-day one does not");
  });

  it("a principal's school matches the superintendent's rows for it; another district never mixes in", async () => {
    const all = byKey((await read("supt1")).body.data);
    for (const [name, school] of [["p1", ID.s1], ["p2", ID.s2]]) {
      const own = byKey((await read(name)).body.data);
      assert.deepEqual(own, Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith(school))), `${name} sees exactly their school's rows`);
    }
    const d2 = (await read("supt2")).body;
    assert.deepEqual(byKey(d2.data), { [`${ID.sd2}|facilities`]: expected(ID.sd2, "facilities") }, "the other district's superintendent sees only their own school");
    for (const name of ["supt1", "p1", "p2"]) {
      const text = JSON.stringify((await read(name)).body);
      assert.ok(!text.includes(ID.sd2) && !text.includes("D2-S"), `${name} sees nothing of the other district`);
    }
  });

  it("only counts leave: every key is on the list and no item id or text appears", async () => {
    for (const name of ["supt1", "supt2", "p1", "p2"]) {
      const r = await read(name);
      assert.ok(r.body.data.every(row => Object.keys(row).every(k => KEYS.includes(k))), `${name}: only count keys`);
      const text = JSON.stringify(r.body);
      assert.ok(ids.every(id => !text.includes(id)), `${name}: no item id`);
      assert.ok(!/fixture task|summary|created_by|assigned/i.test(text), `${name}: no item text or person`);
    }
  });

  it("marking a finished item completed again does not move it back into the last 30 days; a real completion still counts", async () => {
    const at = async id => +(await admin.query("SELECT updated_at FROM school_service_work WHERE id = $1", [id])).rows[0].updated_at;
    const facilities = () => read("p1").then(r => byKey(r.body.data)[`${ID.s1}|facilities`].completedLast30Days);
    const old = ids[FIXTURE.findIndex(f => f.status === "completed" && f.done === 31)];
    const stamp = await at(old);
    assert.equal((await as("maint1")("POST", `/api/school-operations/facilities/${old}/status`, { status: "completed" })).status, 200, "saying it again still succeeds");
    assert.equal(await at(old), stamp, "its completion date did not move");
    assert.equal(await facilities(), 2, "still only the 29-day and 1-day completions");
    const open = ids[FIXTURE.findIndex(f => f.school === ID.s1 && f.domain === "facilities" && f.status === "open" && f.priority === "high")];
    assert.equal((await as("maint1")("POST", `/api/school-operations/facilities/${open}/status`, { status: "completed" })).status, 200);
    assert.ok(await at(open) > stamp, "a real change sets the date");
    assert.equal(await facilities(), 3, "a real completion counts");
  });
});
