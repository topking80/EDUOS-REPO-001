// INF-11 (docs/PERFORMANCE.md): a school day's requests, many sessions at once, judged by the
// service level objectives in src/slo.js. Set EDUOS_LOAD=1; without it the run is skipped.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { LATENCY_THRESHOLD_SECONDS, SLOS } from "../../src/slo.js";
import { PG_URL, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client, setDaytimeSchoolZone } from "./harness.js";

const skip = PG_URL && process.env.EDUOS_LOAD ? false : "set EDUOS_TEST_PG_URL and EDUOS_LOAD=1";
const setting = (name, fallback) => {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive whole number`);
  return value;
};

describe("load: a school day against the running server", { skip, timeout: 900_000 }, () => {
  let db, idp, server, admin, SESSIONS, SECONDS, STUDENTS;
  const roster = [];

  before(async () => {
    SESSIONS = setting("EDUOS_LOAD_SESSIONS", 50);
    SECONDS = setting("EDUOS_LOAD_SECONDS", 30);
    STUDENTS = setting("EDUOS_LOAD_STUDENTS", 2000);
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out.slice(-2000));
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    await setDaytimeSchoolZone(admin);
    await admin.query(`INSERT INTO students(id,district_id,school_id,local_student_number,display_name,grade_level)
      SELECT gen_random_uuid(),$1,$2,'LD-'||g,'Load Student '||lpad(g::text,6,'0'),'4' FROM generate_series(1,$3::int) g`, [ID.d1, ID.s1, STUDENTS]);
    const own = await admin.query(`INSERT INTO teacher_student_rosters(district_id,school_id,teacher_user_id,student_id,created_by)
      SELECT $1,$2,$3,id,$4 FROM students WHERE local_student_number LIKE 'LD-%' ORDER BY local_student_number LIMIT 30 RETURNING student_id`,
    [ID.d1, ID.s1, USERS.t1[0], USERS.p1[0]]);
    roster.push(...own.rows.map(r => r.student_id));
    await admin.query("ANALYZE");
    // Many sessions share each account here, so the per-account ceiling is lifted: this measures the server, not the limiter.
    server = await startServer({ ...env, DATABASE_URL: db.appUrl, API_RATE_LIMIT_PER_MINUTE: "100000" });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop?.(); });

  it("meets the availability and latency objectives", async () => {
    const today = (await admin.query("SELECT eduos_school_today($1)::text AS d", [ID.s1])).rows[0].d;
    const poll = ["GET", "/api/notifications?summary=1"];
    const launch = [["GET", "/api/me"], poll, ["GET", "/api/safety/status"], ["GET", "/api/assignments"]];
    const days = {
      t1: [...launch, ["GET", `/api/attendance/day?date=${today}`], ["POST", "/api/attendance"], poll],
      p1: [...launch, ["GET", `/api/attendance/day?date=${today}&limit=50`], ["GET", "/api/students"], poll],
      supt1: [...launch, ["GET", `/api/attendance/day?date=${today}&limit=50`], poll],
      pa: [...launch, poll, poll],
      pu: [...launch, poll, poll]
    };
    // One sign-in per account, shared: the server keeps only a few sessions per user.
    const signedIn = {};
    for (const who of Object.keys(days)) signedIn[who] = client(server.base, await login(server.base, idp, who, { email_verified: true }));
    const names = Object.keys(days);
    const sessions = Array.from({ length: SESSIONS }, (_, i) => ({ who: names[i % names.length], call: signedIn[names[i % names.length]] }));

    const timings = new Map(), failures = new Map();
    const end = performance.now() + SECONDS * 1000;
    let marks = 0;
    await Promise.all(sessions.map(async ({ who, call }, n) => {
      for (let step = n; performance.now() < end; step++) {
        const [method, path] = days[who][step % days[who].length];
        const body = method === "POST" ? { studentId: roster[marks++ % roster.length], eventDate: today, status: "present" } : undefined;
        const route = `${who} ${method} ${path.split("?")[0]}`;
        const started = performance.now();
        const { status, body: answer } = await call(method, path, body);
        if (!timings.has(route)) timings.set(route, []);
        timings.get(route).push(performance.now() - started);
        if (status >= 300) failures.set(`${route} ${status}`, JSON.stringify(answer));
      }
    }));

    const at = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
    const all = [...timings.values()].flat().sort((a, b) => a - b);
    console.log(`[load] ${SESSIONS} sessions, ${SECONDS}s, ${STUDENTS} students: ${all.length} requests, ${Math.round(all.length / SECONDS)}/s`);
    for (const [route, times] of [...timings].sort()) {
      times.sort((a, b) => a - b);
      console.log(`[load] ${route}: n=${times.length} p50=${at(times, 0.5).toFixed(0)} p99=${at(times, 0.99).toFixed(0)} max=${times.at(-1).toFixed(0)} ms`);
    }
    assert.deepEqual([...failures], [], "every request in this mix is one the role may make");
    const target = SLOS.find(s => s.id === "latency").objective;
    const within = all.filter(ms => ms <= LATENCY_THRESHOLD_SECONDS * 1000).length / all.length;
    console.log(`[load] ${(within * 100).toFixed(2)}% within ${LATENCY_THRESHOLD_SECONDS}s (objective ${target * 100}%)`);
    assert.ok(within >= target, `${(within * 100).toFixed(2)}% within ${LATENCY_THRESHOLD_SECONDS}s`);
  });
});
