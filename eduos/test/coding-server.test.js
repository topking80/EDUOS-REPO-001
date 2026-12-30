// SRV-01: the coding server's setup script and USB installer image.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../deploy/coding-server/", import.meta.url));
const read = f => fs.readFileSync(path.join(dir, f), "utf8");
const parses = f => assert.equal(spawnSync("bash", ["-n", path.join(dir, f)]).status, 0, f);

test("setup.sh checks every download and turns off SSH passwords only with a key", () => {
  parses("setup.sh");
  const s = read("setup.sh");
  // curl is called in one place, and everything it saves as a program goes through a checksum or key check.
  assert.equal(s.match(/^[^#\n]*\bcurl -/gm).length, 1);
  assert.match(s, /^fetch_checked\(\) \{\n.*\n.*sha256sum\}" -c -/m);
  assert.doesNotMatch(s, /curl[^\n]*\|\s*(ba)?sh/);
  assert.match(s, /EB4C1BFD4F042F6DDDCCEC917721F63BD38B4796/);
  assert.match(s, /IMPECCABLE=3c761b60f7ef4c27c8254692b7138b63ff9a90df/);
  const guarded = s.match(/if \[ -s "\$home\/\.ssh\/authorized_keys" \]; then\n([\s\S]*?)\nelse\n/)[1];
  assert.match(guarded, /PasswordAuthentication no/);
  assert.equal(s.split("PasswordAuthentication no").length, 2);
});

test("a second copy of setup.sh waits, and apt waits for Ubuntu's own updates", () => {
  const s = read("setup.sh");
  assert.ok(s.indexOf("flock 9") > 0 && s.indexOf("flock 9") < s.indexOf("apt-get "));
  assert.doesNotMatch(s, /^\s*apt-get (?!-o DPkg::Lock::Timeout=)/m);
});

test("setup.sh opens only SSH and keeps the dashboard and containers on this machine", () => {
  const s = read("setup.sh");
  assert.deepEqual(s.match(/ufw allow [^\n]*/g), ["ufw allow OpenSSH"]);
  assert.match(s, /ufw default deny incoming/);
  assert.match(s, /ListenStream=127\.0\.0\.1:9090/);
  assert.match(s, /"com\.docker\.network\.bridge\.host_binding_ipv4": "127\.0\.0\.1"/);
});

test("tool versions match CI", () => {
  const ci = fs.readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const s = read("setup.sh");
  assert.equal(s.match(/^FLUTTER=(.+)$/m)[1], ci.match(/flutter-version: '([^']+)'/)[1]);
  assert.equal(s.match(/^NODE_MAJOR=(.+)$/m)[1], ci.match(/node-version: (\d+)/)[1]);
});

test("autoinstall keeps disk, network, user and SSH screens interactive and holds no secret", () => {
  const y = read("autoinstall.yaml");
  assert.match(y, /^ {2}interactive-sections: \[storage, network, identity, ssh\]$/m);
  assert.match(y, /^ {4}allow-pw: false$/m);
  assert.doesNotMatch(y, /^\s*(identity|user-data|storage|password|authorized-keys)\s*:/m);
});

test("the first-boot service retries and stops once setup has succeeded", () => {
  const u = read("edos-setup.service");
  assert.match(u, /^ConditionPathExists=!\/var\/lib\/edos\/setup-done$/m);
  assert.match(u, /^Restart=on-failure$/m);
  assert.match(read("setup.sh").trimEnd(), /touch \/var\/lib\/edos\/setup-done\n[^\n]*$/);
});

test("a bad checksum leaves no ISO", () => {
  parses("build-iso.sh");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "edos-iso-"));
  try {
    const bad = path.join(tmp, "ubuntu.iso"), out = path.join(tmp, "out.iso");
    fs.writeFileSync(bad, "not ubuntu");
    const r = spawnSync("bash", [path.join(dir, "build-iso.sh"), out, bad], { encoding: "utf8" });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /FAILED/);
    assert.deepEqual(fs.readdirSync(tmp), ["ubuntu.iso"]);
  } finally {
    fs.rmSync(tmp, { recursive: true });
  }
});

test("the installer workflow is manual only, reads no secret and uses build-iso.sh", () => {
  const w = fs.readFileSync(path.join(dir, "../../../.github/workflows/coding-server-iso.yml"), "utf8");
  assert.match(w, /^on:\n {2}workflow_dispatch:\npermissions:\n {2}contents: read\n/m);
  assert.doesNotMatch(w, /\$\{\{\s*secrets\./);
  assert.match(w, /deploy\/coding-server\/build-iso\.sh /);
});

test("SRV-02d: offline preflight verifies a complete pinned bundle and rejects corrupt payloads", () => {
  const result = spawnSync("python3", [path.join(dir, "test-offline-preflight.py")], {
    encoding: "utf8", timeout: 120_000,
  });
  assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
});

test("SRV-02: a carried payload is received only with a matching signature and revision", () => {
  const result = spawnSync("python3", [path.join(dir, "test-offline-receive.py")], {
    encoding: "utf8", timeout: 120_000,
  });
  assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
});

test("SRV-02d: locked npm install rehearses from copied cache and refuses missing content", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "edos-npm-fixture-"));
  try {
    const home = path.join(tmp, "home"), dep = path.join(tmp, "dep");
    const cache = path.join(tmp, "cache"), project = path.join(tmp, "project");
    for (const p of [home, dep, cache, project]) fs.mkdirSync(p);
    const env = { PATH: process.env.PATH, HOME: home,
      NPM_CONFIG_USERCONFIG: path.join(home, "user.npmrc"),
      NPM_CONFIG_GLOBALCONFIG: path.join(home, "global.npmrc") };
    const runNpm = args => spawnSync("npm", [...args, "--offline", "--ignore-scripts",
      "--no-audit", "--no-fund", "--cache", cache], { cwd: tmp, env, encoding: "utf8", timeout: 60_000 });
    fs.writeFileSync(path.join(dep, "package.json"), JSON.stringify({
      name: "synthetic-offline-dep", version: "1.0.0",
      scripts: { install: "node -e \"process.exit(97)\"" },
    }));
    fs.writeFileSync(path.join(dep, "index.js"), "module.exports = 42;\n");
    const packed = runNpm(["pack", "./dep", "--pack-destination", tmp, "--json"]);
    assert.equal(packed.status, 0, packed.stderr);
    const [{ filename, integrity }] = JSON.parse(packed.stdout);
    const add = runNpm(["cache", "add", path.join(tmp, filename)]);
    assert.equal(add.status, 0, add.stderr);
    const pkg = { name: "synthetic-app", version: "1.0.0",
      dependencies: { "synthetic-offline-dep": "1.0.0" } };
    const lock = { name: pkg.name, version: pkg.version, lockfileVersion: 3, requires: true,
      packages: { "": pkg, "node_modules/synthetic-offline-dep": {
        version: "1.0.0", integrity,
        resolved: "https://registry.npmjs.org/synthetic-offline-dep/-/synthetic-offline-dep-1.0.0.tgz",
        hasInstallScript: true,
      } } };
    fs.writeFileSync(path.join(project, "package.json"), JSON.stringify(pkg));
    fs.writeFileSync(path.join(project, "package-lock.json"), JSON.stringify(lock));
    const cacheFiles = root => fs.readdirSync(root, { recursive: true }).sort().filter(name =>
      fs.statSync(path.join(root, name)).isFile()).map(name =>
      [name, fs.readFileSync(path.join(root, name)).toString("base64")]);
    const before = cacheFiles(cache);
    const check = source => spawnSync("python3", [path.join(dir, "offline-npm-check.py"), project, source],
      { env, encoding: "utf8", timeout: 120_000 });
    const good = check(cache);
    assert.equal(good.status, 0, good.error?.message || good.stdout + good.stderr);
    assert.match(good.stdout, /locked install succeeded/);
    assert.deepEqual(cacheFiles(cache), before);
    assert.deepEqual(fs.readdirSync(project).sort(), ["package-lock.json", "package.json"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(project, "package-lock.json"), "utf8")), lock);
    const empty = path.join(tmp, "empty");
    fs.mkdirSync(path.join(empty, "_cacache"), { recursive: true });
    const bad = check(empty);
    assert.notEqual(bad.status, 0, bad.stdout);
    assert.match(bad.stderr, /ENOTCACHED/);
    assert.doesNotMatch(bad.stdout, /locked install succeeded/);
    assert.deepEqual(cacheFiles(cache), before);
    assert.deepEqual(fs.readdirSync(project).sort(), ["package-lock.json", "package.json"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
