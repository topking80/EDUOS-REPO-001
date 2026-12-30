// Clubs & sports operations against real PostgreSQL (runtime role): event
// attendance by the activity's staff only, physical clearance dates recorded by
// the school nurse, family reads of their own learner, the
// db/152 RLS and append-only rules, and the teacher dashboard activities block.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("clubs & sports attendance and physicals against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, s = {}, team, club, game, meeting, future;
  const as = name => client(server.base, s[name]);
  const asApp = async (role, user, school, fn) => {
    const app = new pg.Client(db.appUrl); await app.connect();
    try {
      await app.query("BEGIN");
      for (const [k, v] of [["app.district_id", ID.d1], ["app.user_id", user], ["app.role", role], ["app.school_id", school || ""]]) await app.query("SELECT set_config($1,$2,true)", [k, v]);
      return await fn(app);
    } finally { await app.query("ROLLBACK").catch(() => {}); await app.end(); }
  };
  const event = async (activityId, title, offsetHours) => (await admin.query(
    `INSERT INTO school_events(district_id,school_id,activity_id,title,starts_at,ends_at,status,created_by)
     VALUES($1,$2,$3,$4,now()+make_interval(hours=>$5::int),now()+make_interval(hours=>$5::int+2),'published',$6) RETURNING id`,
    [ID.d1, ID.s1, activityId, title, offsetHours, USERS.p1[0]])).rows[0].id;

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    const NURSE = "a0000000-0000-4000-8000-0000000000d1", PU9 = "a0000000-0000-4000-8000-0000000000d2", STU9 = "b0000000-0000-4000-8000-0000000000d2";
    await admin.query("INSERT INTO users(id,oidc_issuer,oidc_subject,display_name,email) VALUES ($1,$2,'ns1','Nurse S1','ns1@d1.test'),($3,$2,'pu9','Pupil Nine','pu9@d1.test')", [NURSE, idp.issuer, PU9]);
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES ($1,$2,$3,'nurse',true),($4,$2,$3,'pupil',true)", [NURSE, ID.d1, ID.s1, PU9]);
    await admin.query("INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level) VALUES ($1,$2,$3,'S1-900','Ninth Grader','9')", [STU9, ID.d1, ID.s1]);
    await admin.query("INSERT INTO student_user_links(district_id,student_id,user_id,relationship,status) VALUES ($1,$2,$3,'pupil','active')", [ID.d1, STU9, PU9]);
    for (const name of ["p1", "t1", "vp1", "pa", "pb", "pu", "supt1"]) s[name] = await login(server.base, idp, name, { email_verified: true });
    for (const name of ["ns1", "pu9"]) s[name] = await login(server.base, idp, name, { email: `${name}@d1.test`, email_verified: true });

    team = (await as("p1")("POST", "/api/activities", { kind: "sport", title: "Falcons Soccer", status: "published" })).body.data;
    club = (await as("p1")("POST", "/api/activities", { kind: "club", title: "Robotics Club", status: "published" })).body.data;
    assert.equal((await as("p1")("POST", `/api/activities/${team.id}/staff`, { userId: USERS.t1[0], staffRole: "coach" })).status, 201);
    assert.equal((await as("p1")("POST", `/api/activities/${club.id}/staff`, { userId: USERS.t1[0], staffRole: "advisor" })).status, 201);
    assert.equal((await as("pu")("POST", `/api/activities/${team.id}/join`)).status, 201);
    const clubJoin = await as("pu")("POST", `/api/activities/${club.id}/join`);
    assert.equal(clubJoin.status, 201);
    assert.equal(clubJoin.body.data.status, "pending", "grade 3 needs guardian approval for clubs");
    assert.equal((await as("pb")("POST", `/api/activity-memberships/${clubJoin.body.data.id}/consent`, { decision: "active" })).status, 404, "unrelated parent cannot approve");
    const consent = await as("pa")("POST", `/api/activity-memberships/${clubJoin.body.data.id}/consent`, { decision: "active" });
    assert.equal(consent.status, 200, JSON.stringify(consent.body));
    assert.equal(consent.body.data.status, "active");
    const hsJoin = await as("pu9")("POST", `/api/activities/${club.id}/join`);
    assert.equal(hsJoin.status, 201);
    assert.equal(hsJoin.body.data.status, "active", "grade 9+ joins clubs directly");
    assert.equal((await as("t1")("POST", `/api/activities/${team.id}/roster`, { studentId: ID.alice, jerseyNumber: 9 })).status, 201);
    await admin.query("INSERT INTO activity_roster_entries(district_id,school_id,activity_id,student_id,jersey_number,added_by) VALUES($1,$2,$3,$4,4,$5)", [ID.d1, ID.s1, team.id, ID.bob, USERS.p1[0]]);
    game = await event(team.id, "Home game", -3);
    meeting = await event(club.id, "Build night", -2);
    future = await event(team.id, "Away game", 72);
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("APP-02: more than 500 finished events cannot hide an upcoming one from a family", async () => {
    await admin.query(
      `INSERT INTO school_events(district_id,school_id,activity_id,title,starts_at,ends_at,status,created_by)
       SELECT $1,$2,$3,'Old game '||n,now()-make_interval(days=>30+n),now()-make_interval(days=>30+n)+interval '2 hours','published',$4
         FROM generate_series(1,500) n`, [ID.d1, ID.s1, team.id, USERS.p1[0]]);
    try {
      const all = (await as("pa")("GET", "/api/events")).body.data;
      assert.equal(all.length, 500);
      assert.ok(!all.some(e => e.id === future), "the unfiltered list is cut off before the future event");
      const next = await as("pa")("GET", "/api/events?upcoming=true");
      assert.equal(next.status, 200, JSON.stringify(next.body));
      const ids = next.body.data.map(e => e.id);
      assert.ok(ids.includes(future));
      assert.ok(next.body.data.every(e => Date.parse(e.ends_at) >= Date.now() - 60_000), "no finished events");
      assert.ok(!ids.includes(game) && !ids.includes(meeting));
    } finally { await admin.query("DELETE FROM school_events WHERE district_id=$1 AND title LIKE 'Old game %'", [ID.d1]); }
  });

  it("APP-03: since= returns what ended after that time, and refuses a bad one", async () => {
    const ids = async q => (await as("t1")("GET", `/api/events?since=${q}`)).body.data.map(e => e.id);
    const hourAgo = await ids(new Date(Date.now() - 90 * 60_000).toISOString());
    assert.ok(hourAgo.includes(game) && hourAgo.includes(meeting) && hourAgo.includes(future));
    const now = await ids(new Date().toISOString());
    assert.ok(now.includes(future) && !now.includes(game) && !now.includes(meeting));
    const bad = await as("t1")("GET", "/api/events?since=yesterday");
    assert.deepEqual([bad.status, bad.body.error], [400, "invalid_since"]);
  });

  it("APP-02: activity and event lists page through every row the caller may see", async () => {
    for (const path of ["/api/activities", "/api/events"]) {
      const whole = (await as("pa")("GET", path)).body;
      assert.equal(whole.page.nextOffset, null, path);
      assert.ok(whole.data.length > 1, path);
      const seen = [];
      for (let offset = 0, pages = 0; offset !== null; pages++) {
        assert.ok(pages <= whole.data.length, "paging ends");
        const r = await as("pa")("GET", `${path}?limit=1&offset=${offset}`);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.data.length, 1, path);
        seen.push(r.body.data[0].id);
        offset = r.body.page.nextOffset;
      }
      assert.deepEqual(seen, whole.data.map(x => x.id), path);
    }
  });

  it("the coach lists the team for a game and marks attendance; the audit has counts only", async () => {
    const list = await as("t1")("GET", `/api/events/${game}/attendance`);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.deepEqual(list.body.data.students.map(x => x.name).sort(), ["Alice A", "Bob B"]);
    assert.equal(list.body.data.unmarked, 2);
    const put = await as("t1")("PUT", `/api/events/${game}/attendance`, { marks: [{ studentId: ID.alice, status: "present" }, { studentId: ID.bob, status: "excused" }] });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.equal(put.body.data.saved, 2);
    const again = await as("t1")("PUT", `/api/events/${game}/attendance`, { marks: [{ studentId: ID.bob, status: "late" }] });
    assert.equal(again.status, 200);
    const after = (await as("t1")("GET", `/api/events/${game}/attendance`)).body.data;
    assert.equal(after.unmarked, 0);
    assert.deepEqual(after.counts, { present: 1, late: 1, excused: 0, absent: 0 });
    const a = await admin.query("SELECT detail FROM audit_events WHERE resource_type='activity_event_attendance' ORDER BY occurred_at DESC LIMIT 1");
    assert.match(String(a.rows[0].detail), /present=0;late=1;excused=0;absent=0/);
  });

  it("club attendance covers members through their pupil link; future events and outsiders are refused", async () => {
    const list = await as("t1")("GET", `/api/events/${meeting}/attendance`);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.deepEqual(list.body.data.students.map(x => x.name).sort(), ["Alice A", "Ninth Grader"]);
    assert.equal((await as("t1")("PUT", `/api/events/${meeting}/attendance`, { marks: [{ studentId: ID.bob, status: "present" }] })).status, 409);
    assert.equal((await as("t1")("PUT", `/api/events/${future}/attendance`, { marks: [{ studentId: ID.alice, status: "present" }] })).body.error, "event_not_started");
    for (const who of ["pa", "pu"]) assert.equal((await as(who)("GET", `/api/events/${game}/attendance`)).status, 404, who);
    assert.equal((await as("vp1")("GET", `/api/events/${game}/attendance`)).status, 200, "school leadership can review attendance");
    assert.equal((await as("t1")("PUT", `/api/events/${game}/attendance`, { marks: [{ studentId: ID.alice, status: "here" }] })).status, 400);
    // The database refuses a non-staff write even without the route.
    await assert.rejects(asApp("teacher", USERS.vp1[0], ID.s1, c => c.query(
      "INSERT INTO activity_event_attendance(district_id,school_id,activity_id,event_id,student_id,status,marked_by) VALUES($1,$2,$3,$4,$5,'absent',$6)",
      [ID.d1, ID.s1, team.id, game, ID.alice, USERS.vp1[0]])), /row-level security|permission denied/);
  });

  it("the nurse records physical dates; the coach sees status, the family sees their own learner only", async () => {
    // Use the school's calendar date, not the runner's UTC date. Around
    // midnight UTC these can differ and a valid clearance appears future-dated.
    const today = (await admin.query("SELECT to_char((now() AT TIME ZONE timezone)::date, 'YYYY-MM-DD') AS day FROM schools WHERE id=$1", [ID.s1])).rows[0].day;
    const expDate = new Date(`${today}T12:00:00Z`);
    expDate.setUTCDate(expDate.getUTCDate() + 300);
    const exp = expDate.toISOString().slice(0, 10);
    assert.equal((await as("t1")("POST", `/api/students/${ID.alice}/physical-clearance`, { clearedOn: today, expiresOn: exp })).status, 403);
    const nurseRec = await as("ns1")("POST", `/api/students/${ID.bob}/physical-clearance`, { clearedOn: today, expiresOn: exp });
    assert.equal(nurseRec.status, 201, JSON.stringify(nurseRec.body));
    const rec = await as("ns1")("POST", `/api/students/${ID.alice}/physical-clearance`, { clearedOn: today, expiresOn: exp });
    assert.equal(rec.status, 201, JSON.stringify(rec.body));
    assert.equal(rec.body.data.status, "cleared");
    // The audit event names the clearance record, not the learner.
    const ev = (await admin.query("SELECT resource_id, detail FROM audit_events WHERE resource_type='physical_clearance' AND resource_id=$1", [rec.body.data.id])).rows;
    assert.deepEqual(ev.map(e => e.detail), [`expires=${exp}`]);
    const all = (await admin.query("SELECT detail FROM audit_events WHERE resource_type IN ('physical_clearance','physical_clearance_status')")).rows.map(e => e.detail).join(" ");
    for (const s of [ID.alice, ID.bob]) assert.ok(!all.includes(s), "no student ID in clearance audit details");
    assert.equal((await as("ns1")("POST", `/api/students/${ID.alice}/physical-clearance`, { clearedOn: exp, expiresOn: today })).status, 400);
    const team1 = await as("t1")("GET", `/api/activities/${team.id}/physicals`);
    assert.equal(team1.status, 200, JSON.stringify(team1.body));
    assert.ok(team1.body.data.students.every(st => !("clearedOn" in st)));
    assert.deepEqual(team1.body.data.summary, { cleared: 2, expiring: 0, expired: 0, missing: 0, not_cleared: 0 });
    assert.equal((await as("t1")("GET", `/api/activities/${club.id}/physicals`)).status, 400);
    assert.equal((await as("pa")("GET", `/api/activities/${team.id}/physicals`)).status, 404);
    const mine = await as("pa")("GET", `/api/students/${ID.alice}/physical-clearance`);
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(mine.body.data.status, "cleared");
    assert.equal((await as("pb")("GET", `/api/students/${ID.alice}/physical-clearance`)).status, 404);
    await assert.rejects(admin.query("UPDATE student_physical_clearances SET expires_on=expires_on+1"), /append-only/);
  });

  it("a learner reads only their own status; adults and a learner with nothing get none", async () => {
    const own = await as("pu")("GET", "/api/my/sports-clearance");
    assert.equal(own.status, 200, JSON.stringify(own.body));
    assert.deepEqual(own.body.data.map(r => r.status), ["cleared"]);
    for (const who of ["pa", "t1", "p1", "supt1"]) assert.equal((await as(who)("GET", "/api/my/sports-clearance")).status, 403, who);
    s.pu9 = await login(server.base, idp, "pu9", { email_verified: true });
    const none = await as("pu9")("GET", "/api/my/sports-clearance");
    assert.deepEqual([none.status, none.body.data], [200, []]);
  });

  it("physical reads follow family links across schools while staff stay school-scoped", async () => {
    for (const school of [null, ID.s2]) {
      await asApp("parent", USERS.pa[0], school, async c => {
        const access = await c.query("SELECT eduos_can_read_physical($1,$2) AS linked, eduos_can_read_physical($3,$2) AS mismatched", [ID.s1, ID.alice, ID.s2]);
        assert.deepEqual(access.rows[0], { linked: true, mismatched: false });
        assert.equal((await c.query("SELECT * FROM eduos_physical_status($1)", [ID.alice])).rowCount, 1);
        assert.equal((await c.query("SELECT * FROM eduos_physical_status($1)", [ID.bob])).rowCount, 0);
      });
    }
    const other = await asApp("principal", USERS.p1[0], ID.s2, c => c.query("SELECT * FROM eduos_physical_status($1)", [ID.alice]));
    assert.equal(other.rowCount, 0);
  });

  it("the teacher dashboard shows my clubs and teams with attendance still due", async () => {
    const r = await as("t1")("GET", "/api/teacher/dashboard");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const act = r.body.data.activities;
    assert.equal(act.count, 2);
    assert.equal(act.attendanceDue, 1, "the club meeting is unmarked; the game was marked");
    const soccer = act.items.find(x => x.title === "Falcons Soccer");
    assert.equal(soccer.role, "coach");
    assert.equal(soccer.nextEvent.title, "Away game");
  });

  it("ATH-07B: medical staff record through school-scoped functions and trainers never see raw rows", async () => {
    const path = id => `/api/students/${id}/physical-clearance`;
    const dates = { clearedOn: "2024-06-30" };
    const trainer = (await admin.query("INSERT INTO users(oidc_issuer,oidc_subject,display_name,email) VALUES($1,'at1','Trainer','at1@d1.test') RETURNING id", [idp.issuer])).rows[0].id;
    await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,'athletic_trainer',true)", [trainer, ID.d1, ID.s1]);
    s.at1 = await login(server.base, idp, "at1", { email: "at1@d1.test", email_verified: true });
    const sql = (query, params) => asApp("athletic_trainer", trainer, ID.s1, c => c.query(query, params));
    const policy = "/api/sports/eligibility/policy";
    for (const pair of [{ physicalExpiryMonth: 6 }, { physicalExpiryMonth: 2, physicalExpiryDay: 30 }])
      assert.equal((await as("supt1")("PATCH", policy, pair)).status, 400);
    const cutoff = { physicalExpiryMonth: 6, physicalExpiryDay: 30 };
    assert.equal((await as("p1")("PATCH", policy, cutoff)).status, 403);
    assert.equal((await as("supt1")("PATCH", policy, cutoff)).status, 200);
    await assert.rejects(admin.query("UPDATE sports_eligibility_policy SET physical_expiry_month=2 WHERE district_id=$1", [ID.d1]), e => e.code === "23514");
    const noCsrf = client(server.base, { ...s.at1, csrf: "" });
    assert.equal((await noCsrf("POST", path(ID.alice), dates)).status, 403);
    assert.equal((await as("at1")("POST", path(ID.alice), { clearedOn: "2024-02-30" })).status, 400);
    assert.equal((await as("supt1")("PATCH", policy, { physicalDays: 400 })).body.data.physicalExpiryDay, 30);
    for (const who of ["at1", "ns1"]) {
      assert.deepEqual((await as(who)("GET", "/api/sports/physical-teams")).body.data.map(t => t.id), [team.id]);
      const rec = await as(who)("POST", path(ID.alice), dates);
      assert.equal(rec.status, 201, JSON.stringify(rec.body));
      assert.equal(rec.body.data.expiresOn, dates.clearedOn);
      assert.equal((await as(who)("GET", path(ID.alice))).body.data.expiresOn, dates.clearedOn);
      const roster = await as(who)("GET", `/api/activities/${team.id}/physicals`);
      assert.equal(roster.body.data.students.length, 2);
      assert.equal((await as(who)("GET", `/api/activities/${club.id}/physicals`)).status, 404);
    }
    const next = await as("at1")("POST", path(ID.alice), { clearedOn: "2024-07-01", expiresOn: "" });
    assert.equal(next.body.data.expiresOn, "2025-06-30");
    const explicit = await as("at1")("POST", path(ID.alice), { ...dates, expiresOn: "2025-03-01" });
    assert.equal(explicit.body.data.expiresOn, "2025-03-01");
    assert.equal((await as("supt1")("PATCH", policy, { physicalExpiryDay: null, physicalExpiryMonth: null })).status, 200);
    assert.equal((await as("at1")("GET", path(ID.alice))).body.data.expiresOn, "2025-03-01");
    assert.equal((await sql("SELECT * FROM eduos_record_physical($1,current_date-1,current_date+1)", [ID.alice])).rowCount, 1);
    await assert.rejects(sql("INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by) VALUES($1,$2,$3,current_date-1,current_date+1,$4)",
      [ID.d1, ID.s1, ID.alice, trainer]), /row-level security/);
    for (const table of ["students", "school_activities", "activity_roster_entries", "student_physical_clearances"])
      assert.equal((await sql(`SELECT 1 FROM ${table}`)).rowCount, 0);
    const ninth = (await admin.query("SELECT id FROM students WHERE local_student_number='S1-900'")).rows[0].id;
    for (const id of [ninth, ID.carol, ID.xavier]) {
      assert.equal((await as("at1")("GET", path(id))).status, 404);
      assert.equal((await as("at1")("POST", path(id), dates)).status, 404);
      assert.equal((await sql("SELECT * FROM eduos_record_physical($1,current_date-1,current_date+1)", [id])).rowCount, 0);
    }
    for (const [district, school, user] of [[ID.d1, ID.s2, USERS.p2[0]], [ID.d2, ID.sd2, USERS.supt2[0]]]) {
      const other = await admin.query("INSERT INTO school_activities(district_id,school_id,kind,title,status,created_by) VALUES($1,$2,'sport','Other team','published',$3) RETURNING id", [district, school, user]);
      assert.equal((await as("at1")("GET", `/api/activities/${other.rows[0].id}/physicals`)).status, 404);
    }
    await admin.query("UPDATE activity_roster_entries SET status='inactive' WHERE student_id=$1", [ID.bob]);
    assert.equal((await as("at1")("GET", path(ID.bob))).status, 404);
    assert.equal((await as("at1")("POST", path(ID.bob), dates)).status, 404);
    const totals = (await as("supt1")("GET", `/api/activities/${team.id}/physicals`)).body.data;
    assert.deepEqual(totals.students, []);
    assert.equal(totals.summary.expired, 1);
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [trainer]);
    assert.equal((await sql("SELECT * FROM eduos_physical_teams()")).rowCount, 0);
    assert.equal((await sql("SELECT * FROM eduos_physical_status($1)", [ID.alice])).rowCount, 0);
    assert.equal((await sql("SELECT * FROM eduos_record_physical($1,current_date-1,current_date+1)", [ID.alice])).rowCount, 0);
    for (const method of ["GET", "POST"]) assert.ok([401, 403, 404].includes((await as("at1")(method, path(ID.alice), method === "POST" ? dates : undefined)).status));
  });

  it("only medical staff may insert, including when bypassing the API", async () => {
    const path = `/api/students/${ID.alice}/physical-clearance`;
    const insert = "INSERT INTO student_physical_clearances(district_id,school_id,student_id,cleared_on,expires_on,recorded_by) VALUES($1,$2,$3,current_date,current_date+30,$4)";
    const nurse = (await admin.query("SELECT id FROM users WHERE oidc_subject='ns1'")).rows[0].id;
    const raw = (role, user, school, student = ID.alice) => asApp(role, user, school, c => c.query(insert, [ID.d1, ID.s1, student, user]));
    assert.equal((await raw("nurse", nurse, ID.s1)).rowCount, 1);
    await assert.rejects(raw("nurse", nurse, ID.s1, ID.carol), /row-level security/);
    await assert.rejects(raw("nurse", nurse, ID.s2), /row-level security/);
    await admin.query("INSERT INTO custody_scope_settings(district_id,school_id,parent_app,updated_by) VALUES($1,$2,true,$3)", [ID.d1, ID.s1, USERS.p1[0]]);
    await admin.query("INSERT INTO student_custody_restrictions(district_id,school_id,student_id,restricted_user_id,kind,basis,set_by) VALUES($1,$2,$3,$4,'court_order','Test order',$5)", [ID.d1, ID.s1, ID.alice, USERS.pa[0], USERS.p1[0]]);
    const actors = [["p1", "principal"], ["vp1", "vice_principal"], ["t1", "teacher"], ["tp", "teacher"], ["supt1", "superintendent"], ["pa", "parent"]];
    s.tp = await login(server.base, idp, "tp", { email_verified: true });
    for (const role of ["chief_of_staff", "it_admin", "coach", "teacher"]) {
      const email = `${role}@d1.test`;
      const id = (await admin.query("INSERT INTO users(oidc_issuer,oidc_subject,display_name,email) VALUES($1,$2,$2,$3) RETURNING id", [idp.issuer, role, email])).rows[0].id;
      const school = ["coach", "teacher"].includes(role) ? ID.s1 : null;
      await admin.query("INSERT INTO memberships(user_id,district_id,school_id,role,is_default) VALUES($1,$2,$3,$4,true)", [id, ID.d1, school, role]);
      s[role] = await login(server.base, idp, role, { email, email_verified: true });
      actors.push([role, role, id, school]);
    }
    await admin.query("INSERT INTO school_athletic_directors(district_id,school_id,user_id,assigned_by) VALUES($1,$2,$3,$4)", [ID.d1, ID.s1, USERS.tp[0], USERS.p1[0]]);
    for (const [name, role, id = USERS[name][0], school = name === "supt1" ? null : ID.s1] of actors) {
      assert.equal((await as(name)("POST", path, { clearedOn: "2024-01-01" })).status, 403, name);
      await assert.rejects(raw(role, id, school), /row-level security/, name);
      const result = await asApp(role, id, school, c => c.query("SELECT * FROM eduos_record_physical($1,current_date-1,current_date+1)", [ID.alice]));
      assert.equal(result.rowCount, 0, name);
      assert.equal((await as(name)("GET", path)).status, ["p1", "vp1", "t1", "tp"].includes(name) ? 200 : 404, name);
    }
    await admin.query("UPDATE memberships SET status='disabled' WHERE user_id=$1", [nurse]);
    await assert.rejects(raw("nurse", nurse, ID.s1), /row-level security/);
    const denied = await asApp("nurse", nurse, ID.s1, c => c.query("SELECT * FROM eduos_physical_status($1)", [ID.alice]));
    assert.equal(denied.rowCount, 0);
  });
});
