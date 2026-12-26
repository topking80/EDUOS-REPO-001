// HSP-10 reminders (db/397) against real PostgreSQL as the runtime role: the job tells the person an approved credential
// belongs to, and the school's administrators and HR representatives, once when it is 60 days or less from expiring and
// once when it has expired; never for a rejected or waiting credential, a person whose access was removed, or another
// school. Each person reads and marks read only their own notices, which say nothing about the credential or the person.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { readFileSync } from "node:fs";
import { PG_URL, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const later = n => new Date(Date.now() + n * 86400000);

describe("HSP-10 private-school credential notices", { skip, concurrency: false }, () => {
  let db, idp, server, admin, pool, runPsCredentialReminders, s = {}, ids = {};
  const as = name => client(server.base, s[name]);
  const E = "/api/private-school/employees", N = "/api/private-school/notices";
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const switchTo = async (name, membershipId) => {
    const r = await fetch(`${server.base}/api/session/context`, { method: "POST", headers: { "content-type": "application/json", cookie: s[name].cookie, "x-csrf-token": s[name].csrf },
      body: JSON.stringify({ kind: "private_school", membershipId }) });
    const j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
    s[name] = { cookie: r.headers.getSetCookie().map(c => c.split(";")[0]).find(c => !c.endsWith("=")), csrf: j.csrfToken };
  };
  const join = async (by, body, who) => {
    const t = ok(await as(by)("POST", "/api/private-school/invitations", body), 201).token;
    const r = ok(await as(who)("POST", "/api/private-school/invitations/accept", { token: t }));
    await switchTo(who, r.membershipId);
    return r.membershipId;
  };
  const told = async credential => (await admin.query("SELECT membership_id FROM ps_notices WHERE ref_id=$1 ORDER BY membership_id", [credential])).rows.map(r => r.membership_id);
  const stamps = async credential => (await admin.query("SELECT stage FROM ps_credential_reminders WHERE credential_id=$1 ORDER BY stage", [credential])).rows.map(r => r.stage);
  const record = async (who, membership, body) => ok(await as(who)("POST", `${E}/${membership}/credentials`, body), 201).id;

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["pa", "t1", "p1", "supt1", "supt2", "pb", "supt1b"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    const r = ok(await as("pa")("POST", "/api/private-school/schools", { legalName: "Hillside Academy, Inc.", displayName: "Hillside Academy", campusName: "Main Campus", timeZone: "UTC" }), 201);
    ids.school = r.schoolId; ids.main = r.campusId; ids.admin = r.membershipId;
    await switchTo("pa", r.membershipId);
    assert.equal((await run(["src/private-school-verify.js", "--school", ids.school, "--ref", "Registry", "--by", "Trust"], { ...env, DATABASE_URL: db.ownerUrl })).code, 0);
    ids.learner = ok(await as("pa")("POST", "/api/private-school/learners", { displayName: "Ava Lin", campusId: ids.main, gradeLevel: "4" }), 201).id;
    ids.hr = await join("pa", { email: USERS.supt1[2], role: "registrar" }, "supt1");
    ids.finance = await join("pa", { email: USERS.supt2[2], role: "finance" }, "supt2");
    ids.teacher = await join("pa", { email: USERS.t1[2], role: "teacher", campusId: ids.main }, "t1");
    ids.colleague = await join("pa", { email: USERS.p1[2], role: "staff", campusId: ids.main }, "p1");
    ids.guardian = await join("pa", { email: USERS.pb[2], role: "guardian", learnerIds: [ids.learner] }, "pb");
    ok(await as("pa")("PUT", `${E}/${ids.hr}/hr`, { on: true }));
    const r2 = ok(await as("supt1b")("POST", "/api/private-school/schools", { legalName: "Other School, Inc.", displayName: "Other School", campusName: "North", timeZone: "UTC" }), 201);
    ids.school2 = r2.schoolId; ids.admin2 = r2.membershipId; await switchTo("supt1b", r2.membershipId);
    pool = new pg.Pool({ connectionString: db.appUrl });
    Object.assign(process.env, env, { DATABASE_URL: db.appUrl });
    ({ runPsCredentialReminders } = await import("../../src/ps-credential-reminders.js"));
  });
  after(async () => { await pool?.end(); await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("tells the person, the administrator and the HR representative once when an approved credential is 60 days or less from expiring", async () => {
    ids.near = await record("supt1", ids.teacher, { kind: "teaching_license", issuer: "State Board", reference: "TL-4410", expiresOn: day(30) });
    ids.far = await record("supt1", ids.teacher, { kind: "cpr", expiresOn: day(61) });
    ids.none = await record("supt1", ids.teacher, { kind: "background_check_on_file" });
    ids.waiting = await record("t1", ids.teacher, { kind: "first_aid", expiresOn: day(10) });
    ids.rejected = await record("t1", ids.teacher, { kind: "child_safety_training", expiresOn: day(10) });
    ok(await as("pa")("POST", `${E}/credentials/${ids.rejected}/decision`, { decision: "reject" }));
    ids.other = await record("supt1b", ids.admin2, { kind: "first_aid", expiresOn: day(5) });

    const r = await runPsCredentialReminders({ db: pool });
    assert.deepEqual([r.sent, r.errors], [2, 0], "this school's near credential and the other school's");
    assert.deepEqual(await told(ids.near), [ids.admin, ids.hr, ids.teacher].sort(), "the person, the administrator and the HR representative; not finance, a colleague or a guardian");
    assert.deepEqual(await told(ids.other), [ids.admin2], "the other school's administrator only, about their own");
    for (const id of [ids.far, ids.none, ids.waiting, ids.rejected]) assert.deepEqual([await stamps(id), await told(id)], [[], []], "61 days away, no expiry date, waiting, rejected: none");
    assert.deepEqual(await stamps(ids.near), ["expiring"]);
    assert.equal((await runPsCredentialReminders({ db: pool })).sent, 0, "once per stage");
    assert.deepEqual((await pool.query("SELECT * FROM eduos_ps_credential_reminders_due(now(), 200)")).rows, [], "a sent stage is not listed again");
    assert.equal((await pool.query("SELECT eduos_ps_credential_reminder_stage($1, 'expiring') AS n", [ids.near])).rows[0].n, 0, "asked directly, nobody is told twice");
    assert.equal((await pool.query("SELECT eduos_ps_credential_reminder_stage($1, 'expired') AS n", [ids.rejected])).rows[0].n, 0, "a rejected credential is never stamped");
    assert.deepEqual(await stamps(ids.rejected), []);
    await assert.rejects(pool.query("SELECT eduos_ps_credential_reminder_stage($1, 'other')", [ids.near]), e => e.code === "22023");
  });

  it("says nothing about the credential or the person", async () => {
    const names = (await admin.query("SELECT display_name FROM users WHERE id = ANY($1)", [[USERS.t1[0], USERS.pa[0], USERS.supt1[0]]])).rows.map(r => r.display_name);
    const all = (await admin.query("SELECT title, body, ref_type FROM ps_notices")).rows;
    assert.ok(all.length >= 3);
    for (const n of all) {
      assert.deepEqual([n.title, n.body, n.ref_type], ["Please check EduOS", "Open EduOS to see an item that needs attention.", "employee_credential"]);
      assert.doesNotMatch(`${n.title} ${n.body}`, /teach|licen|cpr|first|aid|safety|background|credential|expir|state|board|TL-|4410|hillside|\d/i, "no kind, number, issuer or reason");
      for (const name of names) for (const part of name.split(/\s+/).filter(p => p.length > 2)) assert.ok(!`${n.title} ${n.body}`.includes(part), `no name (${part})`);
    }
  });

  it("each person reads only their own notices", async () => {
    for (const who of ["t1", "pa", "supt1"]) {
      const list = ok(await as(who)("GET", N));
      assert.equal(list.length, 1, who);
      assert.deepEqual([list[0].refType, list[0].refId, list[0].readAt], ["employee_credential", ids.near, null], who);
      assert.deepEqual(Object.keys(list[0]).sort(), ["body", "createdAt", "id", "readAt", "refId", "refType", "title"]);
    }
    for (const who of ["supt2", "p1", "pb"]) assert.deepEqual(ok(await as(who)("GET", N)), [], `${who} reads none`);
    assert.deepEqual(ok(await as("supt1b")("GET", N)).map(x => x.refId), [ids.other], "another school's administrator reads only their own school's");
  });

  it("only the person a notice is addressed to marks it read; bad ids, extra fields and a missing CSRF token are refused", async () => {
    const [mine] = ok(await as("t1")("GET", N)), [theirs] = ok(await as("pa")("GET", N));
    for (const who of ["pa", "supt1", "supt2", "p1", "pb", "supt1b"]) assert.equal((await as(who)("POST", `${N}/${mine.id}/read`, {})).status, 404, `${who} cannot mark the teacher's`);
    assert.equal((await as("t1")("POST", `${N}/${theirs.id}/read`, {})).status, 404, "the teacher cannot mark the administrator's");
    assert.equal((await as("t1")("POST", `${N}/not-an-id/read`, {})).status, 400);
    assert.equal((await as("t1")("POST", `${N}/${mine.id}/read`, { readAt: "2020-01-01" })).status, 400);
    const noCsrf = await fetch(`${server.base}${N}/${mine.id}/read`, { method: "POST", headers: { "content-type": "application/json", cookie: s.t1.cookie }, body: "{}" });
    assert.equal(noCsrf.status, 403);
    const read = ok(await as("t1")("POST", `${N}/${mine.id}/read`, {}));
    assert.ok(read.readAt);
    assert.equal(ok(await as("t1")("POST", `${N}/${mine.id}/read`, {})).readAt, read.readAt, "marking again keeps the first time");
    assert.equal(ok(await as("pa")("GET", N))[0].readAt, null, "the administrator's copy is still unread");
    const audit = (await admin.query("SELECT school_id, actor_user_id FROM private_school_audit_events WHERE action='read' AND resource_type='ps_notice' AND resource_id=$1", [mine.id])).rows;
    assert.ok(audit.length >= 1 && audit.every(a => a.school_id === ids.school && a.actor_user_id === USERS.t1[0]));
  });

  it("sends the expired notice once, and none for a person whose access was removed", async () => {
    ids.leaving = await record("supt1", ids.colleague, { kind: "first_aid", expiresOn: day(20) });
    ok(await as("pa")("POST", `/api/private-school/members/${ids.colleague}/revoke`, { reason: "Left the school" }));
    const r = await runPsCredentialReminders({ db: pool, asOf: later(31) });
    assert.equal(r.errors, 0);
    assert.deepEqual(await stamps(ids.near), ["expired", "expiring"]);
    assert.deepEqual(await stamps(ids.far), ["expiring"], "61 days away is now 30");
    assert.deepEqual(await stamps(ids.leaving), [], "access removed: nobody is told");
    assert.equal((await pool.query("SELECT eduos_ps_credential_reminder_stage($1, 'expired') AS n", [ids.leaving])).rows[0].n, 0);
    assert.deepEqual(await stamps(ids.leaving), []);
    assert.equal((await told(ids.near)).length, 6, "three people, two stages");
    assert.equal((await runPsCredentialReminders({ db: pool, asOf: later(31) })).sent, 0);
  });

  it("keeps notices and stamps from the runtime role outside their own session", async () => {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      const q = async (vars, sql, params = []) => {
        await app.query("BEGIN");
        try { for (const [k, v] of Object.entries(vars)) await app.query("SELECT set_config($1,$2,true)", [k, v]); return (await app.query(sql, params)).rows; }
        finally { await app.query("ROLLBACK"); }
      };
      const ctx = (membership, user, school = ids.school) => ({ "app.private_school_id": school, "app.ps_membership_id": membership, "app.user_id": user });
      assert.equal((await q({}, "SELECT * FROM ps_notices")).length, 0, "no session: none");
      assert.equal((await q(ctx(ids.finance, USERS.supt2[0]), "SELECT * FROM ps_notices")).length, 0, "another staff member: none");
      assert.equal((await q(ctx(ids.guardian, USERS.pb[0]), "SELECT * FROM ps_notices")).length, 0, "a guardian: none");
      assert.equal((await q(ctx(ids.admin2, USERS.supt1b[0], ids.school2), "SELECT * FROM ps_notices WHERE school_id=$1", [ids.school])).length, 0, "another school: none");
      assert.equal((await q(ctx(ids.teacher, USERS.pa[0]), "SELECT * FROM ps_notices")).length, 0, "someone else's membership id counts for nothing");
      assert.equal((await q(ctx(ids.finance, USERS.supt2[0]), "UPDATE ps_notices SET read_at=now() WHERE membership_id=$1 RETURNING id", [ids.admin])).length, 0, "nor marks one read");
      assert.ok((await q(ctx(ids.teacher, USERS.t1[0]), "SELECT * FROM ps_notices")).length >= 2, "the teacher's own");
      for (const sql of ["INSERT INTO ps_notices(school_id, membership_id, title, body, ref_type, ref_id) VALUES ($1, $2, 'x', 'y', 'employee_credential', gen_random_uuid())",
        "UPDATE ps_notices SET title='x' WHERE school_id=$1 AND membership_id=$2", "DELETE FROM ps_notices WHERE school_id=$1 AND membership_id=$2"])
        await assert.rejects(q(ctx(ids.teacher, USERS.t1[0]), sql, [ids.school, ids.teacher]), e => e.code === "42501", sql);
      for (const sql of ["SELECT * FROM ps_credential_reminders", "DELETE FROM ps_credential_reminders"])
        await assert.rejects(q(ctx(ids.admin, USERS.pa[0]), sql), e => e.code === "42501", sql);
    } finally { await app.end(); }
  });

  it("the migration's catch-up stamps a credential that had already expired, so the first run sends nothing about it", async () => {
    // Owner, 24 December 2026: remind only for credentials that expire from now on. Run the migration's own statement again.
    const sql = readFileSync(new URL("../../db/397_hsp10_private_school_notices.sql", import.meta.url), "utf8");
    const catchUp = sql.slice(sql.lastIndexOf("INSERT INTO ps_credential_reminders"));
    const gone = await record("supt1", ids.teacher, { kind: "cpr", expiresOn: day(-5) });
    const soon = await record("supt1", ids.teacher, { kind: "child_safety_training", expiresOn: day(10) });
    await admin.query(catchUp);
    assert.deepEqual(await stamps(gone), ["expired", "expiring"]);
    assert.deepEqual(await stamps(soon), [], "a credential that hasn't expired keeps its reminders");
    assert.equal((await runPsCredentialReminders({ db: pool })).errors, 0);
    assert.deepEqual(await told(gone), [], "nobody is told about a credential that expired before the reminders began");
    assert.deepEqual(await stamps(soon), ["expiring"]);
    assert.ok((await told(soon)).length >= 1);
  });

  it("deletes notices 90 days after they were created", async () => {
    const add = async daysAgo => (await admin.query(`INSERT INTO ps_notices(school_id, membership_id, title, body, ref_type, ref_id, created_at)
      VALUES ($1, $2, 'Please check EduOS', 'Open EduOS to see an item that needs attention.', 'employee_credential', $3, now() - make_interval(days => $4)) RETURNING id`,
      [ids.school, ids.teacher, ids.near, daysAgo])).rows[0].id;
    const old = await add(91), recent = await add(89);
    assert.ok((await runPsCredentialReminders({ db: pool, asOf: later(-1000) })).removed >= 1, "by the database clock, whatever date the job is given");
    const left = (await admin.query("SELECT id FROM ps_notices WHERE id = ANY($1)", [[old, recent]])).rows.map(r => r.id);
    assert.deepEqual(left, [recent]);
  });
});
