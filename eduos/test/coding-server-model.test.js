// SRV-03: the coding server's local model, its installer and its check.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../deploy/coding-server/", import.meta.url));
const read = f => fs.readFileSync(path.join(dir, f), "utf8");
const script = path.join(dir, "offline-model.sh");
const scratch = t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "eduos-model-"));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

test("the runtime and model are pinned, and the runtime runs without AVX2", () => {
  assert.equal(spawnSync("bash", ["-n", script]).status, 0);
  const s = read("offline-model.sh");
  assert.match(s, /^RUNTIME_COMMIT=[0-9a-f]{40}$/m);
  assert.match(s, /^MODEL_SHA256=[0-9a-f]{64}$/m);
  for (const f of ["NATIVE", "AVX2", "FMA", "F16C", "BMI2"]) assert.match(s, new RegExp(`-DGGML_${f}=OFF`));
  // Only "prepare" may use the network.
  const install = s.slice(s.indexOf("install_payload()"), s.indexOf("\n}\n", s.indexOf("install_payload()")));
  assert.ok(install.length > 100);
  assert.doesNotMatch(install, /\b(curl|git|apt|apt-get|fetch)\b/);
});

test("install refuses a missing or altered payload before it changes anything", t => {
  const d = scratch(t);
  const run = () => spawnSync("bash", [script, "install", d], { encoding: "utf8" });
  assert.notEqual(run().status, 0);
  for (const f of ["llama-server", "model.gguf", "LICENSE.runtime", "LICENSE.model"]) fs.writeFileSync(path.join(d, f), "not the real file");
  // Even a checksum list that matches the altered files is refused: the model's checksum is pinned in the script.
  const sums = spawnSync("sha256sum", ["llama-server", "model.gguf", "LICENSE.runtime", "LICENSE.model"], { cwd: d, encoding: "utf8" }).stdout;
  fs.writeFileSync(path.join(d, "SHA256SUMS"), sums);
  const r = run();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /model\.gguf is not the approved model/);
});

test("the model service has no network, no privileges and a memory limit, and never starts by itself", () => {
  const u = read("edos-model.service");
  for (const line of ["User=edos-model", "PrivateNetwork=yes", "RestrictAddressFamilies=AF_UNIX", "NoNewPrivileges=yes",
    "ProtectSystem=strict", "ProtectHome=yes", "CapabilityBoundingSet=", "MemoryMax=4G", "MemorySwapMax=0", "TimeoutStartSec=15min", "PrivateDevices=yes"]) assert.ok(u.split("\n").includes(line), line);
  assert.match(u, /--host \/run\/edos-model\/model\.sock/);
  assert.match(u, /--offline/);
  // Started means ready to answer, so the check or a worker can follow at once.
  assert.match(u, /^ExecStartPost=.*--unix-socket \/run\/edos-model\/model\.sock .*\/health$/m);
  assert.doesNotMatch(u, /--port|\[Install\]/);
});

// A stand-in model that answers with the given edit.
const fakeModel = async (t, args) => {
  const sock = path.join(scratch(t), "m.sock");
  const server = http.createServer((req, res) => {
    req.resume().on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", tool_calls: [{ function: { name: "edit", arguments: args } }] } }],
        timings: { prompt_per_second: 20.04, predicted_per_second: 5.06 } }));
    });
  });
  await new Promise(r => server.listen(sock, r));
  t.after(() => server.close());
  return sock;
};
const check = sock => new Promise(resolve => {
  const p = spawn("python3", [path.join(dir, "offline-model-check.py"), sock]);
  let out = "";
  p.stdout.on("data", d => { out += d; });
  p.on("close", code => resolve({ code, receipt: JSON.parse(out) }));
});

test("the check passes only when the model really makes the asked edit", async t => {
  const good = await check(await fakeModel(t, JSON.stringify({ old_string: "MAX_TRIES = 3", new_string: "MAX_TRIES = 5" })));
  assert.equal(good.code, 0);
  assert.equal(good.receipt.status, "pass");
  assert.equal(good.receipt.write_tokens_per_second, 5.1);
  for (const args of [JSON.stringify({ old_string: "MAX_TRIES = 3", new_string: "MAX_TRIES = 6" }), "{broken", "[]"]) {
    const bad = await check(await fakeModel(t, args));
    assert.equal(bad.code, 1, args);
    assert.equal(bad.receipt.status, "fail");
  }
});

test("the check says unavailable when no model is running", async t => {
  const r = await check(path.join(scratch(t), "none.sock"));
  assert.equal(r.code, 3);
  assert.equal(r.receipt.status, "unavailable");
});

const fixtures = read("model-benchmark-fixtures.json");

function validateFixtures(json) {
  const { baseline, request, jobs } = JSON.parse(json);
  const installer = read("offline-model.sh");
  assert.deepEqual(baseline, {
    runtime_commit: installer.match(/^RUNTIME_COMMIT=(\w+)$/m)[1],
    model_sha256: installer.match(/^MODEL_SHA256=(\w+)$/m)[1]
  }, "baseline pins");
  assert.deepEqual(request, { temperature: 0, max_tokens: 300, chat_template_kwargs: { enable_thinking: false } });
  assert.ok(Array.isArray(jobs) && jobs.length > 0);
  for (const { source, instruction, wanted, old_string, new_string } of jobs) {
    for (const value of [source, instruction, wanted, old_string]) assert.match(value, /\S/);
    assert.equal(typeof new_string, "string");
    assert.notEqual(wanted, source, "unchanged file");
    assert.equal(source.split(old_string).length, 2, "old_string must occur once");
    assert.equal(source.replace(old_string, () => new_string), wanted);
  }
}

test("synthetic benchmark jobs match the approved pins and need one exact edit", () => {
  validateFixtures(fixtures);
});

test("benchmark validation rejects pin drift, unchanged files and malformed JSON", () => {
  const { baseline, jobs, request } = JSON.parse(fixtures);
  const wrong = { ...baseline, model_sha256: "0".repeat(64) };
  assert.throws(() => validateFixtures(JSON.stringify({ baseline: wrong, jobs, request })), /baseline pins/);
  jobs[0].wanted = jobs[0].source;
  assert.throws(() => validateFixtures(JSON.stringify({ baseline, jobs, request })), /unchanged file/);
  assert.throws(() => validateFixtures("{broken"), SyntaxError);
});
