// I18N-01 slice 1: a person's language choice against real PostgreSQL as the runtime role. Each person reads and
// changes only their own; only an offered (reviewed) language is accepted; district alert text stays English
// until a language is reviewed.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { PG_URL, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("I18N-01 language preferences against real PostgreSQL", { skip }, () => {
  let db, idp, server, admin, s = {};
  const as = name => client(server.base, s[name]);

  before(async () => {
    db = await createDatabase();
    idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const migrated = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl });
    assert.equal(migrated.code, 0, migrated.out);
    await seed(db.adminUrl, idp.issuer);
    admin = new pg.Client(db.adminUrl); await admin.connect();
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["pa", "pb", "t1", "supt2"]) s[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await admin?.end(); await idp?.close(); await db?.drop(); });

  it("starts in English and lists only reviewed languages", async () => {
    const me = (await as("pa")("GET", "/api/me/language")).body.data;
    assert.deepEqual(me, { language: "en", using: "en", safetyUses: "en" });
    const list = (await as("pa")("GET", "/api/languages")).body.data;
    assert.equal(list.base, "en");
    assert.ok(list.languages.some(l => l.tag === "en"));
    assert.ok(!list.languages.some(l => l.tag === "es"), "Spanish is a draft until a reviewer is named");
  });

  it("refuses a language that is unknown, malformed or not yet reviewed, and writes nothing", async () => {
    for (const language of ["es", "fr", "xx-YY", "../x", "", 5, null]) assert.equal((await as("pa")("PUT", "/api/me/language", { language })).status, 400, String(language));
    assert.equal((await as("pa")("GET", "/api/me/language")).body.data.language, "en");
  });

  it("saves the choice for the caller only, and sets it again without a duplicate", async () => {
    assert.equal((await as("pa")("PUT", "/api/me/language", { language: "en" })).status, 200);
    assert.equal((await as("pa")("PUT", "/api/me/language", { language: "EN" })).status, 200, "case is normalised");
    const rows = await admin.query("SELECT user_id, language FROM user_language_preferences ORDER BY user_id");
    assert.equal(rows.rows.length, 1);
    assert.equal(rows.rows[0].language, "en");
    for (const who of ["pb", "t1", "supt2"]) assert.equal((await as(who)("GET", "/api/me/language")).body.data.language, "en", who);
  });

  it("the runtime role cannot read another person's row or delete rows", async () => {
    const c = new pg.Client(db.appUrl); await c.connect();
    try {
      await c.query("BEGIN");
      const seen = await c.query("SELECT count(*)::int AS n FROM user_language_preferences");
      assert.equal(seen.rows[0].n, 0, "no identity set on the connection, so no row is visible");
      await assert.rejects(() => c.query("DELETE FROM user_language_preferences"), /permission denied/);
    } finally { await c.query("ROLLBACK").catch(() => {}); await c.end(); }
  });

  it("a write needs a signed-in session and CSRF", async () => {
    const r = await fetch(`${server.base}/api/me/language`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ language: "en" }) });
    assert.equal(r.status, 401);
  });
});
