// I18N-01: administrator-controlled translation setup (db/435) against real PostgreSQL, as the runtime role:
// who may read and change it, off by default, two guardians of one child, concurrent and repeated saves, an
// ended link, custody, and deleting the child's records.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("I18N-01: translation setup", { skip }, () => {
  let db, idp, server, admin, s = {};
  const as = name => client(server.base, s[name]);
  const q = (sql, params) => admin.query(sql, params);
  const ok = r => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.data; };
  const refused = (r, status, error) => assert.deepEqual([r.status, r.body.error], [status, error], JSON.stringify(r.body));
  const path = (student, user) => `/api/students/${student}/translation${user ? `/${USERS[user][0]}` : ""}`;
  const put = (who, student, user, body) => as(who)("PUT", path(student, user), body);
  const people = async (who, student) => ok(await as(who)("GET", path(student))).people;
  const of = async (who, student, user) => (await people(who, student)).find(p => p.userId === USERS[user][0]);
  const mine = async who => ok(await as(who)("GET", "/api/me/translation"));
  const off = (who, student) => as(who)("POST", `/api/me/translation/${student}/off`, {});
  const audits = async () => (await q("SELECT detail FROM audit_events WHERE resource_type='translation_setting' ORDER BY occurred_at, id")).rows.map(r => r.detail);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    // Alice has a second guardian (p2s), a parent who also teaches (tp), her own account (pu) and pa.
    await q("INSERT INTO student_user_links(district_id,user_id,student_id,relationship) VALUES ($1,$2,$3,'parent')", [ID.d1, USERS.p2s[0], ID.alice]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["t1", "p1", "p2", "vp1", "pa", "pb", "pu", "p2s", "supt1", "supt2"]) s[n] = await login(server.base, idp, n, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("is off for every linked person until a school leader turns it on", async () => {
    const list = ok(await as("p1")("GET", path(ID.alice)));
    assert.deepEqual(list.languages, ["es", "zh-Hans", "tl", "vi"]);
    assert.deepEqual(list.people.map(p => p.userId).sort(), ["pa", "pu", "tp", "p2s"].map(n => USERS[n][0]).sort());
    assert.ok(list.people.every(p => !p.enabled && p.language === null && p.version === 0), JSON.stringify(list.people));
    assert.deepEqual(await mine("pa"), [{ studentId: ID.alice, student: "Alice A", enabled: false, language: null }]);
  });

  it("a principal turns it on and off and the guardian sees each change; a repeated save changes nothing", async () => {
    const on = { enabled: true, language: "es", version: 0 };
    assert.deepEqual(ok(await put("p1", ID.alice, "pa", on)), { enabled: true, language: "es", version: 1 });
    assert.deepEqual(ok(await put("p1", ID.alice, "pa", on)), { enabled: true, language: "es", version: 1 }, "a retry after a lost reply");
    assert.equal((await audits()).length, 1);
    assert.deepEqual((await mine("pa")).map(m => [m.enabled, m.language]), [[true, "es"]]);
    assert.deepEqual((await mine("p2s")).map(m => [m.enabled, m.language]), [[false, null]], "the child's other guardian has their own");
    assert.deepEqual(ok(await put("supt1", ID.alice, "pa", { enabled: false, version: 1 })), { enabled: false, language: "es", version: 2 });
    assert.deepEqual((await mine("pa")).map(m => m.enabled), [false]);
    assert.deepEqual(await audits(), [`user=${USERS.pa[0]};on;es`, `user=${USERS.pa[0]};off;es`]);
  });

  it("only the child's school leaders and the superintendent may read or change it", async () => {
    const body = { enabled: true, language: "vi", version: 2 };
    for (const who of ["t1", "pa", "pu", "p2s"]) {
      refused(await as(who)("GET", path(ID.alice)), 403, "role_not_allowed");
      refused(await put(who, ID.alice, "pa", body), 403, "role_not_allowed");
    }
    for (const who of ["p2", "supt2"]) {
      refused(await as(who)("GET", path(ID.alice)), 404, "student_not_found");
      refused(await put(who, ID.alice, "pa", body), 404, "student_not_found");
    }
    refused(await off("pb", ID.alice), 404, "link_not_found");
    assert.equal((await as("t1")("GET", "/api/me/translation")).status, 403);
    assert.equal((await of("vp1", ID.alice, "pa")).enabled, false, "the vice principal reads it; nothing above changed it");
  });

  it("refuses an unsupported language, a malformed request and a link that isn't there", async () => {
    for (const language of ["fr", "en", "ES", undefined]) {
      refused(await put("p1", ID.alice, "pa", { enabled: true, language, version: 2 }), 400, "unsupported_language");
    }
    for (const bad of [{ enabled: "yes", language: "es", version: 2 }, { enabled: true, language: "es" }, { enabled: true, language: "es", version: 2, userId: USERS.pb[0] }]) {
      refused(await put("p1", ID.alice, "pa", bad), 400, "invalid_translation_setting");
    }
    refused(await put("p1", ID.alice, "pb", { enabled: true, language: "es", version: 0 }), 404, "link_not_found");
    refused(await put("p1", "not-a-uuid", "pa", { enabled: true, language: "es", version: 0 }), 400, "invalid_id");
  });

  it("two leaders saving at once leave one result, and the other is told to reload", async () => {
    const replies = await Promise.all([["p1", "tl"], ["vp1", "vi"]].map(([who, language]) => put(who, ID.alice, "pa", { enabled: true, language, version: 2 })));
    assert.deepEqual(replies.map(r => r.status).sort(), [200, 409], JSON.stringify(replies.map(r => r.body)));
    assert.equal(replies.find(r => r.status === 409).body.error, "setting_changed");
    const saved = await of("p1", ID.alice, "pa");
    assert.deepEqual([saved.enabled, saved.version, saved.language], [true, 3, replies.find(r => r.status === 200).body.data.language]);
    refused(await put("p1", ID.alice, "pa", { enabled: false, version: 2 }), 409, "setting_changed");
  });

  it("a guardian or a pupil may turn their own off, and only that", async () => {
    assert.deepEqual(ok(await off("pa", ID.alice)), { studentId: ID.alice, enabled: false });
    ok(await off("pa", ID.alice));
    const saved = await of("p1", ID.alice, "pa");
    assert.deepEqual([saved.enabled, saved.version, saved.turnedOffByThem], [false, 4, true]);
    ok(await put("p1", ID.alice, "pu", { enabled: true, language: "zh-Hans", version: 0 }));
    assert.deepEqual((await mine("pu")).map(m => [m.enabled, m.language]), [[true, "zh-Hans"]]);
    ok(await off("pu", ID.alice));
    assert.deepEqual((await mine("pu")).map(m => m.enabled), [false]);
  });

  it("a save that read before the person turned it off does not turn it back on", async () => {
    const { version } = await of("p1", ID.alice, "pa");
    const on = ok(await put("p1", ID.alice, "pa", { enabled: true, language: "es", version }));
    const guardian = new pg.Client(db.appUrl); await guardian.connect();
    try {
      await guardian.query("BEGIN");
      await guardian.query("SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true), set_config('app.user_id',$3,true), set_config('app.role','parent',true)",
        [ID.d1, ID.s1, USERS.pa[0]]);
      await guardian.query("SELECT eduos_translation_off($1)", [ID.alice]);
      const save = put("p1", ID.alice, "pa", { enabled: true, language: "vi", version: on.version });
      // The save waits on the row the guardian is changing; commit once it does.
      for (let i = 0; !(await q("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'")).rowCount; i++) {
        assert.ok(i < 200, "the save never waited for the turn-off");
        await new Promise(done => setTimeout(done, 25));
      }
      await guardian.query("COMMIT");
      refused(await save, 409, "setting_changed");
    } finally { await guardian.end(); }
    const saved = await of("p1", ID.alice, "pa");
    assert.deepEqual([saved.enabled, saved.turnedOffByThem], [false, true]);
  });

  it("an ended link turns it off, refuses a change and starts off again when restored", async () => {
    ok(await put("p1", ID.alice, "p2s", { enabled: true, language: "es", version: 0 }));
    const link = (verb, reason) => as("p1")("POST", `/api/students/${ID.alice}/guardians/${USERS.p2s[0]}/${verb}`, { reason });
    assert.equal((await link("disable", "Ended at the family's request")).status, 200);
    assert.equal((await of("p1", ID.alice, "p2s")), undefined);
    assert.deepEqual(await mine("p2s"), []);
    refused(await off("p2s", ID.alice), 404, "link_not_found");
    refused(await put("p1", ID.alice, "p2s", { enabled: true, language: "es", version: 2 }), 404, "link_not_found");
    assert.equal((await audits()).at(-1), `user=${USERS.p2s[0]};off;es`);
    assert.equal((await link("enable", "Restored after review")).status, 200);
    const restored = await of("p1", ID.alice, "p2s");
    assert.deepEqual([restored.enabled, restored.version, restored.turnedOffByThem], [false, 2, false]);
  });

  it("a custody restriction that covers the parent app hides it from that guardian", async () => {
    await q("INSERT INTO custody_scope_settings(district_id, school_id, parent_app, updated_by) VALUES ($1,$2,true,$3)", [ID.d1, ID.s1, USERS.p1[0]]);
    await q(`INSERT INTO student_custody_restrictions(district_id, school_id, student_id, restricted_user_id, kind, basis, set_by)
      VALUES ($1,$2,$3,$4,'court_order','Court order 1',$5)`, [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    assert.deepEqual(await mine("pa"), []);
    refused(await off("pa", ID.alice), 404, "link_not_found");
  });

  it("the runtime role can't touch the table, and a role outside the rules is refused by the database itself", async () => {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await assert.rejects(app.query("SELECT 1 FROM translation_settings"), /permission denied/);
      for (const role of ["nurse", "teacher", "parent"]) {
        await app.query("BEGIN");
        await app.query("SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true), set_config('app.user_id',$3,true), set_config('app.role',$4,true)",
          [ID.d1, ID.s1, USERS.t1[0], role]);
        await assert.rejects(app.query("SELECT * FROM eduos_translation_for_student($1)", [ID.alice]), /student_not_found/, role);
        await app.query("ROLLBACK");
      }
    } finally { await app.end(); }
  });

  it("goes with the child's records when they are deleted", async () => {
    ok(await put("p1", ID.bob, "pb", { enabled: true, language: "vi", version: 0 }));
    ok(await as("supt1")("POST", `/api/students/${ID.bob}/records-delete`, { confirmLocalStudentNumber: "S1-B", reason: "The family asked the district to delete these records." }));
    assert.equal((await q("SELECT count(*)::int AS n FROM translation_settings WHERE student_id=$1", [ID.bob])).rows[0].n, 0);
  });
});
