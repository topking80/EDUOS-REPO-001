// db/212: eduos_school_today() gives the same dates, cheaply. It used to read
// pg_timezone_names on every call (about 9 ms), and many queries call it once
// per row, so a class of 30 or a 6,000-mark SIS import paid for it 30 or
// 6,000 times. Against real PostgreSQL as the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, baseEnv, run, createDatabase, seed } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const dayIn = z => new Intl.DateTimeFormat("en-CA", { timeZone: z, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const utc = () => new Date().toISOString().slice(0, 10);
// A zone on another date from UTC right now, so "the school's date" and "UTC" can't be confused.
const ZONE = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].find(z => dayIn(z) !== utc());

describe("eduos_school_today", { skip }, () => {
  let db, admin, app;
  const today = async (school, district = ID.d1) => {
    await app.query("BEGIN");
    try {
      if (district) await app.query("SELECT set_config('app.district_id',$1,true)", [district]);
      return (await app.query("SELECT eduos_school_today($1)::text AS d", [school])).rows[0].d;
    } finally { await app.query("ROLLBACK"); }
  };

  before(async () => {
    db = await createDatabase();
    const m = await run(["src/migrate.js"], { ...baseEnv({ EDUOS_APP_ROLE: db.names.app }), DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, "https://idp.test");
    admin = new pg.Client(db.adminUrl); await admin.connect();
    app = new pg.Client(db.appUrl); await app.connect();
  });
  after(async () => { await app?.end(); await admin?.end(); await db?.drop(); });

  it("is the school's own date; UTC for an unknown zone, another district's school, or no district", async () => {
    await admin.query("UPDATE schools SET timezone=$1 WHERE id=$2", [ZONE, ID.s1]);
    assert.equal(await today(ID.s1), dayIn(ZONE));
    // The schools.timezone check allows any name-shaped text; PostgreSQL may not know it.
    await admin.query("UPDATE schools SET timezone='Mars/Olympus' WHERE id=$1", [ID.s1]);
    assert.equal(await today(ID.s1), utc());
    await admin.query("UPDATE schools SET timezone=$1 WHERE id=$2", [ZONE, ID.s1]);
    assert.equal(await today(ID.s1, ID.d2), utc(), "a school outside the caller's district");
    assert.equal(await today(ID.s1, null), utc(), "no district context");
  });

  it("doesn't read pg_timezone_names, so a per-row call is cheap", async () => {
    const src = (await admin.query("SELECT prosrc FROM pg_proc WHERE proname='eduos_school_today'")).rows.map(r => r.prosrc).join("\n");
    assert.doesNotMatch(src, /pg_timezone_names/);
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.district_id',$1,true)", [ID.d1]);
      const t0 = performance.now();
      await app.query("SELECT count(eduos_school_today($1)) FROM generate_series(1, 2000)", [ID.s1]);
      // A deadline, not a benchmark: 2,000 calls took about 18 s before db/212 and about 0.03 s after.
      assert.ok(performance.now() - t0 < 3000, `2,000 calls took ${Math.round(performance.now() - t0)} ms`);
    } finally { await app.query("ROLLBACK"); }
  });
});
