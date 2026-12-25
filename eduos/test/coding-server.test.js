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
