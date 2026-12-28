// ATH-14 part B slice 1: open challenges and games between two districts on
// one EduOS deployment, against real PostgreSQL as the runtime role. Only a
// superintendent turns it on; only the school's athletic director posts and
// accepts; another district sees open challenges only while both districts are
// opted in, and only their public fields; accepting creates no contest; each
// side schedules its own contest only after both confirmations and approvals.
// Slice 3: for an agreed game, the other school's athletic director alone sees
// this team's athletes as exactly {name, eligible}, only while this district's
// superintendent shares eligibility; pending athletes are left out.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

// A signature is random letters, so a short name can turn up in it by chance (3% of runs with the quantum-safe half).
const withoutSignature = v => JSON.stringify(v, (k, x) => k === "signature" ? undefined : x);
const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const setup = "/api/district/athletic-exchange", mine = "/api/athletics/challenges", board = "/api/athletics/challenge-board";
const games = "/api/athletics/cross-district-games";
const on = { enabled: true, stateModel: "signed_exchange", closedRetentionDays: 365, stateRuleReference: "State association rule 12" };
const off = { ...on, enabled: false };
const BOARD_KEYS = ["id", "districtId", "districtName", "schoolName", "sport", "level", "associationRef", "genderDivision",
  "groupingName", "windowFrom", "windowTo", "homeAway", "note", "contact", "postedAt"].sort();
