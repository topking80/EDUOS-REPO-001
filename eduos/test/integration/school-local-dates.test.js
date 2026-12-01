// Family-local calendar dates must not depend on the server's UTC date.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { ID, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client, PG_URL } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const dayIn = z => new Intl.DateTimeFormat("en-CA", { timeZone: z, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const utc = () => new Date().toISOString().slice(0, 10);
const ZONE = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].find(z => dayIn(z) !== utc());
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

describe("homeschool dates use the family's calendar", { skip }, () => {
  let db, idp, server; const s = {};
  const as = name => client(server.base, s[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const switchTo = async (name, kind, membershipId) => {
    const r = await fetch(`${server.base}/api/session/context`, { method: "POST", headers: { "content-type": "application/json", cookie: s[name].cookie, "x-csrf-token": s[name].csrf },
      body: JSON.stringify({ kind, membershipId }) });
    const j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
    s[name] = { cookie: r.headers.getSetCookie().map(c => c.split(";")[0]).find(c => !c.endsWith("=")), csrf: j.csrfToken };
  };

  before(async () => {
    assert.ok(ZONE, "one of the two extreme time zones differs from UTC at every instant");
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    s.pa = await login(server.base, idp, "pa", { email_verified: true });
  });
  after(async () => { await server?.stop(); await idp?.close(); await db?.drop(); });

  it("uses family-local today for attendance, course and goal completion, reading and future work checks", async () => {
    const f = ok(await as("pa")("POST", "/api/homeschool/families", { name: "Local Calendar Homeschool", timeZone: ZONE }), 201);
    await switchTo("pa", "homeschool_family", f.membershipId);
    const kid = ok(await as("pa")("POST", "/api/homeschool/learners", { displayName: "Tui", gradeBand: "5" }), 201).id;
    const today = dayIn(ZONE);
    ok(await as("pa")("POST", `/api/homeschool/learners/${kid}/attendance`, { day: today, minutes: 240 }), 201);
    assert.equal((await as("pa")("POST", `/api/homeschool/learners/${kid}/attendance`, { day: shift(today, 1), minutes: 240 })).status, 400, "family tomorrow is refused");
    const goal = ok(await as("pa")("POST", `/api/homeschool/learners/${kid}/goals`, { text: "Learn the times tables" }), 201).id;
    assert.equal(ok(await as("pa")("PATCH", `/api/homeschool/goals/${goal}`, { status: "met" })).metOn, today);

    const [year, month] = today.split("-").map(Number);
    const schoolYear = month >= 7 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
    const course = ok(await as("pa")("POST", `/api/homeschool/learners/${kid}/courses`, { title: "Local calendar course", schoolYear }), 201);
    const completed = ok(await as("pa")("PATCH", `/api/homeschool/courses/${course.id}`, { status: "completed" }));
    assert.equal(completed.completedOn, today, "course completion uses family-local today");

    const reading = ok(await as("pa")("POST", `/api/homeschool/learners/${kid}/reading`, { title: "Local calendar reading", status: "finished" }), 201);
    assert.equal(reading.startedOn, today);
    assert.equal(reading.finishedOn, today);
    const readingList = ok(await as("pa")("GET", `/api/homeschool/learners/${kid}/reading`));
    assert.equal(readingList.totals.finishedThisSchoolYear, 1, "reading school-year tally uses family-local today");

    const work = await as("pa")("POST", `/api/homeschool/learners/${kid}/work`, { title: "Future work", kind: "assignment", doneOn: shift(today, 1) });
    assert.equal(work.status, 400, "future work date is refused in the family's timezone");
  });
});
