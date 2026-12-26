// INF-18A: the inspector stays inside the target, changes nothing there, leaves
// secrets unread and says when it did not see everything.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inventory, toMarkdown, writeReports } from "../tools/software-inspector/inventory.js";
import { sourceMap } from "../tools/software-inspector/sourcemap.js";
import { architecture } from "../tools/software-inspector/architecture.js";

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

  it("links a file to what it names, with the line, and says when it cannot", () => {
    const tree = {
      "web/a.js": 'import x from "./b.js";\nimport {\n  y,\n} from "./lib";\nimport "express";\n// import z from "./gone.js";\nawait import(name);\nrequire("./nope");\n',
      "web/b.js": "", "web/lib/index.js": "",
      "app/pubspec.yaml": "name: eduos\n", "app/lib/main.dart": "import 'package:eduos/x.dart';\nimport 'dart:io';\nimport 'package:http/http.dart';\n", "app/lib/x.dart": "",
      "py/main.py": "import helper, os\nfrom .missing import thing\n", "py/helper.py": "",
    };
    for (const [rel, text] of Object.entries(tree)) put(`map/${rel}`, text);
    const contents = new Map();
    const { files } = inventory(path.join(base, "map"), {}, contents);
    const { findings, coverage } = sourceMap(files, contents);
    const got = findings.map(f => `${f.type} ${f.evidence.path}:${f.evidence.lines[0]} ${f.target ?? ""}`.trim()).sort();
    assert.deepEqual(got, [
      "dynamic web/a.js:7",
      "external app/lib/main.dart:2 dart:io", "external app/lib/main.dart:3 http",
      "external py/main.py:1 os", "external web/a.js:5 express",
      "import app/lib/main.dart:1 app/lib/x.dart", "import py/main.py:1 py/helper.py",
      "import web/a.js:1 web/b.js", "import web/a.js:4 web/lib/index.js",
      "unresolved py/main.py:2 .missing", "unresolved web/a.js:8 ./nope",
    ]);
    assert.ok(findings.every(f => (f.status === "unknown") === ["dynamic", "unresolved"].includes(f.type)));
    assert.equal(new Set(findings.map(f => f.id)).size, findings.length);
    assert.equal(coverage.notCovered.yaml, 1);
  });

  it("maps routes and their gates, row security and grants, and keeps references as inferences", () => {
    const tree = {
      "src/r.js": 'const write = [requireSession, saveLimit];\nconst more = [...write, requireCsrf];\napp.put("/api/kept", ...more, h);\napp.get("/api/things/:id", requireSession, limiter, run(async () => {\n  only(x);\n}));\napp.post(\n  "/api/open", requireCsrf, async (req) => {});\n// app.get("/api/gone", requireSession);\napp.delete(`/api/kept/${verb}`, requireSession, h);\n',
      "db/1.sql": "CREATE TABLE things (id int);\nALTER TABLE things ENABLE ROW LEVEL SECURITY; ALTER TABLE things FORCE ROW LEVEL SECURITY;\nCREATE POLICY own ON things\n  USING (true);\n-- GRANT ALL ON things TO nobody;\nGRANT SELECT,\n  INSERT ON things TO app;\nEXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);\n",
      "public/app.js": "api(`/api/things/${id}`);\n", "test/r.test.js": 'get("/api/things/7"); app.get("/api/fake", h);\n',
    };
    for (const [rel, text] of Object.entries(tree)) put(`arch/${rel}`, text);
    const contents = new Map();
    const { files } = inventory(path.join(base, "arch"), {}, contents);
    const found = architecture(files, contents);
    const of = type => found.filter(f => f.type === type);
    assert.deepEqual(of("route").map(f => [f.statement, f.gates, f.evidence.lines[0]]),
      [["PUT /api/kept", ["requireCsrf", "requireSession", "saveLimit"], 3], ["GET /api/things/:id", ["requireSession", "limiter"], 4], ["POST /api/open", ["requireCsrf"], 7], ["DELETE /api/kept/${verb}", ["requireSession"], 10]]);
    assert.deepEqual(of("route").filter(f => f.status === "unknown").map(f => f.route), ["/api/kept/${verb}"]);
    assert.deepEqual(of("gate-unknown").map(f => [f.route, f.status]), [["/api/open", "unknown"]]);
    assert.deepEqual(["table", "rls", "policy"].map(t => of(t)[0].object), ["things", "things", "things"]);
    assert.deepEqual(of("rls").map(f => f.statement.split(" ")[3]), ["ENABLE", "FORCE"], "both statements on one line");
    assert.deepEqual(of("grant").map(f => [f.statement, f.evidence.lines]), [["GRANT SELECT, INSERT ON things TO app;", [6, 7]]]);
    assert.equal(of("dynamic-sql")[0].status, "unknown");
    assert.deepEqual([...of("caller"), ...of("test-reference")].map(f => [f.evidence.path, f.status]), [["public/app.js", "inferred"], ["test/r.test.js", "inferred"]]);
  });


  it("excludes every registering file for a shared path but keeps other caller and test evidence once", () => {
    const tree = {
      "src/a.js": 'app.get("/api/shared", requireSession, h);\napp.post("/api/shared", requireSession, h);',
      "src/b.js": 'router.get("/api/shared", requireSession, h);\n',
      "public/app.js": 'api("/api/shared");\napi("/api/shared");\n',
      "test/shared.test.js": 'get("/api/shared");\n',
    };
    const files = Object.keys(tree).map(path => ({ path, language: "javascript" }));
    const contents = new Map(Object.entries(tree).map(([path, text]) => [path, Buffer.from(text)]));
    const findings = architecture(files, contents);
    assert.equal(findings.filter(f => f.type === "route").length, 3);
    assert.deepEqual(findings.filter(f => ["caller", "test-reference"].includes(f.type))
      .map(f => [f.type, f.evidence.path, f.evidence.lines[0], f.status]),
      [["caller", "public/app.js", 1, "inferred"], ["test-reference", "test/shared.test.js", 1, "inferred"]]);
  });

  it("traces one feature with a location on every fact and asks about what it did not find", () => {
    const tree = {
      "src/pets.js": 'app.get("/api/pets", requireSession, async () => {});\napp.post("/api/pets/:id", requireSession, requireCsrf, async () => {});\n',
      "db/1_pets.sql": "CREATE TABLE pets (id int);\nALTER TABLE pets ENABLE ROW LEVEL SECURITY;\nCREATE TABLE cars (id int);\n",
      "db/grants.sql": "GRANT SELECT ON cars, pets TO app;\nGRANT SELECT ON cars TO app;\n", "test/pets.test.js": 'get("/api/pets");\n',
    };
    for (const [rel, text] of Object.entries(tree)) put(`feature/${rel}`, text);
    const out = path.join(base, "traced");
    execFileSync(process.execPath, [CLI, path.join(base, "feature"), "--out", out, "--feature", "Pets"]);
    const t = JSON.parse(fs.readFileSync(path.join(out, "feature.json"), "utf8"));
    assert.deepEqual(t.data.map(f => `${f.type} ${f.evidence.path}:${f.evidence.lines[0]}`), ["table db/1_pets.sql:1", "rls db/1_pets.sql:2", "grant db/grants.sql:1"]);
    assert.deepEqual(t.routes.map(f => f.route), ["/api/pets", "/api/pets/:id"]);
    assert.deepEqual(t.tests.map(f => [f.evidence.path, f.status]), [["test/pets.test.js", "inferred"]]);
    assert.deepEqual(t.questions, ["pets: no literal statement to FORCE row-level security was found; it may be applied by name at run time.", "/api/pets/:id: no test file names this path."]);
    for (const f of [...t.data, ...t.routes, ...t.callers, ...t.tests, ...t.imports, ...t.unknowns]) assert.ok(f.evidence.path && f.evidence.lines[0] > 0);
    assert.match(fs.readFileSync(path.join(out, "feature.md"), "utf8"), /## 7\. Open questions/);
    assert.equal(spawnSync(process.execPath, [CLI, path.join(base, "feature"), "--out", out, "--feature", "ab"]).status, 2);
  });

  it("imports nothing that could reach a network or run a program", () => {
    for (const file of ["cli.js", "inventory.js", "sourcemap.js", "architecture.js", "trace.js"]) {
      const source = fs.readFileSync(new URL(`../tools/software-inspector/${file}`, import.meta.url), "utf8");
      const imports = [...source.matchAll(/from "([^"]+)"/g)].map(m => m[1]);
      for (const from of imports) assert.ok(["node:crypto", "node:fs", "node:path", "node:util", "./inventory.js", "./sourcemap.js", "./architecture.js", "./trace.js"].includes(from), `${file}: ${from}`);
      assert.ok(!/\bimport\("|\brequire\("|\bfetch\(|\beval\(|getBuiltinModule/.test(source), file);
    }
  });
});
