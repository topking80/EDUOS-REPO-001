// CS-01 and LSV-00 (db/189, docs/CLASS-SHARE.md): Class Share sessions against
// real PostgreSQL as the runtime role. Off until the district turns it on; a
// teacher opens a session for their class; only the class's learners join, each
// with a pinned device fingerprint and an opaque id; every offer is logged as
// metadata within the district's type and size limits; learner-to-learner
// sharing only when the district allows it and the teacher turns it on, always
// through the node, pausable; the teacher sees and stops everything.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const C1 = "c5000000-0000-4000-8000-000000000001", C2 = "c5000000-0000-4000-8000-000000000002";
const PU2 = "a5000000-0000-4000-8000-000000000001";
const fp = () => crypto.randomBytes(32).toString("hex");
const sha = () => crypto.randomBytes(32).toString("hex");
const MB = 1024 * 1024;

describe("CS-01 Class Share sessions", { skip }, () => {
  let db, idp, server, admin, appDb, s = {}, session, pu2Fp;
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const err = r => r.body?.error;
  const asRole = async (role, user, school, sql, params = []) => {
    await appDb.query("BEGIN");
    try {
      await appDb.query("SELECT set_config('app.district_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role',$3,true),set_config('app.school_id',$4,true)", [ID.d1, user, role, school ?? ""]);
      return (await appDb.query(sql, params)).rows;
    } finally { await appDb.query("ROLLBACK"); }
  };
  const offer = (who, body) => as(who)("POST", `/api/class-share/sessions/${session}/transfers`, { fileName: "notes.pdf", kind: "pdf", sizeBytes: MB, sha256: sha(), ...body });

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    const q = (sql, p) => admin.query(sql, p);
    await q("SELECT set_config('app.district_id',$1,false)", [ID.d1]);
    // A second pupil account, for Bob, to share with.
    await q("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,'pu2','Pupil Bob','pupil.b@d1.test')", [PU2, idp.issuer]);
    await q("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,'pupil',true)", [PU2, ID.d1, ID.s1]);
    await q("INSERT INTO student_user_links(district_id,student_id,user_id,relationship,status) VALUES ($1,$2,$3,'pupil','active')", [ID.d1, ID.bob, PU2]);
    await q(`INSERT INTO courses(id, district_id, school_id, teacher_user_id, title, subject, grade_level) VALUES ($1,$3,$4,$5,'Math 3','Math','3'), ($2,$3,$4,$5,'Art 3','Art','3')`,
      [C1, C2, ID.d1, ID.s1, USERS.t1[0]]);
    await q("INSERT INTO course_enrollments(course_id, district_id, student_id) VALUES ($1,$2,$3), ($1,$2,$4), ($5,$2,$4)", [C1, ID.d1, ID.alice, ID.bob, C2]);
    appDb = new pg.Client(db.appUrl); await appDb.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "supt2", "p1", "p2", "t1", "pa", "pu"]) s[n] = await login(server.base, idp, n, { email_verified: true });
    s.pu2 = await login(server.base, idp, "pu2", { email: "pupil.b@d1.test", email_verified: true });
  });
  after(async () => { await server?.stop(); await appDb?.end(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("is off until the superintendent turns it on; only the superintendent decides the rules (LSV-00)", async () => {
    assert.equal(err(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1 })), "class_share_off_in_district");
    for (const who of ["t1", "p1", "pu"]) assert.equal((await as(who)("PUT", "/api/class-share/settings", { enabled: true })).status, 403, who);
    assert.deepEqual(ok(await as("supt1")("GET", "/api/class-share/settings")),
      { enabled: false, peerSharingAllowed: false, retentionDays: 7, maxFileMb: 25, maxSessionMb: 200, allowedKinds: ["document", "image", "pdf", "audio", "video"] });
    assert.equal(err(await as("supt1")("PUT", "/api/class-share/settings", { allowedKinds: ["executable"] })), "invalid_class_share_settings");
    assert.equal(err(await as("supt1")("PUT", "/api/class-share/settings", { maxFileMb: 300, maxSessionMb: 200 })), "file_limit_above_session_limit");
    assert.equal(ok(await as("supt1")("PUT", "/api/class-share/settings", { enabled: true })).enabled, true);
    assert.equal(err(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1, peerSharing: true })), "peer_sharing_off_in_district");
  });

  it("the class's teacher opens one session at a time; others can't", async () => {
    assert.equal(ok(await as("t1")("GET", `/api/class-share/course-session?courseId=${C1}`)), null, "nothing open yet");
    session = ok(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1, minutes: 30 }), 201).id;
    assert.equal(ok(await as("t1")("GET", `/api/class-share/course-session?courseId=${C1}`)).id, session);
    assert.equal((await as("pu")("GET", `/api/class-share/course-session?courseId=${C1}`)).status, 404, "only those who run the class");
    assert.equal(err(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1 })), "already_open");
    assert.equal((await as("p2")("POST", "/api/class-share/sessions", { courseId: C1 })).status, 404, "another school's principal");
    assert.equal((await as("pa")("POST", "/api/class-share/sessions", { courseId: C1 })).status, 403);
    assert.equal(err(await as("t1")("POST", "/api/class-share/sessions", { courseId: C2, minutes: 500 })), "minutes_5_to_240");
  });

  it("only the class's learners join, each with a pinned device and an opaque id", async () => {
    assert.deepEqual(ok(await as("pu")("GET", "/api/class-share/my-sessions")).map(x => [x.id, x.course, x.joined]), [[session, "Math 3", false]]);
    assert.equal(err(await as("pu")("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: "not-a-hash" })), "fingerprint_sha256_hex_required");
    const shared = fp();
    const v = ok(await as("pu")("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: shared }));
    assert.match(v.me.opaqueId, /^[0-9a-f]{32}$/);
    assert.deepEqual(v.members.map(m => m.role), ["teacher", "student"]);
    assert.equal(err(await as("pu2")("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: shared })), "device_already_in_session");
    pu2Fp = fp();
    ok(await as("pu2")("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: pu2Fp }));
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: fp() }));
    const t = ok(await as("t1")("GET", `/api/class-share/sessions/${session}`));
    assert.equal(t.members.length, 3);
    assert.ok(t.members.every(m => /^[0-9a-f]{64}$/.test(m.fingerprint)), "every device pinned");
    assert.ok(t.members.some(m => m.name === "Pupil Bob"), "names inside the app, for people in the session");
    // Not in the class: a parent, another school, another district; nor below the route.
    assert.equal((await as("pa")("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: fp() })).status, 404, "a parent can't see the session");
    for (const who of ["pa", "p2", "supt2"]) assert.equal((await as(who)("GET", `/api/class-share/sessions/${session}`)).status, 404, who);
    await admin.query("UPDATE course_enrollments SET status='dropped' WHERE course_id=$1 AND student_id=$2", [C1, ID.bob]);
    try {
      await assert.rejects(asRole("pupil", PU2, ID.s1, "INSERT INTO class_share_members(session_id,district_id,user_id,member_role,student_id,opaque_id) VALUES ($1,$2,$3,'student',$4,$5)",
        [C1, ID.d1, PU2, ID.bob, "0".repeat(32)]), /row-level security|foreign key/);
      assert.equal(ok(await as("pu2")("GET", "/api/class-share/my-sessions")).length, 0, "a dropped course's session isn't offered");
    } finally { await admin.query("UPDATE course_enrollments SET status='active' WHERE course_id=$1 AND student_id=$2", [C1, ID.bob]); }
  });

  it("the teacher's handouts are logged as metadata, within the district's types and sizes", async () => {
    const h = ok(await offer("t1", { fileName: "../../Unit 3 worksheet.pdf" }), 201);
    assert.deepEqual([h.fileName, h.route, h.status, h.recipientUserId], ["Unit 3 worksheet.pdf", "direct", "accepted", null], "no paths; auto-accepted handout to the class");
    for (const name of ["setup.exe", "game.apk", "photos.zip", "run.sh", "macro.js", "notes.pdf.exe"]) assert.equal(err(await offer("t1", { fileName: name })), "file_type_not_allowed", name);
    assert.equal(err(await offer("t1", { sizeBytes: 26 * MB })), "file_too_large");
    assert.equal(err(await offer("t1", { sha256: "abc" })), "sha256_required");
    ok(await as("supt1")("PUT", "/api/class-share/settings", { allowedKinds: ["pdf", "document"] }));
    assert.equal(err(await offer("t1", { fileName: "song.mp3", kind: "audio" })), "file_type_not_allowed", "a kind the district turned off");
    const cols = (await admin.query("SELECT column_name FROM information_schema.columns WHERE table_name='class_share_transfers'")).rows.map(r => r.column_name);
    assert.ok(!cols.some(c => /content|data|bytes$|blob|body/.test(c) && c !== "size_bytes"), `metadata only: ${cols}`);
  });

  it("learner to learner needs the district's allowance and the teacher's switch, goes through the node, and can be paused", async () => {
    assert.equal(err(await offer("pu", { recipientUserId: PU2 })), "student_sharing_off");
    ok(await as("supt1")("PUT", "/api/class-share/settings", { peerSharingAllowed: true }));
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/end`));
    session = ok(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1, peerSharing: true }), 201).id;
    for (const who of ["pu", "pu2", "t1"]) ok(await as(who)("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: fp() }));
    assert.equal(err(await offer("pu", {})), "recipient_not_in_session", "a learner names one classmate, never the whole class");
    assert.equal(err(await offer("pu", { recipientUserId: USERS.pu[0] })), "recipient_not_in_session", "not to themselves");
    const x = ok(await offer("pu", { recipientUserId: PU2, fileName: "my drawing.pdf" }), 201);
    assert.deepEqual([x.route, x.status], ["node", "offered"]);
    assert.equal((await as("pu")("POST", `/api/class-share/transfers/${x.id}/decision`, { accept: true })).status, 404, "the sender can't accept their own offer");
    assert.equal(ok(await as("pu2")("POST", `/api/class-share/transfers/${x.id}/decision`, { accept: true })).status, "accepted");
    assert.equal(err(await as("pu2")("POST", `/api/class-share/transfers/${x.id}/decision`, { accept: false })), "already_decided");
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/members/${USERS.pu[0]}/pause`));
    assert.equal(err(await offer("pu", { recipientUserId: PU2 })), "your_sending_is_paused");
    await assert.rejects(asRole("pupil", USERS.pu[0], ID.s1, "UPDATE class_share_members SET send_paused=false WHERE session_id=$1 AND user_id=$2", [session, USERS.pu[0]]),
      /class_share_member_may_only_register_a_device/, "a learner can't lift their own pause");
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/members/${USERS.pu[0]}/resume`));
    // The district turning learner sharing off applies to sessions already open.
    ok(await as("supt1")("PUT", "/api/class-share/settings", { peerSharingAllowed: false }));
    assert.equal(err(await offer("pu", { recipientUserId: PU2 })), "student_sharing_off");
    ok(await as("supt1")("PUT", "/api/class-share/settings", { peerSharingAllowed: true }));
    assert.equal(err(await offer("pu", { recipientUserId: PU2 })), "student_sharing_off", "allowing it again doesn't switch an open session back on");
    // The teacher opens a fresh session with sharing on for what follows.
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/end`));
    session = ok(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1, peerSharing: true }), 201).id;
    for (const who of ["pu", "pu2", "t1"]) ok(await as(who)("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: fp() }));
  });

  it("the teacher sees the whole log; a learner only theirs and the class handouts", async () => {
    const pending = ok(await offer("pu2", { recipientUserId: USERS.pu[0] }), 201);
    const h = ok(await offer("t1", { fileName: "answer key.pdf", recipientUserId: PU2 }), 201);
    const all = ok(await as("t1")("GET", `/api/class-share/sessions/${session}/transfers`));
    assert.ok(all.some(t => t.id === pending.id) && all.some(t => t.id === h.id));
    const mine = ok(await as("pu")("GET", `/api/class-share/sessions/${session}/transfers`));
    assert.ok(mine.some(t => t.id === pending.id), "sent to me");
    assert.ok(!mine.some(t => t.id === h.id), "a handout to someone else isn't mine");
    assert.equal((await as("pa")("GET", `/api/class-share/sessions/${session}/transfers`)).status, 404);
    // The teacher removes a file still waiting.
    assert.equal(ok(await as("t1")("POST", `/api/class-share/transfers/${pending.id}/decision`, { remove: true })).status, "removed");
    assert.equal((await as("pu")("POST", `/api/class-share/transfers/${pending.id}/decision`, { remove: true })).status, 403);
  });

  it("per-session limits hold, and ending a session stops everything", async () => {
    ok(await as("supt1")("PUT", "/api/class-share/settings", { maxFileMb: 2, maxSessionMb: 2 }));
    const used = ok(await as("t1")("GET", `/api/class-share/sessions/${session}`)).limits.usedBytes;
    assert.ok(used >= MB, "sizes count toward the session");
    assert.equal(err(await offer("t1", { sizeBytes: 2 * MB })), "session_limit_reached");
    const waiting = ok(await offer("pu", { recipientUserId: PU2, sizeBytes: 10 }), 201);
    ok(await as("t1")("POST", `/api/class-share/sessions/${session}/end`));
    assert.equal((await admin.query("SELECT status FROM class_share_transfers WHERE id=$1", [waiting.id])).rows[0].status, "removed", "files waiting at the node go too");
    assert.equal(err(await offer("t1", {})), "session_ended");
    assert.equal((await as("pu")("POST", `/api/class-share/sessions/${session}/join`, { fingerprint: fp() })).status, 404);
    assert.equal(ok(await as("pu")("GET", "/api/class-share/my-sessions")).length, 0);
    // An expired session doesn't block the next one.
    const next = ok(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1 }), 201).id;
    await admin.query("UPDATE class_share_sessions SET opened_at=now()-interval '2 hours', expires_at=now()-interval '1 minute' WHERE id=$1", [next]);
    assert.equal(ok(await as("t1")("GET", `/api/class-share/sessions/${next}`)).session.status, "ended");
    ok(await as("t1")("POST", "/api/class-share/sessions", { courseId: C1 }), 201);
    assert.equal((await admin.query("SELECT end_reason FROM class_share_sessions WHERE id=$1", [next])).rows[0].end_reason, "expired");
    const actions = (await admin.query("SELECT DISTINCT action FROM audit_events WHERE resource_type LIKE 'class_share%'")).rows.map(r => r.action).sort();
    for (const a of ["open", "join", "offer", "accepted", "removed", "pause", "resume", "end", "update"]) assert.ok(actions.includes(a), a);
  });
});
