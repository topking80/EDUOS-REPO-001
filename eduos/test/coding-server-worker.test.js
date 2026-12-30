// SRV-04: the offline coding worker. A stand-in model answers on a socket file, and a stand-in "sudo" runs the service's command.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../deploy/coding-server/", import.meta.url));
const worker = path.join(dir, "offline-worker.py");
const queueTool = path.join(dir, "offline-queue.py");
const FILE = "eduos/src/tries.js";
const JOB = { task: "SRV-04-demo", files: [FILE], instruction: "Allow 5 tries instead of 3.", test: "eduos/test/tries.test.js" };
const edit = (old_string, new_string, file_path = FILE) => ({ role: "assistant", content: "", tool_calls: [{ id: "1", type: "function",
  function: { name: "edit", arguments: JSON.stringify({ file_path, old_string, new_string }) } }] });
const GOOD = edit("MAX = 3", "MAX = 5");

async function setup(t, replies, { files = {}, afterWork = "", queued = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "srv04-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = (...p) => path.join(root, ...p);
  const repo = at("repo");
  const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), s); };
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  put(".gitignore", "node_modules/\n");
  put("eduos/package.json", '{"type":"module"}');
  put(FILE, "// Made-up example.\nexport const MAX = 3;\n");
  put("eduos/test/tries.test.js", 'import test from "node:test"; import assert from "node:assert/strict"; import { MAX } from "../src/tries.js"; test("five", () => assert.equal(MAX, 5));');
  put("eduos/test/other.test.js", 'import test from "node:test"; import assert from "node:assert/strict"; import { MAX } from "../src/tries.js"; test("below ten", () => assert.ok(MAX < 10));');
  for (const [f, s] of Object.entries(files)) put(f, s);
  put("eduos/node_modules/kept/index.js", "");
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "fixture");
  const base = git("rev-parse", "HEAD");
  for (const d of ["queue", "spool", "state", "bin"]) fs.mkdirSync(at(d), { mode: 0o700 });
  const enqueue = () => execFileSync("python3", [queueTool, at("queue"), "enqueue", JOB.task, git("rev-parse", "HEAD"), "offline/demo"]);
  if (queued) enqueue();

  const asked = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", d => { body += d; }).on("end", () => {
      asked.push(JSON.parse(body));
      const message = replies[Math.min(asked.length, replies.length) - 1];
      if (typeof message === "number") return res.writeHead(message).end("{}");
      res.end(JSON.stringify({ choices: [{ message }] }));
    });
  });
  await new Promise(r => server.listen(at("m.sock"), r));
  t.after(() => server.close());
  fs.writeFileSync(at("bin", "sudo"), `#!/bin/sh\necho "$@" >> ${at("sudo.log")}\npython3 ${worker} work --spool ${at("spool")} --state ${at("state")} --socket ${at("m.sock")}\ncode=$?\n${afterWork.replaceAll("STATE", at("state"))}\nexit $code\n`, { mode: 0o755 });

  const run = (job = JOB) => new Promise(resolve => {
    fs.writeFileSync(at("job.json"), JSON.stringify(job));
    const p = spawn("python3", [worker, "run", at("job.json"), "--repository", "repo", "--queue", "queue", "--spool", "spool", "--state", "state"],
      { cwd: root, env: { ...process.env, PATH: `${at("bin")}:${process.env.PATH}` } });
    let out = "", err = "";
    p.stdout.on("data", d => { out += d; }); p.stderr.on("data", d => { err += d; });
    p.on("close", code => resolve({ code, err, receipt: out ? JSON.parse(out) : null }));
  });
  const queue = () => JSON.parse(execFileSync("python3", [queueTool, at("queue"), "list"], { encoding: "utf8" })).tasks[JOB.task];
  const branch = () => spawnSync("git", ["-C", repo, "rev-parse", "--verify", "-q", "refs/heads/offline/demo"], { encoding: "utf8" }).stdout.trim();
  return { at, repo, git, base, enqueue, run, queue, branch, asked, started: () => fs.existsSync(at("sudo.log")) };
}

