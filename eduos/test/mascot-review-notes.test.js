import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const scripts = fileURLToPath(new URL("../scripts/", import.meta.url));
const sample = readFileSync(join(scripts, "mascot-preview-fixture.json"));
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

// The Node 24 permission model blocks file writes but does not restrict sockets.
const guard = "data:text/javascript," + encodeURIComponent(`
  import net from "node:net";
  import dgram from "node:dgram";
  import { syncBuiltinESMExports } from "node:module";
  const denied = () => process.exit(79);
  net.Socket.prototype.connect = net.Server.prototype.listen = dgram.createSocket = globalThis.fetch = denied;
  syncBuiltinESMExports();
`);

function run(input, ...args) {
  const cwd = mkdtempSync(join(tmpdir(), "msw02-"));
  try {
    const result = spawnSync(process.execPath, ["--permission", "--import", guard, "--allow-fs-read=" + scripts,
      join(scripts, "mascot-review-notes.js"), ...args], { cwd, input, encoding: "utf8", timeout: 5000 });
    assert.deepEqual(readdirSync(cwd), []);
    return result;
  } finally { rmSync(cwd, { recursive: true }); }
}

function valid(input) {
  const result = run(input);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  return result.stdout;
}

test("MSW-02 binds both human drafts to the exact bytes without approval or execution fields", () => {
  const output = valid(sample);
  assert.equal(valid(sample), output);
  for (const bytes of [sample, Buffer.concat([sample, Buffer.from(" ")])]) {
    const notes = JSON.parse(valid(bytes));
    assert.deepEqual(Object.keys(notes), ["leo", "anna"]);
    assert.deepEqual(Object.keys(notes.leo), ["sourceSha256", "status", "artsQuestions", "studies"]);
    assert.deepEqual(Object.keys(notes.anna), ["sourceSha256", "status", "operatorNote", "cues"]);
    for (const draft of Object.values(notes)) {
      assert.equal(draft.sourceSha256, digest(bytes));
      assert.equal(draft.status, "draft-awaiting-human-review");
    }
    assert.equal(notes.leo.artsQuestions.length, 3);
    assert.match(notes.anna.operatorNote, /Manual preview only/);
  }
});

test("MSW-02 pairs recovery by actor and preserves the exact manual preview order", () => {
  const { beats } = JSON.parse(sample);
  const { leo, anna } = JSON.parse(valid(sample));
  assert.deepEqual(leo.studies, [
    { actor: "mascot-a", expression: "comic-surprise", startsAt: 1, neutralAt: 3 },
    { actor: "mascot-b", expression: "silly-pose", startsAt: 2, neutralAt: 4 },
    { actor: "mascot-a", expression: "confetti-burst", startsAt: 5, neutralAt: 6 }
  ]);
  const poses = [["mascot-a"], ["mascot-a", "mascot-b"], ["mascot-b"], [], ["mascot-a"], []];
  assert.deepEqual(anna.cues, beats.map((b, i) => ({ beat: i + 1, ...b, stillInPose: poses[i] })));
  const scene = JSON.parse(sample);
  [scene.beats[2], scene.beats[3]] = [scene.beats[3], scene.beats[2]];
  const swapped = JSON.parse(valid(JSON.stringify(scene)));
  assert.deepEqual(swapped.anna.cues[2].stillInPose, ["mascot-a"]);
  assert.deepEqual(swapped.leo.studies.map(s => s.neutralAt), [4, 3, 6]);
});

test("MSW-02 refuses the entire handoff without echoing rejected input", () => {
  const reject = (input, ...args) => {
    const result = run(input, ...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "Mascot review notes refused: expected a valid fictional Rule 00 scene on stdin\n");
  };
  reject(sample, "--approve");
  reject(Buffer.from([255]));
  reject(" ".repeat(8193) + sample);
  reject("{");
  const missing = JSON.parse(sample);
  missing.beats.pop();
  reject(JSON.stringify(missing));
  for (const field of ["override", "approved", "schoolId", "studentId", "media", "agent", "tool", "text", "effect"]) {
    const scene = JSON.parse(sample);
    scene.beats.at(-1)[field] = "private";
    reject(JSON.stringify(scene));
  }
});

test("MSW-03 binds each fictional performer and pose to the reviewed scene bytes", () => {
  const frame = (input, beat) => {
    const result = spawnSync(process.execPath, [join(scripts, "verify-mascot-preview.js"), "--frame", String(beat)],
      { input, encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const other = JSON.parse(sample);
  other.beats[4] = { actor: "mascot-b", effect: "comic-surprise", prop: "none" };
  other.beats[5].actor = "mascot-b";
  const original = frame(sample, 1);
  for (const bytes of [Buffer.from(JSON.stringify(other)), Buffer.concat([sample, Buffer.from(" ")])]) {
    const changed = frame(bytes, 1);
    assert.ok(changed !== original, "indistinguishable frames from different scene bytes");
    assert.ok(changed.includes(JSON.parse(valid(bytes)).leo.sourceSha256));
    assert.ok(!changed.includes(digest(sample)));
  }

  const { anna } = JSON.parse(valid(sample));
  const poses = [
    ["comic-surprise", "neutral"], ["comic-surprise", "silly-pose"], ["neutral", "silly-pose"],
    ["neutral", "neutral"], ["confetti-burst", "neutral"], ["neutral", "neutral"]
  ];
  for (const [i, expected] of poses.entries()) {
    const svg = frame(sample, i + 1);
    assert.ok(svg.includes(`data-source-sha256="${anna.sourceSha256}"`));
    const groups = svg.split('<g data-actor="').slice(1);
    assert.equal(groups.length, 2);
    for (const [index, pose] of expected.entries()) {
      const [actor, radius, color] = index === 0 ? ["mascot-a", 58, "#f1b15b"] : ["mascot-b", 32, "#77d5c9"];
      const prop = pose === "silly-pose" ? "paper-star" : pose === "confetti-burst" ? "confetti" : "none";
      assert.ok(groups[index].startsWith(`${actor}" data-pose="${pose}" data-prop="${prop}"`));
      assert.ok(groups[index].includes(`rx="${radius}" fill="${color}"`));
    }
  }
});
