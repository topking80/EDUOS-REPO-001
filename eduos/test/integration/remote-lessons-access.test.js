// ROOM-02: PostgreSQL integration tests for remote-lesson access after withdrawal, pupil-link revocation, and from another district.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, setDaytimeSchoolZone, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const COURSE = "c0000000-0000-4000-8000-0000000000c1", UNIT = "c0000000-0000-4000-8000-0000000000e1";
const LESSON = "c0000000-0000-4000-8000-0000000000f1";

describe("ROOM-02 remote lessons access negative controls", { skip }, () => {
  let db, idp, server, admin, s = {}, today, session, joinUrl;
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const MEETING_TOKEN = "room02-secure-token-9f8e7d";
  const body = (o = {}) => ({ starts: "00:00", ends: "23:59", joinUrl: `https://meet.google.com/${MEETING_TOKEN}`, lessonId: LESSON, note: "Access test", ...o });
  const noLink = r => {
    const raw = JSON.stringify(r.body ?? "");
    let decoded = raw;
    try { decoded = decodeURIComponent(raw); } catch {}
    assert.ok(!raw.includes(MEETING_TOKEN) && !decoded.includes(MEETING_TOKEN), JSON.stringify(r.body));
    assert.ok(!(joinUrl && (raw.includes(joinUrl) || decoded.includes(joinUrl))), JSON.stringify(r.body));
    if (joinUrl) {
      let forbiddenHost;
      try { forbiddenHost = new URL(joinUrl).hostname; } catch {}
      if (forbiddenHost) {
        const walk = x => {
          if (typeof x === "string") {
            const tokens = x.split(/[\s/"':;,?#&[\]{}()<>]+/);
            for (const token of tokens) {
              assert.notEqual(token, forbiddenHost, JSON.stringify(r.body));
            }
          } else if (x && typeof x === "object") {
            for (const v of Object.values(x)) walk(v);
          }
        };
        walk(r.body);
      }
    }
  };

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await setDaytimeSchoolZone(admin);
    await admin.query(`INSERT INTO courses(id,district_id,school_id,teacher_user_id,title,subject,grade_level) VALUES ($1,$2,$3,$4,'Math 3','Math','3')`, [COURSE, ID.d1, ID.s1, USERS.t1[0]]);
    await admin.query(`INSERT INTO course_enrollments(course_id,district_id,student_id) VALUES ($1,$2,$3),($1,$2,$4)`, [COURSE, ID.d1, ID.alice, ID.bob]);
    await admin.query(`INSERT INTO course_units(id,district_id,course_id,seq,title) VALUES ($1,$2,$3,1,'Fractions')`, [UNIT, ID.d1, COURSE]);
    await admin.query(`INSERT INTO lessons(id,district_id,course_id,unit_id,seq,title,objective,content,status,created_by) VALUES
      ($1,$2,$3,$4,1,'Halves','Show halves','Fold.','published',$5)`, [LESSON, ID.d1, COURSE, UNIT, USERS.t1[0]]);
    const d = (await admin.query(`SELECT (now() AT TIME ZONE timezone)::date::text AS t FROM schools WHERE id=$1`, [ID.s1])).rows[0];
    today = d.t;

    // Create District 2 pupil account and link to Xavier
    const d2PupilId = (await admin.query(`INSERT INTO users(oidc_issuer, oidc_subject, display_name, email) VALUES ($1, 'pu2', 'Pupil D2', 'pu2@d2.test') RETURNING id`, [idp.issuer])).rows[0].id;
    await admin.query(`INSERT INTO memberships(user_id, district_id, school_id, role, is_default) VALUES ($1::uuid, $2::uuid, $3::uuid, 'pupil', true)`, [d2PupilId, ID.d2, ID.sd2]);
    await admin.query(`INSERT INTO student_user_links(district_id, user_id, student_id, relationship) VALUES ($1::uuid, $2::uuid, $3::uuid, 'pupil')`, [ID.d2, d2PupilId, ID.xavier]);

    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "t1", "pu", "supt2"]) s[name] = await login(server.base, idp, name, { email_verified: true });
    s.pu2 = await login(server.base, idp, "pu2", { email: "pu2@d2.test", email_verified: true });

    // Create today's remote lesson
    session = ok(await as("t1")("PUT", `/api/courses/${COURSE}/remote-lessons/${today}`, body()));
  });

  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("positive control: pupil pu lists today's lesson, joins it and receives joinUrl", async () => {
    const mine = ok(await as("pu")("GET", "/api/my/remote-lessons"));
    assert.equal(mine.length, 1);
    assert.equal(mine[0].course, "Math 3");
    assert.equal(mine[0].open, true);

    const j = ok(await as("pu")("POST", `/api/remote-lessons/${session.id}/join`, {}), 201);
    assert.equal(typeof j.joinUrl, "string");
    assert.equal(j.joinUrl, `https://meet.google.com/${MEETING_TOKEN}`);
    joinUrl = j.joinUrl;
  });

  it("(a) student whose enrollment was withdrawn cannot list or join", async () => {
    // Assert positive control passed
    assert.ok(session.id);
    assert.ok(joinUrl);

    // Drop Alice's enrollment as admin
    await admin.query(`UPDATE course_enrollments SET status='dropped' WHERE course_id=$1 AND student_id=$2`, [COURSE, ID.alice]);

    const countBefore = (await admin.query(`SELECT count(*)::int AS n FROM remote_lesson_checkins WHERE session_id=$1`, [session.id])).rows[0].n;

    // pu lists remote lessons -> should be empty, no link
    const mineRes = await as("pu")("GET", "/api/my/remote-lessons");
    assert.equal(mineRes.status, 200);
    noLink(mineRes);
    assert.deepEqual(mineRes.body.data, []);

    // pu joins remote lesson -> 404, no joinUrl
    const joinRes = await as("pu")("POST", `/api/remote-lessons/${session.id}/join`, {});
    assert.equal(joinRes.status, 404);
    noLink(joinRes);
    assert.equal(joinRes.body.joinUrl, undefined);

    const countAfter = (await admin.query(`SELECT count(*)::int AS n FROM remote_lesson_checkins WHERE session_id=$1`, [session.id])).rows[0].n;
    assert.equal(countAfter, countBefore, "no checkin row written for denied join");

    // Restore enrollment status to active
    await admin.query(`UPDATE course_enrollments SET status='active' WHERE course_id=$1 AND student_id=$2`, [COURSE, ID.alice]);

    // Confirm positive control returns after restoration
    const restoredMine = ok(await as("pu")("GET", "/api/my/remote-lessons"));
    assert.equal(restoredMine.length, 1);
    const restoredJoin = ok(await as("pu")("POST", `/api/remote-lessons/${session.id}/join`, {}), 201);
    assert.equal(restoredJoin.joinUrl, joinUrl);
  });

  it("(b) pupil account whose pupil link was revoked cannot list or join", async () => {
    // Assert positive control passed
    assert.ok(session.id);
    assert.ok(joinUrl);

    // Unlink pu from Alice via principal p1 endpoint
    const unlinkRes = await as("p1")("POST", `/api/students/${ID.alice}/account/${USERS.pu[0]}/unlink`, { reason: "Testing revocation" });
    assert.equal(unlinkRes.status, 200, JSON.stringify(unlinkRes.body));

    const countBefore = (await admin.query(`SELECT count(*)::int AS n FROM remote_lesson_checkins WHERE session_id=$1`, [session.id])).rows[0].n;

    // pu lists remote lessons -> should be empty, no link
    const mineRes = await as("pu")("GET", "/api/my/remote-lessons");
    assert.equal(mineRes.status, 200);
    noLink(mineRes);
    assert.deepEqual(mineRes.body.data, []);

    // pu joins remote lesson -> 404, no joinUrl
    const joinRes = await as("pu")("POST", `/api/remote-lessons/${session.id}/join`, {});
    assert.equal(joinRes.status, 404);
    noLink(joinRes);
    assert.equal(joinRes.body.joinUrl, undefined);

    const countAfter = (await admin.query(`SELECT count(*)::int AS n FROM remote_lesson_checkins WHERE session_id=$1`, [session.id])).rows[0].n;
    assert.equal(countAfter, countBefore, "no checkin row written for denied join");

    // Re-link pu to Alice via principal p1 endpoint
    const linkRes = await as("p1")("POST", `/api/students/${ID.alice}/account`, { userId: USERS.pu[0] });
    assert.equal(linkRes.status, 200, JSON.stringify(linkRes.body));

    // Confirm positive control returns after re-linking
    const restoredMine = ok(await as("pu")("GET", "/api/my/remote-lessons"));
    assert.equal(restoredMine.length, 1);
    const restoredJoin = ok(await as("pu")("POST", `/api/remote-lessons/${session.id}/join`, {}), 201);
    assert.equal(restoredJoin.joinUrl, joinUrl);
  });

  it("(c) users from another district cannot list, join, or read remote lessons", async () => {
    // Assert positive control passed
    assert.ok(session.id);
    assert.ok(joinUrl);

    // Prove pu2 is a real, working district-2 pupil so its empty list isn't vacuous
    const pu2Memb = await admin.query(`SELECT 1 FROM memberships WHERE district_id=$1::uuid AND role='pupil' AND user_id IN (SELECT id FROM users WHERE email='pu2@d2.test')`, [ID.d2]);
    assert.equal(pu2Memb.rows.length, 1);
    const pu2Link = await admin.query(`SELECT 1 FROM student_user_links WHERE district_id=$1::uuid AND student_id=$2::uuid AND user_id IN (SELECT id FROM users WHERE email='pu2@d2.test')`, [ID.d2, ID.xavier]);
    assert.equal(pu2Link.rows.length, 1);

    const countBefore = (await admin.query(`SELECT count(*)::int AS n FROM remote_lesson_checkins WHERE session_id=$1`, [session.id])).rows[0].n;

    // District-2 pupil pu2 lists remote lessons -> should be 200 and empty, no link
    const mineRes = await as("pu2")("GET", "/api/my/remote-lessons");
    assert.equal(mineRes.status, 200);
    noLink(mineRes);
    assert.deepEqual(mineRes.body.data, []);

    // District-2 pupil pu2 joins district-1 remote lesson -> 404, no joinUrl
    const joinRes = await as("pu2")("POST", `/api/remote-lessons/${session.id}/join`, {});
    assert.equal(joinRes.status, 404);
    noLink(joinRes);
    assert.equal(joinRes.body.joinUrl, undefined);

    const countAfter = (await admin.query(`SELECT count(*)::int AS n FROM remote_lesson_checkins WHERE session_id=$1`, [session.id])).rows[0].n;
    assert.equal(countAfter, countBefore, "no checkin row written for denied join");

    // District-2 superintendent supt2 reads GET /api/courses/<district-1 course>/remote-lessons
    const suptRead = await as("supt2")("GET", `/api/courses/${COURSE}/remote-lessons`);
    assert.ok([200, 403, 404].includes(suptRead.status), `unexpected status ${suptRead.status}`);
    noLink(suptRead);
    if (suptRead.status === 200) {
      assert.deepEqual(suptRead.body.data, []);
    }
  });
});
