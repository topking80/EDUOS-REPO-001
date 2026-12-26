// WATCH-01 slice 7 part 1 (db/360): the crew's blur flag, against real
// PostgreSQL as the runtime role. A principal or the superintendent flags
// students to blur or keep off camera on a streamed event; the event's crew
// (its school's principals, the superintendent, its creator, its activity's
// coaches and advisors) reads the list, together with the students whose
// media consent isn't approved. Families, students, other teachers, other
// schools and other districts get nothing. EduOS never looks at a face.
// Run: EDUOS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres node --test test/integration/stream-blur-flags.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const hours = h => new Date(Date.now() + h * 3600_000).toISOString();

describe("WATCH-01 the crew's blur flag", { skip }, () => {
  let db, idp, server, admin, s = {}, concert, game, activity;
  const as = who => client(server.base, s[who]);
  const list = (who, id = concert) => as(who)("GET", `/api/events/${id}/stream/blur-list`);
  const flag = (who, studentId, blur = true, id = concert) => as(who)("PUT", `/api/events/${id}/stream/blur`, { studentId, blur });

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const who of ["p1", "p2", "vp1", "t1", "tp", "pa", "pu", "supt1", "supt2"]) s[who] = await login(server.base, idp, who, { email_verified: true });
    const r = await as("p1")("POST", "/api/events", { eventKind: "concert", title: "Winter concert", startsAt: hours(2), endsAt: hours(4), venue: "Gym", publish: true });
    assert.equal(r.status, 201, JSON.stringify(r.body)); concert = r.body.data.id;
    activity = (await admin.query(`INSERT INTO school_activities(district_id,school_id,kind,title,status,created_by) VALUES($1,$2,'sport','Basketball','published',$3) RETURNING id`,
      [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    game = (await admin.query(`INSERT INTO school_events(district_id,school_id,activity_id,title,starts_at,ends_at,status,created_by)
       VALUES($1,$2,$3,'Home game',$4,$5,'published',$6) RETURNING id`, [ID.d1, ID.s1, activity, hours(3), hours(5), USERS.p1[0]])).rows[0].id;
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("a principal flags a student of the school; the crew sees the list", async () => {
    const r = await flag("p1", ID.alice);
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.data, { studentId: ID.alice, blur: true });
    assert.equal((await flag("p1", ID.alice)).status, 200, "flagging twice is fine");
    const l = await list("p1");
    assert.equal(l.status, 200, JSON.stringify(l.body));
    assert.deepEqual(l.body.data, [{ studentId: ID.alice, name: "Alice A", grade: "3", schoolFlag: true, consentMissing: false }]);
    assert.deepEqual((await list("supt1")).body.data.map(x => x.name), ["Alice A"]);
    assert.deepEqual((await list("vp1")).body.data.map(x => x.name), ["Alice A"], "a vice principal of the school is crew");
    const logged = (await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE resource_type='event_stream_blur' AND action='flag'")).rows[0].n;
    assert.equal(logged, 2);
  });

  it("only the school's principal or the superintendent sets a flag, and only for a student of that school", async () => {
    for (const who of ["t1", "pa", "pu", "p2"]) {
      const r = await flag(who, ID.bob);
      assert.ok([403, 404].includes(r.status), `${who}: ${JSON.stringify(r.body)}`);
    }
    assert.equal((await flag("supt2", ID.bob)).status, 404, "another district doesn't see the event");
    assert.equal((await flag("p1", ID.carol)).body.error, "student_not_at_school", "a student of another school");
    assert.equal((await flag("p1", ID.xavier)).body.error, "student_not_at_school", "a student of another district");
    assert.equal((await as("p1")("PUT", `/api/events/${concert}/stream/blur`, { studentId: ID.bob, blur: "yes" })).body.error, "invalid_blur_flag");
    assert.equal((await as("p1")("PUT", `/api/events/${concert}/stream/blur`, { studentId: ID.bob, blur: true, reason: "x" })).body.error, "invalid_blur_flag",
      "no reason is taken or stored");
    assert.equal((await flag("supt1", ID.bob)).status, 200);
    assert.deepEqual((await list("p1")).body.data.map(x => x.name), ["Alice A", "Bob B"]);
    assert.equal((await flag("p1", ID.bob, false)).status, 200);
    assert.deepEqual((await list("p1")).body.data.map(x => x.name), ["Alice A"], "clearing a flag takes the student off");
  });

  it("families, students, other teachers, other schools and other districts can't read the list", async () => {
    for (const who of ["pa", "pu", "t1", "tp", "p2"]) {
      const r = await list(who);
      assert.ok([403, 404].includes(r.status), `${who}: ${JSON.stringify(r.body)}`);
    }
    assert.equal((await list("supt2")).status, 404);
    const app = new pg.Client(db.appUrl); await app.connect();
    try { await assert.rejects(app.query("SELECT * FROM event_stream_blur_flags"), /permission denied/, "the runtime role has no table access"); }
    finally { await app.end(); }
  });

  it("the event's creator and its activity's coaches are crew; a student without media consent is on the list", async () => {
    assert.equal((await list("t1", game)).status, 403);
    await admin.query(`INSERT INTO activity_staff(district_id,school_id,activity_id,user_id,staff_role,assigned_by) VALUES($1,$2,$3,$4,'coach',$5)`,
      [ID.d1, ID.s1, activity, USERS.t1[0], USERS.p1[0]]);
    assert.deepEqual((await list("t1", game)).body.data, [], "a coach of the game's team reads it");
    assert.equal((await list("t1")).status, 403, "but not another event's list");

    const asset = (await admin.query(`INSERT INTO activity_media_assets(district_id,school_id,activity_id,media_kind,storage_key,mime_type,byte_size,uploaded_by)
       VALUES($1,$2,$3,'video','team/promo.mp4','video/mp4',1024,$4) RETURNING id`, [ID.d1, ID.s1, activity, USERS.p1[0]])).rows[0].id;
    await admin.query(`INSERT INTO activity_media_participants(district_id,school_id,media_asset_id,student_id,consent_status,added_by)
       VALUES($1,$2,$3,$4,'pending',$5),($1,$2,$3,$6,'approved',$5)`, [ID.d1, ID.s1, asset, ID.bob, USERS.p1[0], ID.alice]);
    assert.deepEqual((await list("t1", game)).body.data, [{ studentId: ID.bob, name: "Bob B", grade: "3", schoolFlag: false, consentMissing: true }],
      "only the student whose consent isn't approved");
    assert.equal((await flag("p1", ID.bob, true, game)).status, 200);
    assert.deepEqual((await list("t1", game)).body.data.map(x => [x.name, x.schoolFlag, x.consentMissing]), [["Bob B", true, true]]);

    const t = await login(server.base, idp, "tp", { email_verified: true });
    assert.equal((await client(server.base, t)("GET", `/api/events/${game}/stream/blur-list`)).status, 403, "a teacher who isn't on the team isn't crew");
  });
});
