// Main-API controls that had no route-level test: removing a teacher roster
// entry, revoking an approved access grant, revoking a guardian invitation,
// updating a case and its notes, marking a family message read, the family
// contact list and the node tier. Each has its positive case and who must not
// get in (another school, another district, a family, a pupil).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const NIL = "00000000-0000-4000-8000-000000000000";

describe("main API controls", { skip }, () => {
  let db, idp, server, admin, s = {};
  const as = name => client(server.base, s[name]);
  const one = async (sql, params) => (await admin.query(sql, params)).rows[0];

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, WEBHOOK_SIGNING_KEY: "w".repeat(40) });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["supt1", "supt2", "p1", "p2", "t1", "pa", "pb", "pu"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a principal removes a roster entry in their own school only; teachers and other schools cannot", async () => {
    assert.equal((await as("p1")("POST", "/api/rosters", { teacherUserId: USERS.t1[0], studentId: ID.bob })).status, 201);
    const path = `/api/rosters/${USERS.t1[0]}/${ID.bob}`;
    assert.equal((await as("t1")("DELETE", path)).status, 403, "a teacher cannot remove their own roster entry");
    assert.equal((await as("pa")("DELETE", path)).status, 403, "a family cannot");
    assert.equal((await as("p1")("DELETE", `/api/rosters/not-a-uuid/${ID.bob}`)).status, 400);
    assert.equal((await as("p2")("DELETE", path)).status, 404, "another school's principal cannot reach it");
    assert.equal((await one("SELECT count(*)::int AS n FROM teacher_student_rosters WHERE teacher_user_id=$1 AND student_id=$2", [USERS.t1[0], ID.bob])).n, 1, "still there after every refusal");
    const done = await as("p1")("DELETE", path);
    assert.equal(done.status, 200); assert.equal(done.body.removed, true);
    assert.equal((await one("SELECT count(*)::int AS n FROM teacher_student_rosters WHERE teacher_user_id=$1 AND student_id=$2", [USERS.t1[0], ID.bob])).n, 0);
    assert.equal((await as("p1")("DELETE", path)).status, 404, "already removed");
    assert.equal((await one("SELECT count(*)::int AS n FROM audit_events WHERE action='roster_remove'")).n, 1);
  });

  it("the district reads the resource-officer policy; only the superintendent changes it, for its own schools", async () => {
    const get = who => as(who)("GET", "/api/admin/sro-policy");
    const put = (who, body) => as(who)("PUT", "/api/admin/sro-policy", body);
    assert.deepEqual((await get("supt1")).body.data, { allowedSchoolIds: null, allSchoolsAllowed: true, requireSuperintendentApproval: false, updatedAt: null });
    for (const who of ["p1", "t1", "pa", "pu"]) {
      assert.equal((await get(who)).status, 403, who);
      assert.equal((await put(who, { allowedSchoolIds: [] })).status, 403, who);
    }
    for (const bad of [{ allowedSchoolIds: "all" }, { allowedSchoolIds: ["x"] }, { allowedSchoolIds: [ID.s1, ID.s1] }, { requireSuperintendentApproval: "yes" }])
      assert.equal((await put("supt1", bad)).status, 400, JSON.stringify(bad));
    assert.equal((await put("supt2", { allowedSchoolIds: [ID.s1] })).body.error, "school_scope_invalid", "another district's school");
    const saved = await put("supt1", { allowedSchoolIds: [ID.s1], requireSuperintendentApproval: true });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal((await put("supt1", { allowedSchoolIds: [ID.s2] })).status, 200, "changed");
    assert.deepEqual((await get("supt1")).body.data.allowedSchoolIds, [ID.s2]);
    assert.equal((await get("supt2")).body.data.allSchoolsAllowed, true, "the other district is untouched");
    assert.equal((await one("SELECT count(*)::int AS n FROM audit_events WHERE resource_type='sro_district_policy'")).n, 2);
  });

  it("a superintendent revokes an approved access grant; others cannot, and it cannot be revoked twice", async () => {
    const expiresAt = new Date(Date.now() + 86400_000).toISOString();
    const req = (await as("t1")("POST", "/api/access-requests", { resource: "schools", action: "update", reason: "Need to run the nightly SIS import for S1", expiresAt })).body.data.id;
    assert.equal((await as("supt1")("POST", `/api/access-requests/${req}/revoke`, {})).status, 404, "a pending request has nothing to revoke");
    assert.equal((await as("supt1")("POST", `/api/access-requests/${req}/decision`, { decision: "approved" })).status, 200);
    assert.equal((await as("supt1")("POST", "/api/access-requests/not-a-uuid/revoke", {})).status, 400);
    assert.equal((await as("supt1")("POST", `/api/access-requests/${req}/revoke`, { note: "x".repeat(1001) })).status, 400);
    for (const who of ["t1", "p1", "pa"]) assert.equal((await as(who)("POST", `/api/access-requests/${req}/revoke`, {})).status, 403, who);
    assert.equal((await as("supt2")("POST", `/api/access-requests/${req}/revoke`, {})).status, 404, "another district cannot see it");
    assert.equal((await one("SELECT count(*)::int AS n FROM permission_grants WHERE source_request_id=$1 AND revoked_at IS NULL", [req])).n, 1, "grant live after every refusal");
    assert.equal((await as("supt1")("POST", `/api/access-requests/${req}/revoke`, { note: "No longer needed" })).status, 200);
    assert.equal((await one("SELECT count(*)::int AS n FROM permission_grants WHERE source_request_id=$1 AND revoked_at IS NULL", [req])).n, 0);
    assert.equal((await one("SELECT status FROM access_requests WHERE id=$1", [req])).status, "revoked");
    assert.equal((await as("supt1")("POST", `/api/access-requests/${req}/revoke`, {})).status, 404, "already revoked");
    assert.equal((await one("SELECT count(*)::int AS n FROM audit_events WHERE action='revoke' AND resource_type='permission_grant'")).n, 1);
  });

  it("a principal revokes a pending guardian invitation in their own school; others cannot", async () => {
    const inv = (await as("p1")("POST", "/api/guardian-invitations", { studentId: ID.alice, email: USERS.pa[2], relationship: "guardian" })).body.data.id;
    assert.equal((await as("p1")("POST", "/api/guardian-invitations/not-a-uuid/revoke", {})).status, 400);
    assert.equal((await as("pa")("POST", `/api/guardian-invitations/${inv}/revoke`, {})).status, 403, "a family cannot");
    assert.equal((await as("t1")("POST", `/api/guardian-invitations/${inv}/revoke`, {})).status, 403, "a teacher cannot");
    assert.equal((await as("p1")("POST", `/api/guardian-invitations/${NIL}/revoke`, {})).status, 404);
    const other = await as("p2")("POST", `/api/guardian-invitations/${inv}/revoke`, {});
    assert.ok([403, 404].includes(other.status), `another school's principal is refused (${other.status})`);
    assert.equal((await one("SELECT status FROM guardian_invitations WHERE id=$1", [inv])).status, "pending");
    assert.equal((await as("p1")("POST", `/api/guardian-invitations/${inv}/revoke`, {})).status, 200);
    assert.equal((await one("SELECT status FROM guardian_invitations WHERE id=$1", [inv])).status, "revoked");
    assert.equal((await as("p1")("POST", `/api/guardian-invitations/${inv}/revoke`, {})).status, 409, "only a pending invitation can be revoked");
  });

  it("a principal updates a case and adds notes; families, pupils and other schools cannot", async () => {
    const c = (await as("p1")("POST", "/api/cases", { studentId: ID.bob, category: "academic", title: "Bob reading", summary: "Reading support" })).body.data.id;
    const patch = body => as("p1")("PATCH", `/api/cases/${c}`, body);
    assert.equal((await as("p1")("PATCH", "/api/cases/not-a-uuid", { status: "closed" })).status, 400);
    assert.equal((await patch({ status: "finished" })).status, 400, "unknown status");
    assert.equal((await patch({ priority: "now" })).status, 400, "unknown priority");
    assert.equal((await patch({ familyVisible: "yes" })).status, 400, "familyVisible is a boolean");
    for (const who of ["pa", "pu"]) assert.equal((await as(who)("PATCH", `/api/cases/${c}`, { status: "closed" })).status, 403, who);
    assert.equal((await as("p2")("PATCH", `/api/cases/${c}`, { status: "closed" })).status, 404, "another school's principal cannot see it");
    assert.equal((await one("SELECT status FROM student_intervention_cases WHERE id=$1", [c])).status, "open", "unchanged after every refusal");
    const ok = await patch({ status: "in_progress", priority: "high" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.data.status, "in_progress");
    assert.equal((await one("SELECT count(*)::int AS n FROM audit_events WHERE action='update' AND resource_type='intervention_case' AND resource_id=$1", [c])).n, 1);

    const note = body => as("p1")("POST", `/api/cases/${c}/notes`, body);
    assert.equal((await as("p1")("POST", "/api/cases/not-a-uuid/notes", { note: "x" })).status, 400);
    assert.equal((await note({ note: "" })).status, 400, "an empty note");
    assert.equal((await note({ note: "Seen today", familyVisible: "no" })).status, 400);
    for (const who of ["pa", "pu"]) assert.equal((await as(who)("POST", `/api/cases/${c}/notes`, { note: "Hi" })).status, 403, who);
    assert.equal((await as("p2")("POST", `/api/cases/${c}/notes`, { note: "Hi" })).status, 404);
    const saved = await note({ note: "Met with the family; follow up Friday." });
    assert.equal(saved.status, 201, JSON.stringify(saved.body)); assert.equal(saved.body.data.family_visible, false, "private unless asked");
    assert.equal((await one("SELECT count(*)::int AS n FROM audit_events WHERE action='append_note' AND resource_id=$1", [c])).n, 1);
  });

  it("only the recipient marks a family message read; the sender, other families and a bad id cannot", async () => {
    const msg = (await as("pa")("POST", "/api/family/messages", { studentId: ID.alice, recipientUserId: USERS.p1[0], body: "Hello from Parent A" })).body.data.id;
    assert.equal((await as("p1")("POST", "/api/family/messages/not-a-uuid/read", {})).status, 400);
    for (const who of ["pa", "pb", "p2"]) assert.equal((await as(who)("POST", `/api/family/messages/${msg}/read`, {})).status, 404, who);
    assert.equal((await one("SELECT read_at FROM family_messages WHERE id=$1", [msg])).read_at, null, "still unread after every refusal");
    const done = await as("p1")("POST", `/api/family/messages/${msg}/read`, {});
    assert.equal(done.status, 200); assert.ok(done.body.data.read_at);
    const first = (await one("SELECT read_at FROM family_messages WHERE id=$1", [msg])).read_at;
    assert.equal((await as("p1")("POST", `/api/family/messages/${msg}/read`, {})).status, 200, "reading twice is fine");
    assert.deepEqual((await one("SELECT read_at FROM family_messages WHERE id=$1", [msg])).read_at, first, "the first read time is kept");
  });

  it("the family contact list needs a studentId the caller is allowed to see; pupils and strangers get nothing", async () => {
    assert.equal((await as("pa")("GET", "/api/family/contacts")).status, 403, "studentId is required");
    assert.equal((await as("pu")("GET", `/api/family/contacts?studentId=${ID.alice}`)).status, 403, "a pupil");
    const mine = await as("pa")("GET", `/api/family/contacts?studentId=${ID.alice}`);
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.ok(mine.body.data.length >= 1);
    assert.ok(mine.body.data.every(c => c.id !== USERS.pa[0]), "a parent's own list does not include themselves");
    const other = await as("pb")("GET", `/api/family/contacts?studentId=${ID.alice}`);
    assert.ok([403, 404].includes(other.status), `another family's child is refused (${other.status})`);
  });

  it("the node tier is read by any signed-in user and by nobody else", async () => {
    const tier = await as("pa")("GET", "/api/eden/tier");
    assert.equal(tier.status, 200); assert.equal(typeof tier.body.data.tier, "string"); assert.equal(typeof tier.body.data.enabled, "boolean");
    assert.equal((await client(server.base, {})("GET", "/api/eden/tier")).status, 401);
  });
});
