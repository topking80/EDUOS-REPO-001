// ATH-14 state association accounts, slice 3 (db/359), against real
// PostgreSQL as the runtime role. The host athletic director marks an overseen
// game as a playoff game; the association's Officials and admin groups keep its
// officials list and assign an active official certified on the game day to a
// playoff game it oversees; each change reaches both districts as a signed
// association_official message (game, name, role, assigned or removed) that
// either side reads; the host's own ATH-08 assignment on that game's contest is
// refused, and every other game is unchanged. Negative cases throughout.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/state-association-officials.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto, { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const games = "/api/athletics/cross-district-games";
const links = "/api/district/association-links";
const MESSAGE_KEYS = ["associationId", "change", "format", "gameRef", "kind", "officialName", "role", "sentAt", "signature"];

describe("ATH-14 association officials for playoff games", { skip, concurrency: false }, () => {
  let db, district, google, server, admin, owner, runtime, env;
  let A, B, hostGame, awayGame, hostGame2, playoffRef, event1, event2, districtOfficial, pat, sam, lapsed;
  const s = {}, v = {};
  const extra = { ad1: [randomUUID(), "d1", "s1", "teacher"], ad2: [randomUUID(), "d2", "sd2", "teacher"], pd2: [randomUUID(), "d2", "sd2", "principal"] };
  const uid = n => extra[n]?.[0] ?? USERS[n][0];
  const as = who => client(server.base, s[who] || v[who]);
  const ok = async (p, code = 200) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = async (p, code, error) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); };
  const base = assoc => `/api/viewer/associations/${assoc ?? A}`;
  const officials = (who, assoc) => as(who)("GET", `${base(assoc)}/officials`);
  const addOfficial = (who, body, assoc) => as(who)("POST", `${base(assoc)}/officials`, body);
  const assign = (who, ref, body) => as(who)("POST", `${base()}/playoff-games/${ref}/assignments`, body);
  const received = (who, id) => as(who)("GET", `${games}/${id}/association-officials`);
  const hostAssign = (contestId, role = "referee") => as("ad2")("POST", "/api/athletics/official-assignments", { contestId, officialId: districtOfficial, role });
  const official = (name, from = "2020-01-01", to = "2099-12-31") => ({ name, registrationRef: `TX-${name.length}`, sports: ["Basketball"], certifiedFrom: from, certifiedTo: to });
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
  const association = async (name, shortName) => (await admin.query(`INSERT INTO state_associations(name, short_name, state, website, staff_page_url,
      status, proposed_by_district, proposed_by_user, activated_at, activated_by)
    VALUES ($1,$2,'TX','https://assoc.test','https://assoc.test/staff','active',$3,$4,now(),'platform_operator') RETURNING id`,
  [name, shortName, ID.d1, uid("supt1")])).rows[0].id;
  const staff = async (assoc, sub, title, group) => {
    const t = (await admin.query("INSERT INTO state_association_titles(association_id,title,role_group) VALUES ($1,$2,$3) RETURNING id", [assoc, title, group])).rows[0].id;
    const viewer = (await admin.query("SELECT id FROM viewer_accounts WHERE email=$1", [`${sub}@example.test`])).rows[0].id;
    await admin.query(`INSERT INTO state_association_staff(association_id,title_id,display_name,invite_email,viewer_id,status,accepted_at)
      VALUES ($1,$2,$3,$4,$5,'active',now())`, [assoc, t, sub, `${sub}@example.test`, viewer]);
  };
  async function team(d, school, title, by, approver) {
    const a = (await admin.query(`INSERT INTO school_activities(district_id,school_id,kind,title,status,created_by) VALUES ($1,$2,'sport',$3,'published',$4) RETURNING id`,
      [d, school, title, by])).rows[0].id;
    const m = (await admin.query(`INSERT INTO school_association_memberships(district_id,school_id,association_ref,association_name,activity_scope,effective_from,effective_to,
        status,requested_by,approved_by,approved_at,approval_evidence) VALUES ($1,$2,'test-association','Test association',ARRAY[$3::text],'2020-01-01','2099-12-31',
        'active',$4,$5,now(),'District approval recorded') RETURNING id`, [d, school, a, by, approver])).rows[0].id;
    const r = (await admin.query(`INSERT INTO athletic_team_registrations(district_id,school_id,activity_id,association_ref,membership_id,level,effective_from,effective_to,
        status,requested_by,approved_by,approved_at,approval_evidence) VALUES ($1,$2,$3,'test-association',$4,'varsity','2020-01-01','2099-12-31',
        'approved',$5,$6,now(),'District approval recorded') RETURNING id`, [d, school, a, m, by, approver])).rows[0].id;
    return { activity: a, registration: r };
  }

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
    // Two agreed games, D1 traveling to D2; the host schedules its own contest for each.
    const startsAt = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 11) + "18:00:00Z";
    const pair = async () => {
      const gameRef = randomUUID(), challengeRef = randomUUID();
      const game = (d, school, other, otherName, isHost, reg, conf, appr) => admin.query(`INSERT INTO athletic_cross_district_games(district_id,school_id,challenge_ref,game_ref,
          other_district_id,other_school_name,other_contact,own_contact,is_host,proposed_starts_at,registration_id,own_confirmed_by,own_confirmed_at,other_confirmed_at,
          own_approved_by,own_approved_at,other_approved_at) VALUES ($1,$2,$3,$4,$5,$6,'{}','{}',$7,$8,$9,$10,now(),now(),$11,now(),now()) RETURNING id`,
        [d, school, challengeRef, gameRef, other, otherName, isHost, startsAt, reg, conf, appr]).then(r => r.rows[0].id);
      return [await game(ID.d2, ID.sd2, ID.d1, "S1", true, t2.registration, uid("ad2"), uid("supt2")),
        await game(ID.d1, ID.s1, ID.d2, "D2-S", false, t1.registration, uid("ad1"), uid("supt1")), gameRef];
    };
    [hostGame, awayGame, playoffRef] = await pair();
    [hostGame2] = await pair();
    A = await association("University Interscholastic League", "UIL");
    B = await association("Texas Association of Private and Parochial Schools", "TAPPS");
    for (const [d, by] of [[ID.d1, uid("supt1")], [ID.d2, uid("supt2")]])
      await admin.query("INSERT INTO district_association_links(district_id,association_id,linked_by) VALUES ($1,$2,$3)", [d, A, by]);
    // The host district's own ATH-08 official for its team.
    districtOfficial = (await admin.query(`INSERT INTO athletic_officials(district_id,association_ref,registration_ref,display_name,activity_scope,certified_from,
        certified_to,certification_evidence,recorded_by) VALUES ($1,'test-association','D2-REF-1','District Ref',ARRAY[$2::text],'2020-01-01','2099-12-31',
        'Certificate on file',$3) RETURNING id`, [ID.d2, t2.activity, uid("supt2")])).rows[0].id;
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "supt2", "p1", "t1", "pa", ...Object.keys(extra)]) {
      s[n] = await login(server.base, district, n, { email_verified: true, email: USERS[n]?.[2] ?? `${n}@${extra[n][1]}.test` });
      assert.equal(s[n].status, 303, n);
    }
    for (const n of ["exec-a", "off-a", "ath-a", "elig-a", "staff-a", "exec-b"]) v[n] = await viewerSession(n);
    await staff(A, "exec-a", "Executive Director", "admin");
    await staff(A, "off-a", "Administrator of Officials", "officials");
    await staff(A, "ath-a", "Director of Athletics", "athletics");
    await staff(A, "elig-a", "Administrator of Eligibility & Compliance", "eligibility");
    await staff(A, "staff-a", "Director of Communications", "staff");
    await staff(B, "exec-b", "Executive Director", "admin");
    const event = () => admin.query(`INSERT INTO school_events(district_id,school_id,activity_id,title,starts_at,ends_at,created_by,event_kind,status)
      VALUES ($1,$2,$3,'Game with another district',$4,$4::timestamptz + interval '2 hours',$5,'sport','published') RETURNING id`,
    [ID.d2, ID.sd2, t2.activity, startsAt, uid("supt2")]).then(r => r.rows[0].id);
    [event1, event2] = [await event(), await event()];
    await ok(as("ad2")("POST", `${games}/${hostGame}/schedule`, { eventId: event1, contestKind: "tournament" }));
    await ok(as("ad2")("POST", `${games}/${hostGame2}/schedule`, { eventId: event2, contestKind: "non_conference" }));
  });
  after(async () => {
    await server?.stop(); await runtime?.end(); await owner?.end(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.();
  });

  it("the host marks a playoff game; slice 2's mark without playoff still works and stays not a playoff game", async () => {
    await err(as("ad2")("POST", `${games}/${hostGame}/oversight`, { associationId: A, playoff: "yes" }), 400, "invalid_oversight");
    const want = { overseenBy: { associationId: A, name: "University Interscholastic League", shortName: "UIL" }, playoff: true };
    assert.deepEqual(await ok(as("ad2")("POST", `${games}/${hostGame}/oversight`, { associationId: A, playoff: true })), want);
    assert.deepEqual(await ok(as("ad2")("POST", `${games}/${hostGame}/oversight`, { associationId: A, playoff: true })), want, "marking again changes nothing");
    await err(as("ad2")("POST", `${games}/${hostGame}/oversight`, { associationId: A }), 409, "already_overseen");
    for (const [who, id] of [["ad2", hostGame], ["ad1", awayGame]]) assert.equal((await ok(as(who)("GET", `${games}/${id}/oversight`))).playoff, true, who);
    assert.deepEqual(await ok(as("ad2")("POST", `${games}/${hostGame2}/oversight`, { associationId: A })), { ...want, playoff: false });
    assert.equal((await ok(as("ad2")("GET", `${games}/${hostGame2}/oversight`))).playoff, false);
    // The runtime role can't set the mark itself.
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','teacher',true),set_config('app.school_id',$3,true)",
        [ID.d2, uid("ad2"), ID.sd2]);
      await assert.rejects(runtime.query("UPDATE athletic_cross_district_games SET playoff = false"), /permission denied/);
    } finally { await runtime.query("ROLLBACK"); }
  });

  it("the officials group adds and retires officials; athletics, eligibility and staff get 403, another association's staff 404", async () => {
    for (const n of ["ath-a", "elig-a", "staff-a"]) {
      await err(officials(n), 403, "officials_group_required");
      await err(addOfficial(n, official("Nope Person")), 403, "officials_group_required");
    }
    await err(officials("exec-b"), 404, "association_not_found");
    await err(addOfficial("exec-b", official("Nope Person")), 404, "association_not_found");
    for (const n of ["supt1", "ad2"]) await err(officials(n), 403);
    for (const bad of [{ ...official("X"), email: "x@y.test" }, { ...official("X"), sports: [] }, { ...official("X"), certifiedFrom: "2026-02-30" },
      official("X", "2026-05-01", "2026-04-30"), { ...official("X"), name: "x".repeat(201) }, { ...official("X"), registrationRef: "r".repeat(101) },
      { ...official("X"), sports: Array(31).fill("Track") }, { ...official("X"), sports: ["s".repeat(61)] }])
      await err(addOfficial("off-a", bad), 400, "invalid_official");
    pat = (await ok(addOfficial("off-a", official("Pat Referee")), 201)).id;
    sam = (await ok(addOfficial("exec-a", official("Sam Umpire")), 201)).id;
    lapsed = (await ok(addOfficial("off-a", official("Lee Lapsed", "2020-01-01", "2020-12-31")), 201)).id;
    const gone = (await ok(addOfficial("off-a", official("Ret Ired")), 201)).id;
    await err(as("off-a")("POST", `${base()}/officials/${gone}/retire`, { reason: "no" }), 400, "reason_required");
    await err(as("ath-a")("POST", `${base()}/officials/${gone}/retire`, { reason: "Moved away" }), 403);
    await err(as("exec-b")("POST", `${base(B)}/officials/${gone}/retire`, { reason: "Moved away" }), 404, "official_not_found");
    await ok(as("off-a")("POST", `${base()}/officials/${gone}/retire`, { reason: "Moved away" }));
    await err(as("off-a")("POST", `${base()}/officials/${gone}/retire`, { reason: "Moved away" }), 409, "already_retired");
    const list = await ok(officials("exec-a"));
    assert.deepEqual(list.map(o => [o.name, o.status]), [["Lee Lapsed", "active"], ["Pat Referee", "active"], ["Sam Umpire", "active"], ["Ret Ired", "retired"]]);
    for (const o of list) assert.deepEqual(Object.keys(o).sort(), ["certifiedFrom", "certifiedTo", "id", "name", "registrationRef", "sports", "status"]);
    assert.deepEqual([list[1].sports, list[1].certifiedFrom, list[1].certifiedTo], [["Basketball"], "2020-01-01", "2099-12-31"]);
    assert.deepEqual(await ok(officials("exec-b", B)), [], "TAPPS's list is its own");
    // Retired and lapsed officials can't be assigned.
    await err(assign("off-a", playoffRef, { officialId: gone, role: "judge" }), 409, "official_not_certified");
  });

  it("assignment only on a playoff game the association oversees, only a certified active official, never twice", async () => {
    const games2 = await ok(as("off-a")("GET", `${base()}/playoff-games`));
    assert.deepEqual(games2.map(g => g.gameRef), [playoffRef], "only the playoff game");
    assert.deepEqual(Object.keys(games2[0]).sort(), ["assignments", "gameRef", "hostSchool", "level", "otherSchool", "sport", "startsAt"]);
    const notPlayoff = (await admin.query("SELECT game_ref FROM athletic_cross_district_games WHERE id = $1", [hostGame2])).rows[0].game_ref;
    await err(assign("off-a", notPlayoff, { officialId: pat, role: "referee" }), 409, "not_playoff");
    await err(assign("off-a", randomUUID(), { officialId: pat, role: "referee" }), 404, "game_not_found");
    await err(assign("off-a", playoffRef, { officialId: lapsed, role: "referee" }), 409, "official_not_certified");
    await err(assign("off-a", playoffRef, { officialId: randomUUID(), role: "referee" }), 404, "official_not_found");
    await err(assign("off-a", playoffRef, { officialId: pat, role: "coach" }), 400, "invalid_assignment");
    await err(assign("off-a", playoffRef, { officialId: pat, role: "referee", reason: "x" }), 400, "invalid_assignment");
    for (const n of ["ath-a", "elig-a", "staff-a"]) await err(assign(n, playoffRef, { officialId: pat, role: "referee" }), 403, "officials_group_required");
    await err(as("exec-b")("POST", `${base()}/playoff-games/${playoffRef}/assignments`, { officialId: pat, role: "referee" }), 404, "association_not_found");
    await err(as("exec-b")("GET", `${base()}/playoff-games`), 404, "association_not_found");
    const first = (await ok(assign("off-a", playoffRef, { officialId: pat, role: "referee" }), 201)).id;
    await err(assign("exec-a", playoffRef, { officialId: pat, role: "umpire" }), 409, "already_assigned");
    await ok(assign("exec-a", playoffRef, { officialId: sam, role: "umpire" }), 201);
    const [g] = await ok(as("exec-a")("GET", `${base()}/playoff-games`));
    assert.deepEqual(g.assignments.map(a => [a.id === first, a.officialId, a.name, a.role]), [[true, pat, "Pat Referee", "referee"], [false, sam, "Sam Umpire", "umpire"]]);
  });

  it("both districts receive and read the assignment as name and role; others can't", async () => {
    const want = [["Pat Referee", "referee"], ["Sam Umpire", "umpire"]];
    for (const [who, id] of [["ad2", hostGame], ["ad1", awayGame], ["supt1", awayGame], ["supt2", hostGame], ["pd2", hostGame], ["p1", awayGame]]) {
      const list = await ok(received(who, id));
      assert.deepEqual(list.map(x => [x.name, x.role]), want, who);
      for (const x of list) assert.deepEqual(Object.keys(x).sort(), ["assignedAt", "name", "role"]);
    }
    for (const n of ["t1", "pa"]) await err(received(n, awayGame), 403);
    await err(received("ad1", hostGame), 404, "game_not_found");
    await err(received("ad2", awayGame), 404, "game_not_found");
    assert.deepEqual(await ok(received("ad2", hostGame2)), [], "nothing on the other game");
    const rows = (await admin.query("SELECT district_id, assigned_envelope FROM athletic_association_officials_received ORDER BY district_id, official_name")).rows;
    assert.deepEqual(rows.map(r => r.district_id).sort(), [ID.d1, ID.d1, ID.d2, ID.d2].sort());
    for (const r of rows) {
      assert.deepEqual(Object.keys(r.assigned_envelope).sort(), MESSAGE_KEYS);
      assert.deepEqual([r.assigned_envelope.kind, r.assigned_envelope.change, r.assigned_envelope.gameRef, r.assigned_envelope.associationId],
        ["association_official", "assigned", playoffRef, A]);
    }
    // The runtime role reaches none of the new tables, and none of the helpers.
    for (const t of ["state_association_officials", "state_association_official_assignments", "athletic_association_officials_received"])
      await assert.rejects(runtime.query(`SELECT 1 FROM ${t}`), /permission denied/, t);
    for (const f of ["eduos_state_association_require_officials(uuid,uuid)", "eduos_state_association_official_message_ok(jsonb,uuid,uuid,text,text,text)"])
      assert.equal((await admin.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [db.names.app, f])).rows[0].ok, false, f);
    // A forged message (an extra field, another name) is refused even when called directly.
    const viewer = (await admin.query("SELECT id FROM viewer_accounts WHERE email='off-a@example.test'")).rows[0].id;
    const forged = { ...rows[0].assigned_envelope, officialName: "Sam Umpire", reason: "x" };
    const fresh = (await ok(addOfficial("off-a", official("Kim Line")), 201)).id;
    await assert.rejects(runtime.query("SELECT eduos_state_association_official_assign($1,$2,$3,$4,$5,$6)", [viewer, A, playoffRef, fresh, "line", forged]), /message_mismatch/);
  });

  it("the host's own ATH-08 assignment is refused on the playoff game and still works on a non-playoff game", async () => {
    await err(hostAssign(event1), 409, "playoff_officials_by_association");
    const a = await ok(hostAssign(event2), 201);
    assert.equal(a.status, "requested");
    // Approval of a request on a game later marked a playoff game is refused too; withdrawing still works.
    // (Set as the owner, which the game guard lets through; no route changes the mark once set.)
    await owner.query("UPDATE athletic_cross_district_games SET playoff = true WHERE id = $1", [hostGame2]);
    await err(as("supt2")("POST", `/api/athletics/official-assignments/${a.id}/approve`, {}), 409, "playoff_officials_by_association");
    await ok(as("ad2")("POST", `/api/athletics/official-assignments/${a.id}/withdraw`, { reason: "State assigns them" }));
    await owner.query("UPDATE athletic_cross_district_games SET playoff = false WHERE id = $1", [hostGame2]);
    assert.equal((await ok(hostAssign(event2), 201)).status, "requested");
  });

  it("removal with a reason reaches both districts", async () => {
    const [g] = await ok(as("off-a")("GET", `${base()}/playoff-games`));
    const pa = g.assignments.find(x => x.officialId === pat);
    const remove = (who, id, body) => as(who)("POST", `${base()}/playoff-games/${playoffRef}/assignments/${id}/remove`, body);
    await err(remove("off-a", pa.id, {}), 400, "reason_required");
    await err(remove("off-a", pa.id, { reason: "no" }), 400, "reason_required");
    await err(remove("elig-a", pa.id, { reason: "Illness" }), 403);
    await err(remove("off-a", randomUUID(), { reason: "Illness" }), 404, "assignment_not_found");
    await ok(remove("off-a", pa.id, { reason: "Illness" }));
    await err(remove("off-a", pa.id, { reason: "Illness" }), 404, "assignment_not_found");
    for (const [who, id] of [["ad2", hostGame], ["ad1", awayGame]])
      assert.deepEqual((await ok(received(who, id))).map(x => [x.name, x.role]), [["Sam Umpire", "umpire"]], who);
    const r = (await admin.query("SELECT district_id, removed_envelope FROM athletic_association_officials_received WHERE official_name = 'Pat Referee'")).rows;
    assert.equal(r.length, 2);
    for (const x of r) {
      assert.deepEqual(Object.keys(x.removed_envelope).sort(), MESSAGE_KEYS);
      assert.deepEqual([x.removed_envelope.change, x.removed_envelope.officialName, x.removed_envelope.role], ["removed", "Pat Referee", "referee"]);
      assert.ok(!JSON.stringify(x.removed_envelope).includes("Illness"), "the reason stays with the association");
    }
    assert.equal((await admin.query("SELECT removed_reason FROM state_association_official_assignments WHERE id = $1", [pa.id])).rows[0].removed_reason, "Illness");
    // Pat can be assigned again after removal.
    await ok(assign("off-a", playoffRef, { officialId: pat, role: "line" }), 201);
    const audit = (await admin.query("SELECT action FROM state_association_audit_events WHERE association_id=$1 AND action LIKE 'official_%' ORDER BY id", [A])).rows.map(x => x.action);
    assert.deepEqual(audit.filter(x => x !== "official_added"), ["official_retired", "official_assigned", "official_assigned", "official_removed", "official_assigned"]);
  });

  it("unlinking ends the oversight and deletes the assignments and both districts' copies", async () => {
    await ok(as("supt1")("POST", `${links}/${A}/remove`, { reason: "No longer a member" }));
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM state_association_official_assignments")).rows[0].n, 0);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM athletic_association_officials_received")).rows[0].n, 0);
    assert.deepEqual(await ok(as("off-a")("GET", `${base()}/playoff-games`)), []);
    assert.deepEqual(await ok(received("ad2", hostGame)), []);
    assert.equal((await ok(hostAssign(event1), 201)).status, "requested", "no longer overseen, so the host handles its officials");
  });
});
