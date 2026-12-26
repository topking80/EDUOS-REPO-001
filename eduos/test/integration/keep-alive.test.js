import assert from "node:assert/strict";
import { test } from "node:test";
import { PG_URL, baseEnv, createDatabase, run, startServer } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

test("HTTP keep-alive outlasts a 60-second proxy idle timeout", { skip }, async () => {
  const db = await createDatabase();
  let server;
  try {
    const env = baseEnv({ EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });

    const response = await fetch(`${server.base}/health`);
    await response.text();
    assert.equal(response.status, 200);
    const keepAlive = response.headers.get("keep-alive");
    const timeout = /\btimeout=(\d+)\b/i.exec(keepAlive ?? "");
    assert.ok(timeout && Number(timeout[1]) >= 61, `Expected keep-alive timeout of at least 61 seconds, got ${keepAlive}`);
  } finally {
    await server?.stop();
    await db.drop();
  }
});
