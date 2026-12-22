// ATH-13 appeals, slice 2 (db/373), against real PostgreSQL as the runtime
// role. The sanctioned district's superintendent, or the sanctioned school's
// principal, files an appeal with its grounds by the version's appealBy day and
// may withdraw it; the association's athletics and admin groups set the hearing
// date; only the admin group decides, never the staff member who issued the
// appealed version; a decision changes the sanction only through slice 1's
// amend or rescind path; an amendment closes an open appeal as superseded. Each
// step is a signed message kept on both sides. Negative cases throughout.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/athletic-sanction-appeals.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto, { randomUUID } from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const cookieOf = (res, prefix) => (res.headers.getSetCookie?.() || []).map(c => c.split(";")[0]).find(c => c.startsWith(prefix) && !c.endsWith("="));
const notices = "/api/athletics/association-notices";
const TABLES = ["state_association_sanction_appeals", "state_association_sanction_appeal_events", "athletic_sanction_appeals", "athletic_sanction_appeal_messages"];

describe("ATH-13 sanction appeals (slice 2)", { skip, concurrency: false }, () => {
  let db, district, google, server, admin, runtime, env;
  let A, B, T1, warning, probation, suspension, late, issuedByExec, fine, gone;
  const s = {}, v = {}, appeals = {};
  const extra = {
    ad1: [randomUUID(), "d1", "s1", "teacher", "Avery Director"], coachA: [randomUUID(), "d1", "s1", "teacher", "Casey Coach"],
    coachB: [randomUUID(), "d1", "s1", "teacher", "Robin Other"], it1: [randomUUID(), "d1", null, "it_admin", "District IT"],
  };
  const uid = n => extra[n]?.[0] ?? USERS[n][0];
  const as = who => client(server.base, s[who] || v[who]);
  const ok = async (p, code = 200) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = async (p, code, error) => { const r = await p; assert.equal(r.status, code, JSON.stringify(r.body)); if (error) assert.equal(r.body.error, error); };
  const base = assoc => `/api/viewer/associations/${assoc ?? A}`;
  const terms = (more = {}) => ({ reasonCode: "rule_violation", summary: "Played after the season ended.", appealBy: "2099-01-31", ...more });
  const issue = async (who, body) => (await ok(as(who)("POST", `${base()}/sanctions`,
    { districtId: ID.d1, targetKind: "school", schoolRef: ID.s1, kind: "warning", terms: terms(), ...body }), 201)).id;
  const file = (who, sanction, grounds = "The player was eligible on the game day; the transcript arrived late.") =>
    as(who)("POST", `${notices}/${sanction}/appeal`, { grounds });
  const withdraw = (who, sanction, body) => as(who)("POST", `${notices}/${sanction}/appeal/withdraw`, body);
  const hearing = (who, appeal, hearingOn, assoc) => as(who)("POST", `${base(assoc)}/appeals/${appeal}/hearing`, { hearingOn });
  const decide = (who, appeal, body, assoc) => as(who)("POST", `${base(assoc)}/appeals/${appeal}/decide`, body);
  const notice = async (who, sanction) => (await ok(as(who)("GET", notices))).find(n => n.sanctionRef === sanction);
  const theirs = async (who, sanction) => (await ok(as(who)("GET", `${base()}/sanctions`))).sanctions.find(x => x.id === sanction);
  const viewerId = async sub => (await admin.query("SELECT id FROM viewer_accounts WHERE email=$1", [`${sub}@example.test`])).rows[0].id;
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
    return (await admin.query(`INSERT INTO state_association_staff(association_id,title_id,display_name,invite_email,viewer_id,status,accepted_at)
      VALUES ($1,$2,$3,$4,$5,'active',now()) RETURNING id`, [assoc, t, sub, `${sub}@example.test`, await viewerId(sub)])).rows[0].id;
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
    await team(ID.d1, ID.s2, "Basketball", uid("p2"), uid("supt1"));
    for (const n of ["coachA", "coachB"])
      await admin.query("INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES ($1,$2,$3,$4,'coach',$5)",
        [ID.d1, ID.s1, T1.activity, uid(n), uid("p1")]);
    A = await association("University Interscholastic League", "UIL");
    B = await association("Texas Association of Private and Parochial Schools", "TAPPS");
    for (const assoc of [A, B]) await admin.query("INSERT INTO district_association_links(district_id,association_id,linked_by) VALUES ($1,$2,$3)", [ID.d1, assoc, uid("supt1")]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "supt2", "p1", "p2", "t1", "pa", "pu", "vp1", ...Object.keys(extra)]) {
      s[n] = await login(server.base, district, n, { email_verified: true, email: USERS[n]?.[2] ?? `${n}@${extra[n][1]}.test` });
      assert.equal(s[n].status, 303, n);
    }
    for (const n of ["exec-a", "exec2-a", "ath-a", "off-a", "elig-a", "staff-a", "exec-b"]) v[n] = await viewerSession(n);
    await staff(A, "exec-a", "Executive Director", "admin");
    await staff(A, "exec2-a", "Deputy Director", "admin");
    await staff(A, "ath-a", "Director of Athletics", "athletics");
    await staff(A, "off-a", "Administrator of Officials", "officials");
    await staff(A, "elig-a", "Administrator of Eligibility & Compliance", "eligibility");
    await staff(A, "staff-a", "Director of Communications", "staff");
    await staff(B, "exec-b", "Executive Director", "admin");
    await ok(as("supt1")("POST", `/api/district/association-links/${A}/members`, { associationRef: "test-association" }));
    warning = await issue("ath-a", {});
    probation = await issue("ath-a", { schoolRef: ID.s2, kind: "probation", terms: terms({ startsOn: "2026-02-01", endsOn: "2099-06-01" }) });
    suspension = await issue("ath-a", { targetKind: "coach", teamRef: T1.registration, coachName: "Casey Coach", kind: "coach_suspension",
      terms: terms({ reasonCode: "conduct", summary: "Conduct toward an official.", startsOn: "2026-02-01", games: 2 }) });
    late = await issue("ath-a", { terms: terms({ summary: "Late roster forms." }) });
    issuedByExec = await issue("exec-a", { terms: terms({ summary: "Unsporting conduct by the crowd." }) });
    fine = await issue("ath-a", { kind: "fine", terms: terms({ reasonCode: "administrative", fineAmountCents: 25000, fineDueOn: "2099-02-01" }) });
    gone = await issue("ath-a", { terms: terms({ summary: "Missed the rules clinic." }) });
  });
  after(async () => {
    await server?.stop(); await runtime?.end(); await admin?.end(); await Promise.all([district, google].map(i => i?.close())); await db?.drop?.();
  });

  it("only the superintendent or the sanctioned school's principal files, with grounds; nobody else, and no other district", async () => {
    for (const n of ["t1", "pa", "pu", "vp1", "coachA", "ad1", "it1"]) await err(file(n, warning), 403, "appeal_filer_required");
    await err(as("exec-a")("POST", `${notices}/${warning}/appeal`, { grounds: "Filed by the association itself." }), 403);
    await err(file("p2", warning), 404, "sanction_not_found");
    await err(file("supt2", warning), 404, "sanction_not_found");
    await err(file("supt1", randomUUID()), 404, "sanction_not_found");
    for (const bad of [{ grounds: "no" }, { grounds: "x".repeat(2001) }, { grounds: "Fine grounds here.", studentName: "Alice A" }, {}, { grounds: "Tab\there" }])
      await err(as("supt1")("POST", `${notices}/${warning}/appeal`, bad), 400, "invalid_appeal");
    // The reader's view says who may file: the superintendent and the school's principal, nobody else.
    for (const [n, can] of [["supt1", true], ["p1", true], ["ad1", false]]) assert.equal((await notice(n, warning)).canAppeal, can, n);
    assert.equal((await notice("coachA", suspension)).canAppeal, false, "the coach reads, the district files for them");
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM state_association_sanction_appeals")).rows[0].n, 0);
  });

  it("files once per version; both sides keep the signed message and the grounds; each reader sees their own", async () => {
    const r = await ok(file("supt1", warning), 201);
    assert.deepEqual(r.version, 1);
    appeals.warning = r.appealRef;
    await err(file("supt1", warning), 409, "already_appealed");
    await err(file("p1", warning), 409, "already_appealed");
    appeals.suspension = (await ok(file("p1", suspension, "The official's report names another coach."), 201)).appealRef;
    appeals.probation = (await ok(file("p2", probation, "The season dates in the letter are wrong."), 201)).appealRef;

    const n = await notice("supt1", warning);
    assert.equal(n.canAppeal, false);
    assert.equal(n.canWithdraw, true);
    assert.deepEqual(n.appeals.map(a => [a.appealRef, a.version, a.status, a.grounds, a.hearingOn, a.decision]),
      [[appeals.warning, 1, "open", "The player was eligible on the game day; the transcript arrived late.", null, null]]);
    assert.deepEqual(n.appeals[0].history.map(h => [h.direction, h.change]), [["sent", "filed"]]);
    // The athletic director reads the status only; the coach their own suspension's appeal; nobody else.
    const adView = await notice("ad1", warning);
    assert.deepEqual([adView.appeals[0].status, adView.canAppeal, adView.canWithdraw], ["open", false, false]);
    const coachView = await ok(as("coachA")("GET", notices));
    assert.deepEqual(coachView.map(x => [x.sanctionRef, x.appeals.map(a => a.status)]), [[suspension, ["open"]]]);
    for (const who of ["coachB", "t1", "pa", "pu", "it1", "supt2"]) assert.deepEqual(await ok(as(who)("GET", notices)), [], who);
    assert.deepEqual((await ok(as("p2")("GET", notices))).map(x => x.sanctionRef), [probation]);

    // The association's copy: the grounds, open, no hearing yet; athletics and admin read it; another association can't.
    const t = await theirs("ath-a", warning);
    assert.deepEqual(t.appeals.map(a => [a.id, a.districtId, a.version, a.status, a.grounds, a.delivering, a.canDecide]),
      [[appeals.warning, ID.d1, 1, "open", "The player was eligible on the game day; the transcript arrived late.", true, false]]);
    assert.equal((await theirs("exec-a", warning)).appeals[0].canDecide, true, "an admin who didn't issue it decides");
    assert.deepEqual(t.appeals[0].history.map(h => [h.change, h.delivered]), [["filed", true]]);
    for (const n2 of ["off-a", "elig-a", "staff-a"]) await err(as(n2)("GET", `${base()}/sanctions`), 403, "athletics_group_required");
    await err(as("exec-b")("GET", `${base()}/sanctions`), 404, "association_not_found");
    assert.deepEqual((await ok(as("exec-b")("GET", `${base(B)}/sanctions`))).sanctions, []);

    // Stored shapes: the signed message's keys only, its hash, no student; the audit holds ids, never the grounds.
    const msgs = (await admin.query("SELECT envelope, sha256 FROM athletic_sanction_appeal_messages")).rows;
    assert.equal(msgs.length, 3);
    for (const m of msgs) {
      assert.deepEqual(Object.keys(m.envelope).sort(), ["appealRef", "associationId", "change", "format", "fromDistrictId", "grounds", "kind", "sanctionRef",
        "sentAt", "signature", "version"]);
      assert.deepEqual([m.envelope.kind, m.envelope.signature.alg, m.envelope.signature.sha256], ["association_appeal", "Ed25519", m.sha256]);
    }
    const all = JSON.stringify([msgs, (await admin.query("SELECT * FROM state_association_sanction_appeals")).rows]);
    for (const x of ["Alice A", "Bob B", ID.alice, ID.bob]) assert.ok(!all.includes(x), `no ${x}`);
    await assert.rejects(admin.query(`INSERT INTO athletic_sanction_appeal_messages(district_id,sanction_ref,appeal_ref,direction,change,envelope,sha256)
      SELECT district_id,sanction_ref,appeal_ref,direction,change,envelope || '{"studentName":"Alice A"}',sha256 FROM athletic_sanction_appeal_messages LIMIT 1`),
    /appeal_message_known_keys/);
    const assocAudit = (await admin.query("SELECT detail FROM state_association_audit_events WHERE action = 'appeal_filed'")).rows;
    assert.equal(assocAudit.length, 3);
    const districtAudit = (await admin.query("SELECT detail FROM audit_events WHERE action = 'association_appeal_filed'")).rows;
    assert.equal(districtAudit.length, 3);
    for (const a of [...assocAudit, ...districtAudit]) assert.ok(!/eligible|official|season/.test(a.detail), a.detail);
  });

  it("refuses a late appeal and an appeal on a rescinded sanction", async () => {
    await admin.query("UPDATE athletic_sanctions_received SET latest = jsonb_set(latest, '{appealBy}', '\"2020-01-01\"') WHERE sanction_ref = $1", [late]);
    assert.equal((await notice("supt1", late)).canAppeal, false);
    await err(file("supt1", late), 409, "appeal_deadline_passed");
    await err(file("p1", late), 409, "appeal_deadline_passed");
    const rescinded = await issue("ath-a", { terms: terms({ summary: "Issued in error later." }) });
    await ok(as("ath-a")("POST", `${base()}/sanctions/${rescinded}/rescind`, { reason: "Issued in error" }));
    await err(file("supt1", rescinded), 409, "not_in_force");
  });

  it("the filer withdraws an open appeal with a reason; it can't be withdrawn twice or filed again on that version", async () => {
    await err(withdraw("p1", suspension, {}), 400, "reason_required");
    await err(withdraw("t1", suspension, { reason: "We accept it" }), 403, "appeal_filer_required");
    await err(withdraw("coachA", suspension, { reason: "We accept it" }), 403, "appeal_filer_required");
    await err(withdraw("p2", suspension, { reason: "We accept it" }), 404, "sanction_not_found");
    assert.deepEqual(await ok(withdraw("p1", suspension, { reason: "The coach accepts the suspension" })), { appealRef: appeals.suspension, status: "withdrawn" });
    await err(withdraw("p1", suspension, { reason: "The coach accepts the suspension" }), 409, "appeal_not_open");
    await err(file("supt1", suspension), 409, "already_appealed");
    const d = (await notice("coachA", suspension)).appeals[0];
    assert.deepEqual([d.status, d.history.map(h => [h.direction, h.change, h.note])],
      ["withdrawn", [["sent", "filed", null], ["sent", "withdrawn", "The coach accepts the suspension"]]]);
    const t = (await theirs("ath-a", suspension)).appeals[0];
    assert.deepEqual([t.status, t.canDecide, t.history.map(h => [h.change, h.note])],
      ["withdrawn", false, [["filed", null], ["withdrawn", "The coach accepts the suspension"]]]);
    // Nothing can be decided or heard on a withdrawn appeal.
    await err(hearing("ath-a", appeals.suspension, "2099-03-01"), 409, "appeal_not_open");
    await err(decide("exec-a", appeals.suspension, { decision: "upheld", reason: "Withdrawn anyway" }), 409, "appeal_not_open");
  });

  it("the athletics and admin groups set and move the hearing date; it reaches the district; no other group can", async () => {
    for (const n of ["off-a", "elig-a", "staff-a"]) await err(hearing(n, appeals.warning, "2099-03-01"), 403, "athletics_group_required");
    await err(hearing("exec-b", appeals.warning, "2099-03-01", B), 404, "appeal_not_found");
    await err(hearing("exec-b", appeals.warning, "2099-03-01"), 404, "association_not_found");
    await err(hearing("ath-a", appeals.warning, "03/01/2099"), 400, "invalid_hearing");
    await err(hearing("ath-a", appeals.warning, "2020-03-01"), 409, "invalid_hearing");
    await err(hearing("ath-a", randomUUID(), "2099-03-01"), 404, "appeal_not_found");
    assert.deepEqual(await ok(hearing("ath-a", appeals.warning, "2099-03-01")), { id: appeals.warning, hearingOn: "2099-03-01", delivered: true });
    await err(hearing("ath-a", appeals.warning, "2099-03-01"), 409, "already_set");
    await ok(hearing("exec-a", appeals.warning, "2099-03-08"));
    const d = (await notice("supt1", warning)).appeals[0];
    assert.deepEqual([d.hearingOn, d.history.map(h => [h.direction, h.change, h.hearingOn])],
      ["2099-03-08", [["sent", "filed", null], ["received", "hearing_set", "2099-03-01"], ["received", "hearing_set", "2099-03-08"]]]);
    assert.equal((await notice("ad1", warning)).appeals[0].hearingOn, "2099-03-08", "the athletic director reads the hearing date");
    // The district's readers are told in the app, with no grounds and no reason.
    const n = (await admin.query("SELECT recipient_user_id, body FROM notification_outbox WHERE kind='athletics' AND ref_id=$1", [warning])).rows;
    assert.ok(n.length > 0);
    for (const x of n) assert.equal(x.body, "Your state association sent a notice for S1. Open EduOS to read it.");
  });

  it("only the admin group decides, never the version's issuer, in the API and in the database", async () => {
    await err(decide("ath-a", appeals.warning, { decision: "upheld", reason: "The rule is clear" }), 403, "admin_group_required");
    for (const n of ["off-a", "elig-a", "staff-a"]) await err(decide(n, appeals.warning, { decision: "upheld", reason: "The rule is clear" }), 403, "athletics_group_required");
    await err(decide("exec-b", appeals.warning, { decision: "upheld", reason: "The rule is clear" }), 404, "association_not_found");
    for (const bad of [{ decision: "changed", reason: "The rule is clear" }, { decision: "upheld" }, { decision: "reduced", reason: "Shorter" },
      { decision: "upheld", reason: "The rule is clear", terms: terms() }, { decision: "upheld", reason: "The rule is clear", studentName: "Alice A" }]) {
      const r = await decide("exec-a", appeals.warning, bad);
      assert.equal(r.status, 400, JSON.stringify(bad));
    }
    // The admin who issued a version can't decide its appeal, even as admin.
    appeals.issuedByExec = (await ok(file("supt1", issuedByExec), 201)).appealRef;
    assert.deepEqual([(await theirs("exec-a", issuedByExec)).appeals[0].canDecide, (await theirs("exec-a", issuedByExec)).appeals[0].issuedByYou], [false, true]);
    await err(decide("exec-a", appeals.issuedByExec, { decision: "overturned", reason: "I made a mistake" }), 403, "issuer_cannot_decide");
    // The definers refuse the same calls when the route is skipped.
    const [execA, athA] = [await viewerId("exec-a"), await viewerId("ath-a")];
    const forged = { format: "eduos-athletic-challenge-1", kind: "association_appeal_update", sentAt: "now", signature: { sha256: "0".repeat(64) } };
    for (const [viewer, appeal, why] of [[execA, appeals.issuedByExec, /issuer_cannot_decide/], [athA, appeals.warning, /admin_group_required/],
      [execA, appeals.warning, /message_mismatch/]])
      await assert.rejects(runtime.query("SELECT eduos_state_association_appeal_decide($1,$2,$3,'upheld','The rule is clear',NULL,$4,NULL)",
        [viewer, A, appeal, forged]), why);
    assert.equal((await admin.query("SELECT status FROM state_association_sanction_appeals WHERE id=$1", [appeals.warning])).rows[0].status, "open");
    // Another admin decides it: upheld changes nothing about the sanction.
    assert.deepEqual(await ok(decide("exec2-a", appeals.issuedByExec, { decision: "upheld", reason: "The conduct report stands" })),
      { id: appeals.issuedByExec, decision: "upheld", delivered: true });
    await err(decide("exec2-a", appeals.issuedByExec, { decision: "overturned", reason: "Second thoughts" }), 409, "already_decided");
    const d = await notice("supt1", issuedByExec);
    assert.deepEqual([d.status, d.version, d.history.map(h => h.change)], ["in_force", 1, ["issued"]]);
    assert.deepEqual([d.appeals[0].status, d.appeals[0].decision, d.appeals[0].history.at(-1).note], ["decided", "upheld", "The conduct report stands"]);
  });

  it("overturned rescinds and reduced amends, each through slice 1's path; both sides keep the history in order", async () => {
    await ok(decide("exec-a", appeals.warning, { decision: "overturned", reason: "The transcript shows eligibility" }));
    const w = await notice("supt1", warning);
    assert.deepEqual([w.status, w.version, w.history.map(h => [h.version, h.change, h.note])],
      ["rescinded", 1, [[1, "issued", null], [1, "rescinded", "The transcript shows eligibility"]]]);
    assert.deepEqual(w.appeals[0].history.map(h => [h.direction, h.change, h.decision]),
      [["sent", "filed", null], ["received", "hearing_set", null], ["received", "hearing_set", null], ["received", "decided", "overturned"]]);
    const tw = await theirs("ath-a", warning);
    assert.deepEqual([tw.status, tw.history.map(h => h.change), tw.appeals[0].history.map(h => h.change)],
      ["rescinded", ["issued", "rescinded"], ["filed", "hearing_set", "hearing_set", "decided"]]);

    await err(decide("exec-a", appeals.probation, { decision: "reduced", reason: "Shorter probation", terms: terms({ fineAmountCents: 100, fineDueOn: "2099-01-01" }) }),
      400, "invalid_terms");
    assert.deepEqual(await ok(decide("exec-a", appeals.probation, { decision: "reduced", reason: "Probation shortened on appeal",
      terms: terms({ startsOn: "2026-02-01", endsOn: "2099-03-01" }) })), { id: appeals.probation, decision: "reduced", delivered: true });
    const p = await notice("p2", probation);
    assert.deepEqual([p.status, p.version, p.endsOn, p.history.map(h => [h.version, h.change])],
      ["in_force", 2, "2099-03-01", [[1, "issued"], [2, "amended"]]]);
    assert.deepEqual([p.appeals[0].version, p.appeals[0].status, p.appeals[0].decision], [1, "decided", "reduced"]);
    assert.equal(p.canAppeal, true, "the district may appeal the new version");
    // Slice 1's audit trail carries the change; the version 2 issuer is the deciding admin.
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM state_association_audit_events WHERE action='sanction_amended' AND detail LIKE $1",
      [`sanction=${probation};%`])).rows[0].n, 1);
    assert.equal((await admin.query("SELECT s.display_name FROM state_association_sanction_versions v JOIN state_association_staff s ON s.id = v.issued_by WHERE v.sanction_id=$1 AND v.version=2",
      [probation])).rows[0].display_name, "exec-a");
  });

  it("an amendment closes an open appeal as superseded; the district can appeal the new version", async () => {
    appeals.fine = (await ok(file("p1", fine, "The fine is twice the amount in the handbook."), 201)).appealRef;
    await ok(hearing("ath-a", appeals.fine, "2099-04-01"));
    assert.deepEqual(await ok(as("ath-a")("POST", `${base()}/sanctions/${fine}/amend`,
      { terms: terms({ reasonCode: "administrative", fineAmountCents: 12500, fineDueOn: "2099-02-01" }), reason: "Fine corrected to the handbook amount" })),
    { id: fine, version: 2, delivered: true, appealSuperseded: appeals.fine });
    const f = await notice("supt1", fine);
    assert.deepEqual([f.version, f.fineAmountCents, f.canAppeal], [2, 12500, true]);
    assert.deepEqual([f.appeals[0].status, f.appeals[0].hearingOn, f.appeals[0].history.map(h => h.change)],
      ["superseded", "2099-04-01", ["filed", "hearing_set", "superseded"]]);
    assert.equal((await theirs("exec-a", fine)).appeals[0].status, "superseded");
    await err(decide("exec-a", appeals.fine, { decision: "upheld", reason: "Too late" }), 409, "appeal_not_open");
    await err(withdraw("p1", fine, { reason: "Nothing to withdraw" }), 409, "appeal_not_open");
    const second = await ok(file("p1", fine, "The new amount is still above the handbook."), 201);
    assert.equal(second.version, 2);
    assert.deepEqual((await notice("supt1", fine)).appeals.map(a => [a.version, a.status]), [[1, "superseded"], [2, "open"]]);
    // An amendment that ignores the open appeal is refused, so it can't be closed without its signed message.
    const athA = await viewerId("ath-a");
    await assert.rejects(runtime.query("SELECT eduos_state_association_sanction_amend($1,$2,$3,$4,'Forged',$5,NULL)",
      [athA, A, fine, terms({ fineAmountCents: 100, fineDueOn: "2099-02-01" }), { format: "eduos-athletic-challenge-1" }]), /appeal_changed/);
  });

  it("after the district unlinks: it can't file or withdraw, the association still records the outcome, and the copy stays", async () => {
    appeals.gone = (await ok(file("supt1", gone), 201)).appealRef;
    await ok(as("supt1")("POST", `/api/district/association-links/${A}/remove`, { reason: "We left the league" }));
    await err(withdraw("supt1", gone, { reason: "We left anyway" }), 404, "link_not_found");
    await err(file("supt1", late), 404, "link_not_found");
    const t = (await theirs("exec-a", gone)).appeals[0];
    assert.equal(t.delivering, false, "the association sees that the district unlinked");
    assert.deepEqual(await ok(decide("exec-a", appeals.gone, { decision: "overturned", reason: "Decided after the district left" })),
      { id: appeals.gone, decision: "overturned", delivered: false });
    const d = await notice("supt1", gone);
    assert.deepEqual([d.status, d.appeals[0].status, d.canAppeal], ["in_force", "open", false], "nothing reached the unlinked district");
    assert.deepEqual((await theirs("exec-a", gone)).appeals[0].history.map(h => [h.change, h.delivered]), [["filed", true], ["decided", false]]);
    const cascades = (await admin.query(`SELECT conname FROM pg_constraint WHERE confdeltype = 'c'
      AND conrelid IN ('athletic_sanction_appeals'::regclass, 'athletic_sanction_appeal_messages'::regclass)`)).rows;
    assert.deepEqual(cascades, []);
  });

  it("the tables are closed to the runtime role, the history is append-only, and the definers can't be bypassed", async () => {
    for (const who of [["superintendent", uid("supt1"), null], ["principal", uid("p1"), ID.s1], ["teacher", uid("coachA"), ID.s1]])
      for (const t of TABLES) await assert.rejects(asRole(who, `SELECT 1 FROM ${t}`), /permission denied/, `${who[0]} ${t}`);
    for (const fn of ["eduos_athletic_sanction_appeal_send(uuid,text,text,jsonb)", "eduos_state_association_appeal_deliver(uuid,uuid,text,text,jsonb,uuid)",
      "eduos_athletic_sanction_appeal_target(uuid)", "eduos_athletic_sanction_appeal_filer(uuid)", "eduos_state_association_appeal_message(uuid,text,text)",
      "eduos_athletic_sanction_appeal_message(uuid,uuid,text,text)"])
      assert.equal((await admin.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [db.names.app, fn])).rows[0].ok, false, fn);
    for (const t of ["state_association_sanction_appeal_events", "athletic_sanction_appeal_messages"]) {
      await assert.rejects(admin.query(`UPDATE ${t} SET change = change`), /append-only/, t);
      await assert.rejects(admin.query(`DELETE FROM ${t}`), /append-only/, t);
    }
    // Filing straight through the definer: a teacher or the coach is refused; a forged message is refused.
    for (const who of [["teacher", uid("coachA"), ID.s1], ["teacher", uid("t1"), ID.s1], ["parent", uid("pa"), ID.s1]])
      await assert.rejects(asRole(who, "SELECT eduos_athletic_sanction_appeal_file($1,$2,'Grounds here.',$3)", [randomUUID(), probation, {}]), /appeal_filer_required/);
    // A principal role claimed in context without the membership is refused.
    await assert.rejects(asRole(["principal", uid("t1"), ID.s1], "SELECT eduos_athletic_sanction_appeal_file($1,$2,'Grounds here.',$3)", [randomUUID(), issuedByExec, {}]),
      /sanction_not_found/);
  });
});
