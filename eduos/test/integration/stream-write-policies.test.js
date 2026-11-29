// SEC-03 (migration 196, 2026-11-29 audit): only a superintendent or principal
// can create or change stream seasons and event streams, enforced in the
// database, not only by the API. Run as the runtime role with each actor's
// session context, the way withTenantTransaction sets it.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed } from "./harness.js";

const EVENT = "e5000000-0000-4000-8000-000000000001", SEASON = "e6000000-0000-4000-8000-000000000001", STREAM = "e7000000-0000-4000-8000-000000000001";
const ctx = { supt1: [null, "superintendent"], p1: [ID.s1, "principal"], t1: [ID.s1, "teacher"], pa: [ID.s1, "parent"], it: [null, "it_admin"] };

describe("stream write policies", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set" }, () => {
  let db, admin, app;
  before(async () => {
    db = await createDatabase();
    const env = baseEnv({ OIDC_ISSUER: "http://127.0.0.1:1", EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, "http://127.0.0.1:1");
    admin = new pg.Client(db.adminUrl); await admin.connect();
    app = new pg.Client(db.appUrl); await app.connect();
    const p1 = USERS.p1[0];
    await admin.query(`INSERT INTO school_events(id,district_id,school_id,title,starts_at,ends_at,created_by) VALUES($1,$2,$3,'Concert',now(),now()+interval '2 hours',$4)`, [EVENT, ID.d1, ID.s1, p1]);
    await admin.query(`INSERT INTO school_stream_seasons(id,district_id,school_id,title,school_year,starts_at,ends_at,created_by) VALUES($1,$2,$3,'Fall','2026-2027',now(),now()+interval '90 days',$4)`, [SEASON, ID.d1, ID.s1, p1]);
    await admin.query(`INSERT INTO event_streams(id,district_id,school_id,event_id,starts_at,ends_at,created_by) VALUES($1,$2,$3,$4,now(),now()+interval '2 hours',$5)`, [STREAM, ID.d1, ID.s1, EVENT, p1]);
  });
  after(async () => { await app?.end(); await admin?.end(); await db?.drop(); });

  // Runs fn as `who`; returns the error code (or null) and rolls back.
  const as = async (who, fn) => {
    const [school, role] = ctx[who], user = (USERS[who] || USERS.supt1)[0];
    await app.query("BEGIN");
    try {
      await app.query(`SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role',$3,true),
        set_config('app.membership_role',$3,true), set_config('app.school_id',$4,true)`, [ID.d1, user, role, school ?? ""]);
      return { rows: await fn(user), code: null };
    } catch (e) { return { code: e.code }; }
    finally { await app.query("ROLLBACK"); }
  };
  const newSeason = user => app.query(`INSERT INTO school_stream_seasons(district_id,school_id,title,school_year,starts_at,ends_at,created_by)
      VALUES($1,$2,'Spring','2026-2027',now(),now()+interval '30 days',$3)`, [ID.d1, ID.s1, user]).then(r => r.rowCount);
  const newStream = user => app.query(`INSERT INTO event_streams(district_id,school_id,event_id,starts_at,ends_at,created_by)
      VALUES($1,$2,$3,now(),now()+interval '1 hour',$4)`, [ID.d1, ID.s1, EVENT, user]).then(r => r.rowCount);
  const changeStream = () => app.query(`UPDATE event_streams SET audience='district', stream_season_id=$2 WHERE id=$1`, [STREAM, SEASON]).then(r => r.rowCount);
  const renameSeason = () => app.query(`UPDATE school_stream_seasons SET title='Renamed' WHERE id=$1`, [SEASON]).then(r => r.rowCount);

  it("a principal and the superintendent can create and change seasons and streams", async () => {
    for (const who of ["p1", "supt1"]) {
      for (const f of [newSeason, newStream, changeStream, renameSeason]) assert.deepEqual(await as(who, f), { rows: 1, code: null }, `${who} ${f.name}`);
    }
  });

  it("a teacher, a parent and IT can't create either, even with their own user id", async () => {
    for (const who of ["t1", "pa", "it"])
      for (const f of [newSeason, newStream]) assert.equal((await as(who, f)).code, "42501", `${who} ${f.name}`);
  });

  it("a teacher, a parent and IT can't change either (the row isn't theirs to update)", async () => {
    for (const who of ["t1", "pa", "it"])
      for (const f of [changeStream, renameSeason]) assert.deepEqual(await as(who, f), { rows: 0, code: null }, `${who} ${f.name}`);
    const s = (await admin.query("SELECT audience, stream_season_id FROM event_streams WHERE id=$1", [STREAM])).rows[0];
    assert.deepEqual([s.audience, s.stream_season_id], ["school", null]);
  });

  it("a principal can't create one in another person's name", async () => {
    assert.equal((await as("p1", () => newSeason(USERS.t1[0]))).code, "42501");
    assert.equal((await as("p1", () => newStream(USERS.t1[0]))).code, "42501");
  });

  it("nobody can delete either", async () => {
    for (const t of ["school_stream_seasons", "event_streams"])
      assert.equal((await as("supt1", () => app.query(`DELETE FROM ${t}`))).code, "42501", t);
  });
});
