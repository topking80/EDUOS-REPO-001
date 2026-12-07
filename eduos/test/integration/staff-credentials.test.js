// OPS-04 acceptance: staff credentials and certification expiry. The people who
// review a staff account record, renew and end credentials of a fixed kind; each
// staff member reads their own. Status (valid, expiring, expired) is worked out
// on the school's date. Other schools, roles and oneself are refused, in the API
// and (db/263) on direct SQL as the runtime role.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const IT = "a0000000-0000-4000-8000-0000000008a1";
const T2 = "a0000000-0000-4000-8000-0000000008a2"; // teacher at school 2

describe("OPS-04 staff credentials", { skip, concurrency: false }, () => {
  let db, idp, server, admin, appDb, sessions = {}, day;
  const as = name => client(server.base, sessions[name]);
  const asRole = async ([role, user, school], sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school ?? ""]);
      return await appDb.query(sql, params);
    } finally { await appDb.query("ROLLBACK"); }
  };
  const P1 = ["principal", USERS.p1[0], ID.s1], T1 = ["teacher", USERS.t1[0], ID.s1];
  const record = (who, userId, kind, expiresOn) => as(who)("POST", "/api/staff-credentials", { userId, kind, expiresOn });
  const list = async (who, q = "") => (await as(who)("GET", `/api/staff-credentials${q}`)).body.data;
  const plus = n => day(n);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    // The school's own date (America/New_York, like the other programs tests).
    const base = (await admin.query("SELECT (now() AT TIME ZONE 'America/New_York')::date AS d")).rows[0].d;
    day = n => { const d = new Date(Date.UTC(base.getFullYear(), base.getMonth(), base.getDate() + n)); return d.toISOString().slice(0, 10); };
    for (const [id, sub, school, role] of [[IT, "cred-it", null, "it_admin"], [T2, "cred-t2", ID.s2, "teacher"]]) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email,status) VALUES($1,$2,$3,$4,$5,'active')", [id, idp.issuer, sub, `Staff ${sub}`, `${sub}@test.invalid`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [id, ID.d1, school, role]);
    }
    await admin.query("UPDATE schools SET timezone='America/New_York' WHERE id=ANY($1)", [[ID.s1, ID.s2]]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "p2", "t1", "pa", "supt1", "vp1"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
    sessions.it = await login(server.base, idp, "cred-it", { email_verified: true, email: "cred-it@test.invalid" });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("records a credential for an account the caller manages, one live per person and kind", async () => {
    const made = await record("p1", USERS.t1[0], "teaching_license", plus(30));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal((await record("p1", USERS.t1[0], "teaching_license", plus(400))).body.error, "credential_exists");
    assert.equal((await record("p1", USERS.t1[0], "first_aid_cpr", plus(200))).status, 201);
    assert.equal((await record("p1", USERS.t1[0], "background_check", plus(-5))).status, 201, "an expired one is recorded and shown as expired");
    assert.equal((await record("p1", USERS.t1[0], "food_handler", plus(4000))).body.error, "credential_refused", "more than ten years away");
    assert.equal((await record("p1", USERS.p1[0], "teaching_license", plus(100))).body.error, "credential_refused", "never for oneself");
    assert.equal((await record("p1", T2, "teaching_license", plus(100))).body.error, "credential_refused", "another school's staff");
    assert.equal((await record("p2", USERS.t1[0], "safety_training", plus(100))).body.error, "credential_refused", "another school's principal");
    assert.equal((await record("p1", USERS.pa[0], "safety_training", plus(100))).body.error, "credential_refused", "a family account");
    assert.equal((await record("vp1", USERS.t1[0], "safety_training", plus(100))).body.error, "credential_refused", "a vice principal does not review accounts");
    assert.equal((await record("it", T2, "nursing_license", plus(100))).status, 201, "the district reaches any school's staff");
    for (const who of ["t1", "pa"]) assert.equal((await record(who, USERS.t1[0], "safety_training", plus(100))).status, 403, who);
    for (const bad of [{}, { userId: USERS.t1[0], kind: "pilot_license", expiresOn: plus(9) }, { userId: "x", kind: "food_handler", expiresOn: plus(9) }, { userId: USERS.t1[0], kind: "food_handler", expiresOn: "2030-02-30" },
      { userId: USERS.t1[0], kind: "food_handler" }, { userId: USERS.t1[0], kind: "food_handler", expiresOn: plus(9), number: "A1" }])
      assert.equal((await as("p1")("POST", "/api/staff-credentials", bad)).status, 400, JSON.stringify(bad));
  });

  it("shows status on the school's date; leads read their staff, a staff member their own", async () => {
    const seen = await list("p1");
    assert.deepEqual(seen.map(c => [c.kind, c.status]).sort(), [["background_check", "expired"], ["first_aid_cpr", "valid"], ["teaching_license", "expiring"]]);
    assert.deepEqual(Object.keys(seen[0]).sort(), ["daysLeft", "expiresOn", "id", "kind", "name", "status", "userId"], "no numbers or documents");
    assert.deepEqual((await list("p1", "?within=60")).map(c => c.kind).sort(), ["background_check", "teaching_license"], "expired and expiring only");
    assert.deepEqual((await list("p1", `?userId=${USERS.t1[0]}&within=0`)).map(c => c.kind), ["background_check"]);
    assert.deepEqual((await list("t1")).map(c => c.kind).sort(), ["background_check", "first_aid_cpr", "teaching_license"], "their own");
    assert.equal((await list("t1")).every(c => c.userId === USERS.t1[0]), true);
    assert.equal((await as("t1")("GET", `/api/staff-credentials?userId=${USERS.p1[0]}`)).status, 403, "not someone else's");
    assert.equal((await as("pa")("GET", "/api/staff-credentials")).status, 403, "a family account");
    assert.deepEqual((await list("p2")).map(c => c.userId), [T2], "another school sees only its own staff");
    assert.ok((await list("supt1")).length >= 4, "the district sees every school");
    assert.equal((await list("vp1")).length, 0, "a vice principal reads none");
    for (const q of ["?within=-1", "?within=x", "?userId=x", "?x=1"]) assert.equal((await as("p1")("GET", `/api/staff-credentials${q}`)).status, 400, q);
    // Direct SQL as the runtime role.
    assert.equal((await asRole(["teacher", USERS.tp[0], ID.s1], "SELECT 1 FROM staff_credentials")).rowCount, 0, "another teacher reads none");
    assert.equal((await asRole(T1, "SELECT 1 FROM staff_credentials")).rowCount, 3, "a teacher reads their own");
    assert.equal((await asRole(["parent", USERS.pa[0], ID.s1], "SELECT 1 FROM staff_credentials")).rowCount, 0);
    assert.equal((await asRole(["principal", USERS.p2[0], ID.s2], "SELECT 1 FROM staff_credentials WHERE user_id=$1", [USERS.t1[0]])).rowCount, 0);
  });

  it("renews by ending and recording the next; ended credentials are kept and never reopened", async () => {
    const old = (await list("p1")).find(c => c.kind === "teaching_license");
    for (const who of ["t1", "pa"]) assert.equal((await as(who)("POST", `/api/staff-credentials/${old.id}/renew`, { expiresOn: plus(700) })).status, 403, who);
    assert.equal((await as("p2")("POST", `/api/staff-credentials/${old.id}/renew`, { expiresOn: plus(700) })).status, 404, "another school");
    assert.equal((await as("p1")("POST", `/api/staff-credentials/${old.id}/renew`, { expiresOn: "soon" })).status, 400);
    assert.equal((await as("p1")("POST", `/api/staff-credentials/${old.id}/renew`, { expiresOn: plus(4000) })).body.error, "credential_refused");
    assert.equal((await list("p1")).find(c => c.id === old.id).status, "expiring", "a refused renewal changes nothing");
    const renewed = await as("p1")("POST", `/api/staff-credentials/${old.id}/renew`, { expiresOn: plus(700) });
    assert.equal(renewed.status, 201, JSON.stringify(renewed.body));
    assert.equal((await as("p1")("POST", `/api/staff-credentials/${old.id}/renew`, { expiresOn: plus(700) })).status, 404, "once");
    const now = await list("p1");
    assert.equal(now.find(c => c.kind === "teaching_license").status, "valid");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM staff_credentials WHERE user_id=$1 AND kind='teaching_license'", [USERS.t1[0]])).rows[0].n, 2, "the history stays");
    assert.deepEqual((await admin.query("SELECT recorded_by FROM staff_credentials WHERE id=$1", [renewed.body.data.id])).rows, [{ recorded_by: USERS.p1[0] }]);
    const cpr = now.find(c => c.kind === "first_aid_cpr");
    assert.equal((await as("t1")("POST", `/api/staff-credentials/${cpr.id}/end`, {})).status, 403);
    assert.equal((await as("p1")("POST", `/api/staff-credentials/${cpr.id}/end`, { x: 1 })).status, 400);
    assert.equal((await as("p1")("POST", `/api/staff-credentials/${cpr.id}/end`, {})).status, 200);
    assert.equal((await as("p1")("POST", `/api/staff-credentials/${cpr.id}/end`, {})).status, 404, "once");
    assert.equal((await record("p1", USERS.t1[0], "first_aid_cpr", plus(300))).status, 201, "recorded again after the end");
    // Direct SQL.
    await assert.rejects(asRole(P1, "UPDATE staff_credentials SET ended_at=now() WHERE id=$1", [cpr.id]), e => e.code === "23514", "an ended credential stays as it was");
    assert.equal((await asRole(T1, "UPDATE staff_credentials SET ended_at=now() WHERE user_id=$1", [USERS.t1[0]])).rowCount, 0, "a staff member cannot end their own credential");
    await assert.rejects(asRole(P1, "DELETE FROM staff_credentials"), e => e.code === "42501");
    await assert.rejects(asRole(P1, "UPDATE staff_credentials SET expires_on=expires_on + 1"), e => e.code === "42501", "dates are never edited");
    await assert.rejects(asRole(P1, "INSERT INTO staff_credentials(district_id,user_id,kind,expires_on,recorded_by) VALUES($1,$2,'safety_training',$3,$4)", [ID.d1, T2, plus(50), USERS.p1[0]]), e => e.code === "23514", "another school's staff, direct");
    await assert.rejects(asRole(T1, "INSERT INTO staff_credentials(district_id,user_id,kind,expires_on,recorded_by) VALUES($1,$2,'safety_training',$3,$2)", [ID.d1, USERS.t1[0], plus(50)]), e => e.code === "23514" || e.code === "42501", "a teacher records none, not even their own");
    const forged = await asRole(P1, "INSERT INTO staff_credentials(district_id,user_id,kind,expires_on,recorded_by) VALUES($1,$2,'safety_training',$3,$4) RETURNING recorded_by", [ID.d1, USERS.t1[0], plus(50), USERS.supt1[0]]);
    assert.equal(forged.rows[0].recorded_by, USERS.p1[0], "who recorded it is the caller, whatever was sent");
    const logged = (await admin.query("SELECT detail FROM audit_events WHERE resource_type='staff_credential'")).rows;
    assert.ok(logged.length > 5 && logged.every(l => l.detail === null || /^(kind=\w+|count=\d+)$/.test(l.detail)), JSON.stringify(logged));
  });
});
