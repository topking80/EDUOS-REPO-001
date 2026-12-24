// ATH-14 state association accounts, slice 2 (db/356), against real
// PostgreSQL as the runtime role. A superintendent links the district to an
// active association; the host school's athletic director marks a scheduled
// game between two districts overseen by an association both link to; each
// side's athletic director sends its own team's roster, each athlete exactly
// {name, school, grade, eligible}, only athletes whose guardian granted the
// district sports slip and never pending ones; only the association's
// Eligibility and admin groups read it, for that game; unlinking deletes the
// district's copies at once and the purge removes rosters the day after the
// game. Negative cases throughout.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/state-association-oversight.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto, { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

// A signature is random letters, so a short name can turn up in it by chance (3% of runs with the quantum-safe half).
const withoutSignature = v => JSON.stringify(v, (k, x) => k === "signature" ? undefined : x);
const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const ATHLETE_KEYS = ["eligible", "grade", "name", "school"];
const games = "/api/athletics/cross-district-games";
const links = "/api/district/association-links";

describe("ATH-14 state-overseen games and the association roster", { skip, concurrency: false }, () => {
  let db, district, google, server, admin, owner, runtime, env;
  let A, B, P, hostGame, awayGame, hostGame2, awayGame2;
  const s = {}, v = {}, bodies = [];
  const extra = {
    ad1: [randomUUID(), "d1", "s1", "teacher"], it1: [randomUUID(), "d1", null, "it_admin"],
    ad2: [randomUUID(), "d2", "sd2", "teacher"], pd2: [randomUUID(), "d2", "sd2", "principal"],
  };
  const uid = n => extra[n]?.[0] ?? USERS[n][0];
  const as = who => async (...a) => { const r = await client(server.base, s[who] || v[who])(...a); bodies.push(JSON.stringify(r.body)); return r; };
  const ok = async (p, code = 200) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = async (p, code, error) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); };
  const count = async (sql, args) => (await admin.query(sql, args)).rows[0].n;
  const overseen = id => as(id)("GET", `/api/viewer/associations/${A}/overseen-games`);
  const send = (who, id) => as(who)("POST", `${games}/${id}/send-association-roster`, {});
  const mark = (who, id, associationId) => as(who)("POST", `${games}/${id}/oversight`, { associationId });
  async function sql(name, query, args = []) {
    const [d, sc, role] = extra[name] ? extra[name].slice(1) : USERS[name][3][0];
    await runtime.query("BEGIN");
    try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true), set_config('app.role',$3,true), set_config('app.user_id',$4,true)`,
        [ID[d], sc ? ID[sc] : "", role, uid(name)]);
      return await runtime.query(query, args);
    } finally { await runtime.query("ROLLBACK"); }
  }
  async function viewerSession(sub) {
    const start = await fetch(`${server.base}/auth/viewer/google/login`, { redirect: "manual" });
    const a = new URL(start.headers.get("location"));
    const code = crypto.randomBytes(12).toString("hex");
    google.codes.set(code, { sub, nonce: a.searchParams.get("nonce"), email: `${sub}@example.test`, email_verified: true, name: sub });
    const cb = await fetch(`${server.base}/auth/viewer/google/callback?code=${code}&state=${encodeURIComponent(a.searchParams.get("state"))}`,
      { redirect: "manual", headers: { cookie: cookieOf(start, "eduos_viewer_state_") } });
    const cookie = cookieOf(cb, "eduos_session=");
    assert.ok(cookie, `viewer ${sub} signed in`);
    const csrf = (await (await fetch(`${server.base}/api/csrf`, { headers: { cookie } })).json()).csrfToken;
    return { cookie, csrf };
  }
  const association = async (name, shortName, status = "active") => (await admin.query(`INSERT INTO state_associations(name, short_name, state, website, staff_page_url,
      status, proposed_by_district, proposed_by_user, activated_at, activated_by)
    VALUES ($1,$2,'TX','https://assoc.test','https://assoc.test/staff',$3,$4,$5,CASE WHEN $3='active' THEN now() END,CASE WHEN $3='active' THEN 'platform_operator' END) RETURNING id`,
    [name, shortName, status, ID.d1, uid("supt1")])).rows[0].id;
  const staff = async (assoc, sub, title, group) => {
    const t = (await admin.query("INSERT INTO state_association_titles(association_id,title,role_group) VALUES ($1,$2,$3) RETURNING id", [assoc, title, group])).rows[0].id;
    const viewer = (await admin.query("SELECT id FROM viewer_accounts WHERE email=$1", [`${sub}@example.test`])).rows[0].id;
    await admin.query(`INSERT INTO state_association_staff(association_id,title_id,display_name,invite_email,viewer_id,status,accepted_at)
      VALUES ($1,$2,$3,$4,$5,'active',now())`, [assoc, t, sub, `${sub}@example.test`, viewer]);
  };
  async function team(district, school, title, by, approver) {
    const a = (await admin.query(`INSERT INTO school_activities(district_id,school_id,kind,title,status,created_by) VALUES ($1,$2,'sport',$3,'published',$4) RETURNING id`,
      [district, school, title, by])).rows[0].id;
    const m = (await admin.query(`INSERT INTO school_association_memberships(district_id,school_id,association_ref,association_name,activity_scope,effective_from,effective_to,
        status,requested_by,approved_by,approved_at,approval_evidence) VALUES ($1,$2,'test-association','Test association',ARRAY[$3::text],'2020-01-01','2099-12-31',
        'active',$4,$5,now(),'District approval recorded') RETURNING id`, [district, school, a, by, approver])).rows[0].id;
    const r = (await admin.query(`INSERT INTO athletic_team_registrations(district_id,school_id,activity_id,association_ref,membership_id,level,effective_from,effective_to,
        status,requested_by,approved_by,approved_at,approval_evidence) VALUES ($1,$2,$3,'test-association',$4,'varsity','2020-01-01','2099-12-31',
        'approved',$5,$6,now(),'District approval recorded') RETURNING id`, [district, school, a, m, by, approver])).rows[0].id;
    return { activity: a, registration: r };
  }
  const slip = async (district, by) => (await admin.query(`INSERT INTO district_sports_slips(district_id,version,season_name,season_starts_on,season_ends_on,statement,statement_sha256,created_by)
    VALUES ($1,1,'Winter',current_date - 5,current_date + 60,'Your child''s name, school, grade and eligibility may go to the state association.',repeat('a',64),$2) RETURNING id`,
  [district, by])).rows[0].id;
  const sign = (district, slipId, student, guardian, decision) => admin.query(`INSERT INTO district_sports_slip_signatures(district_id,slip_id,student_id,guardian_user_id,decision,
      signed_name,statement,statement_version,statement_sha256) VALUES ($1,$2,$3,$4,$5,'Guardian','statement',1,repeat('a',64))`, [district, slipId, student, guardian, decision]);

  before(async () => {
    db = await createDatabase();
    [district, google] = await Promise.all([startIdp(), startIdp()]);
    env = baseEnv({ OIDC_ISSUER: district.issuer, EDUOS_APP_ROLE: db.names.app, EXCHANGE_SIGNING_SECRET: "integration-test-exchange-secret-0123456789",
      VIEWER_GOOGLE_CLIENT_ID: "eduos-it", VIEWER_GOOGLE_CLIENT_SECRET: "g-secret", VIEWER_GOOGLE_ISSUER: google.issuer });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, district.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    owner = new pg.Client(db.ownerUrl); await owner.connect();
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    for (const [name, [user, d, school, role]] of Object.entries(extra)) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$3,$4)", [user, district.issuer, name, `${name}@${d}.test`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default,status) VALUES ($1,$2,$3,$4,true,'active')", [user, ID[d], ID[school] ?? null, role]);
    }
    for (const [d, school, user, by] of [["d1", "s1", "ad1", "p1"], ["d2", "sd2", "ad2", "supt2"]])
      await admin.query("INSERT INTO school_athletic_directors(district_id,school_id,user_id,assigned_by) VALUES ($1,$2,$3,$4)", [ID[d], ID[school], uid(user), uid(by)]);
    for (const [d, by] of [[ID.d1, uid("supt1")], [ID.d2, uid("supt2")]])
      await admin.query("INSERT INTO athletic_exchange_settings(district_id,enabled,state_model,closed_retention_days,changed_by) VALUES ($1,true,'signed_exchange',365,$2)", [d, by]);
    const t1 = await team(ID.d1, ID.s1, "Basketball", uid("ad1"), uid("supt1"));
    const t2 = await team(ID.d2, ID.sd2, "Girls Basketball", uid("ad2"), uid("supt2"));
    // D1's team: Alice eligible, Bob not eligible, Dana pending (no records), Eve eligible but her slip declined, Finn eligible with no slip answer.
    const [dana, eve, finn] = [randomUUID(), randomUUID(), randomUUID()];
    for (const [id, num, name] of [[dana, "S1-D", "Dana D"], [eve, "S1-E", "Eve E"], [finn, "S1-F", "Finn F"]])
      await admin.query("INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level) VALUES ($1,$2,$3,$4,$5,'4')", [id, ID.d1, ID.s1, num, name]);
    for (const [i, st] of [ID.alice, ID.bob, dana, eve, finn].entries())
      await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,jersey_number,added_by) VALUES ($1,$2,$3,$4,$5,$6)", [ID.d1, ID.s1, t1.activity, st, i + 1, uid("p1")]);
    await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,jersey_number,added_by) VALUES ($1,$2,$3,$4,7,$5)", [ID.d2, ID.sd2, t2.activity, ID.xavier, uid("supt2")]);
    for (let i = 1; i <= 6; i++) {
      for (const st of [ID.alice, eve, finn]) await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES ($1,$2,current_date-$3::int,'present')", [ID.d1, st, i]);
      await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES ($1,$2,current_date-$3::int,'absent')", [ID.d1, ID.bob, i]);
      await admin.query("INSERT INTO attendance_events(district_id,student_id,event_date,status) VALUES ($1,$2,current_date-$3::int,'present')", [ID.d2, ID.xavier, i]);
    }
    // ATH-07: everyone has a current physical (block is the default), so the outcome is about records and slips.
    for (const [d, school, st, by] of [...[ID.alice, ID.bob, dana, eve, finn].map(st => [ID.d1, ID.s1, st, uid("p1")]), [ID.d2, ID.sd2, ID.xavier, uid("supt2")]])
      await admin.query("INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by) VALUES ($1,$2,$3,current_date-10,current_date+300,$4)", [d, school, st, by]);
    const slip1 = await slip(ID.d1, uid("supt1")), slip2 = await slip(ID.d2, uid("supt2"));
    for (const st of [ID.alice, ID.bob, dana]) await sign(ID.d1, slip1, st, uid("pa"), "granted");
    // Eve's guardian granted, then declined: the latest answer counts.
    await sign(ID.d1, slip1, eve, uid("pa"), "granted");
    await admin.query("SELECT pg_sleep(0.01)");
    await sign(ID.d1, slip1, eve, uid("pa"), "declined");
    await sign(ID.d2, slip2, ID.xavier, uid("supt2"), "granted");
    // Two agreed games: D1 travels to D2. The first is scheduled at the host below; the second is not.
    const startsAt = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 11) + "18:00:00Z";
    const pair = async () => {
      const gameRef = randomUUID(), challengeRef = randomUUID();
      const game = (d, school, other, otherName, isHost, reg, conf, appr) => admin.query(`INSERT INTO athletic_cross_district_games(district_id,school_id,challenge_ref,game_ref,
          other_district_id,other_school_name,other_contact,own_contact,is_host,proposed_starts_at,registration_id,own_confirmed_by,own_confirmed_at,other_confirmed_at,
          own_approved_by,own_approved_at,other_approved_at) VALUES ($1,$2,$3,$4,$5,$6,'{}','{}',$7,$8,$9,$10,now(),now(),$11,now(),now()) RETURNING id`,
        [d, school, challengeRef, gameRef, other, otherName, isHost, startsAt, reg, conf, appr]).then(r => r.rows[0].id);
      return [await game(ID.d2, ID.sd2, ID.d1, "S1", true, t2.registration, uid("ad2"), uid("supt2")),
        await game(ID.d1, ID.s1, ID.d2, "D2-S", false, t1.registration, uid("ad1"), uid("supt1"))];
    };
    [hostGame, awayGame] = await pair();
    [hostGame2, awayGame2] = await pair();
    A = await association("University Interscholastic League", "UIL");
    B = await association("Texas Association of Private and Parochial Schools", "TAPPS");
    P = await association("Pending League", "PL", "pending");
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "supt2", "p1", "t1", "pa", ...Object.keys(extra)]) {
      s[n] = await login(server.base, district, n, { email_verified: true, email: USERS[n]?.[2] ?? `${n}@${extra[n][1]}.test` });
      assert.equal(s[n].status, 303, n);
    }
    for (const n of ["exec-a", "elig-a", "ath-a", "off-a", "staff-a", "exec-b"]) v[n] = await viewerSession(n);
    await staff(A, "exec-a", "Executive Director", "admin");
    await staff(A, "elig-a", "Administrator of Eligibility & Compliance", "eligibility");
    await staff(A, "ath-a", "Director of Athletics", "athletics");
    await staff(A, "off-a", "Administrator of Officials", "officials");
    await staff(A, "staff-a", "Director of Communications", "staff");
    await staff(B, "exec-b", "Executive Director", "admin");
    // The host schedules its own contest for the first game.
    const event = (await admin.query(`INSERT INTO school_events(district_id,school_id,activity_id,title,starts_at,ends_at,created_by,event_kind,status)
      VALUES ($1,$2,$3,'Game with another district',$4,$4::timestamptz + interval '2 hours',$5,'sport','published') RETURNING id`, [ID.d2, ID.sd2, t2.activity, startsAt, uid("supt2")])).rows[0].id;
    await ok(as("ad2")("POST", `${games}/${hostGame}/schedule`, { eventId: event, contestKind: "non_conference" }));
  });
  after(async () => {
    // No reason, pending status or record detail appears in any response this suite received.
    for (const b of bodies) for (const w of ["not_enough", "withheld", "attendance", "jersey", "reason\":"]) assert.ok(!b.includes(w), `${w} in ${b.slice(0, 300)}`);
    await server?.stop(); await runtime?.end(); await owner?.end(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.();
  });

  it("only the superintendent links the district to an active association, once each", async () => {
    for (const n of ["p1", "t1", "ad1", "it1", "pa", "pd2"]) await err(as(n)("POST", links, { associationId: A }), 403, "district_superintendent_only");
    for (const n of ["p1", "ad1", "it1"]) await err(as(n)("GET", links), 403);
    await err(as("exec-a")("POST", links, { associationId: A }), 403);
    for (const who of [["principal", USERS.p1[0], ID.s1], ["teacher", uid("ad1"), ID.s1], ["it_admin", uid("it1"), null], ["superintendent", randomUUID(), null]]) {
      await runtime.query("BEGIN");
      try {
        await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)",
          [ID.d1, who[1], who[0], who[2] ?? ""]);
        await assert.rejects(runtime.query("SELECT eduos_district_association_link($1)", [A]), e => e.code === "42501", who[0]);
      } finally { await runtime.query("ROLLBACK"); }
    }
    assert.deepEqual(await ok(as("supt1")("GET", links)), []);
    await err(as("supt1")("POST", links, { associationId: P }), 404, "association_not_found");
    await err(as("supt1")("POST", links, { associationId: randomUUID() }), 404, "association_not_found");
    await err(as("supt1")("POST", links, { associationId: "UIL" }), 400, "invalid_link");
    const l = await ok(as("supt1")("POST", links, { associationId: A }), 201);
    assert.deepEqual([l.associationId, l.name, l.shortName, l.state, Boolean(l.linkedAt)], [A, "University Interscholastic League", "UIL", "TX", true]);
    await err(as("supt1")("POST", links, { associationId: A }), 409, "already_linked");
    await ok(as("supt1")("POST", links, { associationId: B }), 201);
    assert.deepEqual((await ok(as("supt1")("GET", links))).map(x => x.shortName), ["TAPPS", "UIL"]);
    assert.deepEqual(await ok(as("supt2")("GET", links)), [], "another district's links stay its own");
    const ev = (await admin.query("SELECT action, actor_district_id FROM state_association_audit_events WHERE association_id=$1 ORDER BY id", [A])).rows;
    assert.deepEqual(ev, [{ action: "district_linked", actor_district_id: ID.d1 }]);
  });

  it("the host's athletic director marks a scheduled game overseen only by an association both districts link to", async () => {
    await err(mark("ad2", hostGame, A), 409, "not_linked");
    assert.deepEqual(await ok(as("ad2")("GET", `${games}/${hostGame}/oversight`)), { overseenBy: null, playoff: false, choices: [] });
    await ok(as("supt2")("POST", links, { associationId: A }), 201);
    assert.deepEqual(await ok(as("ad2")("GET", `${games}/${hostGame}/oversight`)),
      { overseenBy: null, playoff: false, choices: [{ associationId: A, name: "University Interscholastic League", shortName: "UIL" }] }, "TAPPS only one side links");
    await err(mark("ad2", hostGame, B), 409, "not_linked");
    await err(mark("ad2", hostGame2, A), 409, "not_scheduled");
    await err(mark("ad1", awayGame, A), 403, "host_only");
    for (const n of ["pd2", "supt2", "t1", "p1"]) await err(mark(n, hostGame, A), 403);
    await err(mark("ad1", hostGame, A), 404, "game_not_found");
    await err(as("ad2")("POST", `${games}/${hostGame}/oversight`, { associationId: A, sport: "x" }), 400, "invalid_oversight");
    await err(send("ad2", hostGame), 409, "not_overseen");
    const want = { overseenBy: { associationId: A, name: "University Interscholastic League", shortName: "UIL" }, playoff: false };
    assert.deepEqual(await ok(mark("ad2", hostGame, A)), want);
    assert.deepEqual(await ok(mark("ad2", hostGame, A)), want, "marking again changes nothing");
    assert.equal((await ok(as("ad1")("GET", `${games}/${awayGame}/oversight`))).overseenBy.associationId, A, "both sides' rows");
    const rows = (await admin.query("SELECT district_id, overseen_by FROM athletic_cross_district_games WHERE id IN ($1,$2) ORDER BY district_id", [hostGame, awayGame])).rows;
    assert.deepEqual(rows.map(r => r.overseen_by), [A, A]);
    await assert.rejects(sql("ad2", "UPDATE athletic_cross_district_games SET overseen_by = NULL"), /permission denied/);
    await assert.rejects(sql("supt1", "UPDATE athletic_cross_district_games SET overseen_by = $1", [B]), /permission denied/);
    const g = (await admin.query("SELECT * FROM state_association_games")).rows;
    assert.deepEqual(g.map(x => [x.association_id, x.host_district_id, x.other_district_id, x.sport, x.level, x.host_school, x.other_school]),
      [[A, ID.d2, ID.d1, "Girls Basketball", "varsity", "D2-S", "S1"]]);
  });

  it("each side sends only slip-granted athletes, each exactly {name, school, grade, eligible}, never pending ones or a reason", async () => {
    for (const n of ["p1", "t1", "supt1", "pa", "it1"]) await err(send(n, awayGame), 403);
    await err(send("ad2", awayGame), 404, "game_not_found");
    await err(send("ad1", awayGame2), 409, "not_overseen");
    await err(as("ad1")("POST", `${games}/${awayGame}/send-association-roster`, { athletes: [] }), 400, "invalid_body");
    assert.deepEqual(await ok(send("ad1", awayGame)), { sent: 2 });
    assert.deepEqual(await ok(send("ad2", hostGame)), { sent: 1 });
    const stored = (await admin.query("SELECT from_district_id, school, athletes, envelope FROM state_association_rosters ORDER BY school")).rows;
    assert.deepEqual(stored.map(r => [r.from_district_id, r.school]), [[ID.d2, "D2-S"], [ID.d1, "S1"]]);
    assert.deepEqual(stored[1].athletes, [{ name: "Alice A", school: "S1", grade: "3", eligible: true }, { name: "Bob B", school: "S1", grade: "3", eligible: false }]);
    assert.deepEqual(stored[0].athletes, [{ name: "Xavier X", school: "D2-S", grade: "4", eligible: true }]);
    for (const r of stored) {
      assert.equal(r.envelope.kind, "association_roster");
      assert.deepEqual(Object.keys(r.envelope).sort(), ["associationId", "athletes", "format", "fromDistrictId", "gameRef", "kind", "school", "sentAt", "signature"]);
      for (const a of r.athletes) assert.deepEqual(Object.keys(a).sort(), ATHLETE_KEYS);
    }
    const text = withoutSignature(stored);
    for (const w of ["Dana", "Eve", "Finn", ID.alice, ID.bob, "jersey", "reason", "attendance", "not_enough", "status"]) assert.ok(!text.includes(w), `roster holds ${w}`);
    // Sending again replaces this district's roster.
    assert.deepEqual(await ok(send("ad1", awayGame)), { sent: 2 });
    assert.equal(await count("SELECT count(*)::int AS n FROM state_association_rosters"), 2);
    // The database refuses a fifth key, a name that isn't a string, and a roster that isn't the signed one.
    await assert.rejects(admin.query(`UPDATE state_association_rosters SET athletes = '[{"name":"Alice A","school":"S1","grade":"3","eligible":true,"reason":"x"}]'`), /association_roster_four_fields/);
    await assert.rejects(admin.query(`UPDATE state_association_rosters SET athletes = '[{"name":["Alice A"],"school":"S1","grade":"3","eligible":true}]'`), /association_roster_four_fields/);
    await assert.rejects(admin.query(`UPDATE state_association_rosters SET athletes = '[{"name":"Alice A","school":"S1","eligible":true}]'`), /association_roster_four_fields/);
    await assert.rejects(admin.query(`UPDATE state_association_rosters SET athletes = '[]'`), /association_roster_four_fields/);
    // A forged envelope with an athlete not on the slip-granted team is refused by the definer.
    const forged = await sql("ad1", "SELECT eduos_athletic_association_roster_deliver($1,$2,$3) AS out", [awayGame, { ...stored[1].envelope,
      athletes: [{ name: "Eve E", school: "S1", grade: "4", eligible: true }] }, stored[1].envelope.signature.sha256]);
    assert.deepEqual(forged.rows[0].out, { error: "message_mismatch" });
    const audit = (await admin.query("SELECT action FROM state_association_audit_events WHERE association_id=$1 AND action='roster_received'", [A])).rows;
    assert.equal(audit.length, 3);
  });

  it("only the association's Eligibility and admin groups read the roster, for that game; others 403, another association 404", async () => {
    for (const n of ["elig-a", "exec-a"]) {
      const list = await ok(overseen(n));
      assert.equal(list.length, 1);
      const [g] = list;
      assert.deepEqual(Object.keys(g).sort(), ["gameRef", "hostSchool", "level", "otherSchool", "rosters", "sport", "startsAt"]);
      assert.deepEqual([g.sport, g.level, g.hostSchool, g.otherSchool], ["Girls Basketball", "varsity", "D2-S", "S1"]);
      assert.deepEqual(g.rosters.map(r => [r.school, r.athletes]), [["D2-S", [{ name: "Xavier X", school: "D2-S", grade: "4", eligible: true }]],
        ["S1", [{ name: "Alice A", school: "S1", grade: "3", eligible: true }, { name: "Bob B", school: "S1", grade: "3", eligible: false }]]]);
      for (const r of g.rosters) assert.deepEqual(Object.keys(r).sort(), ["athletes", "school", "sentAt"]);
    }
    for (const n of ["ath-a", "off-a", "staff-a"]) await err(overseen(n), 403, "eligibility_group_required");
    await err(overseen("exec-b"), 404, "association_not_found");
    assert.deepEqual(await ok(as("exec-b")("GET", `/api/viewer/associations/${B}/overseen-games`)), [], "TAPPS oversees nothing");
    for (const n of ["supt1", "ad2"]) await err(overseen(n), 403);
    await err(as("elig-a")("GET", `/api/viewer/associations/not-a-uuid/overseen-games`), 404);
    assert.ok(await count("SELECT count(*)::int AS n FROM state_association_audit_events WHERE association_id=$1 AND action='rosters_read'", [A]) >= 2);
  });

  it("ATH-07: an expired physical reaches the association only as eligible false, with no reason, date or word about it", async () => {
    const physical = (from, to) => admin.query(`INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by)
      VALUES ($1,$2,$3,current_date+$4::int,current_date+$5::int,$6)`, [ID.d1, ID.s1, ID.alice, from, to, uid("p1")]);
    // Three days past, not one: the database's current_date is UTC, and eligibility uses the district's own date, which can still be yesterday.
    await physical(-400, -3);
    assert.deepEqual(await ok(send("ad1", awayGame)), { sent: 2 });
    const [g] = await ok(overseen("elig-a"));
    assert.deepEqual(g.rosters.find(r => r.school === "S1").athletes,
      [{ name: "Alice A", school: "S1", grade: "3", eligible: false }, { name: "Bob B", school: "S1", grade: "3", eligible: false }]);
    const stored = withoutSignature((await admin.query("SELECT athletes, envelope FROM state_association_rosters")).rows);
    for (const text of [JSON.stringify(g), stored]) assert.doesNotMatch(text, /physical|expire|clear|reason|medical/i);
    await physical(-10, 300);
    assert.deepEqual(await ok(send("ad1", awayGame)), { sent: 2 });
    assert.equal((await ok(overseen("elig-a")))[0].rosters.find(r => r.school === "S1").athletes[0].eligible, true);
  });

  it("ATH-07D: an open return-to-play hold reaches the association only as eligible false, with no reason or word about it", async () => {
    const { rows: [hold] } = await admin.query("INSERT INTO ho_rtp_holds(district_id,school_id,student_id,reason,placed_by) VALUES ($1,$2,$3,'injury',$4) RETURNING id",
      [ID.d1, ID.s1, ID.alice, uid("p1")]);
    assert.deepEqual(await ok(send("ad1", awayGame)), { sent: 2 });
    const [g] = await ok(overseen("elig-a"));
    assert.deepEqual(g.rosters.find(r => r.school === "S1").athletes,
      [{ name: "Alice A", school: "S1", grade: "3", eligible: false }, { name: "Bob B", school: "S1", grade: "3", eligible: false }]);
    for (const r of g.rosters) for (const a of r.athletes) assert.deepEqual(Object.keys(a).sort(), ATHLETE_KEYS);
    const stored = withoutSignature((await admin.query("SELECT athletes, envelope FROM state_association_rosters")).rows);
    for (const text of [JSON.stringify(g), stored]) assert.doesNotMatch(text, /concuss|injur|illness|hold|clear|reason|medical/i);
    await admin.query("DELETE FROM ho_rtp_holds WHERE id=$1", [hold.id]);
    assert.deepEqual(await ok(send("ad1", awayGame)), { sent: 2 });
    assert.equal((await ok(overseen("elig-a")))[0].rosters.find(r => r.school === "S1").athletes[0].eligible, true);
  });

  it("no association function returns any other district row, and the runtime role reaches no table", async () => {
    const text = JSON.stringify([await ok(overseen("exec-a")), await ok(as("ad2")("GET", `${games}/${hostGame}/oversight`)), await ok(as("supt2")("GET", links))]);
    for (const x of [ID.d1, ID.d2, ID.s1, ID.sd2, ID.alice, ID.bob, ID.xavier, hostGame, awayGame, uid("ad1"), uid("supt1"), "TAPPS"])
      assert.ok(!text.includes(x), `shows ${x}`);
    for (const t of ["district_association_links", "state_association_games", "state_association_rosters"]) {
      for (const n of ["supt1", "ad1", "ad2"]) await assert.rejects(sql(n, `SELECT 1 FROM ${t}`), /permission denied/, `${n} ${t}`);
      await assert.rejects(runtime.query(`DELETE FROM ${t}`), /permission denied/, t);
    }
    // Every association-side function reads only the association's own tables.
    const fns = (await admin.query(`SELECT p.proname, p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
      WHERE p.proname IN ('eduos_state_association_overseen_games')`)).rows;
    assert.equal(fns.length, 1);
    for (const t of (fns[0].prosrc.match(/\b(?:FROM|JOIN)\s+([a-z_]+)/gi) || []).map(x => x.split(/\s+/)[1].toLowerCase()))
      assert.ok(t.startsWith("state_association") || t === "eduos_state_association_member", `reads ${t}`);
    for (const f of ["eduos_district_association_superintendent()", "eduos_athletic_association_granted(athletic_cross_district_games)",
      "eduos_athletic_association_send_refusal(athletic_cross_district_games)", "eduos_retention_feature_association_rosters(jsonb)"])
      assert.equal((await admin.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [db.names.app, f])).rows[0].ok, false, f);
  });

  it("unlinking deletes the association's copies of that district's rosters at once, and stops every send", async () => {
    for (const n of ["p1", "ad1", "it1"]) await err(as(n)("POST", `${links}/${A}/remove`, { reason: "No longer a member" }), 403);
    await err(as("supt1")("POST", `${links}/${A}/remove`, {}), 400, "reason_required");
    await err(as("supt1")("POST", `${links}/${P}/remove`, { reason: "Never linked" }), 404, "link_not_found");
    assert.deepEqual(await ok(as("supt1")("POST", `${links}/${A}/remove`, { reason: "No longer a member" })), { removedRosters: 1 });
    assert.equal(await count("SELECT count(*)::int AS n FROM state_association_rosters"), 0, "the game is no longer overseen, so both copies go");
    assert.equal(await count("SELECT count(*)::int AS n FROM state_association_games"), 0);
    assert.equal(await count("SELECT count(*)::int AS n FROM athletic_cross_district_games WHERE overseen_by IS NOT NULL"), 0);
    assert.deepEqual(await ok(overseen("elig-a")), []);
    await err(send("ad1", awayGame), 409, "not_overseen");
    await err(send("ad2", hostGame), 409, "not_overseen");
    await err(mark("ad2", hostGame, A), 409, "not_linked");
    assert.deepEqual((await ok(as("supt1")("GET", links))).map(x => x.shortName), ["TAPPS"]);
    const a = (await admin.query("SELECT detail FROM audit_events WHERE district_id=$1 AND action='association_unlinked'", [ID.d1])).rows;
    assert.deepEqual(a, [{ detail: "rosters_removed=1;reason=No longer a member" }]);
  });

  it("the purge removes rosters the day after the game; until then a read past the day shows nothing", async () => {
    await ok(as("supt1")("POST", links, { associationId: A }), 201);
    await ok(mark("ad2", hostGame, A));
    // Midnight after the game day in the host school's time.
    const want = (await admin.query(`SELECT ((proposed_starts_at AT TIME ZONE coalesce((SELECT z.name FROM schools s JOIN pg_timezone_names z ON z.name = s.timezone WHERE s.id = $2), 'UTC'))::date + 1)::timestamp
      AT TIME ZONE coalesce((SELECT z.name FROM schools s JOIN pg_timezone_names z ON z.name = s.timezone WHERE s.id = $2), 'UTC') AS e FROM athletic_cross_district_games WHERE id = $1`, [hostGame, ID.sd2])).rows[0].e;
    assert.equal((await admin.query("SELECT purge_after FROM state_association_games")).rows[0].purge_after.toISOString(), want.toISOString());
    await ok(send("ad1", awayGame)); await ok(send("ad2", hostGame));
    const purge = async d => { await owner.query("BEGIN"); try {
      await owner.query("SELECT set_config('app.district_id',$1,true)", [d]);
      return (await owner.query("SELECT eduos_retention_feature_association_rosters('{}'::jsonb) AS c")).rows[0].c;
    } finally { await owner.query("COMMIT"); } };
    assert.deepEqual(await purge(ID.d1), { state_association_rosters: 0, state_association_games: 0 }, "the game isn't over");
    await admin.query("UPDATE state_association_games SET purge_after = now() - interval '1 minute'");
    assert.deepEqual(await ok(overseen("elig-a")), [], "gone from the association's view at once");
    await err(send("ad1", awayGame), 409, "not_overseen");
    assert.deepEqual(await purge(ID.d1), { state_association_rosters: 1, state_association_games: 0 });
    assert.deepEqual(await purge(ID.d2), { state_association_rosters: 1, state_association_games: 1 });
    assert.equal(await count("SELECT count(*)::int AS n FROM state_association_rosters"), 0);
    assert.equal(await count("SELECT count(*)::int AS n FROM state_association_games"), 0);
  });
});
