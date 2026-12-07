// The safety, pick-up, weather and transport limiters count per signed-in
// account, not per IP address: a whole school often shares one address, and one person's
// burst must not lock the rest out during an incident.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { PG_URL, ID, baseEnv, run, createDatabase, seed, startIdp, startServer, login, client } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

describe("per-account limiters", { skip }, () => {
  let db, idp, server, sessions = {};
  before(async () => {
    db = await createDatabase(); idp = await startIdp();
    const env = baseEnv({ OIDC_ISSUER: idp.issuer, EDUOS_APP_ROLE: db.names.app, SAFETY_RATE_LIMIT_PER_MIN: "3", PICKUP_VERIFY_RATE_LIMIT_PER_MIN: "3", WEBHOOK_ADMIN_RATE_LIMIT_PER_15M: "3" });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    await seed(db.adminUrl, idp.issuer);
    server = await startServer({ ...env, DATABASE_URL: db.appUrl });
    for (const name of ["p1", "t1"]) sessions[name] = await login(server.base, idp, name, { email_verified: true });
  });
  after(async () => { await server?.stop(); await idp?.close(); await db?.drop?.(); });

  it("one account's burst is limited and a colleague on the same address is not", async () => {
    const get = name => client(server.base, sessions[name])("GET", "/api/safety/plans");
    const first = [];
    for (let i = 0; i < 5; i++) first.push((await get("p1")).status);
    assert.deepEqual(first, [200, 200, 200, 429, 429], "the principal is limited after three");
    assert.equal((await get("t1")).status, 200, "the teacher shares the address but not the counter");
  });

  it("the older safety routes count per account too: a colleague on the same address keeps working", async () => {
    const start = name => client(server.base, sessions[name])("POST", "/api/safety/incidents", {});
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await start("p1")).status);
    assert.deepEqual(statuses.map(x => x === 429), [false, false, false, true, true], "the principal is limited after three");
    assert.notEqual((await start("t1")).status, 429, "the teacher shares the address but not the counter");
  });

  it("pick-up verification and webhook admin count per account too", async () => {
    for (const [method, path] of [["POST", "/api/pickup/verify"], ["POST", "/api/webhooks/00000000-0000-0000-0000-000000000000/test"]]) {
      const call = name => client(server.base, sessions[name])(method, path, {});
      const statuses = [];
      for (let i = 0; i < 5; i++) statuses.push((await call("p1")).status);
      assert.deepEqual(statuses.map(x => x === 429), [false, false, false, true, true], `${path}: the principal is limited after three`);
      assert.notEqual((await call("t1")).status, 429, `${path}: the teacher shares the address but not the counter`);
    }
  });

  it("rooms, pick-up and weather count per account too", async () => {
    const same = async (method, path, n) => {
      const hit = name => client(server.base, sessions[name])(method, path, {});
      const out = [];
      for (let i = 0; i < n; i++) out.push((await hit("p1")).status);
      assert.equal(out.at(-1), 429, `${path}: the principal is limited after the cap`);
      assert.ok(out.slice(0, -1).every(x => x !== 429), `${path}: not limited before the cap`);
      assert.notEqual((await hit("t1")).status, 429, `${path}: the teacher shares the address but not the counter`);
    };
    await same("PUT", "/api/safety/shelter-areas", 4);
    await same("POST", "/api/pickup/adults", 4);
    await same("PUT", "/api/safety/weather/share", 61); // weather's cap is fixed at 60 a minute
  });
});
