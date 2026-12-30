// INF-16 (docs/ROLLBACK.md): the release you would roll back to, run against this checkout's schema.
// Set EDUOS_ROLLBACK_FROM to that release's commit; without it the rehearsal is skipped.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { PG_URL, ROOT, ID, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const FROM = process.env.EDUOS_ROLLBACK_FROM || "";
const skip = PG_URL && FROM ? false : "set EDUOS_TEST_PG_URL and EDUOS_ROLLBACK_FROM=<commit of the previous release>";

describe(`rollback rehearsal: ${FROM.slice(0, 12)} on this schema`, { skip, timeout: 900_000 }, () => {
  let tmp, old, idp, database, upgraded, server, today;
  const sessions = {}, written = {};
  // The sessions are opened on the new release and used on both, as a signed-in person's would be.
  const as = name => client(server.base, sessions[name]);
  const ok = (r, code = 200) => { assert.equal(r.status, code, JSON.stringify(r.body)); return r.body.data; };
  const refused = (r, error) => assert.deepEqual([r.status, r.body?.error], [404, error]);

  before(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), "eduos-rollback-"));
    old = path.join(tmp, "eduos");
    // FROM is resolved to a commit first, so it can't be read as a git or tar option.
    const sha = execFileSync("git", ["rev-parse", "--verify", "--end-of-options", `${FROM}^{commit}`], { cwd: ROOT, encoding: "utf8" }).trim();
    execFileSync("git", ["archive", "--output", path.join(tmp, "old.tar"), sha, "."], { cwd: ROOT });
    execFileSync("mkdir", [old]);
    execFileSync("tar", ["-xf", path.join(tmp, "old.tar"), "-C", old]);
    const lock = dir => readFile(path.join(dir, "package-lock.json"), "utf8");
    if (await lock(old) === await lock(ROOT)) await symlink(path.join(ROOT, "node_modules"), path.join(old, "node_modules"));
    else execFileSync("npm", ["ci", "--ignore-scripts"], { cwd: old, stdio: "inherit" });

    idp = await startIdp();
    database = await createDatabase();
    const owner = { ...baseEnv(), DATABASE_URL: database.ownerUrl, EDUOS_APP_ROLE: database.names.app };
    // Upgrade with this release and use it, then roll back: the previous release's migrator runs, as a redeploy would.
    const migrate = async cwd => {
      const migrated = await run(["src/migrate.js"], owner, cwd);
      const why = migrated.out.split("\n").find(l => /^error:/.test(l.trim()))?.trim() || migrated.out.slice(-600);
      assert.equal(migrated.code, 0, cwd === old
        ? `This schema can't be rolled back to ${sha.slice(0, 12)}: its migrator failed (${why}). See docs/ROLLBACK.md.`
        : `this release's migrator failed: ${why}`);
    };
    const env = baseEnv({ DATABASE_URL: database.appUrl, OIDC_ISSUER: idp.issuer });
    await migrate(ROOT);
    await seed(database.adminUrl, idp.issuer);
    upgraded = await startServer(env);
    await writeOnThisRelease();
    await upgraded.stop();
    await migrate(old);
    server = await startServer(env, old);
  });

  async function writeOnThisRelease() {
    const admin = new pg.Client(database.adminUrl); await admin.connect();
    try { today = (await admin.query("SELECT (now() AT TIME ZONE timezone)::date::text AS day FROM schools WHERE id=$1", [ID.s1])).rows[0].day; }
    finally { await admin.end(); }
    for (const name of ["supt1", "supt2", "p1", "t1", "pa", "pu"]) sessions[name] = await login(upgraded.base, idp, name);
    const on = name => client(upgraded.base, sessions[name]);
    ok(await on("p1")("POST", "/api/rosters", { teacherUserId: USERS.t1[0], studentId: ID.alice }), 201);
    written.assignment = ok(await on("t1")("POST", "/api/assignments", { title: "Set before the rollback", instructions: "Read chapter 2" }), 201).id;
    written.submission = ok(await on("pu")("POST", `/api/assignments/${written.assignment}/submit`, { studentId: ID.alice, responseText: "Chapter 2 notes" })).id;
    ok(await on("t1")("POST", `/api/assignments/${written.assignment}/submissions/${written.submission}/grade`, { score: 91, feedback: "Clear notes" }));
    ok(await on("p1")("POST", "/api/attendance", { studentId: ID.alice, eventDate: today, status: "absent" }), 201);
  }

  after(async () => {
    await upgraded?.stop();
    await server?.stop();
    await database?.drop();
    await idp?.close();
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  // One child's attendance today, as their parent sees it.
  const aliceToday = async () => ok(await as("pa")("GET", "/api/attendance")).filter(e => e.student_id === ID.alice && e.event_date === today).map(e => e.status);

  it("reads what the newer release wrote", async () => {
    assert.equal(ok(await as("t1")("GET", `/api/students/${ID.alice}`)).display_name, "Alice A", "the roster entry added before the rollback");
    const teacher = ok(await as("t1")("GET", `/api/learning/assignments/${written.assignment}`));
    assert.equal(teacher.title, "Set before the rollback");
    assert.deepEqual(teacher.submissions.map(x => [x.id, x.response_text, x.score, x.feedback]), [[written.submission, "Chapter 2 notes", 91, "Clear notes"]]);
    const learner = ok(await as("pu")("GET", `/api/learning/assignments/${written.assignment}`));
    assert.deepEqual([learner.submission.score, learner.submission.feedback], [91, "Clear notes"]);
    assert.deepEqual(await aliceToday(), ["absent"]);
  });

  it("answers reads by id, and refuses another district", async () => {
    for (const route of [`/api/students/${ID.alice}`, `/api/student-360/${ID.alice}`, `/api/students/${ID.alice}/guardians`]) {
      ok(await as("p1")("GET", route));
      refused(await as("supt2")("GET", route), "student_not_found");
    }
    for (const id of [ID.draft, written.assignment]) {
      ok(await as("p1")("GET", `/api/learning/assignments/${id}`));
      refused(await as("supt2")("GET", `/api/learning/assignments/${id}`), "assignment_not_found");
    }
    refused(await as("pu")("GET", `/api/learning/assignments/${ID.draft}`), "assignment_not_found");
    // The refusals are about the district, not the account: each superintendent reads their own.
    ok(await as("supt2")("GET", `/api/students/${ID.xavier}`));
    refused(await as("supt1")("GET", `/api/students/${ID.xavier}`), "student_not_found");
    assert.equal(ok(await as("p1")("GET", `/api/assignments/${written.assignment}/submissions`)).length, 1);
    assert.deepEqual(ok(await as("supt2")("GET", `/api/assignments/${written.assignment}/submissions`)), []);
  });

  it("writes assignments, submissions, grades and attendance, and refuses another district's writes", async () => {
    const id = ok(await as("t1")("POST", "/api/assignments", { title: "Set after the rollback", instructions: "Read chapter 3" }), 201).id;
    ok(await as("t1")("PATCH", `/api/assignments/${id}`, { title: "Edited after the rollback" }));
    ok(await as("t1")("PATCH", `/api/assignments/${written.assignment}`, { instructions: "Read chapters 2 and 3" }));
    const submission = ok(await as("pu")("POST", `/api/assignments/${id}/submit`, { studentId: ID.alice, responseText: "Chapter 3 notes" })).id;
    ok(await as("t1")("POST", `/api/assignments/${id}/submissions/${submission}/grade`, { score: 84, feedback: "Add a summary" }));
    // A correction to the mark the newer release recorded, and a first mark for another learner.
    ok(await as("t1")("POST", "/api/attendance", { studentId: ID.alice, eventDate: today, status: "tardy" }), 201);
    ok(await as("p1")("POST", "/api/attendance", { studentId: ID.bob, eventDate: today, status: "present" }), 201);

    refused(await as("supt2")("PATCH", `/api/assignments/${id}`, { title: "Changed by another district" }), "assignment_not_found");
    refused(await as("supt2")("POST", `/api/assignments/${id}/submissions/${submission}/grade`, { score: 0, feedback: "" }), "submission_not_found");
    refused(await as("supt2")("POST", "/api/attendance", { studentId: ID.alice, eventDate: today, status: "excused" }), "student_not_found");

    // Read back after the refused writes, so they are shown to have changed nothing.
    const after = ok(await as("t1")("GET", `/api/learning/assignments/${id}`));
    assert.equal(after.title, "Edited after the rollback");
    assert.deepEqual(after.submissions.map(x => [x.id, x.response_text, x.score, x.feedback]), [[submission, "Chapter 3 notes", 84, "Add a summary"]]);
    assert.equal(ok(await as("t1")("GET", `/api/learning/assignments/${written.assignment}`)).instructions, "Read chapters 2 and 3");
    assert.deepEqual(await aliceToday(), ["tardy"]);
    assert.deepEqual(ok(await as("p1")("GET", `/api/attendance/day?date=${today}`)).counts, { present: 1, absent: 0, tardy: 1, excused: 0 });
  });

  it("starts, and no list or summary route the previous release serves fails", async () => {
    const health = await fetch(`${server.base}/health`);
    assert.equal(health.status, 200, await health.text());

    // shortcut: literal GET paths with no parameters only; the tests above cover a few by-id reads and writes, the rest are rehearsed by hand.
    const routes = new Set();
    for (const file of await readdir(path.join(old, "src"), { recursive: true })) {
      if (!file.endsWith(".js") || file.startsWith("master-control")) continue;
      const source = await readFile(path.join(old, "src", file), "utf8");
      for (const [, route] of source.matchAll(/\bapp\.get\(\s*["'`](\/api\/[^"'`$:*?]+)["'`]/g)) routes.add(route);
    }
    assert.ok(routes.size > 100, `only ${routes.size} routes found`);
    assert.ok(routes.has("/api/me"), "the previous release has no identity route to verify");

    const failed = new Map();
    let answered = 0;
    for (const sub of Object.keys(USERS)) {
      const { status, cookie } = await login(server.base, idp, sub);
      assert.equal(status, 303, `${sub}: sign-in failed`);
      assert.ok(cookie, `${sub}: no session cookie`);
      for (const route of routes) {
        // Read identity only; event streams never finish their body.
        const response = await fetch(server.base + route, { headers: { cookie }, signal: AbortSignal.timeout(30_000) })
          .catch(error => { throw new Error(`${sub} GET ${route}: ${error.name}`); });
        if (response.status === 200) answered++;
        if (response.status >= 500) failed.set(`${sub} ${route}`, `HTTP ${response.status}`);
        if (route === "/api/me") {
          assert.equal(response.status, 200, `${sub}: identity route failed`);
          assert.ok((await response.json()).userId === USERS[sub][0], `${sub}: wrong session identity`);
        } else await response.body?.cancel();
      }
    }
    const errors = server.log().split("\n").filter(l => /does not exist|permission denied/i.test(l));
    console.log(`${routes.size} routes, ${Object.keys(USERS).length} accounts, ${answered} answered 200`);
    assert.deepEqual([...failed], [], errors.slice(0, 5).join("\n"));
    assert.ok(answered > routes.size, `only ${answered} requests answered 200`);
  });
});
