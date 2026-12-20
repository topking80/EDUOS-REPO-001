import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const statePath = "/api/athletics/championships";
const path = "/api/athletics/national-championships";
const entries = "/api/athletics/national-championship-entries";
const evidence = { confirmationEvidence: "District checked association record" };
const approval = { approvalEvidence: "District approval recorded" };
const reason = { reason: "Schedule or score changed" };

describe("ATH-12 national championships", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, homeState, awayState, pendingState;
  const sessions = {};
  const uid = name => USERS[name][0];
  const as = name => client(server.base, sessions[name]);
  const post = (name, url, body) => as(name)("POST", url, body);
  const ok = async (promise, status) => {
    const response = await promise;
    assert.equal(response.status, status, JSON.stringify(response.body) + (response.status >= 500 ? server.log() : ""));
    return response.body.data;
  };

  async function sql(name, query, args, overrides = {}) {
    const [d, s, role] = USERS[name][3][0];
    await runtime.query("BEGIN");
    await runtime.query("SET LOCAL lock_timeout = '200ms'");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true),
        set_config('app.role',$3,true), set_config('app.user_id',$4,true)`,
      [overrides.district ?? ID[d], overrides.school ?? (s ? ID[s] : ""), overrides.role ?? role, uid(name)]);
      return await runtime.query(query, args);
    } finally {
      await runtime.query("ROLLBACK");
    }
  }

  async function updateFixture(update) {
    await admin.query("BEGIN");
    try {
      await admin.query("SET LOCAL session_replication_role = replica");
      await update();
      await admin.query("COMMIT");
    } catch (error) {
      await admin.query("ROLLBACK");
      throw error;
    }
  }

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migration = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migration.code, 0, migration.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl);
    runtime = new pg.Client(db.appUrl);
    await admin.connect();
    await runtime.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "vp1", "p2", "t1", "pa", "pu", "supt1", "supt1b", "supt2", "pb", "tp"]) {
      sessions[name] = await login(server.base, idp, name, { email_verified: true });
      assert.equal(sessions[name].status, 303);
    }
    await admin.query("UPDATE schools SET timezone='America/Los_Angeles' WHERE id=$1", [ID.s1]);
    const state = await ok(post("supt1", statePath, { ...spec, associationRef: "state-association" }), 201);
    for (const [actor, schoolId] of [["p1", ID.s1], ["p2", ID.s2]]) {
      await ok(post(actor, `/api/schools/${schoolId}/athletic-directors`, { userId: uid(actor) }), 201);
      const activity = await ok(post(actor, "/api/activities", { kind: "sport", title: spec.activityTitle }), 201);
      const membership = await ok(post(actor, "/api/athletics/association-memberships", {
        schoolId, associationRef: "state-association", associationName: "State association", activityScope: [activity.id],
        effectiveFrom: "2000-01-01", effectiveTo: "2099-12-31",
      }), 201);
      await ok(post("supt1", `/api/athletics/association-memberships/${membership.id}/approve`, approval), 200);
      const registration = await ok(post(actor, "/api/athletics/team-registrations", {
        activityId: activity.id, membershipId: membership.id, associationRef: membership.associationRef,
        level: "varsity", effectiveFrom: "2020-01-01", effectiveTo: "2099-12-31",
      }), 201);
      await ok(post("supt1", `/api/athletics/team-registrations/${registration.id}/approve`, approval), 200);
      const entry = await ok(post(actor, `${statePath}/${state.id}/entries`, {
        registrationId: registration.id, qualificationBasis: "automatic_bid",
      }), 201);
      await ok(post("supt1", `/api/athletics/championship-entries/${entry.id}/confirm`, evidence), 200);
      if (actor === "p1") {
        homeState = entry.id;
        const pending = await ok(post("supt1", statePath, { ...spec, associationRef: "state-association" }), 201);
        pendingState = (await ok(post(actor, `${statePath}/${pending.id}/entries`, {
          registrationId: registration.id, qualificationBasis: "automatic_bid",
        }), 201)).id;
      } else {
        awayState = entry.id;
      }
    }
    await updateFixture(() => admin.query(
      "UPDATE athletic_championships SET starts_on='2020-06-01',ends_on='2020-06-01' WHERE id=$1", [state.id]));
    await ok(post("supt1", `/api/athletics/championship-entries/${homeState}/placement`, { finalPlacement: 1 }), 200);
  });

  after(async () => {
    await server?.stop();
    await runtime?.end();
    await admin?.end();
    await idp?.close();
    await db?.drop();
  });

  const spec = { associationRef: "national-association", activityTitle: "Basketball", name: "National finals",
    level: "varsity", format: "single_elimination", startsOn: "2098-06-01", endsOn: "2098-06-01",
    entryLimit: 3, sourceEvidence: "National association bulletin 42" };
  const exception = { qualificationBasis: "at_large", qualificationEvidence: "National association approved bid" };
  const record = (changes = {}) => post("supt1", path, { ...spec, ...changes });
  const enter = (id, stateEntryId, changes = {}, actor = "p1") => post(actor, `${path}/${id}/entries`,
    { stateEntryId, qualificationBasis: "state_finish", ...changes });
  const action = (id, action, value, actor = "supt1") => post(actor, `${entries}/${id}/${action}`, value);
  const enterSql = (id, stateEntryId, { actor = "p1", school = ID.s1, entrant = uid(actor), overrides } = {}) =>
    sql(actor, `INSERT INTO athletic_national_championship_entries
      (district_id,school_id,championship_id,state_entry_id,qualification_basis,entered_by)
      VALUES ($1,$2,$3,$4,'state_finish',$5)`, [ID.d1, school, id, stateEntryId, entrant], overrides);
  const placeSql = (id, rank) => sql("supt1", `UPDATE athletic_national_championship_entries
    SET final_placement=$2,placed_by=$3 WHERE id=$1`, [id, rank, uid("supt1")]);

  it("requires a matching confirmed state entry and a final finish or documented exception", async () => {
    const ch = await ok(record(), 201);
    assert.equal(ch.status, "published");
    assert.equal(Object.hasOwn(ch, "cancelReason"), false);
    await ok(enter(ch.id, pendingState, exception), 400);
    await ok(enter(ch.id, awayState, {}, "p2"), 400);
    await assert.rejects(enterSql(ch.id, awayState, { actor: "p2", school: ID.s2 }),
      { code: "23514", constraint: "national_championship_state_entry_ineligible" });
    for (const change of [{ activityTitle: "basketball" }, { level: "junior_varsity" }]) {
      const wrong = await ok(record(change), 201);
      await ok(enter(wrong.id, homeState), 400);
    }
    const home = await ok(enter(ch.id, homeState, { seed: 1 }, "supt1"), 201);
    assert.equal(home.stateEntryId, homeState);
    assert.equal(home.championshipId, ch.id);
    assert.equal(Object.hasOwn(home, "confirmationEvidence"), false);
    await ok(enter(ch.id, homeState, { seed: 2 }), 409);
    await ok(enter(ch.id, awayState, { ...exception, seed: 1 }, "p2"), 409);
    const away = await ok(enter(ch.id, awayState, exception, "p2"), 201);
    assert.equal(Object.hasOwn(away, "seed"), false);
    await ok(action(home.id, "confirm", evidence), 403);
    await ok(post("p2", `/api/athletics/championship-entries/${awayState}/withdraw`, reason), 409);
    await assert.rejects(sql("p2", `UPDATE athletic_championship_entries SET status='withdrawn',
      withdrawn_by=$2, withdraw_reason=$3 WHERE id=$1`, [awayState, uid("p2"), reason.reason]),
    { code: "23514", constraint: "championship_entry_has_national_entry" });
    const confirm = (id, actor, confirmer = uid(actor)) => sql(actor, `UPDATE athletic_national_championship_entries
      SET status='confirmed',confirmed_by=$2,confirmation_evidence=$3 WHERE id=$1`,
    [id, confirmer, evidence.confirmationEvidence]);
    await assert.rejects(confirm(home.id, "supt1"), { code: "23514", constraint: "national_championship_self_confirmation" });
    await assert.rejects(confirm(home.id, "supt1b", uid("supt1")), { code: "42501" });
    assert.equal((await confirm(home.id, "p1")).rowCount, 0);
    await ok(action(home.id, "confirm", evidence, "supt1b"), 200);
    await ok(action(away.id, "confirm", evidence), 200);

    await updateFixture(() => admin.query(`UPDATE athletic_national_championships
      SET starts_on='2020-06-01',ends_on=(clock_timestamp() AT TIME ZONE 'America/Los_Angeles')::date WHERE id=$1`, [ch.id]));
    await ok(action(home.id, "placement", { finalPlacement: 1 }), 409);
    await assert.rejects(placeSql(home.id, 1), { code: "23514", constraint: "national_championship_not_ended" });
    await updateFixture(() => admin.query(
      "UPDATE athletic_national_championships SET ends_on='2020-06-01' WHERE id=$1", [ch.id]));
    assert.equal((await ok(action(home.id, "placement", { finalPlacement: 1 }), 200)).finalPlacement, 1);
    await assert.rejects(placeSql(home.id, 2), { code: "23514", constraint: "national_championship_entry_transition" });
    await assert.rejects(placeSql(away.id, 1), { code: "23505" });
    assert.equal((await ok(action(away.id, "placement", { finalPlacement: 2 }), 200)).finalPlacement, 2);
  });

  it("closes new entries on the school-local start date and serializes capacity", async () => {
    const { today } = (await admin.query(
      "SELECT (clock_timestamp() AT TIME ZONE 'America/Los_Angeles')::date::text AS today")).rows[0];
    const closed = await ok(record({ startsOn: today, endsOn: today }), 201);
    await ok(enter(closed.id, homeState), 409);
    await assert.rejects(enterSql(closed.id, homeState), { code: "23514", constraint: "national_championship_entry_closed" });
    const ch = await ok(record({ entryLimit: 1 }), 201);
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT 1 FROM athletic_national_championships WHERE id=$1 FOR NO KEY UPDATE", [ch.id]);
      await assert.rejects(enterSql(ch.id, homeState), { code: "55P03" });
    } finally {
      await admin.query("ROLLBACK");
    }
    const results = await Promise.all([enter(ch.id, homeState), enter(ch.id, awayState, exception, "p2")]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    assert.equal(results.find(r => r.status === 409).body.error, "national_championship_entry_limit");
  });

  it("enforces actor identity and active district and school membership in SQL", async () => {
    const ch = await ok(record(), 201);
    for (const actor of ["t1", "pa", "pu", "supt2"]) {
      await assert.rejects(enterSql(ch.id, homeState, { actor }), { code: "42501" });
      assert.equal((await sql(actor, "SELECT id FROM athletic_national_championships WHERE id=$1", [ch.id])).rowCount, 0);
    }
    for (const actor of ["pa", "pu", "t1"]) {
      await assert.rejects(enterSql(ch.id, homeState, { actor, overrides: { role: "principal" } }), { code: "42501" });
    }
    await assert.rejects(enterSql(ch.id, homeState, { entrant: uid("vp1") }), { code: "42501" });
    await assert.rejects(enterSql(ch.id, homeState, { actor: "p2" }), { code: "42501" });
    await assert.rejects(enterSql(ch.id, homeState, { actor: "p2", school: ID.s2 }),
      { code: "23514", constraint: "national_championship_state_entry_not_found" });
    const recordSql = (actor, recorder, overrides) => sql(actor, `INSERT INTO athletic_national_championships
      (district_id,association_ref,activity_title,level,name,format,starts_on,ends_on,entry_limit,source_evidence,recorded_by)
      VALUES ($1,'national-association','Basketball','varsity','Finals','meet','2098-06-01','2098-06-01',2,'Bulletin',$2)`,
    [ID.d1, recorder], overrides);
    await assert.rejects(recordSql("supt1", uid("supt1b")), { code: "42501" });
    await assert.rejects(recordSql("supt2", uid("supt2"), { district: ID.d1 }), { code: "42501" });
    await assert.rejects(recordSql("pa", uid("pa"), { role: "superintendent", school: "" }), { code: "42501" });
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [uid("p1")]);
    try {
      await assert.rejects(enterSql(ch.id, homeState), { code: "42501" });
    } finally {
      await admin.query("UPDATE memberships SET status='active' WHERE user_id=$1", [uid("p1")]);
    }
    const home = await ok(enter(ch.id, homeState, {}, "vp1"), 201);
    assert.deepEqual(await ok(as("p2")("GET", `${path}/${ch.id}/entries`), 200), []);
    await ok(as("supt2")("GET", `${path}/${ch.id}/entries`), 404);
    const unprotected = client(server.base, { cookie: sessions.supt1.cookie });
    await ok(unprotected("POST", path, spec), 403);
    await assert.rejects(sql("supt1", `UPDATE athletic_national_championships SET status='cancelled',
      cancelled_by=$2,cancel_reason=$3 WHERE id=$1`, [ch.id, uid("supt1b"), reason.reason]), { code: "42501" });
    for (const [table, column, id, set] of [
      ["athletic_national_championships", "name", ch.id, "name='Changed',status='cancelled',cancelled_by=$2,cancel_reason='Reason'"],
      ["athletic_national_championship_entries", "seed", home.id, "seed=2,status='confirmed',confirmed_by=$2,confirmation_evidence='Evidence'"],
    ]) {
      await admin.query(`GRANT UPDATE (${column}) ON ${table} TO ${db.names.app}`);
      try {
        await assert.rejects(sql("supt1", `UPDATE ${table} SET ${set} WHERE id=$1`, [id, uid("supt1")]),
          { code: "23514", message: /immutable/ });
      } finally {
        await admin.query(`REVOKE UPDATE (${column}) ON ${table} FROM ${db.names.app}`);
      }
    }
    assert.equal((await ok(post("supt1", `${path}/${ch.id}/cancel`, reason), 200)).cancelReason, reason.reason);
    await ok(action(home.id, "confirm", evidence), 409);
  });

  it("limits authenticated accounts independently", async () => {
    for (let n = 0; n < 30; n++) await ok(as("tp")("GET", path), 403);
    await ok(as("tp")("GET", path), 429);
    await ok(as("pb")("GET", path), 403);
  });
});
