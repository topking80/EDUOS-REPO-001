// db/201: pick-up follows the family's standing with the school, against real
// PostgreSQL as the runtime role.
//  - a guardian whose link the school ended can't collect the child, and
//    ending the link cancels their passes;
//  - a custody restriction blocks that guardian's pass (the office is
//    alerted), makes every other release for the learner a custody order to
//    acknowledge, and takes the child off the restricted parent's pick-up
//    page and notifications;
//  - an invitation never quietly restores a link the school ended;
//  - a parent issues passes only for their own guardian row or an authorized
//    adult, and a new pass retires every earlier one, whoever issued it.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("pick-up follows the family's standing", { skip }, () => {
  let db, idp, server, admin; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = r => r.body?.error;
  const myRow = async who => (ok(await as(who)("GET", "/api/pickup/family")).children.find(k => k.id === ID.alice)?.adults || []).find(x => x.is_me);
  const pass = async (who, adultId) => ok(await as(who)("POST", "/api/pickup/tags", { adultId }), 201).code;
  const verify = async code => ok(await as("t1")("POST", "/api/pickup/verify", { code }));
  const pickupNotes = async (user, since) => (await admin.query(
    "SELECT title FROM notification_outbox WHERE recipient_user_id=$1 AND kind='pickup' AND created_at>=$2", [user, since])).rows.map(r => r.title);

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    // Teacher Parent signs in as Alice's second parent here.
    await admin.query("UPDATE memberships SET is_default = (role = 'parent') WHERE user_id=$1", [USERS.tp[0]]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["p1", "t1", "pa", "tp"]) s[n] = await login(server.base, idp, n, { email_verified: true, email: USERS[n][2] });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  let grandma;
  it("a parent issues their own pass and one for an authorized adult, never the other guardian's; a new pass retires every earlier one", async () => {
    const mine = await myRow("pa"), theirs = await myRow("tp");
    assert.ok(mine && theirs && mine.id !== theirs.id);
    assert.equal((await verify(await pass("pa", mine.id))).students[0].eligible, true);
    assert.equal(err(await as("pa")("POST", "/api/pickup/tags", { adultId: theirs.id })), "another_guardians_pass");
    const added = ok(await as("pa")("POST", "/api/pickup/adults", { studentId: ID.alice, fullName: "Grandma Gee", relationship: "Grandmother" }), 201);
    ok(await as("p1")("POST", `/api/pickup/adults/${added.id}/decision`, { decision: "approve" }));
    grandma = added.id;
    const first = await pass("pa", grandma);
    const second = await pass("tp", grandma);
    assert.equal((await verify(first)).students[0].reason, "pass_revoked", "the other parent's new pass retired the first one");
    assert.equal((await verify(second)).students[0].eligible, true);
  });

  it("a custody restriction blocks that guardian at the curb, alerts the office, and puts every other release behind an acknowledgement", async () => {
    const code = await pass("pa", (await myRow("pa")).id);
    const since = new Date();
    ok(await as("p1")("POST", `/api/students/${ID.alice}/custody-restrictions`, { userId: USERS.pa[0], kind: "court_order", basis: "Court order on file, case 2026-114" }), 201);
    const v = await verify(code);
    assert.deepEqual([v.students[0].eligible, v.students[0].reason, v.blocked], [false, "do_not_release", true]);
    assert.ok((await pickupNotes(USERS.p1[0], since)).some(t => t.startsWith("Pick-up blocked")), "the office is alerted");
    assert.equal(err(await as("t1")("POST", "/api/pickup/release", { code, studentIds: [ID.alice], idChecked: true })), "release_blocked");
    // The restricted parent loses the child's pick-up page and can't issue passes or ask for an early dismissal.
    assert.deepEqual(ok(await as("pa")("GET", "/api/pickup/family")).children.map(k => k.id), []);
    assert.equal((await as("pa")("POST", "/api/pickup/tags", { adultId: grandma })).status, 404);
    // Another approved adult: eligible, but staff must acknowledge the custody order; the detail never shows the basis.
    const other = await verify(await pass("tp", (await myRow("tp")).id));
    assert.deepEqual([other.students[0].eligible, other.students[0].custodyOrder], [true, true]);
    assert.ok(!JSON.stringify(other).includes("2026-114"));
    const tpCode = await pass("tp", (await myRow("tp")).id);
    assert.equal(err(await as("t1")("POST", "/api/pickup/release", { code: tpCode, studentIds: [ID.alice], idChecked: true })), "custody_order_acknowledgement_required");
    const rel = await as("t1")("POST", "/api/pickup/release", { code: tpCode, studentIds: [ID.alice], idChecked: true, custodyAcknowledged: true });
    assert.equal(rel.status, 201, JSON.stringify(rel.body));
    assert.deepEqual(await pickupNotes(USERS.pa[0], since), [], "the restricted parent isn't told who collected the child");
    assert.ok((await pickupNotes(USERS.tp[0], since)).some(t => t.includes("was picked up")));
    await admin.query("UPDATE student_custody_restrictions SET lifted_at=now(), lifted_by=$1, lift_note='Order ended, test' WHERE student_id=$2", [USERS.p1[0], ID.alice]);
    assert.equal((await verify(await pass("pa", (await myRow("pa")).id))).students[0].eligible, true, "lifting it restores the pass");
  });

  it("ending a guardian link cancels their passes and the curb refuses them; an invitation never brings the link back", async () => {
    const before = await pass("pa", (await myRow("pa")).id);
    const invite = await as("p1")("POST", "/api/guardian-invitations", { studentId: ID.alice, email: USERS.pa[2], relationship: "guardian" });
    assert.equal(invite.status, 201, JSON.stringify(invite.body));
    const dis = ok(await as("p1")("POST", `/api/students/${ID.alice}/guardians/${USERS.pa[0]}/disable`, { reason: "Court order on file" }));
    assert.ok(dis.passesCancelled >= 1);
    assert.equal((await verify(before)).students[0].reason, "pass_revoked");
    // Even a pass the cancel missed is refused: the lookup checks the link.
    await admin.query("UPDATE pickup_tags SET revoked_at=NULL WHERE code_hash=(SELECT code_hash FROM pickup_tags ORDER BY issued_at DESC LIMIT 1) AND adult_id=(SELECT id FROM pickup_adults WHERE user_id=$1 AND kind='guardian' AND student_id=$2 AND status='approved')", [USERS.pa[0], ID.alice]);
    assert.equal((await verify(before)).students[0].reason, "guardian_link_ended");
    // An invitation sent before the link ended, and one sent after, are both refused.
    const token = decodeURIComponent(invite.body.invitationUrl.split("=")[1]);
    assert.equal(err(await as("pa")("POST", "/api/guardian-invitations/accept", { token })), "guardian_link_disabled");
    assert.equal(err(await as("p1")("POST", "/api/guardian-invitations", { studentId: ID.alice, email: USERS.pa[2], relationship: "parent" })), "guardian_link_disabled");
    const link = (await admin.query("SELECT status, disabled_reason FROM student_user_links WHERE user_id=$1 AND student_id=$2", [USERS.pa[0], ID.alice])).rows;
    assert.deepEqual(link, [{ status: "disabled", disabled_reason: "Court order on file" }]);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM student_user_links WHERE user_id=$1 AND student_id=$2 AND status='active'", [USERS.pa[0], ID.alice])).rows[0].n, 0);
    // The guardians page restores it, with a reason; then a new pass works.
    ok(await as("p1")("POST", `/api/students/${ID.alice}/guardians/${USERS.pa[0]}/enable`, { reason: "Order lifted by the court" }));
    assert.equal((await verify(await pass("pa", (await myRow("pa")).id))).students[0].eligible, true);
  });

  it("IMP-09: adults a guardian added go back for school review when the guardian loses standing", async () => {
    const statusOf = async id => (await admin.query("SELECT status, decision_note FROM pickup_adults WHERE id=$1", [id])).rows[0];
    const vic = ok(await as("pa")("POST", "/api/pickup/adults", { studentId: ID.alice, fullName: "Uncle Vic", relationship: "Uncle" }), 201).id;
    ok(await as("p1")("POST", `/api/pickup/adults/${vic}/decision`, { decision: "approve" }));
    const vicPass = await pass("pa", vic);
    assert.equal((await verify(vicPass)).students[0].eligible, true);
    // The guardian who added him loses their link: he goes back for review, and his pass stops.
    ok(await as("p1")("POST", `/api/students/${ID.alice}/guardians/${USERS.pa[0]}/disable`, { reason: "Court order on file" }));
    assert.deepEqual(Object.values(await statusOf(vic)).map(String), ["pending", "Back for school review: the guardian who added this adult no longer has access."]);
    assert.equal((await verify(vicPass)).students[0].reason, "pass_revoked");
    assert.ok(ok(await as("p1")("GET", "/api/pickup/admin")).pendingAdults.some(x => x.id === vic), "the school sees him to review");
    // Grandma, added by the same guardian earlier, went back too; adults the other guardian added didn't.
    assert.equal((await statusOf(grandma)).status, "pending");
    // Restoring the link doesn't re-approve him; the school decides.
    ok(await as("p1")("POST", `/api/students/${ID.alice}/guardians/${USERS.pa[0]}/enable`, { reason: "Order lifted by the court" }));
    assert.equal((await statusOf(vic)).status, "pending");
    ok(await as("p1")("POST", `/api/pickup/adults/${vic}/decision`, { decision: "approve" }));
    assert.equal((await verify(await pass("tp", vic))).students[0].eligible, true);
    // A custody restriction naming that guardian does the same.
    ok(await as("p1")("POST", `/api/students/${ID.alice}/custody-restrictions`, { userId: USERS.pa[0], kind: "disputed", basis: "Disputed guardianship, under review" }), 201);
    assert.equal((await statusOf(vic)).status, "pending");
  });
});
