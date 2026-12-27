// A port that is already taken must stop the server, not leave it claiming to listen.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { PG_URL, ROOT, baseEnv, run, createDatabase } from "./harness.js";

describe("a port in use", { skip: !PG_URL && "EDUOS_TEST_PG_URL not set" }, () => {
  it("stops the server with the reason", { timeout: 120000 }, async t => {
    const db = await createDatabase(); t.after(() => db.drop());
    const env = baseEnv({ OIDC_ISSUER: "http://127.0.0.1:9", EDUOS_APP_ROLE: db.names.app });
    const m = await run(["src/migrate.js"], { ...env, DATABASE_URL: db.ownerUrl }); assert.equal(m.code, 0, m.out);
    const taken = http.createServer(); await new Promise(r => taken.listen(0, r)); t.after(() => taken.close());
    const child = spawn(process.execPath, ["src/server.js"], { cwd: ROOT, env: { ...env, DATABASE_URL: db.appUrl, PORT: String(taken.address().port) } });
    t.after(() => child.kill());
    let out = "";
    child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { out += d; });
    const code = await new Promise(r => { child.on("close", r); setTimeout(() => r("still running"), 30000).unref(); });
    assert.equal(code, 1, out);
    assert.match(out, /can't listen on \d+: .*EADDRINUSE/);
    assert.doesNotMatch(out, /API listening on/);
  });
});
