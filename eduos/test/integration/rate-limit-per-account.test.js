// SEC: per-account rate limits are per account. Before this fix, 147 routes
// in 21 files ran their limiter before requireSession, so the key was
// "undefined" for everyone and one account's flood blocked the whole route.
// Two superintendents of the same district: one floods a limited route
// (30 a minute), the other is unaffected, and the first is cut off.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { PG_URL, startIdp, baseEnv, run, createDatabase, seed, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("per-account rate limits", { skip }, () => {
  let db, idp, server; const s = {};
  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const n of ["supt1", "supt1b"]) s[n] = await login(server.base, idp, n, { email_verified: true });
  });
  after(async () => { await server?.stop(); await idp?.close(); await db?.drop?.(); });

  it("one account's flood is cut off without blocking another account", async () => {
    const hit = who => client(server.base, s[who])("POST", "/api/district/athletic-associations", { associationRef: "BAD REF" });
    let status = 0, n = 0;
    while (status !== 429 && n++ < 40) status = (await hit("supt1")).status;
    assert.equal(status, 429, `still ${status} after ${n} requests`);
    assert.ok(n > 25, `cut off after ${n}, sooner than the route's limit`);
    assert.equal((await hit("supt1b")).status, 400, "the other superintendent still gets an answer");
    assert.equal((await hit("supt1")).status, 429, "the flooding account stays limited");
  });

  it("requests without a session are refused before any limiter counts them", async () => {
    for (let i = 0; i < 35; i++) {
      const r = await fetch(`${server.base}/api/district/athletic-associations`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      assert.equal(r.status, 401);
    }
    assert.equal((await client(server.base, s.supt1b)("POST", "/api/district/athletic-associations", { associationRef: "BAD REF" })).status, 400,
      "anonymous floods don't use up a signed-in account's allowance");
  });
});
