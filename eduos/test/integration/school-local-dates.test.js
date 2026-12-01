// "Today" is the school's or the family's own date, not UTC's, against real
// PostgreSQL as the runtime role. At any moment one of two zones is on a
// different date from UTC: Kiritimati (UTC+14) from 10:00 UTC, Pago Pago
// (UTC-11) before 11:00 UTC. The test uses whichever is, so it fails without
// the fix at any time of day.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client, PG_URL } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const dayIn = z => new Intl.DateTimeFormat("en-CA", { timeZone: z, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const utc = () => new Date().toISOString().slice(0, 10);
const ZONE = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].find(z => dayIn(z) !== utc());
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

describe("dates are the school's or family's own", { skip }, () => {
  let db, idp, server, admin; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const switchTo = async (name, kind, membershipId) => {
    const r = await fetch(`${server.base}/api/session/context`, { method: "POST", headers: { "content-type": "application/json", cookie: s[name].cookie, "x-csrf-token": s[name].csrf },
      body: JSON.stringify({ kind, membershipId }) });
    const j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
    s[name] = { cookie: r.headers.getSetCookie().map(c => c.split(";")[0]).find(c => !c.endsWith("=")), csrf: j.csrfToken };
  };

  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await admin.query("UPDATE schools SET timezone=$1 WHERE id=$2", [ZONE, ID.s1]);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["pa", "pb", "p1"]) s[n] = await login(server.base, idp, n, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("the zone in use is on a different date from UTC right now", () => {
    assert.ok(ZONE, "one of the two zones always differs from UTC");
    assert.notEqual(dayIn(ZONE), utc());
  });

  it("a homeschool family logs attendance for its own today, never its tomorrow, and a goal met today is dated today", async () => {
    const f = ok(await as("pa")("POST", "/api/homeschool/families", { name: "Far Away Homeschool", timeZone: ZONE }), 201);
    await switchTo("pa", "homeschool_family", f.membershipId);
    const kid = ok(await as("pa")("POST", "/api/homeschool/learners", { displayName: "Tui", gradeBand: "5" }), 201).id;
    const today = dayIn(ZONE);
    ok(await as("pa")("POST", `/api/homeschool/learners/${kid}/attendance`, { day: today, minutes: 240 }), 201);
    assert.equal((await as("pa")("POST", `/api/homeschool/learners/${kid}/attendance`, { day: shift(today, 1), minutes: 240 })).status, 400, "tomorrow is refused");
    const goal = ok(await as("pa")("POST", `/api/homeschool/learners/${kid}/goals`, { text: "Learn the times tables" }), 201).id;
    assert.equal(ok(await as("pa")("PATCH", `/api/homeschool/goals/${goal}`, { status: "met" })).metOn, today);
    const course = ok(await as("pa")("POST", `/api/homeschool/learners/${kid}/courses`, { title: "Local calendar course", schoolYear: today.slice(0,4)+"-"+(Number(today.slice(0,4))+1) }), 201);
    const completed = ok(await as("pa")("PATCH", `/api/homeschool/courses/${course.id}`, { status: "completed" }));
    assert.equal(completed.completedOn, today, "course completion uses the family's date");
    const reading = ok(await as("pa")("POST", `/api/homeschool/learners/${kid}/reading`, { title: "Local calendar reading", status: "finished" }), 201);
    assert.equal(reading.startedOn, today);
    assert.equal(reading.finishedOn, today);
    const readingList = ok(await as("pa")("GET", `/api/homeschool/learners/${kid}/reading`));
    assert.equal(readingList.totals.finishedThisSchoolYear, 1, "reading school-year tally uses the family's date");
    const work = await as("pa")("POST", `/api/homeschool/learners/${kid}/work`, { title: "Future work", kind: "assignment", doneOn: shift(today, 1) });
    assert.equal(work.status, 400, "future work date is refused in the family's timezone");
  });

  it("a private school's attendance page opens on the school's today", async () => {
    const r = ok(await as("pb")("POST", "/api/private-school/schools", { legalName: "Far Away Academy, Inc.", displayName: "Far Away Academy", campusName: "Main", timeZone: ZONE }), 201);
    await switchTo("pb", "private_school", r.membershipId);
    assert.equal(ok(await as("pb")("GET", "/api/private-school/attendance")).day, dayIn(ZONE));
  });

  it("a staff checklist tick counts for the school's day, which the staff workspace and the teacher dashboard share", async () => {
    const item = (await admin.query(`WITH c AS (INSERT INTO school_staff_checklists(district_id,school_id,title,domain,cadence,created_by)
        VALUES($1,$2,'Library open','library','daily',$3) RETURNING id)
      INSERT INTO school_staff_checklist_items(checklist_id,label,position) SELECT id,'Unlock the doors',0 FROM c RETURNING id`, [ID.d1, ID.s1, USERS.p1[0]])).rows[0].id;
    ok(await as("p1")("POST", `/api/staff-workspace/checklists/${item}/complete`, {}));
    const run = (await admin.query("SELECT run_date::text AS d FROM school_staff_checklist_runs WHERE item_id=$1", [item])).rows;
    assert.deepEqual(run, [{ d: dayIn(ZONE) }]);
    const row = ok(await as("p1")("GET", "/api/staff-workspace")).checklists.find(x => x.item_id === item);
    assert.ok(row?.completed_at, "the workspace shows it ticked today");
  });
});