test("a job that passes becomes one local commit on its own branch, with evidence, and nothing else changes", async t => {
  const f = await setup(t, [GOOD]);
  const { code, receipt, err } = await f.run();
  assert.equal(code, 0, err);
  assert.equal(receipt.outcome, "ready_for_review");
  assert.deepEqual(receipt.checks, { proof: "pass", unit: "pass" });
  assert.equal(f.branch(), receipt.commit);
  assert.equal(f.git("rev-parse", "offline/demo^"), f.base);
  assert.equal(f.git("diff", "--name-only", "main", "offline/demo"), FILE);
  assert.match(f.git("show", `offline/demo:${FILE}`), /MAX = 5/);
  assert.equal(f.queue().state, "passed");
  assert.equal(f.git("rev-parse", "HEAD"), f.base);
  assert.equal(f.git("status", "--porcelain"), "");
  // The existing handoff accepts exactly this result.
  execFileSync("python3", [path.join(dir, "offline-review-handoff.py"), f.repo, f.at("queue"), JOB.task, f.base, "offline/demo", receipt.commit,
    "--required-check", "proof", "--required-check", "unit", "--evidence", receipt.report]);
  // Doing it again would overwrite the branch.
  const again = await f.run();
  assert.equal(again.code, 2);
  assert.match(again.err, /already/);
});

test("a wrong answer is tried again with the error, and three wrong answers stop with no branch", async t => {
  const second = await setup(t, [edit("MAX = 3", "MAX = 4"), GOOD]);
  const ok = await second.run();
  assert.equal(ok.receipt.tries, 2);
  assert.match(JSON.stringify(second.asked[1].messages), /did not work/);
  assert.match(second.git("show", `offline/demo:${FILE}`), /MAX = 5/);

  const never = await setup(t, [edit("MAX = 3", "MAX = 4"), edit("not there", "x"), { role: "assistant", content: "Done!" }]);
  const stuck = await never.run();
  assert.equal(stuck.code, 1);
  assert.equal(stuck.receipt.outcome, "needs_help");
  assert.equal(never.asked.length, 3);
  assert.equal(never.branch(), "");
  assert.equal(never.queue().state, "queued");
});

test("a change that breaks another test is not kept", async t => {
  const f = await setup(t, [edit("MAX = 3;", "MAX = 5;\nthrow new Error('x');"), edit("MAX = 3", "MAX = 5")],
    { files: { "eduos/test/other.test.js": 'import test from "node:test"; import fs from "node:fs"; import assert from "node:assert/strict"; test("no fives", () => assert.doesNotMatch(fs.readFileSync("src/tries.js", "utf8"), /5/));' } });
  const { receipt } = await f.run();
  assert.equal(receipt.outcome, "needs_help");
  assert.match(receipt.reason, /no fives/);
  assert.equal(f.branch(), "");
});

test("a unit test the change didn't break doesn't sink the job, and is never recorded as a pass", async t => {
  const marker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "srv04-m-")), "seen");
  t.after(() => fs.rmSync(path.dirname(marker), { recursive: true, force: true }));
  const f = await setup(t, [GOOD], { files: {
    "eduos/test/broken.test.js": 'import test from "node:test"; test("always fails", () => { throw new Error("x"); });',
    "eduos/test/marker.txt": marker,
    "eduos/test/unsteady.test.js": 'import test from "node:test"; import fs from "node:fs"; test("fails once", () => { const seen = fs.readFileSync("test/marker.txt", "utf8"); if (!fs.existsSync(seen)) { fs.writeFileSync(seen, ""); throw new Error("x"); } });' } });
  const { code, receipt, err } = await f.run();
  assert.equal(code, 0, err + JSON.stringify(receipt));
  assert.equal(receipt.tries, 1);
  assert.deepEqual(receipt.checks, { proof: "pass", unit: "unavailable" });
  assert.match(receipt.note, /always fails/);
  assert.match(receipt.note, /fails once/);
  assert.equal(f.queue().state, "incomplete");
  assert.equal(f.branch(), receipt.commit);
});

