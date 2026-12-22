import { spawnSync, execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(new URL("../scripts/check-migration-collisions.js", import.meta.url));
const db = "eduos/db/";

function repo(t) {
  const root = mkdtempSync(join(tmpdir(), "migration-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Migration Test");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", join(root, "no-hooks"));

  function add(path, content = "-- fixture\n") {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  function commit() {
    git("add", ".");
    git("commit", "-qm", "Fixture change");
  }
  add(db + "083_legacy_a.sql");
  add(db + "083_legacy_b.sql");
  commit();
  git("switch", "-qc", "feature");
  const run = (ref = "main", cwd = root) => spawnSync(process.execPath, [script, ref], { cwd, encoding: "utf8" });
  return { root, git, add, commit, run };
}

test("ignores inherited duplicate numbers and separate database sequences", t => {
  const { root, add, commit, run } = repo(t);
  add(db + "360_feature.sql");
  add(db + "master-control/360_feature.sql");
  commit();
  const result = run("main", join(root, "eduos"));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /2 branch additions/);
});

test("catches two new migrations using one district number on the branch", t => {
  const { add, commit, run } = repo(t);
  add(db + "360_first.sql");
  add(db + "360_second.sql");
  commit();
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /360_first\.sql conflicts with eduos\/db\/360_second\.sql/);
});

test("catches a number taken on the comparison branch after the split", t => {
  const { git, add, commit, run } = repo(t);
  add(db + "360_feature.sql");
  commit();
  git("switch", "-q", "main");
  add(db + "360_other.sql");
  commit();
  git("switch", "-q", "feature");
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /360_feature\.sql conflicts with eduos\/db\/360_other\.sql/);
});

test("catches independently added files sharing a path but not contents", t => {
  const { git, add, commit, run } = repo(t);
  add(db + "360_shared.sql", "-- feature\n");
  commit();
  git("switch", "-q", "main");
  add(db + "360_shared.sql", "-- main\n");
  commit();
  git("switch", "-q", "feature");
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /360_shared\.sql was added independently with different contents/);
});

test("refuses a missing comparison ref rather than reporting a pass", t => {
  const result = repo(t).run("missing");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Cannot check migration collisions/);
});
