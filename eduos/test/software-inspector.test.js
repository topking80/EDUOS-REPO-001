// INF-18A: the inspector stays inside the target, changes nothing there, leaves
// secrets unread and says when it did not see everything.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inventory, toMarkdown, writeReports } from "../tools/software-inspector/inventory.js";

const CLI = new URL("../tools/software-inspector/cli.js", import.meta.url).pathname;
const SECRET = "sk-live-do-not-print-0123456789";

describe("software inspector inventory", () => {
  let base, repo;
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true }); fs.writeFileSync(path.join(base, rel), text); };
  const snapshot = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).map(e => {
    const p = path.join(e.parentPath, e.name), st = fs.lstatSync(p);
    return `${p} ${st.size} ${st.mtimeMs} ${e.isFile() ? fs.readFileSync(p, "base64") : ""}`;
  }).sort();

  before(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "inspector-")));
    repo = path.join(base, "repo");
    put("outside/private.js", SECRET);
    put("repo/package.json", "{}");
    put("repo/src/app.js", "export {};\n");
    put("repo/db/001.sql", "SELECT 1;\n");
    for (const name of [".env", ".env.local", "server.pem", "credentials.json", "my-service-account.json", "id_rsa", "secrets/token.txt"]) put(`repo/${name}`, SECRET);
    put("repo/node_modules/dep/index.js", "x");
    put("repo/build/out.js", "x");
    fs.symlinkSync(path.join(base, "outside"), path.join(repo, "linked-dir"));
    fs.symlinkSync(path.join(base, "outside/private.js"), path.join(repo, "linked.js"));
    put("repo/.git/HEAD", "ref: refs/heads/main\n");
    put("repo/.git/packed-refs", `${"a".repeat(40)} refs/heads/main\n`);
  });
  after(() => fs.rmSync(base, { recursive: true, force: true }));

  it("lists only ordinary source inside the root, and the same way every time", () => {
    const r = inventory(repo);
    assert.deepEqual(r.files.map(f => f.path), ["db/001.sql", "package.json", "src/app.js"]);
    assert.deepEqual(r.excluded, { vendored: 2, generated: 1, secret: 7, symlink: 2, special: 0, too_large: 0, unreadable: 0, too_deep: 0 });
    assert.deepEqual(r.manifests, ["package.json"]);
    assert.equal(r.target.commit, "a".repeat(40));
    assert.equal(r.coverage.status, "complete");
    assert.deepEqual(inventory(repo), r);
    const text = JSON.stringify(r) + toMarkdown(r);
    for (const hidden of [SECRET, "private.js", "server.pem", "id_rsa"]) assert.ok(!text.includes(hidden), hidden);
  });

  it("a changed file changes the snapshot", () => {
    const was = inventory(repo).snapshot;
    put("repo/src/app.js", "export default 1;\n");
    assert.notEqual(inventory(repo).snapshot, was);
  });

  it("says coverage is partial and names each limit reached", () => {
    for (const [limits, name] of [[{ maxFiles: 1 }, "maxFiles"], [{ maxFileBytes: 3 }, "maxFileBytes"], [{ maxTotalBytes: 5 }, "maxTotalBytes"], [{ maxDepth: 0 }, "maxDepth"]]) {
      const r = inventory(repo, limits);
      assert.equal(r.coverage.status, "partial", name);
      assert.match(r.warnings.join(), new RegExp(`${name}=${limits[name]}`));
    }
  });

  it("does not follow a .git that points outside, or a ref that climbs out", () => {
    put("odd/.git/HEAD", "ref: refs/heads/../../../outside\n");
    assert.equal(inventory(path.join(base, "odd")).target.commit, null);
    fs.mkdirSync(path.join(base, "linkgit"));
    fs.symlinkSync(path.join(repo, ".git"), path.join(base, "linkgit/.git"));
    assert.equal(inventory(path.join(base, "linkgit")).target.commit, null);
  });

  it("writes only outside the target, even through a link, and leaves the target untouched", () => {
    const was = snapshot(repo);
    fs.symlinkSync(repo, path.join(base, "alias"));
    for (const out of [repo, path.join(repo, "reports/deep"), path.join(base, "alias/reports")])
      assert.throws(() => writeReports(inventory(repo), out), /outside the target/, out);
    const out = path.join(base, "out");
    fs.mkdirSync(out);
    fs.symlinkSync(path.join(repo, "src/app.js"), path.join(out, "report.md"));
    const written = writeReports(inventory(repo), out);
    assert.equal(written.length, 2);
    assert.match(fs.readFileSync(written[1], "utf8"), /^# Software inspector report/);
    assert.deepEqual(snapshot(repo), was);
  });

  it("a file name cannot add lines to the Markdown report", () => {
    put("names/a\n## Forged\n/package.json", "{}");
    assert.ok(!/^## Forged/m.test(toMarkdown(inventory(path.join(base, "names")))));
  });

  it("the CLI exits 0 when complete and 2 when it refuses", () => {
    assert.match(execFileSync(process.execPath, [CLI, repo, "--out", path.join(base, "cli")], { encoding: "utf8" }), /report\.json/);
    for (const args of [[], [repo], [repo, "--out", path.join(repo, "r")], [path.join(base, "nope"), "--out", path.join(base, "x")]])
      assert.equal(spawnSync(process.execPath, [CLI, ...args]).status, 2, args.join(" "));
  });

  it("imports nothing that could reach a network or run a program", () => {
    for (const file of ["cli.js", "inventory.js"]) {
      const source = fs.readFileSync(new URL(`../tools/software-inspector/${file}`, import.meta.url), "utf8");
      const imports = [...source.matchAll(/from "([^"]+)"/g)].map(m => m[1]);
      for (const from of imports) assert.ok(["node:crypto", "node:fs", "node:path", "node:util", "./inventory.js"].includes(from), `${file}: ${from}`);
      assert.ok(!/\bimport\(|\brequire\(|\bfetch\(|\beval\(|getBuiltinModule/.test(source), file);
    }
  });
});
