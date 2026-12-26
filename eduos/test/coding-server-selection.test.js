import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const queueScript = fileURLToPath(new URL("../deploy/coding-server/offline-queue.py", import.meta.url));
const base = "1".repeat(40), commit = "2".repeat(40);
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "edos-select-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const report = path.join(root, "report.txt");
  fs.writeFileSync(report, "synthetic test report\n");
  const run = (...args) => spawnSync("python3", [queueScript, root, ...args],
    { encoding: "utf8", timeout: 15_000 });
  const ok = (...args) => {
    const result = run(...args);
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    return JSON.parse(result.stdout);
  };
  const bytes = () => fs.existsSync(path.join(root, "queue.json"))
    ? fs.readFileSync(path.join(root, "queue.json")) : null;
  return { root, report, run, ok, bytes };
}

test("SRV-04: select first operator-approved candidate in order without reserving work", t => {
  const { ok, bytes } = fixture(t);
  assert.deepEqual(ok("select", "SRV-05", "SRV-02d"), { task: "SRV-05", state: "candidate" });
  assert.equal(bytes(), null);
  assert.deepEqual(ok("select", "SRV-05", "SRV-02d", "--exclude", "SRV-05"),
    { task: "SRV-02d", state: "candidate" });
  assert.equal(bytes(), null);
});

test("SRV-04: existing queue records in every state and explicit exclusions are skipped", t => {
  const { ok, bytes, report } = fixture(t);
  for (const [id, outcome] of [["SRV-10", null], ["SRV-11", "fail"],
    ["SRV-12", "skip"], ["SRV-13", "pass"]]) {
    ok("enqueue", id, base, "offline/" + id.toLowerCase());
    if (outcome) ok("record", id, commit, "--check", "unit=" + outcome, "--evidence", report);
  }
  const before = bytes();
  const candidates = ["SRV-10", "SRV-11", "SRV-12", "SRV-13", "SRV-14", "SRV-15"];
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.deepEqual(ok("select", ...candidates, "--exclude", "SRV-14"),
      { task: "SRV-15", state: "candidate" });
    assert.deepEqual(bytes(), before);
  }
  assert.deepEqual(ok("select", ...candidates, "--exclude", "SRV-14", "--exclude", "SRV-15"),
    { task: null, state: "no_eligible_task" });
  assert.deepEqual(bytes(), before);
});

test("SRV-04: selection refuses invalid or duplicate candidates and exclusions", t => {
  const { run, ok, bytes } = fixture(t);
  ok("enqueue", "SRV-10", base, "offline/srv10");
  const before = bytes();
  for (const args of [["SRV-15", "SRV-15"], ["SRV-15", "../invalid"],
    ["SRV-15", "--exclude", "../invalid"], ["SRV-15", "--exclude", "SRV-14", "--exclude", "SRV-14"]]) {
    const result = run("select", ...args);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stdout, "");
    assert.deepEqual(bytes(), before);
  }
});

test("SRV-04: corrupt queue fails closed before recommending work", t => {
  const { root, run, bytes } = fixture(t);
  fs.writeFileSync(path.join(root, "queue.json"), '{"version":1,"tasks":');
  const before = bytes();
  const result = run("select", "SRV-15");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.equal(result.stdout, "");
  assert.deepEqual(bytes(), before);
});