const day = n => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe("ATH-14 part B: challenges and games between districts", { skip }, () => {
  let db, idp, server, serverEnv, admin, runtime, reg1, reg1s2, reg2, sport1, sport2, first, second, third, gameB, gameA;
  const s = {};
  const extra = {
    ad1: [randomUUID(), "d1", "s1", "teacher"], coach1: [randomUUID(), "d1", "s1", "teacher"],
    chief: [randomUUID(), "d1", null, "chief_of_staff"], volunteer: [randomUUID(), "d1", "s1", "volunteer"],
    ad2: [randomUUID(), "d2", "sd2", "teacher"], pd2: [randomUUID(), "d2", "sd2", "principal"], coach2: [randomUUID(), "d2", "sd2", "teacher"],
    parent2: [randomUUID(), "d2", "sd2", "parent"], chief2: [randomUUID(), "d2", null, "chief_of_staff"],
  };
  const uid = n => extra[n]?.[0] ?? USERS[n][0];
  const as = n => client(server.base, s[n]);
  const ok = async (p, code = 200) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = async (p, code, error) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); };
  const challenge = (registrationId, changes = {}) => ({ registrationId, genderDivision: "girls", windowFrom: day(2), windowTo: day(30), homeAway: "home",
    note: "Looking for a non-conference game", shareEmail: true, phone: "+1 512 555 0100", ...changes });
  const startsAt = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 11) + "23:00:00Z";
  const count = async (sql, args) => (await admin.query(sql, args)).rows[0].n;
  async function sql(name, query, args = []) {
    const [d, sc, role] = extra[name] ? extra[name].slice(1) : USERS[name][3][0];
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true), set_config('app.role',$3,true), set_config('app.user_id',$4,true)`,
        [ID[d], sc ? ID[sc] : "", role, uid(name)]);
      return await runtime.query(query, args);
    } finally { await runtime.query("ROLLBACK"); }
  }
  async function team(district, school, title, requester, approver) {
    const a = (await admin.query(`INSERT INTO school_activities(district_id,school_id,kind,title,status,created_by) VALUES ($1,$2,'sport',$3,'published',$4) RETURNING id`,
      [district, school, title, requester])).rows[0].id;
    const m = (await admin.query(`INSERT INTO school_association_memberships(district_id,school_id,association_ref,association_name,activity_scope,effective_from,effective_to,
        status,requested_by,approved_by,approved_at,approval_evidence) VALUES ($1,$2,'test-association','Test association',ARRAY[$3::text],'2020-01-01','2099-12-31',
        'active',$4,$5,now(),'District approval recorded') RETURNING id`, [district, school, a, requester, approver])).rows[0].id;
    const r = (await admin.query(`INSERT INTO athletic_team_registrations(district_id,school_id,activity_id,association_ref,membership_id,level,effective_from,effective_to,
        status,requested_by,approved_by,approved_at,approval_evidence) VALUES ($1,$2,$3,'test-association',$4,'varsity','2020-01-01','2099-12-31',
        'approved',$5,$6,now(),'District approval recorded') RETURNING id`, [district, school, a, m, requester, approver])).rows[0].id;
    return { activity: a, registration: r };
  }
  const event = (district, school, activity, by) => admin.query(`INSERT INTO school_events(district_id,school_id,activity_id,title,starts_at,ends_at,created_by,event_kind,status)
    VALUES ($1,$2,$3,'Game with another district',$4,$4::timestamptz + interval '2 hours',$5,'sport','published') RETURNING id`, [district, school, activity, startsAt, by]).then(r => r.rows[0].id);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, EXCHANGE_SIGNING_SECRET: "integration-test-exchange-secret-0123456789" });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    for (const [name, [user, district, school, role]] of Object.entries(extra)) {
      await admin.query(`INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$3,$4)`, [user, idp.issuer, name, `${name}@${district}.test`]);
      await admin.query(`INSERT INTO memberships(user_id,district_id,school_id,role,is_default,status) VALUES ($1,$2,$3,$4,true,'active')`, [user, ID[district], ID[school] ?? null, role]);
    }
    for (const [district, school, user, by] of [["d1", "s1", "ad1", "p1"], ["d2", "sd2", "ad2", "supt2"]])
      await admin.query(`INSERT INTO school_athletic_directors(district_id,school_id,user_id,assigned_by) VALUES ($1,$2,$3,$4)`, [ID[district], ID[school], uid(user), uid(by)]);
    ({ activity: sport1, registration: reg1 } = await team(ID.d1, ID.s1, "Basketball", uid("ad1"), uid("supt1")));
    ({ registration: reg1s2 } = await team(ID.d1, ID.s2, "Basketball", uid("p2"), uid("supt1")));
    ({ activity: sport2, registration: reg2 } = await team(ID.d2, ID.sd2, "Girls Basketball", uid("ad2"), uid("supt2")));
    await admin.query(`INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES ($1,$2,$3,$4,'coach',$5)`,
      [ID.d1, ID.s1, sport1, uid("coach1"), uid("p1")]);
    await admin.query(`INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES ($1,$2,$3,$4,'coach',$5)`,
      [ID.d2, ID.sd2, sport2, uid("coach2"), uid("supt2")]);
    serverEnv = { ...env, DATABASE_URL: db.appUrl };
    server = await startServer(serverEnv);
    for (const n of ["supt1", "supt2", "p1", "p2", "t1", "pa", "pu", ...Object.keys(extra)]) {
      s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n]?.[2] ?? `${n}@${extra[n][1]}.test` });
      assert.equal(s[n].status, 303, n);
    }
  });
  after(async () => { await server?.stop(); await runtime?.end(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("only the district office's superintendent sets it up, and only the signed exchange turns on", async () => {
    assert.deepEqual((await ok(as("supt1")("GET", setup))).configured, false);
    for (const n of ["p1", "ad1", "coach1", "t1", "pa", "chief"]) await err(as(n)("PUT", setup, on), 403);
    for (const n of ["p1", "ad1"]) await err(as(n)("GET", setup), 403);
    await err(as("supt1")("PUT", setup, { ...on, stateModel: "shared_table" }), 400, "shared_table_not_built");
    await err(as("supt1")("PUT", setup, { ...on, closedRetentionDays: 0 }), 400, "invalid_exchange_settings");
    // Nothing is on by default: the athletic director can't post yet.
    await err(as("ad1")("POST", mine, challenge(reg1)), 409, "exchange_not_enabled");
    ok(await as("supt1")("PUT", setup, { ...on, enabled: false, stateModel: "shared_table" }));
    ok(await as("supt1")("PUT", setup, on));
    const got = await ok(as("supt1")("GET", setup));
    assert.deepEqual([got.enabled, got.stateModel, got.closedRetentionDays, got.stateRuleReference, got.signingReady], [true, "signed_exchange", 365, "State association rule 12", true]);
    assert.equal(await count("SELECT count(*)::int AS n FROM audit_events WHERE district_id=$1 AND resource_type='athletic_exchange_settings'", [ID.d1]), 2);
    await assert.rejects(sql("p1", "INSERT INTO athletic_exchange_settings(district_id,enabled,state_model,closed_retention_days,changed_by) VALUES ($1,false,'signed_exchange',5,$2)",
      [ID.d1, uid("p1")]), /row-level security|duplicate key|permission denied/);
    assert.equal((await sql("p1", "UPDATE athletic_exchange_settings SET enabled=false, changed_by=$1", [uid("p1")])).rowCount, 0, "a principal changes nothing");
    await assert.rejects(sql("supt1", "INSERT INTO athletic_exchange_settings(district_id,enabled,state_model,closed_retention_days,changed_by) VALUES ($1,true,'shared_table',5,$2)",
      [ID.d2, uid("supt1")]), /row-level security|check constraint/);
  });

  it("only the school's athletic director posts, for their own school, from an approved registration", async () => {
    for (const n of ["coach1", "t1", "pa", "pu", "volunteer", "chief", "p1", "p2", "supt1"]) await err(as(n)("POST", mine, challenge(reg1)), 403);
    await err(as("ad1")("POST", mine, challenge(reg1s2)), 404, "challenge_registration_not_found");
    await err(as("ad1")("POST", mine, challenge(reg1, { windowFrom: day(-3) })), 400, "challenge_window_outside_season");
    await err(as("ad1")("POST", mine, challenge(reg1, { shareEmail: false, phone: undefined })), 400, "contact_required");
    first = await ok(as("ad1")("POST", mine, challenge(reg1)), 201);
    assert.deepEqual([first.status, first.level, first.sport, first.contact], ["open", "varsity", "Basketball", { email: "ad1@d1.test", phone: "+1 512 555 0100" }]);
    second = await ok(as("ad1")("POST", mine, challenge(reg1, { homeAway: "either", shareEmail: false })), 201);
    assert.deepEqual(second.contact, { phone: "+1 512 555 0100" }, "nothing is shared that wasn't chosen");
    // The database says the same as the API: a non-director principal, and another school.
    const row = [randomUUID(), ID.d1, ID.s1, sport1, reg1, "varsity", "test-association", "boys", null, day(2), day(9), "home", null, { email: "x@y.test" }, uid("p1"), { signature: { sha256: "a".repeat(64) } }, "a".repeat(64)];
    const insert = `INSERT INTO athletic_challenges(id,district_id,school_id,activity_id,registration_id,level,association_ref,gender_division,grouping_name,window_from,window_to,
      home_away,note,contact,posted_by,envelope,sha256,school_name,sport) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'S1','Basketball')`;
    await assert.rejects(sql("p1", insert, row), /row-level security/);
    await assert.rejects(sql("coach1", insert, [row[0], ...row.slice(1, 14), uid("coach1"), ...row.slice(15)]), /row-level security/);
    await assert.rejects(sql("ad1", insert, [row[0], ID.d1, ID.s2, ...row.slice(3, 14), uid("ad1"), ...row.slice(15)]), /row-level security|foreign key/);
  });

  it("the school's athletic director, its principal and the superintendent read the district's challenges; nobody else", async () => {
    for (const n of ["coach1", "t1", "pa", "pu", "volunteer", "chief"]) await err(as(n)("GET", mine), 403);
    for (const n of ["ad1", "p1", "supt1"]) assert.equal((await ok(as(n)("GET", mine))).challenges.length, 2, n);
    assert.equal((await ok(as("p2")("GET", mine))).challenges.length, 0, "another school's principal");
    for (const n of ["coach1", "t1", "pa", "pu", "volunteer", "chief", "p2"]) assert.equal((await sql(n, "SELECT * FROM athletic_challenges")).rowCount, 0, n);
  });

  it("district B sees nothing from A until both opt in, then only the public fields of A's open challenges", async () => {
    await err(as("t1")("GET", board), 403);
    await err(as("p1")("GET", board), 403);
    assert.deepEqual((await ok(as("ad2")("GET", board))).challenges, [], "B hasn't opted in");
    await err(as("ad2")("POST", `${board}/${first.id}/accept`, { registrationId: reg2, startsAt, shareEmail: true }), 409, "exchange_not_enabled");
    ok(await as("supt2")("PUT", setup, on));
    const seen = (await ok(as("ad2")("GET", board))).challenges;
    assert.deepEqual(seen.map(c => c.id).sort(), [first.id, second.id].sort());
    for (const c of seen) assert.deepEqual(Object.keys(c).sort(), BOARD_KEYS);
    const text = JSON.stringify(seen);
    for (const w of ["Alice", "Bob", "Carol", "S1-A", "eligib", "roster", ID.alice, reg1, uid("ad1")]) assert.ok(!text.includes(w), `board shows ${w}`);
    assert.deepEqual([seen[0].districtName, seen[0].schoolName, seen[0].sport], ["D1", "S1", "Basketball"]);
    assert.deepEqual((await ok(as("ad1")("GET", board))).challenges.map(c => c.districtName), [], "D2 has posted nothing, and A never sees its own");
    // Nothing reaches B directly: tables are its own district only.
    assert.equal((await sql("ad2", "SELECT * FROM athletic_challenges")).rowCount, 0);
    // A turns off: B sees nothing and can't accept.
    ok(await as("supt1")("PUT", setup, off));
    assert.deepEqual((await ok(as("ad2")("GET", board))).challenges, []);
    await err(as("ad2")("POST", `${board}/${first.id}/accept`, { registrationId: reg2, startsAt, shareEmail: true }), 404, "challenge_not_found");
    await err(as("ad1")("POST", `${mine}/${second.id}/withdraw`, { reasonCode: "other" }), 409, "exchange_not_enabled");
    ok(await as("supt1")("PUT", setup, on));
  });

  it("withdrawing needs a reason code, is audited, and takes the challenge off the board", async () => {
    await err(as("ad1")("POST", `${mine}/${second.id}/withdraw`, {}), 400, "reason_code_required");
    await err(as("ad1")("POST", `${mine}/${second.id}/withdraw`, { reasonCode: "because" }), 400, "reason_code_required");
    for (const n of ["p1", "coach1", "supt1"]) await err(as(n)("POST", `${mine}/${second.id}/withdraw`, { reasonCode: "other" }), 403);
    await err(as("ad2")("POST", `${mine}/${second.id}/withdraw`, { reasonCode: "other" }), 404);
    const w = await ok(as("ad1")("POST", `${mine}/${second.id}/withdraw`, { reasonCode: "schedule_filled" }));
    assert.deepEqual([w.status, w.reasonCode], ["withdrawn", "schedule_filled"]);
    await err(as("ad1")("POST", `${mine}/${second.id}/withdraw`, { reasonCode: "other" }), 409, "challenge_not_open");
    const a = await admin.query("SELECT detail FROM audit_events WHERE district_id=$1 AND resource_type='athletic_challenge' AND action='withdraw' AND resource_id=$2", [ID.d1, second.id]);
    assert.deepEqual(a.rows, [{ detail: "reason=schedule_filled" }]);
    assert.deepEqual((await ok(as("ad2")("GET", board))).challenges.map(c => c.id), [first.id], "never sees A's withdrawn challenges");
  });

  it("accepting proposes a game on both sides and creates no contest; B turning off stops new acceptances", async () => {
    ok(await as("supt2")("PUT", setup, off));
    await err(as("ad2")("POST", `${board}/${first.id}/accept`, { registrationId: reg2, startsAt, shareEmail: true }), 409, "exchange_not_enabled");
    ok(await as("supt2")("PUT", setup, on));
    for (const n of ["supt2"]) await err(as(n)("POST", `${board}/${first.id}/accept`, { registrationId: reg2, startsAt, shareEmail: true }), 403);
    await err(as("ad2")("POST", `${board}/${first.id}/accept`, { registrationId: reg2, startsAt, shareEmail: true, weHost: true }), 400, "game_host_mismatch");
    const accepted = await ok(as("ad2")("POST", `${board}/${first.id}/accept`, { registrationId: reg2, startsAt, shareEmail: true }), 201);
    assert.deepEqual([accepted.status, accepted.isHost], ["proposed", false]);
    gameB = accepted.id;
    assert.equal(await count("SELECT count(*)::int AS n FROM athletic_contests"), 0, "no contest on either side");
    assert.deepEqual((await ok(as("ad2")("GET", board))).challenges, [], "a matched challenge leaves the board");
    const a = await ok(as("ad1")("GET", games));
    assert.equal(a.length, 1);
    gameA = a[0].id;
    assert.deepEqual([a[0].posted, a[0].isHost, a[0].otherDistrictName, a[0].otherSchoolName, a[0].otherContact, a[0].confirmedAt, a[0].otherConfirmedAt !== null],
      [true, true, "D2", "D2-S", { email: "ad2@d2.test" }, null, true]);
    assert.equal((await ok(as("ad1")("GET", mine))).challenges.find(c => c.id === first.id).status, "matched");
    const msgs = await admin.query("SELECT district_id, direction, kind FROM athletic_challenge_messages ORDER BY direction");
    assert.deepEqual(msgs.rows, [{ district_id: ID.d1, direction: "inbound", kind: "acceptance" }, { district_id: ID.d2, direction: "outbound", kind: "acceptance" }]);
    const audit = await admin.query("SELECT action, actor_role FROM audit_events WHERE district_id=$1 AND resource_type='athletic_cross_district_game'", [ID.d1]);
    assert.deepEqual(audit.rows.map(r => [r.action, r.actor_role]), [["received_acceptance", "other_district:teacher"]]);
    for (const n of ["coach1", "t1", "pa", "pu", "volunteer", "chief"]) await err(as(n)("GET", games), 403);
    assert.equal((await ok(as("p1")("GET", games))).length, 1);
    assert.equal((await ok(as("p2")("GET", games))).length, 0);
    // The runtime role can't write messages or the other side's fields.
    await assert.rejects(sql("ad1", "INSERT INTO athletic_challenge_messages(district_id,direction,kind,other_district_id,envelope,sha256,sender_fingerprint) VALUES ($1,'inbound','decision',$2,'{}',$3,$4)",
      [ID.d1, ID.d2, "b".repeat(64), "c".repeat(32)]), /permission denied/);
    await assert.rejects(sql("ad1", "UPDATE athletic_cross_district_games SET other_approved_at = now()"), /permission denied/);
    await assert.rejects(sql("ad1", "UPDATE athletic_cross_district_games SET own_approved_by = $1", [uid("ad1")]), /approval is forbidden/);
  });

  it("each side schedules only after both confirmations and both superintendents' approvals", async () => {
    const eventA = await event(ID.d1, ID.s1, sport1, uid("p1")), eventB = await event(ID.d2, ID.sd2, sport2, uid("supt2"));
    const schedule = (n, id, eventId) => as(n)("POST", `${games}/${id}/schedule`, { eventId, contestKind: "non_conference" });
    await err(schedule("ad2", gameB, eventB), 409, "game_not_agreed");
    for (const n of ["p1", "coach1", "supt1"]) await err(as(n)("POST", `${games}/${gameA}/confirm`, {}), 403);
    ok(await as("ad1")("POST", `${games}/${gameA}/confirm`, {}));
    await err(as("ad1")("POST", `${games}/${gameA}/confirm`, {}), 409, "already_confirmed");
    await err(schedule("ad1", gameA, eventA), 409, "game_not_agreed");
    // One district's superintendent can't approve for the other; nobody else approves.
    await err(as("supt2")("POST", `${games}/${gameA}/approve`, {}), 404, "game_not_found");
    for (const n of ["ad1", "p1", "coach1", "chief"]) await err(as(n)("POST", `${games}/${gameA}/approve`, {}), 403);
    ok(await as("supt2")("POST", `${games}/${gameB}/approve`, {}));
    await err(schedule("ad1", gameA, eventA), 409, "game_not_agreed");
    ok(await as("supt1")("POST", `${games}/${gameA}/approve`, {}));
    await err(schedule("ad1", gameA, eventB), 404, "contest_event_not_found");
    const contestA = await ok(schedule("ad1", gameA, eventA));
    const contestB = await ok(schedule("ad2", gameB, eventB));
    const contests = await admin.query("SELECT district_id, opponent_name, host_registration_id FROM athletic_contests ORDER BY district_id");
    assert.deepEqual(contests.rows, [{ district_id: ID.d1, opponent_name: "D2-S", host_registration_id: reg1 }, { district_id: ID.d2, opponent_name: "S1", host_registration_id: reg2 }]);
    assert.ok(contestA.contestId && contestB.contestId);
    await err(schedule("ad1", gameA, eventA), 409, "game_not_proposed");
  });

  it("declining puts the challenge back on the board and closes the game on both sides", async () => {
    third = await ok(as("ad1")("POST", mine, challenge(reg1, { homeAway: "away" })), 201);
    const b = await ok(as("ad2")("POST", `${board}/${third.id}/accept`, { registrationId: reg2, startsAt, shareEmail: false, phone: "555-0199-22" }), 201);
    assert.equal(b.isHost, true);
    const a = (await ok(as("ad1")("GET", games))).find(g => g.status === "proposed");
    assert.deepEqual(a.otherContact, { phone: "555-0199-22" });
    await err(as("ad1")("POST", `${games}/${a.id}/decline`, {}), 400, "reason_code_required");
    await err(as("supt1")("POST", `${games}/${a.id}/decline`, { reasonCode: "date_unavailable" }), 403);
    ok(await as("ad1")("POST", `${games}/${a.id}/decline`, { reasonCode: "date_unavailable" }));
    assert.deepEqual((await ok(as("ad2")("GET", games))).filter(g => g.id === b.id).map(g => [g.status, g.reasonCode]), [["declined", "date_unavailable"]]);
    assert.deepEqual((await ok(as("ad2")("GET", board))).challenges.map(c => c.id), [third.id]);
    await err(as("supt2")("POST", `${games}/${b.id}/approve`, {}), 409, "game_not_proposed");
    const d = await admin.query("SELECT detail FROM audit_events WHERE district_id=$1 AND action='decline'", [ID.d1]);
    assert.match(d.rows[0].detail, /^reason=date_unavailable;sha256=[0-9a-f]{64}$/);
  });

  describe("slice 3: the other team's roster, name and eligible only", () => {
    const roster = id => `${games}/${id}/roster`;
    const KEYS = ["eligible", "name"];
    let homeView, declined;
    const home = async () => { const v = await ok(as("ad1")("GET", `/api/activities/${sport1}/eligibility`)); delete v.computedAt; return v; };
    const dana = randomUUID();

    before(async () => {
      // A fresh server, so slice 1's requests don't count toward each account's per-minute limit; sessions are in the database.
      await server.stop(); server = await startServer(serverEnv);
      // Alice eligible (six days present), Bob not eligible (six days absent), Dana pending (no records).
      await admin.query("INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level) VALUES ($1,$2,$3,'S1-D','Dana D','4')", [dana, ID.d1, ID.s1]);
      for (const [student, jersey] of [[ID.alice, 4], [ID.bob, 12], [dana, 30]])
        await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,jersey_number,added_by) VALUES ($1,$2,$3,$4,$5,$6)",
          [ID.d1, ID.s1, sport1, student, jersey, uid("p1")]);
      await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,jersey_number,added_by) VALUES ($1,$2,$3,$4,7,$5)",
        [ID.d2, ID.sd2, sport2, ID.xavier, uid("supt2")]);
      for (let i = 1; i <= 6; i++) {
        await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES ($1,$2,current_date-$3::int,'present'),($1,$4,current_date-$3::int,'absent')",
          [ID.d1, ID.alice, i, ID.bob]);
        await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES ($1,$2,current_date-$3::int,'present')", [ID.d2, ID.xavier, i]);
      }
      // ATH-07: all three have a current physical (block is the default), so the outcome is about records.
      for (const st of [ID.alice, ID.bob, dana])
        await admin.query("INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by) VALUES ($1,$2,$3,current_date-10,current_date+300,$4)",
          [ID.d1, ID.s1, st, uid("p1")]);
      homeView = await home();
      assert.deepEqual(homeView.students.map(x => [x.name, x.status]), [["Alice A", "eligible"], ["Bob B", "not_eligible"], ["Dana D", "not_enough_records"]]);
      declined = (await ok(as("ad1")("GET", games))).find(g => g.status === "declined").id;
    });

    it("is off by default: nothing is sent and the other side sees not shared", async () => {
      assert.equal((await ok(as("supt1")("GET", setup))).shareEligibility, false);
      await err(as("ad1")("POST", roster(gameA), {}), 409, "eligibility_sharing_off");
      assert.deepEqual(await ok(as("ad2")("GET", roster(gameB))), { shared: false, canShare: false });
      assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_rosters"), 0);
    });

    it("only the superintendent turns it on, and only the game's athletic director sends", async () => {
      for (const n of ["p1", "ad1", "coach1"]) await err(as(n)("PUT", setup, { ...on, shareEligibility: true }), 403);
      ok(await as("supt1")("PUT", setup, { ...on, shareEligibility: true }));
      assert.equal((await ok(as("supt1")("GET", setup))).shareEligibility, true);
      for (const n of ["p1", "coach1", "t1", "supt1", "pa", "pu", "chief", "volunteer"]) await err(as(n)("POST", roster(gameA), {}), 403);
      await err(as("ad2")("POST", roster(gameA), {}), 404, "game_not_found");
      await err(as("ad1")("POST", roster(gameA), { athletes: [] }), 400, "invalid_body");
      await err(as("ad1")("POST", roster(declined), {}), 409, "game_not_agreed");
      assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_rosters"), 0);
    });

    it("the other school's athletic director gets exactly name and eligible, without pending athletes", async () => {
      const sent = await ok(as("ad1")("POST", roster(gameA), {}), 201);
      assert.equal(sent.athletes, 2);
      const got = await ok(as("ad2")("GET", roster(gameB)));
      assert.deepEqual(Object.keys(got).sort(), ["asOf", "athletes", "canShare", "shared"]);
      assert.deepEqual([got.shared, got.canShare], [true, false], "D2 doesn't share, so its own athletic director can't send");
      for (const a of got.athletes) assert.deepEqual(Object.keys(a).sort(), KEYS);
      assert.deepEqual(got.athletes, [{ name: "Alice A", eligible: true }, { name: "Bob B", eligible: false }]);
      const text = JSON.stringify(got);
      for (const w of ["Dana", "S1-A", "S1-B", ID.alice, ID.bob, dana, "jersey", "grade", "reason", "attendance", "withheld", "not_enough"]) assert.ok(!text.includes(w), `roster shows ${w}`);
      // The stored copy holds the same two keys, and the database refuses a third.
      const stored = (await admin.query("SELECT district_id, athletes, envelope FROM athletic_cross_district_rosters")).rows;
      assert.equal(stored.length, 1);
      assert.equal(stored[0].district_id, ID.d2);
      for (const a of stored[0].athletes) assert.deepEqual(Object.keys(a).sort(), KEYS);
      assert.deepEqual(Object.keys(stored[0].envelope).sort(), ["asOf", "athletes", "challengeRef", "format", "fromDistrictId", "gameRef", "kind", "sentAt", "signature", "toDistrictId"]);
      await assert.rejects(admin.query(`UPDATE athletic_cross_district_rosters SET athletes = '[{"name":"Alice A","eligible":true,"grade":"3"}]'`), /roster_two_fields/);
      // D2 sharing is off, so D2 sends nothing back; D1 has received nothing.
      await err(as("ad2")("POST", roster(gameB), {}), 409, "eligibility_sharing_off");
      assert.deepEqual(await ok(as("ad1")("GET", roster(gameA))), { shared: false, canShare: true });
      const a = await admin.query("SELECT detail FROM audit_events WHERE district_id=$1 AND action='received_eligibility_roster'", [ID.d2]);
      assert.equal(a.rows.length, 1);
      assert.match(a.rows[0].detail, /^from=D1;sha256=[0-9a-f]{64}$/);
    });

    it("nobody else in the other district reads it: not its principal, superintendent, a coach, a parent or the chief of staff", async () => {
      for (const n of ["pd2", "supt2", "coach2", "parent2", "chief2"]) {
        const r = await as(n)("GET", roster(gameB));
        assert.ok([403, 404].includes(r.status), `${n}: ${r.status}`);
        assert.equal((await sql(n, "SELECT * FROM athletic_cross_district_rosters")).rowCount, 0, n);
      }
      assert.equal((await sql("ad2", "SELECT * FROM athletic_cross_district_rosters")).rowCount, 1);
      for (const n of ["ad1", "p1", "supt1"]) assert.equal((await sql(n, "SELECT * FROM athletic_cross_district_rosters")).rowCount, 0, n);
      await assert.rejects(sql("ad2", "UPDATE athletic_cross_district_rosters SET athletes = '[]'"), /permission denied/);
      await assert.rejects(sql("ad2", "DELETE FROM athletic_cross_district_rosters"), /permission denied/);
      await assert.rejects(sql("ad1", "SELECT eduos_athletic_roster_withdraw_all()"), /superintendent only/);
    });

    it("the home district's own eligibility view is unchanged", async () => {
      assert.deepEqual(await home(), homeView);
    });

    it("the receiving district must be opted in at send time, and only the latest roster is kept", async () => {
      ok(await as("supt2")("PUT", setup, off));
      await err(as("ad1")("POST", roster(gameA), {}), 409, "exchange_not_enabled");
      ok(await as("supt2")("PUT", setup, on));
      for (let i = 1; i <= 6; i++) await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES ($1,$2,current_date-$3::int,'present')", [ID.d1, dana, i]);
      ok(await as("ad1")("POST", roster(gameA), {}), 201);
      assert.deepEqual((await ok(as("ad2")("GET", roster(gameB)))).athletes,
        [{ name: "Alice A", eligible: true }, { name: "Bob B", eligible: false }, { name: "Dana D", eligible: true }]);
      assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_rosters"), 1);
    });

    it("ATH-07: an expired physical crosses only as eligible false, with no reason, date or word about it", async () => {
      // Three days past, not one: the database's current_date is UTC, and eligibility uses the district's own date, which can still be yesterday.
      await admin.query("INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by) VALUES ($1,$2,$3,current_date-400,current_date-3,$4)",
        [ID.d1, ID.s1, ID.alice, uid("p1")]);
      const mine = (await home()).students.find(x => x.name === "Alice A");
      assert.deepEqual([mine.status, mine.reasons.map(r => r.text)], ["not_eligible", ["Physical expired"]], "the home athletic director sees why");
      ok(await as("ad1")("POST", roster(gameA), {}), 201);
      const got = await ok(as("ad2")("GET", roster(gameB)));
      assert.deepEqual(got.athletes, [{ name: "Alice A", eligible: false }, { name: "Bob B", eligible: false }, { name: "Dana D", eligible: true }]);
      for (const a of got.athletes) assert.deepEqual(Object.keys(a).sort(), KEYS);
      const stored = withoutSignature((await admin.query("SELECT athletes, envelope FROM athletic_cross_district_rosters")).rows);
      for (const text of [JSON.stringify(got), stored]) assert.doesNotMatch(text, /physical|expire|clear|reason|medical/i);
      await admin.query("INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by) VALUES ($1,$2,$3,current_date-10,current_date+300,$4)",
        [ID.d1, ID.s1, ID.alice, uid("p1")]);
    });

    it("ATH-07D: an open return-to-play hold crosses only as eligible false, with no reason or word about it", async () => {
      const { rows: [hold] } = await admin.query("INSERT INTO ho_rtp_holds(district_id,school_id,student_id,reason,placed_by) VALUES ($1,$2,$3,'concussion',$4) RETURNING id",
        [ID.d1, ID.s1, ID.alice, uid("p1")]);
      const mine = (await home()).students.find(x => x.name === "Alice A");
      assert.deepEqual([mine.status, mine.reasons.map(r => r.text)], ["not_eligible", ["Not medically cleared"]], "the home athletic director sees only the plain words");
      ok(await as("ad1")("POST", roster(gameA), {}), 201);
      const got = await ok(as("ad2")("GET", roster(gameB)));
      assert.deepEqual(got.athletes, [{ name: "Alice A", eligible: false }, { name: "Bob B", eligible: false }, { name: "Dana D", eligible: true }]);
      for (const a of got.athletes) assert.deepEqual(Object.keys(a).sort(), KEYS);
      const stored = withoutSignature((await admin.query("SELECT athletes, envelope FROM athletic_cross_district_rosters")).rows);
      for (const text of [JSON.stringify(got), stored]) assert.doesNotMatch(text, /concuss|injur|illness|hold|clear|reason|medical/i);
      await admin.query("DELETE FROM ho_rtp_holds WHERE id=$1", [hold.id]);
      ok(await as("ad1")("POST", roster(gameA), {}), 201);
      assert.equal((await ok(as("ad2")("GET", roster(gameB)))).athletes[0].eligible, true);
    });

    it("turning sharing off removes what was sent and stops new sends", async () => {
      ok(await as("supt1")("PUT", setup, on));
      assert.equal((await ok(as("supt1")("GET", setup))).shareEligibility, false, "left out means off");
      assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_rosters"), 0);
      assert.deepEqual(await ok(as("ad2")("GET", roster(gameB))), { shared: false, canShare: false });
      await err(as("ad1")("POST", roster(gameA), {}), 409, "eligibility_sharing_off");
      const d = await admin.query("SELECT detail FROM audit_events WHERE district_id=$1 AND resource_type='athletic_exchange_settings' ORDER BY occurred_at DESC, id DESC LIMIT 1", [ID.d1]);
      assert.match(d.rows[0].detail, /share_eligibility=false;rosters_removed=1$/);
    });
  });

  describe("slice 2: the host's verified score, and the retention purge", () => {
    const score = id => `${games}/${id}/score`;
    const contest = "/api/athletics/contests", result = "/api/athletics/contest-results";
    const KEYS = ["awayScore", "homeScore", "outcome", "received", "sentAt"];
    let contestA, resultA;

    before(async () => {
      await server.stop(); server = await startServer(serverEnv);
      ok(await as("supt1")("PUT", setup, on));
      ok(await as("supt2")("PUT", setup, on));
      contestA = (await admin.query("SELECT contest_id FROM athletic_cross_district_games WHERE id = $1", [gameA])).rows[0].contest_id;
      // A result can be reported once the event has ended: the game was played an hour ago.
      await admin.query("BEGIN");
      await admin.query("SET LOCAL session_replication_role = replica");
      await admin.query("UPDATE school_events SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' WHERE id = (SELECT event_id FROM athletic_contests WHERE id = $1)", [contestA]);
      await admin.query("COMMIT");
    });

    it("nothing goes before the host's superintendent verifies the result", async () => {
      await err(as("ad1")("POST", score(gameA), {}), 409, "result_not_verified");
      resultA = (await ok(as("ad1")("POST", `${contest}/${contestA}/results`, { homeScore: 62, awayScore: 55, outcome: "final" }), 201)).id;
      await err(as("ad1")("POST", score(gameA), {}), 409, "result_not_verified");
      assert.deepEqual(await ok(as("ad2")("GET", score(gameB))), { received: false });
      assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_scores"), 0);
    });

    it("only the host school's athletic director sends, and only for its own scheduled game", async () => {
      // A correction is allowed until the superintendent verifies; the message carries the current result.
      resultA = (await ok(as("ad1")("POST", `${result}/${resultA}/correct`, { homeScore: 62, awayScore: 58, outcome: "final", reason: "Score sheet recount" }), 201)).id;
      ok(await as("supt1")("POST", `${result}/${resultA}/verify`, { verificationEvidence: "Score sheet checked" }));
      for (const n of ["p1", "coach1", "t1", "supt1", "pa", "pu", "chief", "volunteer"]) await err(as(n)("POST", score(gameA), {}), 403);
      await err(as("ad2")("POST", score(gameA), {}), 404, "game_not_found");
      await err(as("ad2")("POST", score(gameB), {}), 403, "host_only");
      await err(as("ad1")("POST", score(gameA), { homeScore: 99 }), 400, "invalid_body");
      assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_scores"), 0);
    });

    it("the visiting district reads two numbers and an outcome, signed and audited", async () => {
      assert.deepEqual(await ok(as("ad1")("POST", score(gameA), {}), 201), { homeScore: 62, awayScore: 58, outcome: "final" });
      for (const n of ["ad2", "pd2", "supt2"]) {
        const got = await ok(as(n)("GET", score(gameB)));
        assert.deepEqual(Object.keys(got).sort(), KEYS, n);
        assert.deepEqual([got.received, got.homeScore, got.awayScore, got.outcome], [true, 62, 58, "final"], n);
      }
      for (const n of ["coach2", "parent2", "chief2"]) await err(as(n)("GET", score(gameB)), 404, "game_not_found");
      assert.deepEqual(await ok(as("ad1")("GET", score(gameA))), { received: false }, "the host's own side holds no copy");
      const stored = (await admin.query("SELECT * FROM athletic_cross_district_scores")).rows;
      assert.equal(stored.length, 1);
      assert.equal(stored[0].district_id, ID.d2);
      assert.ok(Math.abs(Date.now() - stored[0].sent_at.getTime()) < 120_000, "sent_at is when the database received it");
      const text = withoutSignature(stored[0].envelope);
      for (const w of ["Alice", "Bob", "S1-A", "roster", "athlete", "reason", "evidence", "Score sheet", uid("ad1"), uid("supt1")]) assert.ok(!text.includes(w), `the message holds ${w}`);
      assert.deepEqual(Object.keys(stored[0].envelope).sort(), ["awayScore", "challengeRef", "format", "fromDistrictId", "gameRef", "homeScore", "kind", "outcome", "sentAt", "signature", "toDistrictId"]);
      const a = await admin.query("SELECT actor_role, detail FROM audit_events WHERE district_id=$1 AND action='received_game_score'", [ID.d2]);
      assert.deepEqual(a.rows.map(r => r.actor_role), ["other_district:teacher"]);
      assert.match(a.rows[0].detail, /^from=D1;sha256=[0-9a-f]{64}$/);
      assert.equal(await count("SELECT count(*)::int AS n FROM audit_events WHERE district_id=$1 AND action='send_score'", [ID.d1]), 1);
    });

    it("the database refuses a message that differs from the verified result, or isn't for this game", async () => {
      const g = (await admin.query("SELECT game_ref, challenge_ref FROM athletic_cross_district_games WHERE id = $1", [gameA])).rows[0];
      const sha = "a".repeat(64);
      const env = (changes = {}) => JSON.stringify({ format: "eduos-athletic-challenge-1", kind: "game_score", gameRef: g.game_ref, challengeRef: g.challenge_ref,
        fromDistrictId: ID.d1, toDistrictId: ID.d2, sentAt: new Date().toISOString(), homeScore: 62, awayScore: 58, outcome: "final", signature: { sha256: sha }, ...changes });
      const call = (who, game, envelope, digest = sha) => sql(who, "SELECT eduos_athletic_score_deliver($1, $2::jsonb, $3) AS out", [game, envelope, digest]).then(r => r.rows[0].out);
      // The same call with the right numbers goes through (and is rolled back by the helper), so the refusals below are about the message.
      assert.deepEqual(await call("ad1", gameA, env()), { delivered: true });
      for (const changes of [{ homeScore: 99 }, { awayScore: 1 }, { outcome: "forfeit_by_host" }, { toDistrictId: ID.d1 }, { fromDistrictId: ID.d2 }, { kind: "eligibility_roster" },
        { gameRef: randomUUID() }, { athletes: [] }, { reason: "x" }, { format: "anything-else" }, { signature: { sha256: sha, note: "free text" } }, { signature: "text" }]) assert.deepEqual(await call("ad1", gameA, env(changes)), { error: "message_mismatch" }, JSON.stringify(changes));
      assert.deepEqual(await call("ad1", gameA, env(), "b".repeat(64)), { error: "message_mismatch" }, "the signature digest must be the message's own");
      // A number that isn't the verified one's own plain number is a refusal, never a database error from a cast.
      for (const bad of ["abc", "62", "62.0", 62.5, 99999999999, -1, null, true, [62], { a: 1 }])
        for (const key of ["homeScore", "awayScore"]) assert.deepEqual(await call("ad1", gameA, env({ [key]: bad })), { error: "message_mismatch" }, `${key} ${JSON.stringify(bad)}`);
      // The stored time is the database's own, whatever date the message claims.
      await admin.query("BEGIN");
      try {
        await admin.query("SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true), set_config('app.role','teacher',true), set_config('app.user_id',$3,true)", [ID.d1, ID.s1, uid("ad1")]);
        assert.deepEqual((await admin.query("SELECT eduos_athletic_score_deliver($1, $2::jsonb, $3) AS out", [gameA, env({ sentAt: "2099-01-01T00:00:00.000Z" }), sha])).rows[0].out, { delivered: true });
        assert.ok((await admin.query("SELECT sent_at FROM athletic_cross_district_scores")).rows[0].sent_at.getTime() < Date.now() + 120_000);
      } finally { await admin.query("ROLLBACK"); }
      // Not the host school's athletic director, or the visiting side's game.
      for (const who of ["p1", "coach1", "supt1", "t1", "pa"]) assert.deepEqual(await call(who, gameA, env()), { error: "game_not_found" }, who);
      assert.deepEqual(await call("ad2", gameA, env()), { error: "game_not_found" });
      assert.deepEqual(await call("ad2", gameB, env()), { error: "host_only" });
    });

    it("only the receiving district's own leaders read it, and the runtime role can't write it", async () => {
      assert.equal((await sql("ad2", "SELECT * FROM athletic_cross_district_scores")).rowCount, 1);
      assert.equal((await sql("pd2", "SELECT * FROM athletic_cross_district_scores")).rowCount, 1);
      assert.equal((await sql("supt2", "SELECT * FROM athletic_cross_district_scores")).rowCount, 1);
      for (const n of ["coach2", "parent2", "chief2", "ad1", "p1", "supt1", "pa"]) assert.equal((await sql(n, "SELECT * FROM athletic_cross_district_scores")).rowCount, 0, n);
      await assert.rejects(sql("ad2", "UPDATE athletic_cross_district_scores SET home_score = 99"), /permission denied/);
      await assert.rejects(sql("ad2", "DELETE FROM athletic_cross_district_scores"), /permission denied/);
      await assert.rejects(sql("ad1", "INSERT INTO athletic_cross_district_scores(district_id,game_id,school_id,other_district_id,home_score,away_score,outcome,sent_at,envelope,sha256) SELECT district_id,game_id,school_id,other_district_id,1,1,'final',now(),envelope,sha256 FROM athletic_cross_district_scores"), /permission denied/);
      await assert.rejects(sql("ad1", "SELECT eduos_retention_feature_athletic_exchange('{}'::jsonb)"), /permission denied/);
    });

    it("a verified result is final, so sending again only repeats the same score", async () => {
      await err(as("ad1")("POST", `${result}/${resultA}/correct`, { homeScore: 70, awayScore: 1, outcome: "final", reason: "Changed my mind" }), 409, "contest_result_not_reported");
      ok(await as("ad1")("POST", score(gameA), {}), 201);
      assert.deepEqual((await ok(as("ad2")("GET", score(gameB)))).awayScore, 58);
      assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_scores"), 1, "only the latest is kept");
    });

    it("both districts must be opted in at send time", async () => {
      ok(await as("supt2")("PUT", setup, off));
      await err(as("ad1")("POST", score(gameA), {}), 409, "exchange_not_enabled");
      ok(await as("supt2")("PUT", setup, on));
      ok(await as("ad1")("POST", score(gameA), {}), 201);
    });

    describe("retention", () => {
      const purge = async district => {
        await admin.query("SELECT set_config('app.district_id', $1, false)", [district]);
        try { return (await admin.query("SELECT eduos_retention_feature_athletic_exchange('{}'::jsonb) AS counts")).rows[0].counts; }
        finally { await admin.query("SELECT set_config('app.district_id', '', false)"); }
      };
      it("keeps what is newer than the district's days, then removes closed challenges and declined games after them", async () => {
        const before = await count("SELECT count(*)::int AS n FROM athletic_challenges WHERE district_id=$1", [ID.d1]);
        const declined = await count("SELECT count(*)::int AS n FROM athletic_cross_district_games WHERE status='declined'");
        assert.equal(declined, 2, "one declined game on each side");
        assert.deepEqual(await purge(ID.d1), { athletic_games: 0, athletic_challenges: 0 }, "nothing is old enough");
        assert.deepEqual(await purge(ID.d2), { athletic_games: 0, athletic_challenges: 0 });
        await admin.query("BEGIN");
        await admin.query("SET LOCAL session_replication_role = replica");
        // A trainer assigned before a decline is only a user id on the game: it goes with the game and doesn't stop the purge.
        await admin.query("INSERT INTO athletic_game_trainers(district_id,game_id,school_id,trainer_user_id,assigned_by) SELECT district_id,id,school_id,$1,$1 FROM athletic_cross_district_games WHERE status = 'declined' AND district_id = $2",
          [uid("coach1"), ID.d1]);
        assert.equal(await count("SELECT count(*)::int AS n FROM athletic_game_trainers"), 1);
        // Every closed game is made old, the scheduled ones too: only declined ones may go.
        await admin.query("UPDATE athletic_cross_district_games SET closed_at = now() - interval '400 days' WHERE closed_at IS NOT NULL");
        await admin.query("UPDATE athletic_challenges SET closed_at = now() - interval '400 days' WHERE status = 'withdrawn'");
        await admin.query("COMMIT");
        // 400 days is past the 365 the districts set.
        const withdrawn = await count("SELECT count(*)::int AS n FROM athletic_challenges WHERE status='withdrawn' AND district_id=$1", [ID.d1]);
        assert.ok(withdrawn >= 1);
        // A score that is not this district's own, on one of its declined games, stops the purge instead of being deleted with them.
        await admin.query("INSERT INTO athletic_cross_district_scores(district_id,game_id,school_id,other_district_id,home_score,away_score,outcome,sent_at,envelope,sha256) SELECT $2, id, $3, $1, 1, 0, 'final', now(), $4::jsonb, $5 FROM athletic_cross_district_games WHERE district_id = $1 AND status = 'declined'",
          [ID.d1, ID.d2, ID.sd2, JSON.stringify({ signature: { sha256: "c".repeat(64) } }), "c".repeat(64)]);
        await assert.rejects(purge(ID.d1), /foreign key/);
        assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_scores WHERE district_id = $1 AND sha256 = $2", [ID.d2, "c".repeat(64)]), 1, "the other district's row is still there");
        await admin.query("DELETE FROM athletic_cross_district_scores WHERE sha256 = $1", ["c".repeat(64)]);
        const d1 = await purge(ID.d1), d2 = await purge(ID.d2);
        assert.equal(d1.athletic_games, 1);
        assert.equal(d2.athletic_games, 1);
        assert.equal(d1.athletic_challenges, withdrawn);
        assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_games WHERE status='declined'"), 0);
        assert.equal(await count("SELECT count(*)::int AS n FROM athletic_game_trainers"), 0);
        assert.equal(await count("SELECT count(*)::int AS n FROM athletic_challenges WHERE district_id=$1", [ID.d1]), before - withdrawn);
      });

      it("never touches a scheduled game, its score or an open challenge, and a challenge a game still points at stays", async () => {
        assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_games WHERE status='scheduled'"), 2);
        assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_scores"), 1);
        assert.equal(await count("SELECT count(*)::int AS n FROM athletic_challenges WHERE id = $1", [first.id]), 1, "the matched challenge of the scheduled game");
        assert.equal(await count("SELECT count(*)::int AS n FROM athletic_challenges WHERE status = 'open' AND district_id=$1", [ID.d1]), 1, "the one back on the board");
        // Far past, even a year ago, is not enough while the district's own setting is 365 days: the open one's window is still ahead.
        assert.deepEqual(await purge(ID.d1), { athletic_games: 0, athletic_challenges: 0 });
      });

      it("an unmatched challenge whose window ended more than the district's days ago goes; one that ended less ago stays", async () => {
        const window = async (from, to) => {
          await admin.query("BEGIN");
          await admin.query("SET LOCAL session_replication_role = replica");
          await admin.query("UPDATE athletic_challenges SET window_from = current_date - $1::int, window_to = current_date - $2::int WHERE id = $3", [from, to, third.id]);
          await admin.query("COMMIT");
        };
        await window(200, 100);
        assert.deepEqual(await purge(ID.d1), { athletic_games: 0, athletic_challenges: 0 }, "ended 100 days ago, inside 365");
        await window(400, 364);
        assert.deepEqual(await purge(ID.d1), { athletic_games: 0, athletic_challenges: 0 }, "ended 364 days ago, one day short");
        await window(500, 450);
        assert.deepEqual(await purge(ID.d1), { athletic_games: 0, athletic_challenges: 1 }, "ended 450 days ago");
        assert.equal(await count("SELECT count(*)::int AS n FROM athletic_challenges WHERE id = $1", [third.id]), 0);
        assert.deepEqual(await purge(ID.d2), { athletic_games: 0, athletic_challenges: 0 }, "the other district's purge touches only its own");
      });

      it("needs a district in scope", async () => {
        await assert.rejects(admin.query("SELECT eduos_retention_feature_athletic_exchange('{}'::jsonb)"), /app\.district_id is required/);
      });
    });
  });
});