test("off-limits jobs are refused before anything starts", async t => {
  const src = "export const a = 1;\n";
  const f = await setup(t, [GOOD], { files: { "eduos/src/auth.js": src, "eduos/src/health-office.js": src, "eduos/db/001_a.sql": "select 1;", ".github/workflows/ci.yml": "on: push\n",
    "eduos/src/plain.js": "export const q = db => db.query('select 1');\n", "eduos/src/big.js": "// x\n".repeat(9000), "eduos/deploy/x.js": src } });
  const files = ["eduos/src/auth.js", "eduos/src/health-office.js", "eduos/db/001_a.sql", ".github/workflows/ci.yml", "eduos/src/plain.js", "eduos/src/big.js",
    "eduos/deploy/x.js", "eduos/test/other.test.js", "eduos/package.json", "eduos/src/../db/001_a.sql", "/etc/passwd", "eduos/src/none.js"];
  const jobs = [...files.map(x => ({ ...JOB, files: [x] })), { ...JOB, files: [] }, { ...JOB, files: [FILE, FILE] }, { ...JOB, test: "eduos/test/none.test.js" }, { ...JOB, test: "eduos/src/tries.js" },
    { ...JOB, instruction: "" }, { ...JOB, extra: 1 }, { ...JOB, task: "SRV-99-other" }, []];
  for (const job of jobs) {
    const r = await f.run(job);
    assert.equal(r.code, 2, JSON.stringify(job) + r.err);
    assert.match(r.err, /^refused: /);
  }
  // Whole words only: "lesson" is not "sso".
  assert.match((await f.run({ ...JOB, files: ["eduos/src/lesson-classroom.js"] })).err, /is not a file in the approved commit/);
  assert.equal(f.started(), false);
  assert.equal(f.asked.length, 0);
});

test("only regular files in the approved tree qualify, and the spool gets just that commit without remotes", async t => {
  const files = [FILE, "eduos/src/a.js", "eduos/src/b.js", "eduos/src/c.js"];
  const f = await setup(t, [GOOD], { queued: false, files: Object.fromEntries(files.slice(1).map(file => [file, "// fixture"])) });
  f.git("remote", "add", "origin", f.repo);
  fs.symlinkSync("tries.js", f.at("repo", "eduos/src/link.js"));
  f.git("add", "eduos/src/link.js");
  f.git("update-index", "--add", "--cacheinfo", "160000", f.base, "eduos/src/module.js");
  f.git("commit", "-qm", "non-regular entries");
  f.enqueue();
  for (const file of ["eduos/src/link.js", "eduos/src/module.js"]) {
    const r = await f.run({ ...JOB, files: [file] });
    assert.equal(r.code, 2);
    assert.match(r.err, /is not a file in the approved commit/);
  }
  const four = await f.run({ ...JOB, files });
  assert.equal(four.code, 2);
  assert.match(four.err, /1 to 3 different files/);
  assert.equal(f.started(), false);

  const three = await f.run({ ...JOB, files: files.slice(0, 3) });
  assert.equal(three.code, 0, three.err);
  const spool = f.at("spool", "repo");
  assert.equal(f.git("-C", spool, "rev-list", "--all"), f.git("rev-parse", "HEAD"));
  assert.equal(f.git("-C", spool, "remote"), "");
});

test("the model cannot reach another file or bring in off-limits code", async t => {
  const f = await setup(t, [edit("below ten", "x", "eduos/test/other.test.js"), edit("MAX = 3", "MAX = 5; import('node:child_process')"), edit("MAX = 3", "MAX = process.env.X")]);
  const { receipt } = await f.run();
  assert.equal(receipt.outcome, "needs_help");
  assert.match(JSON.stringify(f.asked[1].messages), /only edit/);
  assert.match(JSON.stringify(f.asked[2].messages), /off limits/);
});

test("a job whose test already passes is refused, because the test would prove nothing", async t => {
  const f = await setup(t, [GOOD], { files: { [FILE]: "export const MAX = 5;\n" } });
  const { code, receipt } = await f.run();
  assert.equal(code, 1);
  assert.match(receipt.reason, /already passes/);
  assert.equal(f.asked.length, 0);
});

