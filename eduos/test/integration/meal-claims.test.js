// OPS-10 slice 4: claim counts (src/meal-service-routes.js). Served meals
// counted by the learner's category in force on the meal's day, per school and
// service, for a date range. The district reads every school, a principal reads
// their own; lunch staff, teachers, families and the chief of staff get 403.
// Counts only: no learner name or id, and nothing about how a category was decided.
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
  ls1: ["a0000000-0000-4000-8000-000000000081", "claim-lunch-s1", "lunch_staff", ID.d1, ID.s1],
  chief: ["a0000000-0000-4000-8000-000000000082", "claim-chief", "chief_of_staff", ID.d1, null],
  itAdmin: ["a0000000-0000-4000-8000-000000000083", "claim-it-admin", "it_admin", ID.d1, null]
};
const PATH = "/api/meal-service/claim-counts";

describe("OPS-10 meal claim counts", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, admin, owner, today;
  const sessions = {};
  const get = async (name, query = {}) => {
    const r = await fetch(`${server.base}${PATH}?${new URLSearchParams(query)}`, { headers: { cookie: sessions[name].cookie } });
    const text = await r.text();
    let body; try { body = JSON.parse(text); } catch { body = { raw: text }; }
    return { status: r.status, body, text };
  };
  const expect = (r, status, error) => {
    assert.equal(r.status, status, r.text);
    if (error) assert.equal(r.body.error, error);
    return r.body.data;
  };
  const meal = (student, school, date, service = "lunch", district = ID.d1) => owner.query(
    `INSERT INTO meal_service_records(district_id, school_id, student_id, service_date, meal_service, served_by)
     VALUES($1, $2, $3, $4, $5, $6)`, [district, school, student, date, service, CUSTOM.ls1[0]]);
  const period = (student, category, startsOn, endedOn = null) => owner.query(
    `INSERT INTO meal_eligibility(district_id, student_id, category, starts_on, ended_on, recorded_by, ended_by)
     VALUES($1, $2, $3, $4, $5, $6, $7)`, [ID.d1, student, category, startsOn, endedOn, USERS.supt1[0], endedOn ? USERS.supt1[0] : null]);
  const bySchool = data => Object.fromEntries(data.counts.map(r => [`${r.schoolName}/${r.service}`, [r.free, r.reduced, r.paid, r.total]]));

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
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["ls1", "chief", "itAdmin", "p1", "p2", "vp1", "t1", "pa", "pu", "supt1", "supt2"]) {
      const subject = CUSTOM[name]?.[1] ?? name;
      sessions[name] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
      assert.ok(sessions[name].cookie, `session for ${name}`);
    }
    today = dayIn(ZONE);
  });
  afterEach(async () => {
    await owner.query("DELETE FROM meal_account_entries");
    await owner.query("DELETE FROM meal_service_records");
    await owner.query("DELETE FROM meal_eligibility");
  });
  after(async () => {
    await server?.stop(); await owner?.end(); await admin?.end(); await idp?.close(); await db?.drop?.();
  });

  it("counts served meals by the category in force on each meal's day, per school and service", async () => {
    assert.ok(ZONE, "one of the two zones always differs from UTC");
    // Alice: paid until day -10, free from -10, reduced from -3 (a change ends one period and starts the next that day).
    await period(ID.alice, "free", shift(today, -10), shift(today, -3));
    await period(ID.alice, "reduced", shift(today, -3));
    await period(ID.carol, "free", shift(today, -30));
    await meal(ID.alice, ID.s1, shift(today, -20)); // before any period: paid
    await meal(ID.alice, ID.s1, shift(today, -5)); // free
    await meal(ID.alice, ID.s1, shift(today, -3)); // reduced, from the day it changed
    await meal(ID.alice, ID.s1, shift(today, -3), "breakfast"); // reduced
    await meal(ID.bob, ID.s1, shift(today, -5)); // no period: paid
    await meal(ID.carol, ID.s2, shift(today, -5)); // free
    await meal(ID.xavier, ID.sd2, shift(today, -5), "lunch", ID.d2); // another district
    await meal(ID.bob, ID.s1, shift(today, -40)); // outside the range
    // A voided meal is not claimed.
    await owner.query(`INSERT INTO meal_service_records(district_id, school_id, student_id, service_date, meal_service, served_by, status, voided_by, voided_at, void_reason)
      VALUES($1, $2, $3, $4, 'snack', $5, 'voided', $5, now(), 'not_taken')`, [ID.d1, ID.s1, ID.bob, shift(today, -5), CUSTOM.ls1[0]]);
    const range = { from: shift(today, -25), to: today };
    const since = (await admin.query("SELECT clock_timestamp() AS t")).rows[0].t;

    const district = expect(await get("supt1", range), 200);
    assert.deepEqual([district.from, district.to, district.schoolId], [range.from, range.to, null]);
    assert.deepEqual(bySchool(district), { "S1/breakfast": [0, 1, 0, 1], "S1/lunch": [1, 1, 2, 4], "S2/lunch": [1, 0, 0, 1] });
    assert.deepEqual(bySchool(expect(await get("itAdmin", range), 200)), bySchool(district));
    assert.deepEqual(bySchool(expect(await get("supt1", { ...range, schoolId: ID.s2 }), 200)), { "S2/lunch": [1, 0, 0, 1] });
    assert.deepEqual(bySchool(expect(await get("supt2", range), 200)), { "D2-S/lunch": [0, 0, 1, 1] }, "only the caller's district");

    // Counts only: no learner name or id and nothing about how a category was decided.
    for (const r of [await get("supt1", range), await get("p1", range)]) {
      assert.deepEqual(Object.keys(r.body.data).sort(), ["counts", "from", "schoolId", "to"]);
      for (const row of r.body.data.counts) assert.deepEqual(Object.keys(row).sort(), ["free", "paid", "reduced", "schoolId", "schoolName", "service", "total"]);
      for (const leak of [ID.alice, ID.bob, ID.carol, ID.xavier, "Alice", "Bob", "Carol", "S1-A", "certif", "applica", "determin", "method"])
        assert.ok(!r.text.includes(leak), `response names ${leak}`);
    }
    const audits = (await admin.query(`SELECT actor_user_id, resource_id, detail FROM audit_events
        WHERE resource_type='meal_claim_counts' AND occurred_at >= $1 ORDER BY occurred_at`, [since])).rows;
    assert.equal(audits[0].resource_id, null);
    assert.equal(audits[0].detail, "days=26;rows=3");
    assert.ok(audits.every(a => !/free|reduced|paid|b0000000/i.test(a.detail ?? "")), "no category or learner in the audit log");
  });

  it("a principal or vice principal reads only their own school", async () => {
    await meal(ID.bob, ID.s1, today);
    await meal(ID.carol, ID.s2, today);
    const range = { from: shift(today, -1), to: today };
    for (const name of ["p1", "vp1"]) {
      const data = expect(await get(name, range), 200);
      assert.equal(data.schoolId, ID.s1, name);
      assert.deepEqual(bySchool(data), { "S1/lunch": [0, 0, 1, 1] }, name);
      assert.deepEqual(bySchool(expect(await get(name, { ...range, schoolId: ID.s1 }), 200)), { "S1/lunch": [0, 0, 1, 1] });
      expect(await get(name, { ...range, schoolId: ID.s2 }), 403, "forbidden");
    }
    assert.deepEqual(bySchool(expect(await get("p2", range), 200)), { "S2/lunch": [0, 0, 1, 1] });
  });

  it("lunch staff, teachers, families and the chief of staff get 403", async () => {
    await meal(ID.bob, ID.s1, today);
    for (const name of ["ls1", "t1", "pa", "pu", "chief"]) {
      expect(await get(name), 403, "forbidden");
      expect(await get(name, { schoolId: ID.s1 }), 403, "forbidden");
    }
  });

  it("defaults to this month on the school's day and refuses bad ranges", async () => {
    const first = `${today.slice(0, 7)}-01`;
    await meal(ID.bob, ID.s1, today);
    await meal(ID.bob, ID.s1, shift(first, -1)); // last month
    const data = expect(await get("supt1", { schoolId: ID.s1 }), 200);
    assert.deepEqual([data.from, data.to], [first, today], "the school's month, not UTC's");
    assert.deepEqual(bySchool(data), { "S1/lunch": [0, 0, 1, 1] });
    assert.deepEqual(expect(await get("p1"), 200).to, today);
    for (const q of [{ from: "2026-13-01" }, { to: "2026-02-30" }, { from: "yesterday" }])
      expect(await get("supt1", q), 400, "invalid_date");
    expect(await get("supt1", { from: today, to: shift(today, -1) }), 400, "invalid_range");
    expect(await get("supt1", { from: shift(today, -366), to: today }), 400, "invalid_range");
    assert.equal(expect(await get("supt1", { from: shift(today, -365), to: today }), 200).counts.length, 1, "366 days is allowed");
    expect(await get("supt1", { schoolId: "nope" }), 400, "invalid_school_id");
    expect(await get("supt1", { schoolId: ID.sd2 }), 404, "school_not_found");
  });
});
