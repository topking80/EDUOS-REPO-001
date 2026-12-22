// ATH-13 sanctions, slice 1 (db/366), against real PostgreSQL as the runtime
// role. A linked district's superintendent sends the member list (schools,
// sports, teams; names only); the association's athletics or admin group
// issues, amends, rescinds and closes sanctions against a member school, team
// or coach and marks a fine; each change reaches the district's own copy as a
// signed association_sanction message; the superintendent, the school's
// principal and athletic director, and the named coach read it; a forfeit
// changes a result only through an ATH-10 correction carrying the sanction.
// Negative cases throughout.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/athletic-sanctions.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto, { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const links = "/api/district/association-links";
const notices = "/api/athletics/association-notices";
const TABLES = ["state_association_members", "state_association_sanctions", "state_association_sanction_versions", "state_association_sanction_events",
  "athletic_sanctions_received", "athletic_sanction_messages_received"];

describe("ATH-13 association sanctions (slice 1)", { skip, concurrency: false }, () => {
  let db, district, google, server, admin, runtime, env;
  let A, B, C, T1, T2, warning, probation, fine, forfeit, suspension, eventId, contestId;
  const s = {}, v = {};
  const extra = {
    ad1: [randomUUID(), "d1", "s1", "teacher", "Avery Director"], coachA: [randomUUID(), "d1", "s1", "teacher", "Casey Coach"],
    coachB: [randomUUID(), "d1", "s1", "teacher", "Robin Other"], it1: [randomUUID(), "d1", null, "it_admin", "District IT"],
  };
  const uid = n => extra[n]?.[0] ?? USERS[n][0];
  const as = who => client(server.base, s[who] || v[who]);
  const ok = async (p, code = 200) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = async (p, code, error) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); };
  const base = assoc => `/api/viewer/associations/${assoc ?? A}`;
  const issue = (who, body, assoc) => as(who)("POST", `${base(assoc)}/sanctions`, body);
  const read = (who, assoc) => as(who)("GET", `${base(assoc)}/sanctions`);
  const terms = (more = {}) => ({ reasonCode: "rule_violation", summary: "Played after the season ended.", appealBy: "2099-01-31", ...more });
  const target = (more = {}) => ({ districtId: ID.d1, targetKind: "school", schoolRef: ID.s1, kind: "warning", terms: terms(), ...more });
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
    VALUES ($1,$2,'TX','https://assoc.test','https://assoc.test/staff',$3,$4,$5,CASE WHEN $3 = 'active' THEN now() END,CASE WHEN $3 = 'active' THEN 'platform_operator' END) RETURNING id`,
  [name, shortName, status, ID.d1, uid("supt1")])).rows[0].id;
  const staff = async (assoc, sub, title, group) => {
    const t = (await admin.query("INSERT INTO state_association_titles(association_id,title,role_group) VALUES ($1,$2,$3) RETURNING id", [assoc, title, group])).rows[0].id;
    const viewer = (await admin.query("SELECT id FROM viewer_accounts WHERE email=$1", [`${sub}@example.test`])).rows[0].id;
    return (await admin.query(`INSERT INTO state_association_staff(association_id,title_id,display_name,invite_email,viewer_id,status,accepted_at)
      VALUES ($1,$2,$3,$4,$5,'active',now()) RETURNING id`, [assoc, t, sub, `${sub}@example.test`, viewer])).rows[0].id;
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
  // The runtime role as a signed-in district user.
  async function asRole([role, user, school], sql, params = []) {
    await runtime.query("BEGIN");
    try {
      await runtime.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)",
        [ID.d1, user, role, school ?? ""]);
      return await runtime.query(sql, params);
    } finally { await runtime.query("ROLLBACK"); }
  }

  before(async () => {
    db = await createDatabase();
    [district, google] = await Promise.all([startIdp(), startIdp()]);
    env = baseEnv({ OIDC_ISSUER: district.issuer, EDUOS_APP_ROLE: db.names.app, EXCHANGE_SIGNING_SECRET: "integration-test-exchange-secret-0123456789",
      VIEWER_GOOGLE_CLIENT_ID: "eduos-it", VIEWER_GOOGLE_CLIENT_SECRET: "g-secret", VIEWER_GOOGLE_ISSUER: google.issuer });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, district.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    runtime = new pg.Client(db.appUrl); await runtime.connect();
    for (const [name, [user, d, school, role, display]] of Object.entries(extra)) {
      await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,$3,$4,$5)", [user, district.issuer, name, display, `${name}@${d}.test`]);
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default,status) VALUES ($1,$2,$3,$4,true,'active')", [user, ID[d], school ? ID[school] : null, role]);
    }
    await admin.query("INSERT INTO school_athletic_directors(district_id,school_id,user_id,assigned_by) VALUES ($1,$2,$3,$4)", [ID.d1, ID.s1, uid("ad1"), uid("p1")]);
    T1 = await team(ID.d1, ID.s1, "Basketball", uid("ad1"), uid("supt1"));
    T2 = await team(ID.d1, ID.s2, "Basketball", uid("p2"), uid("supt1"));
    for (const n of ["coachA", "coachB"])
      await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES ($1,$2,$3,$4,'coach',$5)",
        [ID.d1, ID.s1, T1.activity, uid(n), uid("p1")]);
    A = await association("University Interscholastic League", "UIL");
    B = await association("Texas Association of Private and Parochial Schools", "TAPPS");
    C = await association("Pending Association", "PA", "pending");
    for (const assoc of [A, B]) await admin.query("INSERT INTO district_association_links(district_id,association_id,linked_by) VALUES ($1,$2,$3)", [ID.d1, assoc, uid("supt1")]);
    // A past game: S1's team hosts S2's; S1's principal reported the score.
    eventId = (await admin.query(`INSERT INTO school_events(district_id,school_id,activity_id,title,starts_at,ends_at,created_by,event_kind,status)
      VALUES ($1,$2,$3,'Basketball game','2026-01-10T18:00Z','2026-01-10T20:00Z',$4,'sport','published') RETURNING id`, [ID.d1, ID.s1, T1.activity, uid("p1")])).rows[0].id;
    contestId = (await admin.query(`INSERT INTO athletic_contests(district_id,school_id,event_id,host_registration_id,opponent_registration_id,contest_kind,scheduled_by)
      VALUES ($1,$2,$3,$4,$5,'conference',$6) RETURNING id`, [ID.d1, ID.s1, eventId, T1.registration, T2.registration, uid("p1")])).rows[0].id;
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "supt2", "p1", "p2", "t1", "pa", "pu", ...Object.keys(extra)]) {
      s[n] = await login(server.base, district, n, { email_verified: true, email: USERS[n]?.[2] ?? `${n}@${extra[n][1]}.test` });
      assert.equal(s[n].status, 303, n);
    }
    for (const n of ["exec-a", "ath-a", "off-a", "elig-a", "staff-a", "gone-a", "exec-b", "exec-c"]) v[n] = await viewerSession(n);
    await staff(A, "exec-a", "Executive Director", "admin");
    await staff(A, "ath-a", "Director of Athletics", "athletics");
    await staff(A, "off-a", "Administrator of Officials", "officials");
    await staff(A, "elig-a", "Administrator of Eligibility & Compliance", "eligibility");
    await staff(A, "staff-a", "Director of Communications", "staff");
    const gone = await staff(A, "gone-a", "Former Athletics Director", "athletics");
    await admin.query("UPDATE state_association_staff SET status='removed', removed_at=now(), removed_reason='Left the association' WHERE id=$1", [gone]);
    await staff(B, "exec-b", "Executive Director", "admin");
    await staff(C, "exec-c", "Executive Director", "admin");
  });
  after(async () => {
    await server?.stop(); await runtime?.end(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.();
  });

  it("the superintendent sends the member list: names only, signed, and only to a linked association", async () => {
    await err(as("p1")("POST", `${links}/${A}/members`, { associationRef: "test-association" }), 403);
    await err(as("it1")("POST", `${links}/${A}/members`, { associationRef: "test-association" }), 403);
    await err(as("supt1")("POST", `${links}/${A}/members`, { associationRef: "Test Association" }), 400, "invalid_members");
    await err(as("supt1")("POST", `${links}/${A}/members`, { associationRef: "test-association", schools: [] }), 400, "invalid_members");
    await err(as("supt1")("POST", `${links}/${C}/members`, { associationRef: "test-association" }), 404, "link_not_found");
    await err(as("supt2")("POST", `${links}/${A}/members`, { associationRef: "test-association" }), 404, "link_not_found");
    assert.deepEqual(await ok(as("supt1")("POST", `${links}/${A}/members`, { associationRef: "test-association" })), { schools: 2, teams: 2 });
    const link = (await ok(as("supt1")("GET", links))).find(l => l.associationId === A);
    assert.equal(link.membersRef, "test-association");
    assert.ok(link.membersSentAt);
    const stored = (await admin.query("SELECT schools, envelope FROM state_association_members WHERE association_id=$1 AND district_id=$2", [A, ID.d1])).rows[0];
    assert.deepEqual(stored.schools.map(x => [x.schoolRef, x.name, x.sports]), [[ID.s1, "S1", ["Basketball"]], [ID.s2, "S2", ["Basketball"]]]);
    for (const x of stored.schools) {
      assert.deepEqual(Object.keys(x).sort(), ["name", "schoolRef", "sports", "teams"]);
      for (const t of x.teams) assert.deepEqual(Object.keys(t).sort(), ["from", "level", "sport", "teamRef", "to"]);
    }
    assert.equal(stored.schools[0].teams[0].teamRef, T1.registration);
    assert.equal(stored.envelope.kind, "association_members");
    const text = JSON.stringify(stored);
    for (const x of ["Casey Coach", "Robin Other", "Alice A", "Bob B", ID.alice, uid("coachA")]) assert.ok(!text.includes(x), `member list holds no ${x}`);
    // The stored list must be exactly the signed one.
    await assert.rejects(admin.query("UPDATE state_association_members SET schools = schools || '[{\"schoolRef\":\"x\",\"name\":\"X\",\"sports\":[],\"teams\":[],\"students\":[]}]'::jsonb"),
      /association_members_names_only/);
  });

  it("only the athletics and admin groups of an active association read and issue; others get 403 or 404", async () => {
    for (const n of ["off-a", "elig-a", "staff-a"]) {
      await err(read(n), 403, "athletics_group_required");
      await err(issue(n, target()), 403, "athletics_group_required");
    }
    for (const [n, assoc] of [["gone-a", A], ["exec-b", A], ["exec-c", C]]) {
      await err(read(n, assoc), 404, "association_not_found");
      await err(issue(n, target(), assoc), 404, "association_not_found");
    }
    for (const n of ["supt1", "p1", "ad1"]) await err(read(n), 403);
    const r = await ok(read("ath-a"));
    assert.equal(r.associationName, "University Interscholastic League");
    assert.deepEqual(r.members.map(m => m.districtId), [ID.d1]);
    assert.deepEqual(r.sanctions, []);
    assert.deepEqual((await ok(read("exec-b", B))).members, [], "TAPPS has no member list from this district");
  });

  it("refuses targets off the member list, in an unlinked district, and any student field", async () => {
    await err(issue("ath-a", target({ districtId: ID.d2, schoolRef: ID.sd2 })), 404, "target_not_member");
    await err(issue("ath-a", target({ schoolRef: randomUUID() })), 404, "target_not_member");
    await err(issue("ath-a", target({ targetKind: "team", teamRef: randomUUID() })), 404, "target_not_member");
    await err(issue("ath-a", target({ targetKind: "team", schoolRef: ID.s2, teamRef: T1.registration })), 404, "target_not_member");
    await err(issue("exec-b", target(), B), 404, "target_not_member");
    for (const bad of [target({ studentId: ID.alice }), target({ studentName: "Alice A" }), target({ terms: terms({ studentName: "Alice A" }) }),
      target({ terms: terms({ athletes: ["Alice A"] }) }), target({ targetKind: "student", schoolRef: ID.s1 }),
      target({ kind: "coach_suspension" }), target({ targetKind: "coach", teamRef: T1.registration, coachName: "Casey Coach", kind: "warning" }),
      target({ kind: "forfeit", terms: terms({ gameOn: "2026-01-10", gameOpponent: "S2" }) }),
      target({ kind: "fine", terms: terms({ fineAmountCents: 0, fineDueOn: "2099-01-01" }) }), target({ kind: "fine", terms: terms() }),
      target({ kind: "probation", terms: terms({ startsOn: "2026-02-01", endsOn: "2026-01-01" }) }), target({ terms: terms({ summary: "x".repeat(501) }) }),
      target({ terms: terms({ reasonCode: "bad_attitude" }) }), target({ terms: terms({ startsOn: "2026-01-01" }) })]) {
      const r = await issue("ath-a", bad);
      assert.equal(r.status, 400, JSON.stringify(bad));
      assert.match(r.body.error, /^invalid_(sanction|terms)$/);
    }
    // An appeal deadline already past is refused by the definer.
    await err(issue("ath-a", target({ terms: terms({ appealBy: "2020-01-01" }) })), 409, "invalid_terms");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM state_association_sanctions")).rows[0].n, 0);
  });

  it("issues each kind; the district's copy is a signed message and the readers each see their own", async () => {
    warning = (await ok(issue("ath-a", target()), 201)).id;
    probation = (await ok(issue("exec-a", target({ schoolRef: ID.s2, kind: "probation", terms: terms({ startsOn: "2026-02-01", endsOn: "2026-06-01" }) })), 201)).id;
    fine = (await ok(issue("ath-a", target({ kind: "fine", terms: terms({ reasonCode: "administrative", fineAmountCents: 25000, fineDueOn: "2099-02-01" }) })), 201)).id;
    forfeit = (await ok(issue("ath-a", target({ targetKind: "team", teamRef: T1.registration, kind: "forfeit",
      terms: terms({ reasonCode: "ineligible_participant", summary: "An ineligible player took part.", gameOn: "2026-01-10", gameOpponent: "S2" }) })), 201)).id;
    const r = await ok(issue("ath-a", target({ targetKind: "coach", teamRef: T1.registration, coachName: " Casey Coach ", kind: "coach_suspension",
      terms: terms({ reasonCode: "conduct", summary: "Conduct toward an official.", startsOn: "2026-02-01", games: 2 }) })), 201);
    suspension = r.id;
    assert.deepEqual([r.version, r.delivered], [1, true]);

    const supt = await ok(as("supt1")("GET", notices));
    assert.deepEqual(supt.map(n => n.sanctionRef).sort(), [warning, probation, fine, forfeit, suspension].sort());
    const w = supt.find(n => n.sanctionRef === warning);
    assert.deepEqual([w.associationName, w.status, w.version, w.kind, w.targetKind, w.schoolName, w.reasonCode, w.summary, w.appealBy],
      ["University Interscholastic League", "in_force", 1, "warning", "school", "S1", "rule_violation", "Played after the season ended.", "2099-01-31"]);
    assert.deepEqual(w.history.map(h => [h.version, h.change]), [[1, "issued"]]);
    const f = supt.find(n => n.sanctionRef === fine);
    assert.deepEqual([f.fineAmountCents, f.fineDueOn, f.fineStatus], [25000, "2099-02-01", "unpaid"]);
    const c = supt.find(n => n.sanctionRef === suspension);
    assert.deepEqual([c.coachName, c.teamSport, c.teamLevel, c.games, c.startsOn], ["Casey Coach", "Basketball", "varsity", 2, "2026-02-01"]);

    // The school's principal and athletic director: S1's four, never S2's probation.
    for (const n of ["p1", "ad1"])
      assert.deepEqual((await ok(as(n)("GET", notices))).map(x => x.sanctionRef).sort(), [warning, fine, forfeit, suspension].sort(), n);
    assert.deepEqual((await ok(as("p2")("GET", notices))).map(x => x.sanctionRef), [probation]);
    // The coach sees only their own suspension; another coach on the team, a teacher, a parent, a pupil, district IT and another district see nothing.
    assert.deepEqual((await ok(as("coachA")("GET", notices))).map(x => x.sanctionRef), [suspension]);
    for (const n of ["coachB", "t1", "pa", "pu", "it1", "supt2"]) assert.deepEqual(await ok(as(n)("GET", notices)), [], n);
    await err(as("exec-a")("GET", notices), 403);

    // The stored message: known keys only, the signature's hash, no student anywhere.
    const msgs = (await admin.query("SELECT envelope, sha256 FROM athletic_sanction_messages_received WHERE district_id=$1", [ID.d1])).rows;
    assert.equal(msgs.length, 5);
    const allowed = new Set(["format", "kind", "sanctionRef", "associationId", "associationName", "toDistrictId", "version", "change", "note", "sentAt", "targetKind",
      "schoolRef", "schoolName", "teamRef", "teamSport", "teamLevel", "teamFrom", "teamTo", "coachName", "sanctionKind", "reasonCode", "summary", "startsOn", "endsOn",
      "games", "fineAmountCents", "fineDueOn", "fineStatus", "gameOn", "gameOpponent", "gameRef", "appealBy", "signature"]);
    for (const m of msgs) {
      assert.ok(Object.keys(m.envelope).every(k => allowed.has(k)), Object.keys(m.envelope).join());
      assert.equal(m.envelope.signature.sha256, m.sha256);
      assert.equal(m.envelope.signature.alg, "Ed25519");
    }
    const all = JSON.stringify([msgs, (await admin.query("SELECT * FROM state_association_sanctions")).rows, (await admin.query("SELECT * FROM state_association_sanction_versions")).rows]);
    for (const x of ["Alice A", "Bob B", "Carol C", ID.alice, ID.bob]) assert.ok(!all.includes(x), `no ${x}`);
    await assert.rejects(admin.query(`INSERT INTO athletic_sanction_messages_received(district_id,sanction_ref,version,change,envelope,sha256)
      SELECT district_id,sanction_ref,version,change,envelope || '{"studentName":"Alice A"}',sha256 FROM athletic_sanction_messages_received LIMIT 1`), /sanction_message_known_keys/);

    // Notices in the app: the district's readers, never the reason or the summary.
    const n = (await admin.query("SELECT recipient_user_id, body FROM notification_outbox WHERE kind='athletics' AND ref_id=$1", [suspension])).rows;
    assert.deepEqual(n.map(x => x.recipient_user_id).sort(), [uid("supt1"), uid("supt1b"), uid("p1"), uid("ad1"), uid("coachA")].sort());
    assert.ok(n.some(x => x.body === "Your state association sent a notice for you. Open EduOS to read it."));
    assert.ok(n.some(x => x.body === "Your state association sent a notice for S1. Open EduOS to read it."));
    for (const x of n) assert.ok(!/Conduct|official|Casey/.test(x.body), x.body);

    // Audit: ids and codes, never the summary.
    const audit = (await admin.query("SELECT action, detail FROM state_association_audit_events WHERE association_id=$1 AND action LIKE 'sanction_%'", [A])).rows;
    assert.equal(audit.length, 5);
    for (const a of audit) assert.ok(!/Played|ineligible player|Conduct/.test(a.detail), a.detail);
  });

  it("two coaches with the suspended coach's name on the team: neither reads it, the superintendent still does", async () => {
    const coachB = uid("coachB");
    const was = (await admin.query("SELECT display_name FROM users WHERE id=$1", [coachB])).rows[0].display_name;
    await admin.query("UPDATE users SET display_name='Casey Coach' WHERE id=$1", [coachB]);
    try {
      for (const n of ["coachA", "coachB"]) assert.deepEqual(await ok(as(n)("GET", notices)), [], n);
      assert.ok((await ok(as("supt1")("GET", notices))).some(x => x.sanctionRef === suspension));
      assert.equal((await admin.query("SELECT eduos_athletic_sanction_coach($1,$2,'Casey Coach') AS c", [ID.d1, T1.registration])).rows[0].c, null);
    } finally {
      await admin.query("UPDATE users SET display_name=$2 WHERE id=$1", [coachB, was]);
    }
    assert.deepEqual((await ok(as("coachA")("GET", notices))).map(x => x.sanctionRef), [suspension], "one match again");
  });

  it("amends as a new version, rescinds, closes and marks a fine; repeats change nothing; history is append-only", async () => {
    const amend = (who, id, body, assoc) => as(who)("POST", `${base(assoc)}/sanctions/${id}/amend`, body);
    await err(amend("ath-a", probation, { terms: terms({ startsOn: "2026-02-01", endsOn: "2026-08-01" }), reason: "no" }), 400, "reason_required");
    await err(amend("ath-a", probation, { terms: terms({ fineAmountCents: 10 }), reason: "Board decision" }), 400, "invalid_terms");
    await err(amend("elig-a", probation, { terms: terms({ startsOn: "2026-02-01", endsOn: "2026-08-01" }), reason: "Board decision" }), 403);
    await err(amend("exec-b", probation, { terms: terms({ startsOn: "2026-02-01", endsOn: "2026-08-01" }), reason: "Board decision" }, B), 404, "sanction_not_found");
    assert.deepEqual(await ok(amend("exec-a", probation, { terms: terms({ startsOn: "2026-02-01", endsOn: "2026-08-01" }), reason: "Board decision" })),
      { id: probation, version: 2, delivered: true });
    const p = (await ok(as("p2")("GET", notices)))[0];
    assert.deepEqual([p.version, p.endsOn, p.history.map(h => [h.version, h.change, h.note])], [2, "2026-08-01", [[1, "issued", null], [2, "amended", "Board decision"]]]);

    const change = (who, id, path, body, assoc) => as(who)("POST", `${base(assoc)}/sanctions/${id}/${path}`, body);
    await err(change("ath-a", warning, "rescind", {}), 400, "reason_required");
    await err(change("exec-b", warning, "rescind", { reason: "Issued in error" }, B), 404, "sanction_not_found");
    await err(change("staff-a", warning, "rescind", { reason: "Issued in error" }), 403);
    await ok(change("ath-a", warning, "rescind", { reason: "Issued in error" }));
    await err(change("ath-a", warning, "rescind", { reason: "Issued in error" }), 409, "already_rescinded");
    await err(change("ath-a", warning, "close", { reason: "Served" }), 409, "not_in_force");
    await err(amend("ath-a", warning, { terms: terms(), reason: "Too late" }), 409, "not_in_force");
    await err(change("ath-a", probation, "fine", { mark: "paid", reason: "Paid by check" }), 409, "not_a_fine");
    await err(change("ath-a", fine, "fine", { mark: "refunded", reason: "Paid by check" }), 400, "invalid_fine_mark");
    await ok(change("ath-a", fine, "fine", { mark: "paid", reason: "Paid by check 1001" }));
    await err(change("ath-a", fine, "fine", { mark: "waived", reason: "Board waived it" }), 409, "already_marked");
    await ok(change("exec-a", probation, "close", { reason: "Probation served" }));
    await err(change("exec-a", probation, "close", { reason: "Probation served" }), 409, "already_closed");
    const supt = await ok(as("supt1")("GET", notices));
    const by = id => supt.find(n => n.sanctionRef === id);
    assert.deepEqual([by(warning).status, by(probation).status, by(fine).fineStatus], ["rescinded", "closed", "paid"]);
    assert.deepEqual(by(fine).history.map(h => h.change), ["issued", "fine_paid"]);
    const mine = await ok(read("ath-a"));
    assert.deepEqual(mine.sanctions.find(x => x.id === probation).history.map(h => [h.version, h.change]), [[1, "issued"], [2, "amended"], [2, "closed"]]);
    for (const t of ["state_association_sanction_versions", "state_association_sanction_events", "athletic_sanction_messages_received"]) {
      await assert.rejects(admin.query(`UPDATE ${t} SET version = version`), /append-only/, t);
      await assert.rejects(admin.query(`DELETE FROM ${t}`), /append-only/, t);
    }
  });

  it("a forfeit changes the result only through ATH-10's correction with the sanction, verified by the superintendent", async () => {
    const before = (await admin.query("SELECT count(*)::int AS n FROM athletic_contest_results")).rows[0].n;
    assert.equal(before, 0, "issuing the forfeit wrote nothing to ATH-10");
    const reported = await ok(as("p1")("POST", `/api/athletics/contests/${contestId}/results`, { homeScore: 60, awayScore: 52, outcome: "final" }), 201);
    const correct = body => as("ad1")("POST", `/api/athletics/contest-results/${reported.id}/correct`, { homeScore: 0, awayScore: 2, reason: "UIL forfeit", ...body });
    await err(as("p1")("POST", `/api/athletics/contests/${contestId}/results`, { homeScore: 0, awayScore: 2, outcome: "forfeit_by_host", sanctionRef: forfeit }), 400,
      "invalid_contest_result");
    await err(correct({ outcome: "final", sanctionRef: forfeit }), 400, "invalid_contest_result");
    await err(correct({ outcome: "forfeit_by_host", sanctionRef: "not-an-id" }), 400, "invalid_contest_result");
    await err(correct({ outcome: "forfeit_by_host", sanctionRef: randomUUID() }), 404, "contest_sanction_not_found");
    await err(correct({ outcome: "forfeit_by_host", sanctionRef: fine }), 404, "contest_sanction_not_found");
    await err(correct({ outcome: "forfeit_by_opponent", sanctionRef: forfeit }), 400, "contest_sanction_outcome");
    await err(as("t1")("POST", `/api/athletics/contest-results/${reported.id}/correct`, { homeScore: 0, awayScore: 2, outcome: "forfeit_by_host", reason: "x forfeit", sanctionRef: forfeit }), 403);
    const corrected = await ok(correct({ outcome: "forfeit_by_host", sanctionRef: forfeit }), 201);
    assert.deepEqual([corrected.outcome, corrected.sanctionRef, corrected.supersedesId], ["forfeit_by_host", forfeit, reported.id]);
    assert.ok((await admin.query("SELECT 1 FROM audit_events WHERE action='correct' AND resource_id=$1 AND detail=$2", [corrected.id, `sanction=${forfeit}`])).rowCount);
    // The reporter can't verify; the superintendent can.
    await err(as("ad1")("POST", `/api/athletics/contest-results/${corrected.id}/verify`, { verificationEvidence: "UIL letter on file" }), 403);
    await ok(as("supt1")("POST", `/api/athletics/contest-results/${corrected.id}/verify`, { verificationEvidence: "UIL letter on file" }));
    const history = (await admin.query("SELECT id, status, outcome FROM athletic_contest_results WHERE contest_id=$1 ORDER BY reported_at, id", [contestId])).rows;
    assert.deepEqual(history.map(r => [r.status, r.outcome]), [["superseded", "final"], ["verified", "forfeit_by_host"]]);
    const n = (await ok(as("supt1")("GET", notices))).find(x => x.sanctionRef === forfeit);
    assert.deepEqual([n.resultCorrection.status, n.resultCorrection.outcome], ["verified", "forfeit_by_host"]);
    // The runtime role can't write or change the sanction reference itself.
    await assert.rejects(asRole(["superintendent", uid("supt1"), null], "UPDATE athletic_contest_results SET sanction_ref = NULL"), /permission denied/);
  });

  it("unlinking stops delivery and deletes the member list; the district keeps its copy; nothing cascades", async () => {
    await ok(as("supt1")("POST", `${links}/${A}/remove`, { reason: "We left the league" }));
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM state_association_members WHERE association_id=$1", [A])).rows[0].n, 0);
    assert.deepEqual((await ok(read("ath-a"))).members, []);
    await err(issue("ath-a", target()), 404, "target_not_member");
    assert.deepEqual(await ok(as("ath-a")("POST", `${base()}/sanctions/${suspension}/close`, { reason: "Suspension served" })),
      { id: suspension, version: 1, delivered: false });
    const copy = (await ok(as("supt1")("GET", notices))).find(x => x.sanctionRef === suspension);
    assert.equal(copy.status, "in_force", "the change didn't reach the unlinked district");
    assert.equal((await ok(as("supt1")("GET", notices))).length, 5, "the district keeps every copy");
    // No district copy references an association row with a cascade.
    const cascades = (await admin.query(`SELECT conname FROM pg_constraint WHERE confdeltype = 'c'
      AND conrelid IN ('athletic_sanctions_received'::regclass, 'athletic_sanction_messages_received'::regclass)`)).rows;
    assert.deepEqual(cascades, []);
  });

  it("the tables are closed to the runtime role, and the definers can't be bypassed", async () => {
    for (const who of [["superintendent", uid("supt1"), null], ["principal", uid("p1"), ID.s1], ["teacher", uid("coachA"), ID.s1]])
      for (const t of TABLES) await assert.rejects(asRole(who, `SELECT 1 FROM ${t}`), /permission denied/, `${who[0]} ${t}`);
    for (const t of TABLES) await assert.rejects(runtime.query(`SELECT 1 FROM ${t}`), /permission denied/, t);
    for (const fn of ["eduos_state_association_sanction_deliver(uuid,uuid,text,text,jsonb,uuid)", "eduos_state_association_sanction_message(uuid,text,text)",
      "eduos_district_association_member_schools(uuid,text)", "eduos_state_association_require_athletics(uuid,uuid)"])
      assert.equal((await admin.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [db.names.app, fn])).rows[0].ok, false, fn);
    // A forged or altered envelope is refused by the definer itself.
    const viewer = (await admin.query("SELECT id FROM viewer_accounts WHERE email='exec-b@example.test'")).rows[0].id;
    await assert.rejects(runtime.query("SELECT eduos_state_association_sanction_change($1,$2,$3,'rescinded','Forged change',$4)",
      [viewer, B, suspension, { format: "eduos-athletic-challenge-1" }]), /sanction_not_found/);
    const execA = (await admin.query("SELECT id FROM viewer_accounts WHERE email='exec-a@example.test'")).rows[0].id;
    await assert.rejects(runtime.query("SELECT eduos_state_association_sanction_change($1,$2,$3,'closed','Forged change',$4)",
      [execA, A, fine, { format: "eduos-athletic-challenge-1", kind: "association_sanction", sentAt: "now", signature: { sha256: "0".repeat(64) } }]), /message_mismatch/);
    assert.equal((await admin.query("SELECT status FROM state_association_sanctions WHERE id=$1", [fine])).rows[0].status, "in_force");
    // A disabled viewer account can do nothing.
    await admin.query("UPDATE viewer_accounts SET status='disabled' WHERE id=$1", [execA]);
    await err(read("exec-a"), 401);
    assert.equal((await runtime.query("SELECT eduos_state_association_sanctions($1,$2) AS r", [execA, A]).catch(e => e)).message, "association_not_found");
  });
});
