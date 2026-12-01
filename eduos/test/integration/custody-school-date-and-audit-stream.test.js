// Ponytail audit #3 and #4, against real PostgreSQL as the runtime role.
//  #3 a custody restriction holds through its last day in the school's time
//     zone, not the database session's date: a California school's restriction
//     ending "today" still blocks pick-up and Health Office access after the
//     session date has rolled over, and lifts once the local day is over;
//  #4 open audit streams share one LISTEN connection instead of holding a pool
//     connection each: more streams than the pool has connections all open,
//     the API keeps answering, every stream gets live events, and the
//     connection closes when the last stream does.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const POOL_MAX = 4, STREAMS = 8;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (cond, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await cond()) return true; await sleep(50); } return cond(); };

describe("custody end dates in school time, and shared audit stream connection", { skip }, () => {
  let db, idp, server, admin; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("UPDATE schools SET timezone='America/Los_Angeles' WHERE id=$1", [ID.s1]);
    // Stand-in for "the UTC date is already tomorrow" at any hour of the test
    // run: the API's sessions get a date ahead of California's (UTC+14).
    await admin.query(`ALTER DATABASE ${db.names.db} SET timezone TO 'Pacific/Kiritimati'`);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl, DATABASE_POOL_MAX: String(POOL_MAX) });
    for (const n of ["p1", "t1", "pa", "supt1"]) s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n][2] });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a restriction ending today in Los Angeles blocks pick-up and health access after the session date rolls over", async t => {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      const { la, session } = (await app.query("SELECT (now() AT TIME ZONE 'America/Los_Angeles')::date::text AS la, current_date::text AS session")).rows[0];
      if (session <= la) return t.skip(`session date ${session} is not ahead of Los Angeles ${la} (00:00-02:00 PT)`);
      const me = ok(await as("pa")("GET", "/api/pickup/family")).children.find(k => k.id === ID.alice).adults.find(x => x.is_me);
      const code = ok(await as("pa")("POST", "/api/pickup/tags", { adultId: me.id }), 201).code;
      const verify = async () => ok(await as("t1")("POST", "/api/pickup/verify", { code })).students[0];
      assert.equal((await verify()).eligible, true);
      ok(await as("p1")("POST", `/api/students/${ID.alice}/custody-restrictions`,
        { userId: USERS.pa[0], kind: "court_order", basis: "Court order on file, ends today", endsOn: la }), 201);
      // The parent's own view of the Health Office, as the runtime role.
      const asParent = async sql => {
        await app.query("BEGIN");
        try {
          await app.query("SELECT set_config('app.district_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role','parent',true), set_config('app.school_id',$3,true), set_config('app.membership_role','parent',true)",
            [ID.d1, USERS.pa[0], ID.s1]);
          return (await app.query(sql, [ID.alice, USERS.pa[0]])).rows[0];
        } finally { await app.query("ROLLBACK"); }
      };
      const check = "SELECT eduos_custody_blocked($1,$2) AS blocked, eduos_ho_guardian_of($1) AS health";

      const v = await verify();
      assert.deepEqual([v.eligible, v.reason], [false, "do_not_release"], "the restricted parent's pass is refused on the last day");
      assert.deepEqual(await asParent(check), { blocked: true, health: false }, "no Health Office access on the last day");

      // Once the Los Angeles day is over (ends yesterday), the restriction lifts.
      await admin.query("UPDATE student_custody_restrictions SET ends_on = $1::date - 1 WHERE student_id=$2", [la, ID.alice]);
      assert.equal((await verify()).eligible, true);
      assert.deepEqual(await asParent(check), { blocked: false, health: true });
    } finally { await app.end(); }
  });

  it(`${STREAMS} audit streams on a ${POOL_MAX}-connection pool share one LISTEN connection and all get live events`, async () => {
    const listenConns = async () => (await admin.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1 AND application_name='eduos-api-listen'", [db.names.db])).rows[0].n;
    const streams = await Promise.all(Array.from({ length: STREAMS }, async () => {
      const ctrl = new AbortController(), st = { text: "", ctrl };
      const res = await fetch(`${server.base}/api/operations/stream`, { headers: { cookie: s.supt1.cookie }, signal: ctrl.signal });
      st.status = res.status;
      const reader = res.body.getReader(), dec = new TextDecoder();
      (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; st.text += dec.decode(value); } } catch {} })();
      return st;
    }));
    try {
      assert.deepEqual(streams.map(st => st.status), Array(STREAMS).fill(200));
      assert.ok(await until(() => streams.every(st => st.text.includes(": connected"))), "every stream opened");
      assert.equal(await listenConns(), 1, "one LISTEN connection for all streams");
      // The pool is free for ordinary requests (each one writes an audit event).
      const before = streams.map(st => st.text.length);
      ok(await as("p1")("GET", `/api/students/${ID.alice}`));
      assert.ok(await until(() => streams.every((st, i) => /event: operational/.test(st.text.slice(before[i])))), "every stream got the live event");
    } finally { for (const st of streams) st.ctrl.abort(); }
    assert.ok(await until(async () => (await listenConns()) === 0), "the LISTEN connection closes with the last stream");
  });
});
