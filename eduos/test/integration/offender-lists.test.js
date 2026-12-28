// VISIT-01 state offender list (db/422, db/425, src/offender-lists.js): off until the superintendent turns it on; the
// state's public file is copied in once a day; names are compared here, and a possible match waits for a person.
// Every name is invented, and the state's file is a stand-in.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const CUSTOM = {
  sec1: ["a0000000-0000-4000-8000-0000000000f1", "state-secretary", "school_secretary", ID.s1],
  sro1: ["a0000000-0000-4000-8000-0000000000f2", "state-sro", "sro", ID.s1],
  chief: ["a0000000-0000-4000-8000-0000000000f3", "state-chief", "chief_of_staff", null]
};
const PEOPLE = [{ name: "QUILLFEATHER, ORSON JAMES", birthYear: 1961 }, { name: "VANTRESS, MIRABEL", birthYear: null }, { name: "TOLLIVANT, ROBERT", birthYear: 1975 }, { name: "TOLLIVANT, ROBERTA", birthYear: 1980 }];

describe("VISIT-01 state offender list", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set", concurrency: false }, () => {
  let db, idp, server, admin, pool, sweep, answer = PEOPLE, asked = [];
  const s = {};
  const call = (who, method, path, body) => client(server.base, s[who])(method, path, body);
  const expect = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); return r.body?.data; };
  const turn = async (enabled, who = "supt1") => call(who, "PUT", "/api/visitors/state-lists", { state: "GA", enabled });
  const status = async (who = "supt1") => expect(await call(who, "GET", "/api/visitors/state-lists"), 200).lists.find(l => l.state === "GA");
  const signIn = async (visitorName, who = "sec1") => expect(await call(who, "POST", "/api/visitors", { requestId: randomUUID(), visitorName, visitorType: "other", reason: "meeting", destination: "front_office", idType: "state_id" }), 201);
  const later = hours => admin.query("UPDATE state_offender_lists SET tried_at = tried_at - make_interval(hours => $1)", [hours]);
  const count = async table => Number((await admin.query(`SELECT count(*) FROM ${table}`)).rows[0].count);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    for (const [userId, subject, role, schoolId] of Object.values(CUSTOM)) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$3,$3,$4)", [userId, idp.issuer, subject, `${subject}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [userId, ID.d1, schoolId, role]);
    }
    server = await startServer({ ...env, DATABASE_URL: db.appUrl, OFFENDER_LIST_CHECK_SECONDS: "0" });
    for (const n of [...Object.keys(CUSTOM), "p1", "p2", "vp1", "t1", "pa", "pu", "supt1", "supt2"]) {
      const subject = CUSTOM[n]?.[1] ?? n;
      s[n] = await login(server.base, idp, subject, { email: `${subject}@test.invalid`, email_verified: true });
    }
    expect(await call("p1", "POST", "/api/visitors/staff", { userId: CUSTOM.sec1[0] }), 201);
    for (const [k, v] of Object.entries({ ...env, DATABASE_URL: db.appUrl })) if (process.env[k] === undefined) process.env[k] = v;
    const { sweepOffenderLists } = await import("../../src/offender-lists.js");
    pool = new pg.Pool({ connectionString: db.appUrl, max: 2 }); // the runtime role with no session, as the server runs it
    sweep = () => sweepOffenderLists({ db: pool, log: { error: () => {} }, fetchList: async state => { asked.push(state); if (answer instanceof Error) throw answer; return answer; } });
  });
  after(async () => { await pool?.end(); await admin?.end(); await server?.stop(); await idp?.close(); await db?.drop(); });

  it("nothing is fetched until a superintendent turns it on, and only a superintendent can", async () => {
    await sweep();
    assert.deepEqual(asked, []);
    assert.equal((await signIn("Orson Quillfeather")).officeCheck, "clear");
    for (const who of ["p1", "vp1", "sro1", "sec1", "t1", "pa", "pu", "chief"]) expect(await turn(true, who), 403);
    for (const bad of [{ state: "ZZ", enabled: true }, { state: "GA", enabled: "yes" }, { state: "GA" }, {}]) expect(await call("supt1", "PUT", "/api/visitors/state-lists", bad), 400, "invalid_state_list");
    for (const who of ["sec1", "t1", "pa", "pu", "chief"]) expect(await call(who, "GET", "/api/visitors/state-lists"), 403);
    expect(await turn(true), 200);
    const l = await status();
    assert.deepEqual([l.name, l.enabled, l.loadedAt, l.entries, l.problem], ["Georgia", true, null, 0, null]);
  });

  it("the daily copy is fetched once, not on every check", async () => {
    await Promise.all([sweep(), sweep()]);
    await sweep();
    assert.deepEqual(asked, ["GA"]);
    const l = await status("p1");
    assert.ok(l.loadedAt); assert.equal(l.entries, 4);
    await later(21); await sweep();
    assert.deepEqual(asked, ["GA", "GA"]);
    assert.equal(await count("state_offender_entries"), 4, "replaced, not added to");
  });

  it("a close name waits for a person, who sees the list name and birth year; the desk sees neither", async () => {
    for (const name of ["Orson Quillfeather", "orson j quilfeather", "Bob Tollivant", "Mirabel Vantress"]) assert.equal((await signIn(name)).officeCheck, "waiting", name);
    for (const name of ["Orson Vantress", "Casey Boiler", "Mirabel Tollivant"]) assert.equal((await signIn(name)).officeCheck, "clear", name);
    const v = await signIn("Orson Quillfeather");
    assert.ok(!/1961|Georgia|JAMES|offender/i.test(JSON.stringify({ ...v, idType: null })));
    const told = (await admin.query("SELECT recipient_user_id, title, body FROM notification_outbox WHERE ref_type='school_visit' AND ref_id=$1 AND channel='in_app'", [v.id])).rows;
    assert.deepEqual(told.map(x => x.recipient_user_id).sort(), [USERS.p1[0], USERS.vp1[0], CUSTOM.sro1[0]].sort());
    assert.ok(told.every(x => !/offender|registry|Georgia|Quill/i.test(x.title + x.body)));
    for (const who of ["p1", "sro1"]) {
      const w = expect(await call(who, "GET", "/api/visitors/checks"), 200).find(x => x.id === v.id);
      assert.deepEqual([w.matches, w.stateMatches], [[], [{ state: "Georgia", personName: "QUILLFEATHER, ORSON JAMES", birthYear: 1961 }]]);
    }
    expect(await call("sec1", "GET", "/api/visitors/checks"), 403);
    const audited = (await admin.query("SELECT coalesce(string_agg(row_to_json(a)::text, ' '), '') AS t FROM audit_events a WHERE resource_id=$1", [v.id])).rows[0].t;
    assert.ok(/name_check_match/.test(audited) && !/quillfeather|1961/i.test(audited));
    expect(await call("sro1", "POST", `/api/visitors/${v.id}/decision`, { admit: true }), 200);
  });

  it("the runtime role can't read the list or a match, and another school or district isn't checked against it", async () => {
    for (const t of ["state_offender_lists", "state_offender_entries", "school_visit_state_matches"]) await assert.rejects(pool.query(`SELECT 1 FROM ${t}`), { code: "42501" }, t);
    const id = (await admin.query("SELECT visit_id FROM school_visit_state_matches LIMIT 1")).rows[0].visit_id;
    const c = await pool.connect();
    try {
      for (const [user, role, school, district] of [[CUSTOM.sec1[0], "school_secretary", ID.s1, ID.d1], [USERS.p2[0], "principal", ID.s2, ID.d1], [USERS.supt1[0], "superintendent", "", ID.d1]]) {
        await c.query("BEGIN");
        await c.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.membership_role',$3,true),set_config('app.school_id',$4,true)", [district, user, role, school]);
        assert.equal((await c.query("SELECT 1 FROM eduos_visit_state_matches($1)", [id])).rowCount, 0, role);
        await c.query("ROLLBACK");
      }
    } finally { c.release(); }
    const other = expect(await call("supt2", "GET", "/api/visitors/state-lists"), 200).lists.find(l => l.state === "GA");
    assert.deepEqual([other.enabled, other.loadedAt, other.entries], [false, null, 0]);
    const elsewhere = (await admin.query("SELECT 1 FROM eduos_offender_matches($1,'Orson Quillfeather')", [ID.d2])).rowCount;
    assert.equal(elsewhere, 0);
  });

  it("a failed, unreadable or suddenly short file keeps the last good copy and says so", async () => {
    for (const [bad, problem] of [[new Error("down"), "unreachable"], [Object.assign(new Error("changed"), { unreadable: true }), "unreadable"], [PEOPLE.slice(0, 1), "shrunk"]]) {
      answer = bad; await later(21); await sweep();
      const l = await status("sro1");
      assert.deepEqual([l.problem, l.entries], [problem, 4]);
      assert.equal((await signIn("Orson Quillfeather")).officeCheck, "waiting", problem);
      const n = asked.length;
      await sweep(); assert.equal(asked.length, n, "not again straight away");
      await later(2); await sweep(); assert.equal(asked.length, n + 1, "again within a few hours, not a day");
    }
    answer = PEOPLE; await later(21); await sweep();
    assert.equal((await status()).problem, null);
  });

  it("turning it off stops the check and deletes the copy; the open visit keeps what it was close to", async () => {
    const v = await signIn("Mirabel Vantress");
    expect(await turn(false), 200);
    assert.equal((await signIn("Mirabel Vantress")).officeCheck, "clear");
    await sweep();
    assert.equal(await count("state_offender_entries") + await count("state_offender_lists"), 0);
    const w = expect(await call("p1", "GET", "/api/visitors/checks"), 200).find(x => x.id === v.id);
    assert.deepEqual(w.stateMatches, [{ state: "Georgia", personName: "VANTRESS, MIRABEL", birthYear: null }]);
    await admin.query("DELETE FROM school_visits WHERE id=$1", [v.id]);
    assert.equal((await admin.query("SELECT 1 FROM school_visit_state_matches WHERE visit_id=$1", [v.id])).rowCount, 0, "deleted with the visit");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE resource_type='state_offender_list'")).rows[0].n, 2);
  });

  it("a common name against a whole state's list shows at most 20 people, and who is asking is worked out once, not for each name", async () => {
    await turn(true);
    const given = ["JOHN", "JAMES", "ROBERT", "WILLIAM", "MICHAEL", "DAVID", "KEVIN", "LARRY", "TERRY", "OSCAR"], family = ["SMITH", "JOHNSON", "WILLIAMS", "BROWN", "JONES", ...Array.from({ length: 95 }, (_, i) => `FAMILY${String.fromCharCode(65 + i % 26, 65 + Math.floor(i / 26))}`)];
    answer = Array.from({ length: 40_000 }, (_, i) => ({ name: `${family[i % 100]}, ${given[Math.floor(i / 100) % 10]} ${"ABCDEFGHIJKLMNOPQRST"[Math.floor(i / 1000) % 20]}`, birthYear: 1930 + i % 70 }));
    await later(21); await sweep();
    assert.equal((await status()).entries, 40_000);
    const v = await signIn("John Smith"), miss = await signIn("Robert Unlistedname");
    assert.deepEqual([v.officeCheck, miss.officeCheck], ["waiting", "clear"]);
    assert.equal(expect(await call("p1", "GET", "/api/visitors/checks"), 200).find(x => x.id === v.id).stateMatches.length, 20);
    const owner = new pg.Client(db.ownerUrl); await owner.connect();
    try {
      const plan = (await owner.query("EXPLAIN SELECT keys FROM state_offender_entries")).rows.map(r => r["QUERY PLAN"]).join("\n");
      assert.match(plan, /Filter:/); assert.doesNotMatch(plan, /Filter:.*eduos_is_table_owner/);
    } finally { await owner.end(); }
  });
});

it("a caller of request() can allow a larger answer, and no answer goes past its limit", async () => {
  const http = await import("node:http"), { request } = await import("../../src/integrations/http.js");
  const site = http.createServer((_req, res) => res.end("x".repeat(1000)));
  await new Promise(done => site.listen(0, "127.0.0.1", done));
  try {
    const ask = maxBytes => request(`http://127.0.0.1:${site.address().port}/`, { options: { allowInsecureLoopback: true, maxBytes } });
    assert.equal((await ask(1000)).text.length, 1000);
    await assert.rejects(ask(999), { code: "connector_response_too_large" });
  } finally { site.close(); }
});