test("the proof runner distinguishes passed, failed, skipped and todo Node tests", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "srv04-proof-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const script = `
import importlib.util, io, json, pathlib, sys
root = pathlib.Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("worker", sys.argv[2])
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
project = root / "eduos"
project.mkdir()
(project / "package.json").write_text('{"type":"module"}')
proof = project / "proof.test.js"
cases = {
    "pass": 'import test from "node:test"; test("proof", () => {});',
    "fail": 'import test from "node:test"; test("proof", () => { throw Error("fixture"); });',
    "skip": 'import test from "node:test"; test("proof", {skip:true}, () => {});',
    "todo": 'import test from "node:test"; test("proof", {todo:true}, () => {});',
    "mixed": 'import test from "node:test"; test("one", () => {}); test("two", {skip:true}, () => {});',
    "mixedFail": 'import test from "node:test"; test("one", () => { throw Error("fixture"); }); test("two", {skip:true}, () => {});'
}
outcomes = {}
for name, source in cases.items():
    proof.write_text(source)
    outcomes[name] = worker.run_tests(root, ["eduos/proof.test.js"], io.StringIO())[0]
print(json.dumps(outcomes))
`;
  const actual = JSON.parse(execFileSync("python3", ["-B", "-c", script, root, worker], { encoding: "utf8" }));
  assert.deepEqual(actual, { pass: "pass", fail: "fail", skip: "skip", todo: "skip", mixed: "skip", mixedFail: "fail" });
});

test("Git uses only file transport and a proof timeout kills the test group", () => {
  const script = `
import io, pathlib, runpy, signal, subprocess, sys, tempfile
from unittest.mock import patch
worker = runpy.run_path(sys.argv[1])
with tempfile.TemporaryDirectory() as root, patch("subprocess.run") as run:
    repo = pathlib.Path(root)
    run.return_value.returncode = 0
    worker["git"](repo, "status")
    assert run.call_args.kwargs["env"]["GIT_ALLOW_PROTOCOL"] == "file"
    run.return_value.stdout = '{"outcome":"pass"}'
    run.return_value.stderr = ""
    worker["run_unit"](repo, io.StringIO())
    assert run.call_args.args[0][-2:] == ["--timeout-seconds", "3600"]
    with patch("subprocess.Popen") as launch, patch("os.killpg") as kill:
        process = launch.return_value.__enter__.return_value
        process.communicate.side_effect = [subprocess.TimeoutExpired("node", 600), ("", None)]
        assert worker["run_tests"](repo, ["eduos/test/a.test.js"], io.StringIO())[0] == "unavailable"
        assert launch.call_args.kwargs["start_new_session"]
        assert process.communicate.call_args_list[0].kwargs == {"timeout": 600}
        kill.assert_called_once_with(process.pid, signal.SIGKILL)
`;
  execFileSync("python3", ["-B", "-c", script, worker], { stdio: "inherit" });
});

test("a skipped or todo proof after an edit is not accepted as passing evidence", async t => {
  for (const disposition of ["skip", "todo"]) {
    const proof = 'import test from "node:test"; import assert from "node:assert/strict"; import { MAX } from "../src/tries.js"; ' +
      'test("five", { ' + disposition + ': MAX === 5 }, () => assert.equal(MAX, 5));';
    const f = await setup(t, [GOOD], { files: { "eduos/test/tries.test.js": proof } });
    const { code, receipt } = await f.run();
    assert.equal(code, 1, disposition);
    assert.equal(receipt.outcome, "needs_help");
    assert.equal(f.branch(), "");
    assert.equal(f.queue().state, "queued");
  }
});

test("a skipped or todo baseline is not a failing proof", async t => {
  for (const disposition of ["skip", "todo"]) {
    const proof = 'import test from "node:test"; test("proof", { ' + disposition + ': true }, () => {});';
    const f = await setup(t, [GOOD], { files: { "eduos/test/tries.test.js": proof } });
    const { code, receipt } = await f.run();
    assert.equal(code, 1, disposition);
    assert.equal(receipt.tries, 0);
    assert.equal(receipt.outcome, "needs_help");
    assert.equal(f.asked.length, 0);
    assert.equal(f.branch(), "");
  }
});

test("no model, a stopped worker or an old result is unavailable, never a pass", async t => {
  const down = await setup(t, [503]);
  assert.equal((await down.run()).receipt.outcome, "unavailable");
  const stopped = await setup(t, [GOOD], { afterWork: "rm STATE/out/result.json" });
  const r = await stopped.run();
  assert.equal(r.code, 3);
  assert.equal(stopped.branch(), "");
  const old = await setup(t, [GOOD], { afterWork: `sed -i 's/"id": "[0-9a-f]*"/"id": "old"/' STATE/out/result.json` });
  assert.equal((await old.run()).receipt.outcome, "unavailable");
  assert.equal(old.branch(), "");
});

test("linked or oversized worker output is unavailable and keeps no branch", async t => {
  const faults = [["out", /output folder is a link/]];
  for (const file of ["result.json", "report.tap", "change.bundle"]) {
    const limit = file === "result.json" ? 100_000 : 16 * 1024 * 1024;
    faults.push([`out/${file}`, /Too many levels of symbolic links/], [`out/${file}`, /too large/, limit]);
  }
  for (const [target, reason, limit] of faults) {
    const afterWork = limit ? `truncate -s ${limit + 1} STATE/${target}` :
      `mv STATE/${target} STATE/original && ln -s STATE/original STATE/${target}`;
    const f = await setup(t, [GOOD], { afterWork });
    const { code, receipt } = await f.run();
    assert.equal(code, 3, target);
    assert.equal(receipt.outcome, "unavailable");
    assert.match(receipt.reason, reason);
    assert.equal(f.branch(), "");
    assert.equal(f.queue().state, "queued");
  }
});

test("the checkout side does not trust the worker: a commit that changes another file or a named file’s mode is refused", async t => {
  // Code under test runs as the worker's user, so it could rewrite the worker's own result.
  for (const change of ["echo 'x' >> eduos/test/other.test.js", `chmod +x ${FILE}`]) {
    const sneaky = `cd STATE/repo && ${change} && git -c user.name=x -c user.email=x@example.invalid commit -qam x --amend && ` +
      `git bundle create -q STATE/out/change.bundle offline/demo ^offline/demo~1 && sed -i "s/\\"commit\\": \\"[0-9a-f]*\\"/\\"commit\\": \\"$(git rev-parse HEAD)\\"/" STATE/out/result.json`;
    const f = await setup(t, [GOOD], { afterWork: sneaky });
    const { code, receipt } = await f.run();
    assert.equal(code, 3);
    assert.match(receipt.reason, /outside the job/);
    assert.equal(f.branch(), "");
    assert.equal(f.queue().state, "queued");
  }
});

test("only one job runs at a time", async t => {
  const f = await setup(t, [GOOD]);
  const hold = spawn("flock", [f.at("spool", ".lock"), "sh", "-c", "echo locked && cat"]);
  t.after(() => hold.stdin.end());
  await once(hold.stdout, "data");
  const r = await f.run();
  assert.equal(r.code, 2);
  assert.match(r.err, /another job is running/);
});

test("the service has no network, no home folders, no Docker, no privileges and firm limits", () => {
  const u = fs.readFileSync(path.join(dir, "edos-agent.service"), "utf8").split("\n");
  for (const line of ["User=edos-agent", "PrivateNetwork=yes", "ProtectHome=yes", "ProtectSystem=strict", "NoNewPrivileges=yes", "CapabilityBoundingSet=", "MemoryMax=2G", "TimeoutStartSec=4h",
    "TasksMax=512", "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK", "PrivateDevices=yes",
    "InaccessiblePaths=-/run/docker.sock -/run/containerd"]) assert.ok(u.includes(line), line);
  assert.ok(!u.includes("[Install]"));
  assert.equal(spawnSync("bash", ["-n", path.join(dir, "offline-worker-install.sh")]).status, 0);
  // The worker has no way to upload: the only git commands are local ones.
  assert.doesNotMatch(fs.readFileSync(worker, "utf8"), /"(push|pull|merge|remote)"/);
});
