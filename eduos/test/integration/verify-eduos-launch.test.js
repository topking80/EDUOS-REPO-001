import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PG_URL, ROOT } from "./harness.js";

const skip = PG_URL ? false : "set EDUOS_TEST_PG_URL to a PostgreSQL 15+ superuser URL to run";

const controlScript = path.resolve(ROOT, "../.cursor/skills/verify-eduos/control-eduos.mjs");
const stateFile = path.resolve(ROOT, "../.cursor/skills/verify-eduos/run/state.json");

describe("verify-eduos launch and exit", { skip }, () => {
  let runStarted = false;

  before(() => {
    if (fs.existsSync(stateFile)) {
      throw new Error(`Pre-existing run state found at ${stateFile}; failing test without changing it.`);
    }
  });

  after(async () => {
    if (runStarted && fs.existsSync(stateFile)) {
      try {
        spawnSync(process.execPath, [controlScript, "cleanup"], { encoding: "utf8", timeout: 15000 });
      } catch {}
    }
  });

  it("exits nonzero promptly when pg-url is missing", () => {
    const env = { ...process.env };
    delete env.EDUOS_TEST_PG_URL;
    const result = spawnSync(process.execPath, [controlScript, "launch"], { env, encoding: "utf8", timeout: 10000 });
    assert.strictEqual(result.error, undefined, `launch without pg-url should not time out: ${result.error?.message}`);
    assert.notStrictEqual(result.status, 0, "launch without pg-url should fail");
  });

  it("launches successfully, verifies pids/health, and cleans up", async () => {
    assert.ok(!fs.existsSync(stateFile), "state file must not exist before launch");

    runStarted = true;
    const result = spawnSync(process.execPath, [controlScript, "launch", "--pg-url", PG_URL], {
      encoding: "utf8",
      timeout: 60000
    });

    try {
      assert.strictEqual(result.error, undefined, `launch should not error or timeout: ${result.error?.message}`);
      assert.strictEqual(result.status, 0, `launch failed with status ${result.status}: stdout: ${result.stdout} stderr: ${result.stderr}`);

      let output;
      try {
        output = JSON.parse(result.stdout);
      } catch (e) {
        assert.fail(`Failed to parse json output from launch: ${result.stdout}`);
      }

      assert.ok(output.pids, "output should contain pids");
      const { idp, api } = output.pids;
      assert.ok(idp, "idp pid should be present");
      assert.ok(api, "api pid should be present");

      assert.strictEqual(process.kill(idp, 0), true, "idp process must be alive");
      assert.strictEqual(process.kill(api, 0), true, "api process must be alive");

      const idpHealth = await fetch(`${output.idp}/health`);
      assert.strictEqual(idpHealth.ok, true, "idp health should respond ok");

      const apiHealth = await fetch(`${output.base}/health`);
      assert.strictEqual(apiHealth.ok, true, "api health should respond ok");
      const apiHealthBody = await apiHealth.json();
      assert.strictEqual(apiHealthBody.status, "ok", "api health status should be ok");

      const cleanResult = spawnSync(process.execPath, [controlScript, "cleanup"], {
        encoding: "utf8",
        timeout: 30000
      });
      assert.strictEqual(cleanResult.status, 0, `cleanup failed: ${cleanResult.stdout} ${cleanResult.stderr}`);

      assert.strictEqual(fs.existsSync(stateFile), false, "state file should be removed");

      let idpAlive = true;
      try { process.kill(idp, 0); } catch { idpAlive = false; }
      assert.strictEqual(idpAlive, false, "idp process should be terminated");

      let apiAlive = true;
      try { process.kill(api, 0); } catch { apiAlive = false; }
      assert.strictEqual(apiAlive, false, "api process should be terminated");

    } finally {
      if (fs.existsSync(stateFile)) {
        spawnSync(process.execPath, [controlScript, "cleanup"], { encoding: "utf8", timeout: 15000 });
      }
    }
  });
});
