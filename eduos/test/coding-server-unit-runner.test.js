import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const python = execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim();
const runner = fileURLToPath(new URL("../deploy/coding-server/offline-unit.py", import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "srv05-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  mkdirSync(join(cwd, "eduos/test"), { recursive: true });
  const write = (path, data) => writeFileSync(join(cwd, "eduos", path), data);
  write("package.json", '{"type":"module"}');
  const commit = () => {
    git("add", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  const check = (status, outcome, env = process.env, ...args) => {
    const result = spawnSync(python, [runner, ...args], { cwd, env, encoding: "utf8", timeout: 20000 });
    assert.equal(result.status, status, result.error?.message || result.stderr);
    assert.ok(result.stdout, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.outcome, outcome);
    assert.ok(Number.isInteger(report.elapsed_ms) && report.elapsed_ms >= 0);
    return report;
  };
  return { cwd, write, commit, check };
}

test("SRV-05: real Node exits, skips and retries stay bound to each clean commit", t => {
  const { write, commit, check } = fixture(t);
  write("test/a.test.js", 'import test from "node:test"; test("one", () => {});');
  write("test/b.test.js", 'import test from "node:test"; test.skip("later", () => {});');
  commit();
  const skipped = check(2, "skip");
  assert.equal(skipped.exit_code, 0);
  assert.equal(skipped.counts.skipped, 1);
  write("test/a.test.js", 'import test from "node:test"; test("one", () => { throw Error("fixture"); });');
  const dirty = check(3, "unavailable");
  assert.equal(dirty.reason, "checkout is dirty");
  assert.equal(dirty.exit_code, null);
  commit();
  const failed = check(1, "fail");
  assert.equal(failed.exit_code, 1);
  assert.equal(failed.counts.fail, 1);
  assert.equal(failed.counts.skipped, 1);
  write("test/a.test.js", 'import test from "node:test"; test("one", () => {});');
  write("test/b.test.js", 'import test from "node:test"; test("two", () => {});');
  const head = commit();
  const passed = check(0, "pass");
  assert.equal(passed.commit, head);
  assert.equal(passed.exit_code, 0);
  assert.equal(passed.counts.pass, 2);
  assert.deepEqual(passed.files, ["test/a.test.js", "test/b.test.js"]);
});

test("SRV-05: todo is incomplete and cancellation fails", t => {
  const { write, commit, check } = fixture(t);
  write("test/a.test.js", 'import test from "node:test"; test.todo("later");');
  commit();
  const todo = check(2, "skip");
  assert.equal(todo.exit_code, 0);
  assert.equal(todo.counts.todo, 1);
  write("test/a.test.js", `
    import test from "node:test";
    test("cancel", { timeout: 10 }, () => new Promise(() => {}));
  `);
  commit();
  const cancelled = check(1, "fail");
  assert.equal(cancelled.exit_code, 1);
  assert.equal(cancelled.counts.cancelled, 1);
  assert.equal(cancelled.counts.fail, 0);
});

test("SRV-05: without TAP a nonzero exit fails and a zero exit proves nothing", t => {
  const { cwd, write, commit, check } = fixture(t);
  write("test/a.test.js", 'import "node:test";');
  const env = { PATH: join(cwd, "eduos") + ":" + process.env.PATH };
  for (const code of [7, 0]) {
    writeFileSync(join(cwd, "eduos/node"), `#!/bin/sh
      if [ "$1" = "--test" ]; then exit ${code}; fi
      exit 0
    `, { mode: 0o755 });
    commit();
    const report = code ? check(1, "fail", env) : check(3, "unavailable", env);
    assert.equal(report.exit_code, code);
    assert.deepEqual(report.counts, {});
  }
});

test("SRV-05: even ignored extra unit files must match the HEAD inventory", t => {
  const { write, commit, check } = fixture(t);
  write("test/a.test.js", 'import "node:test";');
  write(".gitignore", "test/ignored.test.js");
  commit();
  write("test/extra.test.js", "");
  assert.equal(check(3, "unavailable").reason, "checkout is dirty");
  commit();
  write("test/ignored.test.js", "");
  const mismatch = check(3, "unavailable");
  assert.equal(mismatch.reason, "unit tests missing or different from HEAD");
  assert.equal(mismatch.exit_code, null);
});

test("SRV-05: a clean HEAD change invalidates passing evidence", t => {
  const { write, commit, check } = fixture(t);
  write("test/a.test.js", `
    import { execFileSync } from "node:child_process";
    execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
      "commit", "--allow-empty", "-qm", "move HEAD"]);
  `);
  const head = commit();
  const report = check(3, "unavailable");
  assert.equal(report.commit, head);
  assert.equal(report.exit_code, 0);
  assert.equal(report.reason, "HEAD changed during tests");
});

test("SRV-05: missing tests, dependencies and checkout changes cannot pass", t => {
  const { write, commit, check } = fixture(t);
  commit();
  assert.equal(check(3, "unavailable").exit_code, null);
  write("test/a.test.js", 'import "node:test";');
  write("package.json", '{"type":"module","dependencies":{"missing-srv05-fixture":"1.0.0"}}');
  commit();
  assert.equal(check(3, "unavailable").exit_code, null);
  assert.equal(check(3, "unavailable", process.env, "--timeout-seconds", "10").exit_code, null);
  write("package.json", '{"type":"module"}');
  write("test/a.test.js", 'import { writeFileSync } from "node:fs"; writeFileSync("changed", "fixture");');
  commit();
  assert.equal(check(3, "unavailable").exit_code, 0);
});

test("SRV-05: missing Node is unavailable before test execution", t => {
  const { cwd, write, commit, check } = fixture(t);
  write("test/unit.test.js", 'import "node:test";');
  commit();
  const bin = mkdtempSync(join(tmpdir(), "srv05-bin-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  symlinkSync(execFileSync(python, ["-c", "import shutil; print(shutil.which('git'))"], { cwd, encoding: "utf8" }).trim(), join(bin, "git"));
  const result = check(3, "unavailable", { PATH: bin });
  assert.match(result.reason, /node/);
  assert.equal(result.exit_code, null);
});

test("SRV-05: a deadline stops the Node test group and preserves the timeout receipt", async t => {
  const { cwd, write, commit, check } = fixture(t);
  const outside = mkdtempSync(join(tmpdir(), "srv05-pids-"));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const pids = join(outside, "pids");
  write("test/blocked.test.js", `
    import { spawn } from "node:child_process";
    import { writeFileSync } from "node:fs";
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"]);
    writeFileSync(${JSON.stringify(pids)}, JSON.stringify([process.ppid, process.pid, child.pid]));
    await new Promise(resolve => child.once("exit", resolve));
  `);
  const head = commit();
  const report = check(1, "fail", process.env, "--timeout-seconds", "2");
  assert.equal(report.commit, head);
  assert.equal(report.timed_out, true);
  assert.equal(report.timeout_seconds, 2);
  assert.ok(report.elapsed_ms >= 2000 && report.elapsed_ms < 15000);
  assert.ok(report.exit_code < 0);
  for (const pid of JSON.parse(readFileSync(pids, "utf8"))) {
    const alive = () => {
      // A container without an init reaper keeps an ended process as a zombie, which still takes a signal.
      try { if (/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"))) return false; } catch { /* gone, or no /proc */ }
      try { process.kill(pid, 0); return true; }
      catch (err) { if (err.code === "ESRCH") return false; throw err; }
    };
    for (let i = 0; i < 50 && alive(); i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(alive(), false, `test process ${pid} remains`);
  }
  write("test/blocked.test.js", 'import test from "node:test"; test("ready", () => {});');
  commit();
  const retry = check(0, "pass", process.env, "--timeout-seconds", "10");
  assert.equal(retry.timed_out, false);
  assert.equal(retry.counts.pass, 1);
});

test("SRV-05: only positive whole seconds are accepted", t => {
  const { cwd } = fixture(t);
  for (const value of ["0", "-1", "1.5", "NaN", "2147483648"]) {
    const result = spawnSync(python, [runner, "--timeout-seconds", value], { cwd, encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--timeout-seconds/);
    assert.equal(result.stdout, "");
  }
});
