import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const path = "/api/athletics/contests";
const results = "/api/athletics/contest-results";
const evidence = { verificationEvidence: "District checked association record" };
const approval = { approvalEvidence: "District approval recorded" };
const reason = { reason: "Schedule or score changed" };
const score = { homeScore: 42, awayScore: 35, outcome: "final" };

describe("ATH-10 sanctioned contests", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, sport, otherSport, host, opponent, requested, withdrawn,
    wrongAssociation, wrongLevel, wrongSeason, sameSchool, otherDistrict, otherSchoolEvent, outOfDistrictRegistration,
    hostRequested, hostWithdrawn, hostWrongSeason;
  const sessions = {};
  const uid = name => USERS[name][0];
  const as = name => client(server.base, sessions[name]);
  const post = (name, url, body) => as(name)("POST", url, body);
  const ok = async (promise, status) => {
    const response = await promise;
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body.data;
  };

  async function sql(name, query, args, overrides = {}) {
    const [d, s, role] = USERS[name][3][0];
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true),
        set_config('app.role',$3,true), set_config('app.user_id',$4,true)`,
      [ID[d], overrides.school ?? (s ? ID[s] : ""), overrides.role ?? role, uid(name)]);
      return await runtime.query(query, args);
    } finally {
      await runtime.query("ROLLBACK");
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
    await ok(post("p1", `/api/schools/${ID.s1}/athletic-directors`, { userId: uid("vp1") }), 201);
    await ok(post("p2", `/api/schools/${ID.s2}/athletic-directors`, { userId: uid("p2") }), 201);
    const activity = async (name, title) => (await ok(post(name, "/api/activities", { kind: "sport", title }), 201)).id;
    sport = await activity("p1", "Basketball");
    otherSport = await activity("p1", "Volleyball");
    const awaySport = await activity("p2", "Basketball");
    const awayRequestedSport = await activity("p2", "Requested sport");
    const awayWithdrawnSport = await activity("p2", "Withdrawn sport");
    const memberships = "/api/athletics/association-memberships";
    const registrations = "/api/athletics/team-registrations";
    async function membership(name, schoolId, associationRef, activityScope) {
      const m = await ok(post(name, memberships, {
        schoolId, associationRef, associationName: "Test association", activityScope,
        effectiveFrom: "2000-01-01", effectiveTo: "2099-12-31",
      }), 201);
      await ok(post("supt1", `${memberships}/${m.id}/approve`, approval), 200);
      return m;
    }
    async function register(name, m, activityId, changes = {}, state = "approved") {
      const r = await ok(post(name, registrations, {
        activityId, membershipId: m.id, associationRef: m.associationRef, level: "varsity",
        effectiveFrom: "2020-01-01", effectiveTo: "2099-12-31", ...changes,
      }), 201);
      if (state === "approved") await ok(post("supt1", `${registrations}/${r.id}/approve`, approval), 200);
      if (state === "withdrawn") await ok(post(name, `${registrations}/${r.id}/withdraw`, reason), 200);
      return r.id;
    }
    const home = await membership("vp1", ID.s1, "test-association", [sport, otherSport]);
    const away = await membership("p2", ID.s2, "test-association", [awaySport, awayRequestedSport, awayWithdrawnSport]);
    const alternate = await membership("p2", ID.s2, "other-association", [awaySport]);
    host = await register("p1", home, sport);
    sameSchool = await register("p1", home, otherSport);
    opponent = await register("p2", away, awaySport, { effectiveTo: "2098-06-01" });
    requested = await register("p2", away, awayRequestedSport, {}, "requested");
    withdrawn = await register("p2", away, awayWithdrawnSport, {}, "withdrawn");
    hostRequested = await register("p1", home, sport, { level: "middle_school" }, "requested");
    hostWithdrawn = await register("p1", home, sport, { level: "freshman" }, "withdrawn");
    hostWrongSeason = await register("p1", home, sport, { level: "junior_varsity", effectiveFrom: "2050-01-01" });
    wrongLevel = await register("p2", away, awaySport, { level: "junior_varsity" });
    wrongAssociation = await register("p2", alternate, awaySport);
    wrongSeason = await register("p2", away, awaySport, { effectiveFrom: "2098-06-02" });
    otherSchoolEvent = await event({ school: ID.s2, activity: awaySport });
    const awayDistrictSport = (await ok(post("supt2", "/api/activities",
      { kind: "sport", schoolId: ID.sd2, title: "Basketball" }), 201)).id;
    otherDistrict = await event({ district: ID.d2, school: ID.sd2, activity: awayDistrictSport });
    const association = (await admin.query(`INSERT INTO school_association_memberships
      (district_id,school_id,association_ref,association_name,activity_scope,effective_from,effective_to,
       status,requested_by,approved_by,approved_at,approval_evidence)
      VALUES ($1,$2,'test-association','Test association',ARRAY[$3::text],'2020-01-01','2099-12-31',
        'active',$4,$5,now(),$6) RETURNING id`,
    [ID.d2, ID.sd2, awayDistrictSport, uid("p2"), uid("supt2"), approval.approvalEvidence])).rows[0].id;
    outOfDistrictRegistration = (await admin.query(`INSERT INTO athletic_team_registrations
      (district_id,school_id,activity_id,association_ref,membership_id,level,effective_from,effective_to,
       status,requested_by,approved_by,approved_at,approval_evidence)
      VALUES ($1,$2,$3,'test-association',$4,'varsity','2020-01-01','2099-12-31',
        'approved',$5,$6,now(),$7) RETURNING id`,
    [ID.d2, ID.sd2, awayDistrictSport, association, uid("p2"), uid("supt2"), approval.approvalEvidence])).rows[0].id;
  });

  after(async () => {
    await server?.stop();
    await runtime?.end();
    await admin?.end();
    await idp?.close();
    await db?.drop();
  });

  async function event({ district = ID.d1, school = ID.s1, activity = sport, start = "2020-02-01T02:00Z",
    finish = "2020-02-01T04:00Z", status = "published", kind = "sport" } = {}) {
    return (await admin.query(`INSERT INTO school_events
      (district_id,school_id,activity_id,title,starts_at,ends_at,created_by,event_kind,status)
      VALUES ($1,$2,$3,'Test contest',$4,$5,$6,$7,$8) RETURNING id`,
    [district, school, activity, start, finish, uid("p1"), kind, status])).rows[0].id;
  }

  const schedule = (eventId, changes = {}) => ({ eventId, hostRegistrationId: host,
    opponentName: "Visiting school", contestKind: "conference", ...changes });
  const create = (eventId, changes, actor = "p1") => post(actor, path, schedule(eventId, changes));
  const insertContest = (eventId, changes, actor = "p1", district = ID.d1, school = ID.s1) => {
    const b = schedule(eventId, changes);
    return sql(actor, `INSERT INTO athletic_contests (district_id,school_id,event_id,host_registration_id,
      opponent_registration_id,opponent_name,contest_kind,scheduled_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [district, school, b.eventId, b.hostRegistrationId, b.opponentRegistrationId, b.opponentName, b.contestKind, uid(actor)]);
  };
  const report = (id, actor = "vp1") => post(actor, `${path}/${id}/results`, score);
  const insertResult = (id, actor = "vp1", supersedesId, correctionReason) => sql(actor,
    `INSERT INTO athletic_contest_results (district_id,school_id,contest_id,home_score,away_score,outcome,reported_by,
      supersedes_id,correction_reason) VALUES ($1,$2,$3,42,35,'final',$4,$5,$6)`,
    [ID.d1, ID.s1, id, uid(actor), supersedesId, correctionReason]);
  const verify = (id, actor = "supt1") => post(actor, `${results}/${id}/verify`, evidence);
  const verifySql = (id, actor, overrides) => sql(actor,
    `UPDATE athletic_contest_results SET status='verified',verified_by=$2,verification_evidence=$3 WHERE id=$1`,
    [id, uid(actor), evidence.verificationEvidence], overrides);
  const cancel = (id, actor = "p1", body = reason) => post(actor, `${path}/${id}/cancel`, body);
  const cancelSql = (id, why = reason.reason, actor = "p1") => sql(actor,
    "UPDATE athletic_contests SET status='cancelled',cancelled_by=$2,cancel_reason=$3 WHERE id=$1",
    [id, uid(actor), why]);

  it("schedules, reports, corrects, verifies and preserves verified history", async () => {
    const eventId = await event();
    const contest = await ok(create(eventId, { opponentName: null, opponentRegistrationId: opponent }), 201);
    assert.equal(contest.status, "scheduled");
    for (const [actor, id] of [["p1", host], ["p2", opponent]]) {
      await ok(post(actor, `/api/athletics/team-registrations/${id}/withdraw`, reason), 409);
      await assert.rejects(sql(actor, `UPDATE athletic_team_registrations SET status='withdrawn',
        withdrawn_by=$2, withdraw_reason=$3 WHERE id=$1`, [id, uid(actor), reason.reason]),
      { code: "23514", constraint: "team_registration_has_active_usage" });
    }
    assert.equal(contest.opponentRegistrationId, opponent);
    assert.equal(Object.hasOwn(contest, "opponentName"), false);
    await ok(create(eventId), 409);
    await assert.rejects(insertContest(eventId), { code: "23505" });
    const original = await ok(report(contest.id), 201);
    await ok(verify(original.id, "vp1"), 403);
    assert.equal((await verifySql(original.id, "vp1")).rowCount, 0);
    await ok(post("supt1", `${results}/${original.id}/verify`, { verificationEvidence: " " }), 400);
    await assert.rejects(sql("supt1", `UPDATE athletic_contest_results SET status='verified',verified_by=$2,
      verification_evidence=' ' WHERE id=$1`, [original.id, uid("supt1")]), { code: "23514" });
    await assert.rejects(verifySql(original.id, "vp1", { role: "superintendent", school: "" }),
      { code: "23514", constraint: "contest_self_verification" });
    const { rows: [membership] } = await admin.query(`INSERT INTO memberships (user_id,district_id,role,is_default)
      VALUES ($1,$2,'superintendent',false) RETURNING id`, [uid("vp1"), ID.d1]);
    const switched = await post("vp1", "/api/session/membership", { membershipId: membership.id });
    assert.equal(switched.status, 200, JSON.stringify(switched.body));
    const districtClient = client(server.base, { cookie: switched.headers.getSetCookie()[0].split(";")[0],
      csrf: switched.body.csrfToken });
    const selfVerification = await districtClient("POST", `${results}/${original.id}/verify`, evidence);
    assert.equal(selfVerification.status, 403);
    assert.equal(selfVerification.body.error, "contest_self_verification");
    sessions.vp1 = await login(server.base, idp, "vp1", { email_verified: true });
    await assert.rejects(insertResult(contest.id), { code: "23505" });
    const fix = `${results}/${original.id}/correct`;
    await ok(post("vp1", fix, score), 400);
    await assert.rejects(insertResult(contest.id, "vp1", original.id), { code: "23514" });
    assert.equal((await insertResult(contest.id, "p1", original.id, reason.reason)).rowCount, 1);
    const corrected = await ok(post("vp1", fix, { ...score, homeScore: 43, ...reason }), 201);
    assert.equal(corrected.supersedesId, original.id);
    assert.equal(corrected.status, "reported");
    await ok(post("vp1", fix, { ...score, ...reason }), 409);
    await assert.rejects(insertResult(contest.id, "vp1", original.id, reason.reason),
      { code: "23514", constraint: "contest_result_not_current" });
    assert.equal((await ok(verify(corrected.id, "supt1b"), 200)).status, "verified");
    await ok(cancel(contest.id), 409);
    await assert.rejects(cancelSql(contest.id), { code: "23514", constraint: "contest_verified" });
    for (const actor of ["p1", "vp1"]) {
      await ok(post(actor, `${results}/${corrected.id}/correct`, { ...score, ...reason }), 409);
      await assert.rejects(insertResult(contest.id, actor, corrected.id, reason.reason),
        { code: "23514", constraint: "contest_result_not_reported" });
    }
    const [listed] = await ok(as("p2")("GET", `${path}?registrationId=${opponent}&status=scheduled`), 200);
    assert.equal(listed.id, contest.id);
    const history = Object.fromEntries(listed.results.map(r => [r.id, r]));
    assert.equal(history[original.id].status, "superseded");
    assert.equal(history[original.id].homeScore, 42);
    assert.equal(history[corrected.id].status, "verified");
    assert.equal(history[corrected.id].verificationEvidence, evidence.verificationEvidence);
    assert.equal(history[corrected.id].homeScore, 43);
    await ok(report(contest.id, "p2"), 404);
    await ok(cancel(contest.id, "p2"), 404);
    assert.equal((await cancelSql(contest.id, reason.reason, "p2")).rowCount, 0);
    await assert.rejects(sql("p2", `INSERT INTO athletic_contest_results
      (district_id,school_id,contest_id,home_score,away_score,outcome,reported_by)
      VALUES ($1,$2,$3,0,0,'final',$4)`, [ID.d1, ID.s2, contest.id, uid("p2")]), { constraint: "contest_not_found" });
    assert.equal((await admin.query("SELECT 1 FROM activity_event_results WHERE event_id=$1", [eventId])).rowCount, 0);
    const audits = (await admin.query(`SELECT action,detail FROM audit_events
      WHERE resource_id=ANY($1::text[]) ORDER BY action`, [[contest.id, original.id, corrected.id]])).rows;
    assert.deepEqual(audits, ["correct", "report", "schedule", "verify"].map(action => ({ action, detail: null })));
  });

  it("checks approved participants, registration scope, season and opponent exclusivity", async () => {
    const eventId = await event();
    for (const id of [requested, withdrawn, wrongSeason, wrongLevel, wrongAssociation, sameSchool]) {
      const change = { opponentName: null, opponentRegistrationId: id };
      await ok(create(eventId, change), 400);
      await assert.rejects(insertContest(eventId, change), { code: "23514" });
    }
    for (const changes of [{ opponentName: null }, { opponentRegistrationId: opponent },
      ...[sameSchool, hostRequested, hostWithdrawn, hostWrongSeason].map(hostRegistrationId => ({ hostRegistrationId }))]) {
      await ok(create(eventId, changes, "vp1"), 400);
      await assert.rejects(insertContest(eventId, changes), { code: "23514" });
    }
    await ok(create(eventId, { hostRegistrationId: opponent }), 404);
    await assert.rejects(insertContest(eventId, { hostRegistrationId: opponent }),
      { constraint: "contest_registration_not_found" });
    const localBoundary = await event({ start: "2098-06-02T02:00Z", finish: "2098-06-02T04:00Z" });
    await ok(create(localBoundary, { opponentName: null, opponentRegistrationId: opponent }), 201);
    const nextLocalDay = await event({ start: "2098-06-02T12:00Z", finish: "2098-06-02T14:00Z" });
    const away = { opponentName: null, opponentRegistrationId: opponent };
    await ok(create(nextLocalDay, away), 400);
    await assert.rejects(insertContest(nextLocalDay, away), { constraint: "contest_opponent_ineligible" });
    for (const options of [{ kind: "club_showcase" }, { status: "cancelled" }, { activity: otherSport }]) {
      const invalid = await event(options);
      const expected = options.activity || options.status ? 400 : 404;
      await ok(create(invalid), expected);
      await assert.rejects(insertContest(invalid), { code: "23514" });
    }
    for (const foreignEvent of [otherSchoolEvent, otherDistrict]) {
      await ok(create(foreignEvent), 404);
      await assert.rejects(insertContest(foreignEvent), { constraint: "contest_event_not_found" });
    }
    const foreignOpponent = { opponentName: null, opponentRegistrationId: outOfDistrictRegistration };
    await ok(create(eventId, foreignOpponent), 404);
    await assert.rejects(insertContest(eventId, foreignOpponent), { constraint: "contest_registration_not_found" });
  });

  it("rejects cross-sport opponents and withdrawn memberships (ATH-2/ATH-3)", async () => {
    const memberships = "/api/athletics/association-memberships";
    const registrations = "/api/athletics/team-registrations";
    const activity = async (name, title) => (await ok(post(name, "/api/activities", { kind: "sport", title }), 201)).id;
    const membership = async (name, schoolId, associationRef, activityScope) => {
      const m = await ok(post(name, memberships, {
        schoolId, associationRef, associationName: "Test association", activityScope,
        effectiveFrom: "2000-01-01", effectiveTo: "2099-12-31",
      }), 201);
      await ok(post("supt1", `${memberships}/${m.id}/approve`, approval), 200);
      return m;
    };
    const register = async (name, m, activityId, changes = {}) => {
      const r = await ok(post(name, registrations, {
        activityId, membershipId: m.id, associationRef: m.associationRef, level: "varsity",
        effectiveFrom: "2020-01-01", effectiveTo: "2099-12-31", ...changes,
      }), 201);
      await ok(post("supt1", `${registrations}/${r.id}/approve`, approval), 200);
      return r.id;
    };

    const baseball = await activity("p1", "Baseball");
    const awayBaseball = await activity("p2", "Baseball");
    const awayBasketball = await activity("p2", "Basketball");
    const assoc = "ath23-assoc-" + Date.now();
    const homeM = await membership("vp1", ID.s1, assoc, [baseball]);
    const awayM = await membership("p2", ID.s2, assoc, [awayBaseball, awayBasketball]);
    const homeReg = await register("p1", homeM, baseball);
    const wrongSportOpponent = await register("p2", awayM, awayBasketball);
    const rightSportOpponent = await register("p2", awayM, awayBaseball, { level: "junior_varsity" });

    const wrongSportEvent = await event({ activity: baseball });
    await ok(create(wrongSportEvent, { hostRegistrationId: homeReg, opponentName: null, opponentRegistrationId: wrongSportOpponent }), 400);
    await assert.rejects(insertContest(wrongSportEvent, { hostRegistrationId: homeReg, opponentName: null, opponentRegistrationId: wrongSportOpponent }),
      { code: "23514", constraint: "contest_opponent_ineligible" });

    // same sport but different level was already covered; now same level+sport works as control
    const sameLevelOpponent = await register("p2", awayM, awayBaseball, { effectiveTo: "2098-06-01" });
    await ok(create(wrongSportEvent, { hostRegistrationId: homeReg, opponentName: null, opponentRegistrationId: sameLevelOpponent }), 201);

    // ATH-3: withdrawn host membership blocks scheduling.
    const hostM2 = await membership("vp1", ID.s1, assoc + "-h2", [baseball]);
    const awayM2 = await membership("p2", ID.s2, assoc + "-h2", [awayBaseball]);
    const hostReg2 = await register("p1", hostM2, baseball, { level: "junior_varsity" });
    const awayReg2 = await register("p2", awayM2, awayBaseball, { level: "junior_varsity" });
    await ok(post("supt1", `${memberships}/${hostM2.id}/withdraw`, reason), 200);
    await ok(create(await event({ activity: baseball }), { hostRegistrationId: hostReg2, opponentName: null, opponentRegistrationId: awayReg2 }), 400);
    await assert.rejects(insertContest(await event({ activity: baseball }), { hostRegistrationId: hostReg2, opponentName: null, opponentRegistrationId: awayReg2 }),
      { code: "23514", constraint: "contest_host_ineligible" });

    // ATH-3: withdrawn opponent membership blocks scheduling.
    const hostM3 = await membership("vp1", ID.s1, assoc + "-h3", [baseball]);
    const awayM3 = await membership("p2", ID.s2, assoc + "-h3", [awayBaseball]);
    const hostReg3 = await register("p1", hostM3, baseball, { level: "freshman" });
    const awayReg3 = await register("p2", awayM3, awayBaseball, { level: "freshman" });
    await ok(post("supt1", `${memberships}/${awayM3.id}/withdraw`, reason), 200);
    await ok(create(await event({ activity: baseball }), { hostRegistrationId: hostReg3, opponentName: null, opponentRegistrationId: awayReg3 }), 400);
    await assert.rejects(insertContest(await event({ activity: baseball }), { hostRegistrationId: hostReg3, opponentName: null, opponentRegistrationId: awayReg3 }),
      { code: "23514", constraint: "contest_opponent_ineligible" });

    // Runtime RLS unchanged: p1 (eduos_app) cannot read s2 school_activities directly.
    assert.equal((await sql("p1", "SELECT id FROM school_activities WHERE school_id=$1", [ID.s2])).rowCount, 0);
  });

  it("rejects early reports and locks active event times, activity, kind and cancellation", async () => {
    const eventId = await event({ start: "2098-06-01T12:00Z", finish: "2098-06-01T14:00Z" });
    let contest;
    await admin.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    try {
      await admin.query("SELECT id FROM school_events WHERE id=$1", [eventId]);
      contest = await ok(create(eventId), 201);
      await assert.rejects(admin.query("UPDATE school_events SET status='cancelled' WHERE id=$1", [eventId]),
        { code: "40001" });
    } finally {
      await admin.query("ROLLBACK");
    }
    await ok(report(contest.id), 409);
    await assert.rejects(insertResult(contest.id), { code: "23514", constraint: "contest_event_not_ended" });
    for (const change of ["starts_at=starts_at + interval '1 minute'", "ends_at=ends_at + interval '1 minute'",
      "activity_id=NULL", "event_kind='club_showcase'", "status='cancelled'"]) {
      await assert.rejects(admin.query(`UPDATE school_events SET ${change} WHERE id=$1`, [eventId]),
        { constraint: "athletic_contest_schedule_locked" });
    }
    await ok(as("p1")("PATCH", `/api/events/${eventId}`, { status: "cancelled" }), 409);
    await ok(cancel(contest.id, "p1", { reason: " " }), 400);
    await assert.rejects(cancelSql(contest.id, null), { code: "23514" });
    await ok(cancel(contest.id, "supt1b"), 200);
    await admin.query("UPDATE school_events SET ends_at=ends_at + interval '1 minute' WHERE id=$1", [eventId]);
    await ok(report(contest.id), 409);
    await assert.rejects(insertResult(contest.id), { code: "23514", constraint: "contest_not_scheduled" });
    await ok(create(eventId), 201);
  });

  it("serializes concurrent schedules, reports, and corrections", async () => {
    const eventId = await event();
    const scheduleRace = await Promise.all([create(eventId), create(eventId, {}, "vp1")]);
    assert.deepEqual(scheduleRace.map(r => r.status).sort(), [201, 409]);
    const contest = scheduleRace.find(r => r.status === 201).body.data;
    const reportRace = await Promise.all([report(contest.id), report(contest.id, "p1")]);
    assert.deepEqual(reportRace.map(r => r.status).sort(), [201, 409]);
    const original = reportRace.find(r => r.status === 201).body.data;
    const fix = `${results}/${original.id}/correct`;
    const correctionRace = await Promise.all(["p1", "vp1"].map(actor => post(actor, fix, { ...score, ...reason })));
    assert.deepEqual(correctionRace.map(r => r.status).sort(), [201, 409]);
    const current = correctionRace.find(r => r.status === 201).body.data;
    const finishRace = await Promise.all([verify(current.id), cancel(contest.id, "supt1b")]);
    assert.deepEqual(finishRace.map(r => r.status).sort(), [200, 409]);
  });

  it("denies readers and writers outside the participating schools and district", async () => {
    const eventId = await event();
    const contest = await ok(create(eventId), 201);
    for (const name of ["t1", "pa", "pu", "p2", "supt2"]) {
      const schoolStaff = name === "p2" || name === "supt2";
      const list = await ok(as(name)("GET", path), schoolStaff ? 200 : 403);
      if (schoolStaff) assert.deepEqual(list.filter(r => r.id === contest.id), []);
      await ok(cancel(contest.id, name), schoolStaff ? 404 : 403);
      await ok(report(contest.id, name), name === "p2" ? 404 : 403);
      assert.equal((await sql(name, "SELECT id FROM athletic_contests WHERE id=$1", [contest.id])).rowCount, 0);
      assert.equal((await cancelSql(contest.id, reason.reason, name)).rowCount, 0);
      await assert.rejects(insertContest(eventId, {}, name), { code: "42501" });
      await assert.rejects(insertResult(contest.id, name), { code: "42501" });
    }
    const r = await ok(report(contest.id), 201);
    assert.equal((await sql("supt2", "SELECT id FROM athletic_contest_results WHERE id=$1", [r.id])).rowCount, 0);
    await ok(verify(r.id, "supt2"), 404);
    assert.equal((await verifySql(r.id, "supt2")).rowCount, 0);
    await assert.rejects(sql("p1", "UPDATE athletic_contests SET event_id=$2 WHERE id=$1", [contest.id, eventId]),
      { code: "42501" });
    await assert.rejects(sql("supt1", "UPDATE athletic_contest_results SET home_score=0 WHERE id=$1", [r.id]),
      { code: "42501" });
    await assert.rejects(sql("supt1", "UPDATE athletic_contest_results SET status='superseded' WHERE id=$1", [r.id]),
      { code: "23514", constraint: "contest_result_not_reported" });
    for (const table of ["athletic_contests", "athletic_contest_results"]) {
      await assert.rejects(sql("p1", `DELETE FROM ${table} WHERE id=$1`, [contest.id]), { code: "42501" });
    }
    await assert.rejects(sql("p1", `UPDATE athletic_contests SET status='cancelled',cancelled_by=$2,cancel_reason=$3 WHERE id=$1`,
      [contest.id, uid("vp1"), reason.reason]), { code: "42501" });
    await assert.rejects(sql("supt1", `UPDATE athletic_contest_results SET status='verified',verified_by=$2,
      verification_evidence=$3 WHERE id=$1`, [r.id, uid("supt1b"), evidence.verificationEvidence]), { code: "42501" });
    await admin.query(`GRANT UPDATE (contest_kind) ON athletic_contests TO ${db.names.app}`);
    await admin.query(`GRANT UPDATE (home_score) ON athletic_contest_results TO ${db.names.app}`);
    try {
      await assert.rejects(sql("p1", `UPDATE athletic_contests SET contest_kind='scrimmage',status='cancelled',
        cancelled_by=$2,cancel_reason=$3 WHERE id=$1`, [contest.id, uid("p1"), reason.reason]), { code: "23514" });
      await assert.rejects(sql("supt1", `UPDATE athletic_contest_results SET home_score=0,status='verified',
        verified_by=$2,verification_evidence=$3 WHERE id=$1`, [r.id, uid("supt1"), evidence.verificationEvidence]),
      { code: "23514" });
    } finally {
      await admin.query(`REVOKE UPDATE (contest_kind) ON athletic_contests FROM ${db.names.app}`);
      await admin.query(`REVOKE UPDATE (home_score) ON athletic_contest_results FROM ${db.names.app}`);
    }
  });

  it("requires CSRF and limits each account separately after authentication", async () => {
    await ok(client(server.base, { cookie: sessions.pb.cookie, csrf: "invalid" })("POST", path, {}), 403);
    for (let attempt = 0; attempt < 29; attempt++) await ok(as("pb")("GET", path), 403);
    await ok(as("pb")("GET", path), 429);
    await ok(as("tp")("GET", path), 403);
    await ok(client(server.base, {})("GET", path), 401);
  });
});
