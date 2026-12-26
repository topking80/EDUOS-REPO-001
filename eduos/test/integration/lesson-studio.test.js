import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PG_URL, baseEnv, createDatabase, startIdp, run, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";
const route = "/api/learning/lesson-studio";

describe("teacher-only Lesson Studio", { skip }, () => {
  let db, idp, server;
  const sessions = {};
  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["t1", "pu", "pa", "p1"]) {
      sessions[name] = await login(server.base, idp, name, { email_verified: true });
      assert.equal(sessions[name].status, 303);
    }
  });
  after(async () => { await server?.stop(); await idp?.close(); await db?.drop(); });
  it("serves an uncached HTML page to teachers and denies direct requests from other roles", async () => {
    for (const [name, expected] of [["t1", 200], ["pu", 403], ["pa", 403], ["p1", 403]]) {
      const result = await client(server.base, sessions[name])("GET", route);
      assert.equal(result.status, expected, name);
      assert.equal(result.headers.get("cache-control"), "no-store");
      if (expected === 200) {
        assert.match(result.headers.get("content-type"), /text\/html/);
        assert.match(result.body, /<h1>Lesson Studio<\/h1>/);
      } else assert.equal(result.body.error, "teachers_only", name);
    }
    const signedOut = await fetch(server.base + route);
    assert.equal(signedOut.status, 401);
    assert.equal(signedOut.headers.get("cache-control"), "no-store");
  });
});
