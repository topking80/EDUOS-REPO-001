import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import pg from "pg";
import { PG_URL, createDatabase, baseEnv } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("migrator with a one-connection pool", { skip }, () => {
  let db;
  after(async () => { await db?.drop(); });

  it("applies migrations while holding its advisory lock on the only connection", async () => {
    db = await createDatabase();
    const env = baseEnv({
      DATABASE_URL: db.adminUrl,
      DATABASE_POOL_MAX: "1",
      MIGRATE_APPLY_GRANTS: "false"
    });
    const child = spawn(process.execPath, ["src/migrate.js"], { cwd: new URL("../../", import.meta.url), env });
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; });
    child.stderr.on("data", chunk => { output += chunk; });
    let timer;
    const result = await Promise.race([
      new Promise(resolve => child.once("exit", code => resolve({ code }))),
      new Promise(resolve => { timer = setTimeout(() => { child.kill("SIGKILL"); resolve({ timeout: true }); }, 60000); })
    ]);
    clearTimeout(timer);
    assert.equal(result.timeout, undefined, `migrator timed out; output: ${output}`);
    assert.equal(result.code, 0, output);
    assert.match(output, /001_initial\.sql applied/);

    const check = new pg.Client(db.adminUrl);
    await check.connect();
    try {
      const { rows: [row] } = await check.query("SELECT count(*)::int AS count FROM schema_migrations");
      assert.ok(row.count > 0, "migrations were recorded in the scratch database");
    } finally { await check.end(); }
  });
});
