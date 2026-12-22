// ATH-14 part C (db/348, db/349): medical action cards for traveling teams,
// against real PostgreSQL as the runtime role, between two districts in
// different states. Only the traveling school's nurse or athletic trainer
// sends; only the host school's athletic director and the trainer assigned to
// the game read; nobody else in the host district does. Only the HO-02 card
// travels, never the clinical text. No signed district sports slip, or a card
// that isn't active and shared, means nothing travels. Untreated cards go the
// day after the game; treated ones stay until the home nurse marks the log
// updated. Every read is in the Health Office read log. At its own school a
// trainer also reads its athletes' shared cards (db/353), and nobody else's.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client, verifySigning } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const CLINICAL = "SECRET-CLINICAL-TEXT epinephrine dose history";
const CARD_KEYS = ["athleteName", "conditionName", "expiresAt", "id", "medicineLocation", "receivedAt", "treatedAt", "treatedBy", "whatToDo", "whoToCall"];
const day = n => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe("ATH-14C medical action cards for traveling teams", { skip, concurrency: false }, () => {
  let db, idp, server, admin, owner, runtime, homeGame, hostGame, plans = {}, slip, sentCards = [];
  const s = {}, bodies = [];
  const extra = {
    nurse1: [randomUUID(), "d1", "s1", "nurse"], trainer1: [randomUUID(), "d1", "s1", "athletic_trainer"], ad1: [randomUUID(), "d1", "s1", "teacher"],
    coach1: [randomUUID(), "d1", "s1", "coach"], trainerS2: [randomUUID(), "d1", "s2", "athletic_trainer"], trainerGone: [randomUUID(), "d1", "s1", "athletic_trainer"],
    ad2: [randomUUID(), "d2", "sd2", "teacher"], pd2: [randomUUID(), "d2", "sd2", "principal"], coach2: [randomUUID(), "d2", "sd2", "coach"],
    trainer2: [randomUUID(), "d2", "sd2", "athletic_trainer"], trainer2b: [randomUUID(), "d2", "sd2", "athletic_trainer"],
    nurse2: [randomUUID(), "d2", "sd2", "nurse"], parent2: [randomUUID(), "d2", "sd2", "parent"], chief2: [randomUUID(), "d2", null, "chief_of_staff"],
  };
  const uid = n => extra[n]?.[0] ?? USERS[n][0];
  // SIGN-01 (db/371): a guardian's yes on the district sports slip carries a fresh sign-in made for it.
  const slipProof = async (who, studentId) => (await verifySigning(server.base, idp, s[who], who, { kind: "district_sports_slip", subject: { slipId: slip.id, studentId } })).id;
  const as = n => async (...a) => { const r = await client(server.base, s[n])(...a); bodies.push(JSON.stringify(r.body)); return r; };
  const ok = async (p, code = 200) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = async (p, codes, error) => { const r = await p; assert.ok([codes].flat().includes(r.status), `${r.status} ${JSON.stringify(r.body)}`); if (error) assert.equal(r.body.error, error); };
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
  const plan = async (student, condition, approvedBy, extraCols = {}) => (await admin.query(`INSERT INTO ho_care_plans(district_id,school_id,student_id,plan_type,status,
      clinical_text,condition_name,what_to_do,medicine_location,who_to_call,guardian_approved_by,guardian_approved_at,created_by,updated_by)
    VALUES ($1,$2,$3,'allergy','active',$4,$5,'Give the auto-injector in the thigh, then call 911.',$6,'Coach, then parent at 555-0100',$7,CASE WHEN $7::uuid IS NULL THEN NULL ELSE now() END,$8,$8) RETURNING id`,
    [ID.d1, ID.s1, student, CLINICAL, condition, "medicine" in extraCols ? extraCols.medicine : "Front pocket of the team bag", approvedBy, uid("nurse1")])).rows[0].id;
  const send = (who, studentIds) => as(who)("POST", `/api/athletics/cross-district-games/${homeGame}/medical-cards`, { studentIds });
  const cardsAt = who => as(who)("GET", `/api/athletics/cross-district-games/${hostGame}/medical-cards`);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, EXCHANGE_SIGNING_SECRET: "integration-test-exchange-secret-0123456789" });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    owner = new pg.Client(db.ownerUrl); await owner.connect();
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    for (const [name, [user, district, school, role]] of Object.entries(extra)) {
      await admin.query(`INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$3,$4)`, [user, idp.issuer, name, `${name}@${district}.test`]);
      await admin.query(`INSERT INTO memberships(user_id,district_id,school_id,role,is_default,status) VALUES ($1,$2,$3,$4,true,'active')`, [user, ID[district], ID[school] ?? null, role]);
    }
    for (const [district, school, user, by] of [["d1", "s1", "ad1", "p1"], ["d2", "sd2", "ad2", "supt2"]])
      await admin.query(`INSERT INTO school_athletic_directors(district_id,school_id,user_id,assigned_by) VALUES ($1,$2,$3,$4)`, [ID[district], ID[school], uid(user), uid(by)]);
    // Two districts in two different states: nothing compares them.
    await admin.query("UPDATE schools SET timezone = CASE WHEN id = $1 THEN 'America/Chicago' ELSE 'America/New_York' END", [ID.sd2]);
    await admin.query(`INSERT INTO district_state_settings(district_id,state_code,updated_by) VALUES ($1,'TX',$2),($3,'OK',$4)`, [ID.d1, uid("supt1"), ID.d2, uid("supt2")]);
    for (const [d, by] of [[ID.d1, uid("supt1")], [ID.d2, uid("supt2")]])
      await admin.query(`INSERT INTO athletic_exchange_settings(district_id,enabled,state_model,closed_retention_days,changed_by) VALUES ($1,true,'signed_exchange',365,$2)`, [d, by]);
    const t1 = await team(ID.d1, ID.s1, "Basketball", uid("ad1"), uid("supt1"));
    const t2 = await team(ID.d2, ID.sd2, "Girls Basketball", uid("ad2"), uid("supt2"));
    for (const st of [ID.alice, ID.bob])
      await admin.query(`INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,added_by) VALUES ($1,$2,$3,$4,$5)`, [ID.d1, ID.s1, t1.activity, st, uid("p1")]);
    // An agreed game: d1 travels to d2, both directors confirmed, both superintendents approved.
    const gameRef = randomUUID(), challengeRef = randomUUID(), startsAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const game = (district, school, other, otherName, isHost, reg, conf, appr) => admin.query(`INSERT INTO athletic_cross_district_games(district_id,school_id,challenge_ref,game_ref,
        other_district_id,other_school_name,other_contact,own_contact,is_host,proposed_starts_at,registration_id,own_confirmed_by,own_confirmed_at,other_confirmed_at,
        own_approved_by,own_approved_at,other_approved_at) VALUES ($1,$2,$3,$4,$5,$6,'{}','{}',$7,$8,$9,$10,now(),now(),$11,now(),now()) RETURNING id`,
      [district, school, challengeRef, gameRef, other, otherName, isHost, startsAt, reg, conf, appr]).then(r => r.rows[0].id);
    homeGame = await game(ID.d1, ID.s1, ID.d2, "D2-S", false, t1.registration, uid("ad1"), uid("supt1"));
    hostGame = await game(ID.d2, ID.sd2, ID.d1, "S1", true, t2.registration, uid("ad2"), uid("supt2"));
    plans.alice = await plan(ID.alice, "Peanut allergy", uid("pa"));
    plans.alice2 = await plan(ID.alice, "Bee sting allergy", uid("pa"), { medicine: null });
    plans.bob = await plan(ID.bob, "Asthma", uid("pb"));
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "supt2", "p1", "t1", "pa", "pb", ...Object.keys(extra)]) {
      s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n]?.[2] ?? `${n}@${extra[n][1]}.test` });
      assert.equal(s[n].status, 303, n);
    }
  });
  after(async () => {
    // Clinical text never appears in any response this suite received.
    for (const b of bodies) assert.ok(!b.includes("SECRET-CLINICAL"), b.slice(0, 300));
    await server?.stop(); await runtime?.end(); await owner?.end(); await admin?.end(); await idp?.close(); await db?.drop();
  });

  it("only the host school's athletic director assigns a trainer, and only one who holds the role there", async () => {
    const path = `/api/athletics/cross-district-games/${hostGame}/trainer`;
    for (const n of ["pd2", "supt2", "coach2", "trainer2", "nurse2", "parent2", "chief2", "ad1", "supt1"]) await err(as(n)("PUT", path, { trainerId: uid("trainer2") }), [403, 404], undefined);
    await err(as("ad1")("GET", `/api/athletics/cross-district-games/${homeGame}/trainer`), 404, "game_not_found");
    const t = await ok(as("ad2")("GET", path));
    assert.deepEqual([t.trainer, t.candidates.map(c => c.name)], [null, ["trainer2", "trainer2b"]]);
    await err(as("ad2")("PUT", path, { trainerId: uid("pd2") }), 409, "not_a_trainer_at_this_school");
    await err(as("ad2")("PUT", path, { trainerId: uid("trainer1") }), 409, "not_a_trainer_at_this_school");
    assert.equal((await ok(as("ad2")("PUT", path, { trainerId: uid("trainer2") }))).trainer.name, "trainer2");
    assert.deepEqual((await ok(as("trainer2")("GET", "/api/athletics/medical-cards/games"))).map(g => g.side), ["receive"]);
    assert.deepEqual(await ok(as("trainer2b")("GET", "/api/athletics/medical-cards/games")), [], "another trainer has no game");
  });

  it("the guardian's district sports slip comes first: no slip, nothing travels", async () => {
    const g = await ok(as("nurse1")("GET", "/api/athletics/medical-cards/games"));
    assert.deepEqual(g.map(x => [x.id, x.side, x.otherSchoolName]), [[homeGame, "send", "D2-S"]]);
    // Cards go at midnight after the game day in the host school's time, read across districts.
    const want = (await admin.query(`SELECT ((proposed_starts_at AT TIME ZONE 'America/Chicago')::date + 1)::timestamp AT TIME ZONE 'America/Chicago' AS e
      FROM athletic_cross_district_games WHERE id = $1`, [hostGame])).rows[0].e;
    assert.equal(new Date(g[0].expiresAt).toISOString(), want.toISOString());
    assert.deepEqual((await ok(as("trainer1")("GET", "/api/athletics/medical-cards/games"))).map(x => x.side), ["send"]);
    await err(send("nurse1", [ID.alice]), 409, "slip_not_signed");
    slip = await ok(as("supt1")("POST", "/api/district/sports-slips", { seasonName: "Winter", startsOn: day(-5), endsOn: day(60),
      statement: "Your child's action card may travel to the host school of a game in another district." }), 201);
    await ok(as("pa")("POST", `/api/family/sports-slips/${slip.id}/sign`, { studentId: ID.alice, decision: "granted", signedName: "Parent A", consent: true, statementSha256: slip.statementSha256, verificationId: await slipProof("pa", ID.alice) }), 201);
    const athletes = await ok(as("nurse1")("GET", `/api/athletics/cross-district-games/${homeGame}/medical-cards/athletes`));
    assert.deepEqual(athletes.map(a => [a.name, a.slipSigned, a.cards]), [["Alice A", true, 2], ["Bob B", false, 1]]);
    await err(send("nurse1", [ID.bob]), 409, "slip_not_signed");
    await err(send("nurse1", [ID.carol]), 400, "not_on_team");
    assert.equal(await count("SELECT count(*)::int AS n FROM athletic_received_medical_cards"), 0);
  });

  it("only the traveling school's nurse or athletic trainer sends", async () => {
    for (const n of ["pa", "t1", "p1", "ad1", "coach1", "supt1", "trainer2", "nurse2", "ad2", "pd2"]) await err(send(n, [ID.alice]), [403, 404]);
    for (const n of ["pa", "ad1", "coach1", "ad2"]) await err(as(n)("GET", `/api/athletics/cross-district-games/${homeGame}/medical-cards/athletes`), [403, 404]);
    await err(as("nurse2")("GET", `/api/athletics/cross-district-games/${homeGame}/medical-cards/athletes`), 404, "game_not_found");
    const r = await ok(send("nurse1", [ID.alice, ID.bob]), 201);
    assert.deepEqual(r.sent, [{ studentId: ID.alice, cards: 2 }]);
    assert.deepEqual(r.refused, [{ studentId: ID.bob, reason: "slip_not_signed" }]);
    // The trainer sends again: the same two cards are refreshed, not doubled.
    assert.deepEqual((await ok(send("trainer1", [ID.alice]), 201)).sent, [{ studentId: ID.alice, cards: 2 }]);
    assert.equal(await count("SELECT count(*)::int AS n FROM athletic_received_medical_cards WHERE district_id=$1", [ID.d2]), 2);
    // Exactly the card's fields reached the host; nothing clinical is stored there.
    const row = (await admin.query("SELECT * FROM athletic_received_medical_cards WHERE district_id=$1 ORDER BY condition_name", [ID.d2])).rows;
    assert.deepEqual(row.map(x => [x.athlete_name, x.condition_name, x.medicine_location]), [["Alice A", "Bee sting allergy", null], ["Alice A", "Peanut allergy", "Front pocket of the team bag"]]);
    assert.ok(!JSON.stringify(row).includes("SECRET-CLINICAL"));
    // The host's audit has no name and nothing from the card.
    const audits = (await admin.query("SELECT detail FROM audit_events WHERE district_id=$1 AND action='received_medical_card'", [ID.d2])).rows.map(a => a.detail).join("|");
    assert.ok(audits && !/Alice|allergy|injector/i.test(audits), audits);
  });

  it("the host's athletic director and the assigned trainer read the cards; nobody else in the host district", async () => {
    for (const n of ["ad2", "trainer2"]) {
      const cards = await ok(cardsAt(n));
      assert.equal(cards.length, 2, n);
      for (const c of cards) assert.deepEqual(Object.keys(c).sort(), CARD_KEYS);
      sentCards = cards;
    }
    assert.equal(sentCards[1].whoToCall, "Coach, then parent at 555-0100");
    for (const n of ["pd2", "supt2", "coach2", "trainer2b", "parent2", "nurse2", "chief2", "nurse1", "trainer1", "ad1", "pa"]) await err(cardsAt(n), [403, 404], undefined);
    // The database says the same: no table access for anyone, and the definer answers nobody else.
    for (const n of ["ad2", "pd2", "trainer2", "supt2"]) {
      for (const t of ["athletic_received_medical_cards", "athletic_sent_medical_cards", "athletic_game_trainers"])
        await assert.rejects(sql(n, `SELECT 1 FROM ${t}`), /permission denied/, `${n} ${t}`);
    }
    for (const n of ["pd2", "supt2", "coach2", "trainer2b"]) await assert.rejects(sql(n, "SELECT * FROM eduos_athletic_medical_cards($1)", [hostGame]), /game_not_found/, n);
    await assert.rejects(sql("ad2", "SELECT eduos_athletic_card_still_valid($1,$2)", [sentCards[0].id, ID.d1]), /permission denied/);
    // Every read is logged, at home and at the host.
    const log = (await admin.query("SELECT district_id, record_type, count(*)::int AS n FROM ho_read_log WHERE record_type LIKE 'travel%' GROUP BY 1,2 ORDER BY 1,2")).rows
      .map(r => [r.district_id === ID.d1 ? "d1" : "d2", r.record_type, r.n]);
    assert.deepEqual(log, [["d1", "travel_card_list", 1], ["d1", "travel_card_send", 2], ["d2", "travel_cards", 2]]);
  });

  it("a card shows and travels only while it's active and shared", async () => {
    // The family withdraws sharing of one card: the host no longer sees it, and it can't be sent.
    await ok(as("pa")("POST", `/api/health/family/care-plans/${plans.alice2}/sharing`, { share: false }));
    assert.deepEqual((await ok(cardsAt("ad2"))).map(c => c.conditionName), ["Peanut allergy"]);
    assert.deepEqual((await ok(send("nurse1", [ID.alice]), 201)).sent, [{ studentId: ID.alice, cards: 1 }]);
    // A plan retired at home disappears at the host.
    await admin.query("UPDATE ho_care_plans SET status='retired' WHERE id=$1", [plans.alice]);
    assert.deepEqual(await ok(cardsAt("ad2")), []);
    await err(send("nurse1", [ID.alice]), 409, "no_shared_card");
    // The guardian answering no on the slip stops it too.
    await ok(as("pa")("POST", `/api/health/family/care-plans/${plans.alice2}/sharing`, { share: true }));
    assert.equal((await ok(cardsAt("ad2"))).length, 1);
    await ok(as("pa")("POST", `/api/family/sports-slips/${slip.id}/sign`, { studentId: ID.alice, decision: "declined", signedName: "Parent A", consent: true, statementSha256: slip.statementSha256 }), 201);
    assert.deepEqual(await ok(cardsAt("trainer2")), []);
    await ok(as("pa")("POST", `/api/family/sports-slips/${slip.id}/sign`, { studentId: ID.alice, decision: "granted", signedName: "Parent A", consent: true, statementSha256: slip.statementSha256, verificationId: await slipProof("pa", ID.alice) }), 201);
    sentCards = await ok(cardsAt("trainer2"));
    assert.deepEqual(sentCards.map(c => c.conditionName), ["Bee sting allergy"]);
  });

  it("the host marks an athlete treated; the home nurse hears with no health words", async () => {
    const card = sentCards[0].id;
    for (const n of ["pd2", "coach2", "trainer2b", "nurse1", "trainer1"]) await err(as(n)("POST", `/api/athletics/medical-cards/${card}/treated`, {}), [403, 404]);
    const t = await ok(as("trainer2")("POST", `/api/athletics/medical-cards/${card}/treated`, {}));
    assert.ok(t.treatedAt);
    await err(as("ad2")("POST", `/api/athletics/medical-cards/${card}/treated`, {}), 409, "already_treated");
    const notes = (await admin.query("SELECT recipient_user_id, kind, title, body FROM notification_outbox WHERE district_id=$1 AND ref_type='athletic_medical_card'", [ID.d1])).rows;
    assert.deepEqual(notes.map(x => x.recipient_user_id), [uid("nurse1")], "the home school's nurses only");
    assert.match(notes[0].body, /^Alice needs a log update after the game at D2-S on /);
    assert.ok(!/allerg|bee|sting|peanut|asthma|health|medical|treat|injur|injector|medicine/i.test(`${notes[0].title} ${notes[0].body}`), notes[0].body);
    const follow = await ok(as("nurse1")("GET", "/api/athletics/medical-cards/follow-ups"));
    assert.deepEqual(follow.map(f => [f.id, f.athleteName, f.otherSchoolName]), [[card, "Alice A", "D2-S"]]);
    for (const n of ["trainer1", "ad1", "pa"]) await err(as(n)("GET", "/api/athletics/medical-cards/follow-ups"), 403);
    assert.deepEqual(await ok(as("nurse2")("GET", "/api/athletics/medical-cards/follow-ups")), []);
    assert.ok(await count("SELECT count(*)::int AS n FROM ho_read_log WHERE district_id=$1 AND record_type='travel_card_follow_ups'", [ID.d1]) >= 1);
  });

  it("the purge removes untreated cards after the game day and keeps treated ones until the log is updated", async () => {
    // Send Bob's card too, once his guardian signs.
    await ok(as("pb")("POST", `/api/family/sports-slips/${slip.id}/sign`, { studentId: ID.bob, decision: "granted", signedName: "Parent Bob", consent: true, statementSha256: slip.statementSha256, verificationId: await slipProof("pb", ID.bob) }), 201);
    assert.deepEqual((await ok(send("trainer1", [ID.bob]), 201)).sent, [{ studentId: ID.bob, cards: 1 }]);
    assert.equal((await ok(cardsAt("ad2"))).length, 2);
    // The day after the game.
    for (const t of ["athletic_received_medical_cards", "athletic_sent_medical_cards"]) await admin.query(`UPDATE ${t} SET expires_at = now() - interval '1 minute'`);
    assert.deepEqual((await ok(cardsAt("ad2"))).map(c => [c.athleteName, Boolean(c.treatedAt)]), [["Alice A", true]], "untreated cards are gone at once");
    const purge = async d => { await owner.query("BEGIN"); try {
      await owner.query("SELECT set_config('app.district_id',$1,true)", [d]);
      return (await owner.query("SELECT eduos_retention_feature_medical_cards('{}'::jsonb) AS c")).rows[0].c;
    } finally { await owner.query("COMMIT"); } };
    assert.deepEqual(await purge(ID.d2), { athletic_received_medical_cards: 2, athletic_sent_medical_cards: 0 }, "Bob's and Alice's retired-plan card");
    assert.deepEqual(await purge(ID.d1), { athletic_received_medical_cards: 0, athletic_sent_medical_cards: 2 });
    assert.equal(await count("SELECT count(*)::int AS n FROM athletic_received_medical_cards"), 1);
    assert.equal(await count("SELECT count(*)::int AS n FROM athletic_sent_medical_cards"), 1);
    const card = sentCards[0].id;
    await err(as("trainer1")("POST", `/api/athletics/medical-cards/${card}/log-updated`, {}), 403);
    await err(as("ad2")("POST", `/api/athletics/medical-cards/${card}/log-updated`, {}), 403);
    await ok(as("nurse1")("POST", `/api/athletics/medical-cards/${card}/log-updated`, {}));
    assert.equal(await count("SELECT count(*)::int AS n FROM athletic_received_medical_cards"), 0);
    assert.equal(await count("SELECT count(*)::int AS n FROM athletic_sent_medical_cards"), 0);
    assert.deepEqual(await ok(cardsAt("ad2")), []);
    assert.deepEqual(await ok(as("nurse1")("GET", "/api/athletics/medical-cards/follow-ups")), []);
    await err(as("nurse1")("POST", `/api/athletics/medical-cards/${card}/log-updated`, {}), 404, "card_not_found");
  });

  it("a trainer reads its own school's athletes' shared cards, and nobody else does", async () => {
    const HOME_KEYS = ["athleteName", "conditionName", "id", "medicineLocation", "studentId", "teams", "updatedAt", "whatToDo", "whoToCall"];
    const home = who => as(who)("GET", "/api/athletics/medical-cards/home");
    // A card the family hasn't shared, a draft, a learner on no roster, one on an inactive roster, one on a club only.
    await plan(ID.bob, "Unshared condition", null);
    await admin.query(`UPDATE ho_care_plans SET status='draft' WHERE id=$1`, [await plan(ID.bob, "Draft condition", uid("pb"))]);
    const extraKid = async (n, name) => { const id = randomUUID();
      await admin.query(`INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level) VALUES ($1,$2,$3,$4,$5,'9')`, [id, ID.d1, ID.s1, n, name]);
      await plan(id, `${name} condition`, uid("pa")); return id; };
    const noRoster = await extraKid("S1-N", "Nora None"), gone = await extraKid("S1-G", "Gil Gone"), club = await extraKid("S1-K", "Kim Club");
    const activity = async (school, kind, title) => (await admin.query(`INSERT INTO school_activities(district_id,school_id,kind,title,status,created_by)
      VALUES ($1,$2,$3,$4,'published',$5) RETURNING id`, [ID.d1, school, kind, title, uid("p1")])).rows[0].id;
    const roster = (school, a, st, status = "active") => admin.query(`INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,status,added_by)
      VALUES ($1,$2,$3,$4,$5,$6)`, [ID.d1, school, a, st, status, uid("p1")]);
    const track = await activity(ID.s1, "sport", "Track");
    await roster(ID.s1, track, gone, "inactive");
    await roster(ID.s1, track, ID.bob);
    await roster(ID.s1, await activity(ID.s1, "club", "Chess"), club);
    // Another school in the same district: Carol runs cross country at S2.
    await roster(ID.s2, await activity(ID.s2, "sport", "Cross Country"), ID.carol);
    const carolPlan = (await admin.query(`INSERT INTO ho_care_plans(district_id,school_id,student_id,plan_type,status,clinical_text,condition_name,what_to_do,
        guardian_approved_by,guardian_approved_at,created_by,updated_by) VALUES ($1,$2,$3,'allergy','active',$4,'Latex allergy','Keep latex away and call the nurse.',$5,now(),$6,$6) RETURNING id`,
      [ID.d1, ID.s2, ID.carol, CLINICAL, uid("pa"), uid("nurse1")])).rows[0].id;

    const before = await count("SELECT count(*)::int AS n FROM ho_read_log WHERE record_type='home_athlete_cards'");
    const cards = await ok(home("trainer1"));
    assert.deepEqual(cards.map(c => [c.athleteName, c.conditionName, c.teams]),
      [["Alice A", "Bee sting allergy", ["Basketball"]], ["Bob B", "Asthma", ["Basketball", "Track"]]], "active, shared, on an active sports roster here");
    for (const c of cards) assert.deepEqual(Object.keys(c).sort(), HOME_KEYS);
    assert.equal(cards[1].whoToCall, "Coach, then parent at 555-0100");
    assert.deepEqual((await ok(home("trainerS2"))).map(c => [c.athleteName, c.conditionName, c.id]), [["Carol C", "Latex allergy", carolPlan]], "its own school only");
    assert.deepEqual(await ok(home("trainer2")), [], "another district's trainer");
    // Every read is logged, as the trainer, at its school.
    const log = (await admin.query(`SELECT user_id, school_id, role, rows_read FROM ho_read_log WHERE record_type='home_athlete_cards' ORDER BY read_at`)).rows.slice(before);
    assert.deepEqual(log.map(r => [r.user_id, r.school_id, r.role, r.rows_read]),
      [[uid("trainer1"), ID.s1, "athletic_trainer", 2], [uid("trainerS2"), ID.s2, "athletic_trainer", 1], [uid("trainer2"), ID.sd2, "athletic_trainer", 0]]);

    // Nobody but a trainer: the route says no, and the definer answers nothing.
    for (const n of ["coach1", "t1", "p1", "nurse1", "ad1", "pa", "supt1", "chief2"]) await err(home(n), 403, undefined);
    for (const n of ["coach1", "t1", "p1", "nurse1", "ad1"]) assert.equal((await sql(n, "SELECT * FROM eduos_athletic_home_cards()")).rowCount, 0, n);
    // The role in the request context isn't enough: the active membership is checked too.
    const forged = async (user, school) => { await runtime.query("BEGIN"); try {
      await runtime.query(`SELECT set_config('app.district_id',$1,true), set_config('app.school_id',$2,true), set_config('app.role','athletic_trainer',true), set_config('app.user_id',$3,true)`,
        [ID.d1, school, user]);
      return (await runtime.query("SELECT * FROM eduos_athletic_home_cards()")).rowCount;
    } finally { await runtime.query("ROLLBACK"); } };
    assert.equal(await forged(uid("coach1"), ID.s1), 0, "a coach claiming the role");
    assert.equal(await forged(uid("trainerS2"), ID.s1), 0, "a trainer claiming another school");
    assert.equal(await forged(uid("trainerGone"), ID.s1), 2, "an active trainer at the school");
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [uid("trainerGone")]);
    assert.equal(await forged(uid("trainerGone"), ID.s1), 0, "a trainer whose membership ended");
    const r = await home("trainerGone");
    assert.ok([401, 403].includes(r.status) || (r.status === 200 && r.body.data.length === 0), `${r.status} ${JSON.stringify(r.body)}`);
    // No table access, and the Health Office's own card reader stays shut to the role.
    await assert.rejects(sql("trainer1", "SELECT 1 FROM ho_care_plans"), /permission denied/);
    assert.equal((await sql("trainer1", "SELECT * FROM eduos_ho_cards(ARRAY[$1]::uuid[], false)", [ID.bob])).rowCount, 0);
  });
});
