// INF-16 (docs/ROLLBACK.md): the release you would roll back to, run against this checkout's schema.
// Set EDUOS_ROLLBACK_FROM to that release's commit; without it the rehearsal is skipped.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PG_URL, ROOT, USERS, startIdp, baseEnv, run, createDatabase, seed, startServer, login } from "./harness.js";

const FROM = process.env.EDUOS_ROLLBACK_FROM || "";
const skip = PG_URL && FROM ? false : "set EDUOS_TEST_PG_URL and EDUOS_ROLLBACK_FROM=<commit of the previous release>";

describe(`rollback rehearsal: ${FROM.slice(0, 12)} on this schema`, { skip, timeout: 900_000 }, () => {
  let tmp, old, idp, database, server;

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
    // Upgrade with this release, then roll back: the previous release's migrator runs, as a redeploy would.
    for (const cwd of [ROOT, old]) {
      const migrated = await run(["src/migrate.js"], owner, cwd);
      const why = migrated.out.split("\n").find(l => /^error:/.test(l.trim()))?.trim() || migrated.out.slice(-600);
      assert.equal(migrated.code, 0, cwd === old
        ? `This schema can't be rolled back to ${sha.slice(0, 12)}: its migrator failed (${why}). See docs/ROLLBACK.md.`
        : `this release's migrator failed: ${why}`);
    }
    await seed(database.adminUrl, idp.issuer);
    server = await startServer(baseEnv({ DATABASE_URL: database.appUrl, OIDC_ISSUER: idp.issuer }), old);
  });

  after(async () => {
    await server?.stop();
    await database?.drop();
    await idp?.close();
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  it("starts, and no list or summary route the previous release serves fails", async () => {
    const health = await fetch(`${server.base}/health`);
    assert.equal(health.status, 200, await health.text());

    // shortcut: literal GET paths with no parameters only; writes and by-id reads are rehearsed by hand.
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
