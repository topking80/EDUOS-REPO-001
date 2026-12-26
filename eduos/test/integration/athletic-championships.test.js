import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const contests = "/api/athletics/contests";
const path = "/api/athletics/championships";
const entries = "/api/athletics/championship-entries";
const evidence = { confirmationEvidence: "District checked association record" };
const approval = { approvalEvidence: "District approval recorded" };
const reason = { reason: "Schedule or score changed" };

describe("ATH-11 state championships", { skip: !PG_URL && "set EDUOS_TEST_PG_URL" }, () => {
  let db, idp, server, admin, runtime, sport, otherSport, host, opponent, requested, withdrawn,
    wrongAssociation, wrongLevel, wrongSeason, sameSchool, awaySport, homeMembership;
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
      [ID[d], overrides.school ?? (s ? ID[s] : ""), overrides.role ?? role, uid(name)]);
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
    await ok(post("p1", `/api/schools/${ID.s1}/athletic-directors`, { userId: uid("vp1") }), 201);
    await ok(post("p2", `/api/schools/${ID.s2}/athletic-directors`, { userId: uid("p2") }), 201);
    const activity = async (name, title) => (await ok(post(name, "/api/activities", { kind: "sport", title }), 201)).id;
    sport = await activity("p1", "Basketball");
    otherSport = await activity("p1", "Volleyball");
    awaySport = await activity("p2", "Basketball");
    const awayRequestedSport = await activity("p2", "Basketball");
    const awayWithdrawnSport = await activity("p2", "Basketball");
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
    homeMembership = await membership("vp1", ID.s1, "test-association", [sport, otherSport]);
    const away = await membership("p2", ID.s2, "test-association", [awaySport, awayRequestedSport, awayWithdrawnSport]);
    const alternate = await membership("p2", ID.s2, "other-association", [awaySport]);
    host = await register("p1", homeMembership, sport);
    sameSchool = await register("p1", homeMembership, otherSport);
    opponent = await register("p2", away, awaySport, { effectiveTo: "2098-06-02" });
    requested = await register("p2", away, awayRequestedSport, {}, "requested");
    withdrawn = await register("p2", away, awayWithdrawnSport, {}, "withdrawn");
    wrongLevel = await register("p2", away, awaySport, { level: "junior_varsity" });
    wrongAssociation = await register("p2", alternate, awaySport);
    wrongSeason = await register("p2", away, awaySport, { effectiveFrom: "2098-06-03" });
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

  const spec = { associationRef: "test-association", activityTitle: "Basketball", name: "State finals",
    level: "varsity", format: "single_elimination", startsOn: "2098-06-01", endsOn: "2098-06-01",
    entryLimit: 2, sourceEvidence: "State association bulletin 42" };
  const record = (changes = {}, actor = "supt1") => post(actor, path, { ...spec, ...changes });
  const enter = (id, registrationId, changes = {}, actor = "p1") => post(actor, `${path}/${id}/entries`,
    { registrationId, qualificationBasis: "automatic_bid", ...changes });
  const action = (id, action, value, actor = "supt1") => post(actor, `${entries}/${id}/${action}`, value);
  const enterSql = (id, registrationId, { actor = "p1", school = ID.s1, seed, basis = "automatic_bid",
    placementId, qualificationEvidence } = {}) => sql(actor, `INSERT INTO athletic_championship_entries
    (district_id,school_id,championship_id,registration_id,qualification_basis,entered_by,seed,placement_id,qualification_evidence)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [ID.d1, school, id, registrationId, basis, uid(actor), seed, placementId, qualificationEvidence]);
  const contest = (id, eventId, changes = {}) => ({ eventId, championshipId: id, hostRegistrationId: host,
    opponentRegistrationId: opponent, contestKind: "championship", ...changes });
  const contestSql = b => sql("p1", `INSERT INTO athletic_contests (district_id,school_id,event_id,host_registration_id,
    opponent_registration_id,opponent_name,contest_kind,scheduled_by,championship_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
  [ID.d1, ID.s1, b.eventId, b.hostRegistrationId, b.opponentRegistrationId, b.opponentName, b.contestKind, uid("p1"), b.championshipId]);
  const placementSql = (id, rank, actor = "supt1") => sql(actor, `UPDATE athletic_championship_entries
    SET final_placement=$2,placed_by=$3 WHERE id=$1`, [id, rank, uid(actor)]);

  it("records, enters, confirms, links a host-local contest, and records final placements", async () => {
    const ch = await ok(record(), 201);
    const home = await ok(enter(ch.id, host, { seed: 1 }, "supt1"), 201);
    const away = await ok(enter(ch.id, opponent, { seed: 2 }, "p2"), 201);
    await ok(action(home.id, "confirm", evidence), 403);
    await assert.rejects(sql("supt1", `UPDATE athletic_championship_entries SET status='confirmed',
      confirmed_by=$2,confirmation_evidence=$3 WHERE id=$1`, [home.id, uid("supt1"), evidence.confirmationEvidence]),
    { code: "23514", constraint: "championship_self_confirmation" });
    await ok(action(home.id, "confirm", { confirmationEvidence: " " }, "supt1b"), 400);
    await assert.rejects(sql("supt1b", `UPDATE athletic_championship_entries SET status='confirmed',
      confirmed_by=$2 WHERE id=$1`, [home.id, uid("supt1b")]), { code: "23514" });
    await ok(action(home.id, "confirm", evidence, "supt1b"), 200);
    for (const [actor, id] of [["p1", host], ["p2", opponent]]) {
      await ok(post(actor, `/api/athletics/team-registrations/${id}/withdraw`, reason), 409);
      await assert.rejects(sql(actor, `UPDATE athletic_team_registrations SET status='withdrawn',
        withdrawn_by=$2, withdraw_reason=$3 WHERE id=$1`, [id, uid(actor), reason.reason]),
      { code: "23514", constraint: "team_registration_has_active_usage" });
    }
    const eventId = await event({ start: "2098-06-02T02:00Z", finish: "2098-06-02T04:00Z" });
    const b = contest(ch.id, eventId);
    await ok(post("p1", contests, b), 400);
    await assert.rejects(contestSql(b), { code: "23514", constraint: "championship_contest_entries" });
    const mirror = await event({ school: ID.s2, activity: awaySport, start: "2098-06-01T12:00Z", finish: "2098-06-01T13:00Z" });
    const awayHost = contest(ch.id, mirror, { hostRegistrationId: opponent, opponentRegistrationId: host });
    await ok(post("p2", contests, awayHost), 400);
    await assert.rejects(sql("p2", `INSERT INTO athletic_contests (district_id,school_id,event_id,host_registration_id,
      opponent_registration_id,contest_kind,scheduled_by,championship_id) VALUES ($1,$2,$3,$4,$5,'championship',$6,$7)`,
    [ID.d1, ID.s2, mirror, opponent, host, uid("p2"), ch.id]), { code: "23514", constraint: "championship_contest_entries" });
    await ok(action(away.id, "confirm", evidence), 200);
    for (const actor of ["p2", "t1", "pa", "supt2"]) {
      const { rows: [{ issue }] } = await sql(actor, "SELECT eduos_championship_contest_error($1,$2,$3,$4) AS issue",
        [ch.id, eventId, host, opponent]);
      assert.equal(issue, "contest_event_not_found");
    }
    for (const day of ["2098-05-31", "2098-06-02"]) {
      const outside = await event({ start: `${day}T12:00Z`, finish: `${day}T13:00Z` });
      await ok(post("p1", contests, contest(ch.id, outside)), 400);
      await assert.rejects(contestSql(contest(ch.id, outside)), { code: "23514", constraint: "championship_contest_date" });
    }
    for (const changes of [{ opponentRegistrationId: null, opponentName: "External school" }, { contestKind: "conference" }]) {
      await ok(post("p1", contests, { ...b, ...changes }), 400);
      await assert.rejects(contestSql({ ...b, ...changes }), { code: "23514" });
    }
    const other = await ok(record({}, "supt2"), 201);
    await ok(post("p1", contests, { ...b, championshipId: other.id }), 404);
    await assert.rejects(contestSql({ ...b, championshipId: other.id }), { code: "23514", constraint: "championship_not_found" });
    const empty = await ok(record({}, "supt1b"), 201);
    await ok(post("p1", contests, { ...b, championshipId: empty.id }), 400);
    await assert.rejects(contestSql({ ...b, championshipId: empty.id }), { code: "23514", constraint: "championship_contest_entries" });
    await ok(post("supt1b", `${path}/${empty.id}/cancel`, reason), 200);
    await ok(post("p1", contests, { ...b, championshipId: empty.id }), 409);
    await assert.rejects(contestSql({ ...b, championshipId: empty.id }), { code: "23514", constraint: "championship_not_published" });
    await assert.rejects(contestSql({ ...b, championshipId: null }), { code: "23514", constraint: "championship_contest_link" });
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT 1 FROM athletic_championships WHERE id=$1 FOR NO KEY UPDATE", [ch.id]);
      await assert.rejects(contestSql(b), { code: "55P03" });
    } finally {
      await admin.query("ROLLBACK");
    }
    const scheduled = await ok(post("p1", contests, b), 201);
    assert.equal(scheduled.championshipId, ch.id);
    await ok(post("supt1", `${path}/${ch.id}/cancel`, reason), 409);
    await assert.rejects(sql("supt1", `UPDATE athletic_championships SET status='cancelled',cancelled_by=$2,
      cancel_reason=$3 WHERE id=$1`, [ch.id, uid("supt1"), reason.reason]), { code: "23514" });
    await ok(action(away.id, "withdraw", reason, "p2"), 409);
    await assert.rejects(sql("p2", `UPDATE athletic_championship_entries SET status='withdrawn',withdrawn_by=$2,
      withdraw_reason=$3 WHERE id=$1`, [away.id, uid("p2"), reason.reason]), { code: "23514" });
    await ok(action(home.id, "placement", { finalPlacement: 1 }), 409);
    await assert.rejects(placementSql(home.id, 1), { code: "23514", constraint: "championship_not_ended" });
    await updateFixture(async () => {
      await admin.query(`UPDATE athletic_championships
        SET starts_on='2021-06-01',ends_on=(now() AT TIME ZONE 'America/Los_Angeles')::date WHERE id=$1`, [ch.id]);
    });
    await ok(action(home.id, "placement", { finalPlacement: 1 }), 409);
    await assert.rejects(placementSql(home.id, 1), { code: "23514", constraint: "championship_not_ended" });
    // Advance the fixture to the results phase while retaining its scheduled contest.
    await updateFixture(async () => {
      await admin.query("UPDATE athletic_championships SET starts_on='2021-06-01',ends_on='2021-06-01' WHERE id=$1", [ch.id]);
      await admin.query(`UPDATE school_events SET starts_at='2021-06-02T02:00Z',ends_at='2021-06-02T04:00Z' WHERE id=$1`, [eventId]);
    });
    await ok(action(home.id, "placement", { finalPlacement: 3 }), 400);
    await assert.rejects(placementSql(home.id, 3), { code: "23514" });
    await ok(action(home.id, "placement", { finalPlacement: 1 }, "p1"), 403);
    await assert.rejects(placementSql(home.id, 1, "p1"), { code: "42501" });
    assert.equal((await ok(action(home.id, "placement", { finalPlacement: 1 }), 200)).finalPlacement, 1);
    await ok(action(away.id, "placement", { finalPlacement: 1 }), 409);
    await assert.rejects(placementSql(away.id, 1), { code: "23505" });
    assert.equal((await ok(action(away.id, "placement", { finalPlacement: 2 }), 200)).finalPlacement, 2);
    await ok(action(home.id, "placement", { finalPlacement: 2 }), 409);
    await assert.rejects(placementSql(home.id, 2), { code: "23514" });
  });

  it("validates eligibility, school, seed, qualifying reference, window and lifecycle", async () => {
    const ch = await ok(record(), 201);
    for (const [reg, actor, school] of [[requested, "p2", ID.s2], [withdrawn, "p2", ID.s2],
      [wrongAssociation, "p2", ID.s2], [wrongLevel, "p2", ID.s2], [wrongSeason, "p2", ID.s2],
      [sameSchool, "p1", ID.s1]]) {
      await ok(enter(ch.id, reg, {}, actor), 400);
      await assert.rejects(enterSql(ch.id, reg, { actor, school }), { code: "23514" });
    }
    const longer = await ok(record({ endsOn: "2098-06-03" }, "supt1b"), 201);
    await ok(enter(longer.id, opponent, {}, "p2"), 400);
    await assert.rejects(enterSql(longer.id, opponent, { actor: "p2", school: ID.s2 }),
      { code: "23514", constraint: "championship_registration_ineligible" });
    for (const basis of ["grouping_finish", "appeal_decision", "at_large"]) {
      await ok(enter(ch.id, host, { qualificationBasis: basis }), 400);
      await assert.rejects(enterSql(ch.id, host, { basis }), { code: "23514" });
    }
    const home = await ok(enter(ch.id, host, { seed: 1 }, "vp1"), 201);
    await ok(enter(ch.id, host), 409);
    await assert.rejects(enterSql(ch.id, host), { code: "23505", constraint: "championship_entry_school" });
    await ok(enter(ch.id, opponent, { seed: 1 }, "p2"), 409);
    await assert.rejects(enterSql(ch.id, opponent, { seed: 1, actor: "p2", school: ID.s2 }),
      { code: "23505", constraint: "championship_entry_seed" });
    await ok(enter(ch.id, opponent, { seed: 3 }, "p2"), 400);
    await assert.rejects(enterSql(ch.id, opponent, { seed: 3, actor: "p2", school: ID.s2 }), { code: "23514" });
    await ok(action(home.id, "withdraw", { reason: " " }, "p1"), 400);
    await assert.rejects(sql("p1", `UPDATE athletic_championship_entries SET status='withdrawn',withdrawn_by=$2
      WHERE id=$1`, [home.id, uid("p1")]), { code: "23514" });
    await ok(action(home.id, "withdraw", reason, "p1"), 200);
    await ok(enter(ch.id, host, { seed: 1 }), 201);
    await ok(post("supt1", `${path}/${ch.id}/cancel`, { reason: "" }), 400);
    await assert.rejects(sql("supt1", `UPDATE athletic_championships SET status='cancelled',cancelled_by=$2
      WHERE id=$1`, [ch.id, uid("supt1")]), { code: "23514" });
    await ok(post("supt1", `${path}/${ch.id}/cancel`, reason), 200);
    await ok(enter(ch.id, opponent, {}, "p2"), 409);
    await assert.rejects(enterSql(ch.id, opponent, { actor: "p2", school: ID.s2 }), { code: "23514" });
    await ok(post("supt1", `${path}/${ch.id}/cancel`, reason), 409);
    const today = (await admin.query(`SELECT (now() AT TIME ZONE 'America/Los_Angeles')::date::text AS date`)).rows[0].date;
    const past = await ok(record({ startsOn: today, endsOn: today }), 201);
    await ok(enter(past.id, host), 409);
    await assert.rejects(enterSql(past.id, host), { code: "23514", constraint: "championship_entry_closed" });
  });

  it("rejects at-large/automatic-bid entry when membership is withdrawn (ATH-3)", async () => {
    const memberships = "/api/athletics/association-memberships";
    const registrations = "/api/athletics/team-registrations";
    const activity = (await ok(post("p1", "/api/activities", { kind: "sport", title: "Wrestling" }), 201)).id;
    const m = await ok(post("vp1", memberships, {
      schoolId: ID.s1, associationRef: "ath3-champ-assoc", associationName: "Test association",
      activityScope: [activity], effectiveFrom: "2000-01-01", effectiveTo: "2099-12-31",
    }), 201);
    await ok(post("supt1", `${memberships}/${m.id}/approve`, approval), 200);
    const r = await ok(post("p1", registrations, {
      activityId: activity, membershipId: m.id, associationRef: "ath3-champ-assoc", level: "varsity",
      effectiveFrom: "2020-01-01", effectiveTo: "2099-12-31",
    }), 201);
    await ok(post("supt1", `${registrations}/${r.id}/approve`, approval), 200);

    // control: active membership can enter
    const ch = await ok(record({ associationRef: "ath3-champ-assoc", activityTitle: "Wrestling", name: "State wrestling" }, "supt1"), 201);
    await ok(post("supt1", `${memberships}/${m.id}/withdraw`, reason), 200);
    await ok(enter(ch.id, r.id, { qualificationBasis: "automatic_bid" }, "p1"), 400);
    await assert.rejects(enterSql(ch.id, r.id, { actor: "p1", basis: "automatic_bid" }),
      { code: "23514", constraint: "championship_registration_ineligible" });

    // at_large also blocked
    await ok(enter(ch.id, r.id, { qualificationBasis: "at_large", qualificationEvidence: "State appeal 1" }, "p1"), 400);
    await assert.rejects(enterSql(ch.id, r.id, { actor: "p1", basis: "at_large", qualificationEvidence: "State appeal 1" }),
      { code: "23514", constraint: "championship_registration_ineligible" });
  });

  it("requires an approved placement from the team's activity and association", async () => {
    const ch = await ok(record({}, "supt1b"), 201);
    const groups = "/api/athletics/competition-groupings";
    const places = "/api/athletics/competition-placements";
    const grouping = { associationRef: spec.associationRef, activityScope: [sport, otherSport],
      effectiveFrom: "2020-01-01", effectiveTo: "2098-05-31", groupingType: "conference",
      name: "North Conference", exclusive: true, recognitionEvidence: "Published minutes 42" };
    const g = await ok(post("supt1b", groups, grouping), 201);
    const request = (group, schoolId, activityId, actor) => ok(post(actor, places, { schoolId, activityId, groupingId: group.id,
      effectiveFrom: group.effectiveFrom, effectiveTo: group.effectiveTo, basis: "alignment",
      basisEvidence: "Published alignment" }), 201);
    const p = await request(g, ID.s1, sport, "vp1");
    const basis = "grouping_finish";
    const qualified = placementId => ({ qualificationBasis: basis, placementId });
    for (const placementId of [randomUUID(), p.id]) {
      await ok(enter(ch.id, host, qualified(placementId), "vp1"), 400);
      await assert.rejects(enterSql(ch.id, host, { basis, placementId }),
        { code: "23514", constraint: "championship_grouping_placement" });
    }
    await ok(post("supt1b", `${places}/${p.id}/approve`, {}), 200);
    await ok(enter(ch.id, opponent, qualified(p.id), "p2"), 400);
    await assert.rejects(enterSql(ch.id, opponent, { actor: "p2", school: ID.s2, basis, placementId: p.id }),
      { code: "23514", constraint: "championship_grouping_placement" });
    const wrongSport = await request(g, ID.s1, otherSport, "vp1");
    await ok(post("supt1b", `${places}/${wrongSport.id}/approve`, {}), 200);
    await ok(enter(ch.id, host, qualified(wrongSport.id), "vp1"), 400);
    await assert.rejects(enterSql(ch.id, host, { basis, placementId: wrongSport.id }),
      { code: "23514", constraint: "championship_grouping_placement" });
    const alt = await ok(post("supt1b", groups, { ...grouping, associationRef: "other-association", activityScope: [awaySport] }), 201);
    const wrongAssoc = await request(alt, ID.s2, awaySport, "p2");
    await ok(post("supt1b", `${places}/${wrongAssoc.id}/approve`, {}), 200);
    await ok(enter(ch.id, opponent, qualified(wrongAssoc.id), "p2"), 400);
    await assert.rejects(enterSql(ch.id, opponent, { actor: "p2", school: ID.s2, basis, placementId: wrongAssoc.id }),
      { code: "23514", constraint: "championship_grouping_placement" });
    assert.equal((await ok(enter(ch.id, host, qualified(p.id), "vp1"), 201)).placementId, p.id);
    await ok(enter(ch.id, opponent, { qualificationBasis: "appeal_decision",
      qualificationEvidence: "State association approved appeal 42" }, "p2"), 201);
  });

  it("serializes entry capacity across schools", async () => {
    const ch = await ok(record({ entryLimit: 1 }), 201);
    await admin.query("BEGIN");
    try {
      await admin.query("SELECT 1 FROM athletic_championships WHERE id=$1 FOR NO KEY UPDATE", [ch.id]);
      await assert.rejects(enterSql(ch.id, host), { code: "55P03" });
    } finally {
      await admin.query("ROLLBACK");
    }
    const concurrent = await Promise.all([enter(ch.id, host), enter(ch.id, opponent, {}, "p2")]);
    assert.deepEqual(concurrent.map(r => r.status).sort(), [201, 409]);
  });

  it("enforces reader, writer, district and immutable column boundaries", async () => {
    const ch = await ok(record(), 201);
    const home = await ok(enter(ch.id, host), 201);
    for (const actor of ["t1", "pa", "pu"]) {
      await ok(as(actor)("GET", path), 403);
      await ok(enter(ch.id, host, {}, actor), 403);
      await assert.rejects(enterSql(ch.id, host, { actor }), { code: "42501" });
      assert.equal((await sql(actor, "SELECT id FROM athletic_championships WHERE id=$1", [ch.id])).rowCount, 0);
    }
    const unprotected = client(server.base, { cookie: sessions.supt1.cookie });
    await ok(unprotected("POST", path, spec), 403);
    await ok(record({}, "p1"), 403);
    await ok(as("supt1")("GET", `${path}?unexpected=true`), 400);
    assert.ok((await ok(as("p1")("GET", `${path}?status=published`), 200)).some(row => row.id === ch.id));
    await assert.rejects(sql("p1", `INSERT INTO athletic_championships (district_id,association_ref,activity_title,level,
      name,format,starts_on,ends_on,entry_limit,source_evidence,recorded_by)
      VALUES ($1,'test-association','Basketball','varsity','Finals','meet','2098-06-01','2098-06-01',2,'Bulletin',$2)`,
    [ID.d1, uid("p1")]), { code: "42501" });
    await ok(enter(ch.id, host, {}, "p2"), 404);
    await ok(action(home.id, "withdraw", reason, "p2"), 404);
    await assert.rejects(enterSql(ch.id, host, { actor: "p2" }), { code: "42501" });
    for (const actor of ["p2", "supt1"]) {
      await assert.rejects(enterSql(ch.id, host, { actor, school: ID.s2 }),
        { code: "23514", constraint: "championship_registration_not_found" });
    }
    await ok(as("supt2")("GET", `${path}/${ch.id}/entries`), 404);
    assert.deepEqual(await ok(as("p2")("GET", `${path}/${ch.id}/entries`), 200), []);
    assert.equal((await sql("supt2", "SELECT id FROM athletic_championships WHERE id=$1", [ch.id])).rowCount, 0);
    for (const actor of ["p2", "supt2"]) {
      assert.equal((await sql(actor, "SELECT id FROM athletic_championship_entries WHERE id=$1", [home.id])).rowCount, 0);
      assert.equal((await sql(actor, "UPDATE athletic_championship_entries SET status='withdrawn' WHERE id=$1", [home.id])).rowCount, 0);
    }
    await assert.rejects(enterSql(ch.id, host, { actor: "supt2" }), { code: "42501" });
    await assert.rejects(sql("supt1", "UPDATE athletic_championships SET name='Different' WHERE id=$1", [ch.id]),
      { code: "42501" });
    await assert.rejects(sql("supt1", "UPDATE athletic_championship_entries SET seed=2 WHERE id=$1", [home.id]),
      { code: "42501" });
    for (const [table, column, id] of [["athletic_championships", "name", ch.id], ["athletic_championship_entries", "seed", home.id]]) {
      await admin.query("BEGIN");
      try {
        await admin.query(`GRANT UPDATE (${column}) ON ${table} TO ${db.names.app}`);
        await admin.query("COMMIT");
        const set = column === "name"
          ? "name='Changed',status='cancelled',cancelled_by=$2,cancel_reason='Reason'"
          : "seed=2,status='confirmed',confirmed_by=$2,confirmation_evidence='Evidence'";
        await assert.rejects(sql("supt1", `UPDATE ${table} SET ${set} WHERE id=$1`, [id, uid("supt1")]),
          { code: "23514", message: /immutable/ });
      } finally {
        await admin.query(`REVOKE UPDATE (${column}) ON ${table} FROM ${db.names.app}`);
      }
    }
  });

  it("rejects retired grouping or withdrawn membership as qualification evidence", async () => {
    const reference = (await admin.query(`SELECT p.id,p.grouping_id FROM school_competition_placements p
      WHERE p.activity_id=$1 AND p.status='active'`, [sport])).rows[0];
    const ch = await ok(record({}, "supt1b"), 201);
    const body = { qualificationBasis: "grouping_finish", placementId: reference.id };
    await ok(post("vp1", `/api/athletics/association-memberships/${homeMembership.id}/withdraw`, reason), 200);
    await ok(enter(ch.id, host, body, "vp1"), 400);
    await assert.rejects(enterSql(ch.id, host, { actor: "vp1", basis: body.qualificationBasis, placementId: body.placementId }),
      { code: "23514", constraint: "championship_registration_ineligible" });
    // Restore the membership only to isolate the grouping-status guard.
    await updateFixture(async () => {
      await admin.query(`UPDATE school_association_memberships SET status='active',withdrawn_by=NULL,withdrawn_at=NULL,
        withdraw_reason=NULL WHERE id=$1`, [homeMembership.id]);
    });
    await ok(post("supt1b", `/api/athletics/competition-groupings/${reference.grouping_id}/retire`, reason), 200);
    await ok(enter(ch.id, host, body, "vp1"), 400);
    await assert.rejects(enterSql(ch.id, host, { actor: "vp1", basis: body.qualificationBasis, placementId: body.placementId }),
      { code: "23514", constraint: "championship_grouping_placement" });
  });

  it("allows withdrawal and championship cancellation after the linked contest is cancelled", async () => {
    const ch = await ok(record({}, "supt1b"), 201);
    const home = await ok(enter(ch.id, host, {}, "vp1"), 201);
    const away = await ok(enter(ch.id, opponent, {}, "p2"), 201);
    await ok(action(home.id, "confirm", evidence, "supt1b"), 200);
    await ok(action(away.id, "confirm", evidence, "supt1b"), 200);
    const eventId = await event({ start: "2098-06-01T15:00Z", finish: "2098-06-01T16:00Z" });
    const scheduled = await ok(post("vp1", contests, contest(ch.id, eventId)), 201);
    const another = await ok(record({}, "supt1b"), 201);
    await assert.rejects(sql("vp1", "UPDATE athletic_contests SET championship_id=$2 WHERE id=$1", [scheduled.id, another.id]),
      { code: "42501" });
    await admin.query(`GRANT UPDATE (championship_id) ON athletic_contests TO ${db.names.app}`);
    try {
      await assert.rejects(sql("vp1", `UPDATE athletic_contests SET championship_id=$2,status='cancelled',
        cancelled_by=$3,cancel_reason=$4 WHERE id=$1`, [scheduled.id, another.id, uid("vp1"), reason.reason]),
      { code: "23514", message: "contest championship is immutable" });
    } finally {
      await admin.query(`REVOKE UPDATE (championship_id) ON athletic_contests FROM ${db.names.app}`);
    }
    await ok(post("vp1", `${contests}/${scheduled.id}/cancel`, reason), 200);
    assert.equal((await ok(action(home.id, "withdraw", reason, "vp1"), 200)).status, "withdrawn");
    assert.equal((await ok(post("supt1b", `${path}/${ch.id}/cancel`, reason), 200)).status, "cancelled");
  });

  it("limits requests per authenticated account", async () => {
    for (let n = 0; n < 30; n++) await ok(as("tp")("GET", path), 403);
    await ok(as("tp")("GET", path), 429);
    await ok(as("pb")("GET", path), 403);
  });
});
